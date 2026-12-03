import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createPetService } from '../src/modules/pets/pet.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const PET = randomUUID();
const DOG = randomUUID();
const CAT = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const row = (over = {}) => ({
  id: PET, name: 'Rex', animal_type: 'dog', category_id: DOG, notes: null, created_at: '2026-12-01T10:00:00Z', ...over,
});

// `respond(chain)` decides what the pets table returns; categories are fixed.
function setup(respond = () => ({ data: row(), error: null })) {
  const db = fakeClient({ onQuery: (chain) => respond(chain) });
  const anon = fakeClient({
    onQuery: () => ({ data: [{ id: DOG, name: 'dog' }, { id: CAT, name: 'cat' }], error: null }),
  });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, anon }),
    services: { pets: createPetService({ anon }) },
  });
  return { app, db, anon };
}
const write = (chain) => chain.op('insert') ?? chain.op('update');

test('pet routes require authentication', async () => {
  const { app } = setup();
  assert.equal((await request(app).get('/pets')).status, 401);
  assert.equal((await request(app).post('/pets').send({})).status, 401);
  assert.equal((await request(app).get(`/pets/${PET}`)).status, 401);
  assert.equal((await request(app).patch(`/pets/${PET}`).send({ name: 'x' })).status, 401);
  assert.equal((await request(app).delete(`/pets/${PET}`)).status, 401);
});

test('POST /pets: owner from the token, category mapped to its id, animal_type defaults to the category', async () => {
  const { app, db } = setup();
  const res = await request(app)
    .post('/pets')
    .set(...AUTH)
    .send({ name: '  Rex ', category: 'dog', notes: '  Pulls on the leash ', owner_id: randomUUID(), id: randomUUID(), created_at: 'x' });
  assert.equal(res.status, 201);
  assert.deepEqual(db.queries[0].op('insert')[0], {
    owner_id: ME,
    name: 'Rex',
    notes: 'Pulls on the leash',
    animal_type: 'dog',
    category_id: DOG,
  });
  assert.deepEqual(res.body, { id: PET, name: 'Rex', animal_type: 'dog', notes: null, created_at: '2026-12-01T10:00:00Z', category: 'dog' });
});

test('POST /pets: explicit animal_type kept, empty notes stored as null', async () => {
  const { app, db } = setup();
  await request(app).post('/pets').set(...AUTH).send({ name: 'Tom', category: 'cat', animal_type: 'Maine Coon', notes: '   ' });
  const inserted = db.queries[0].op('insert')[0];
  assert.equal(inserted.animal_type, 'Maine Coon');
  assert.equal(inserted.notes, null);
  assert.equal(inserted.category_id, CAT);
});

test('POST /pets: validation', async () => {
  const { app, db } = setup();
  for (const body of [
    {},
    { name: 'Rex' },
    { category: 'dog' },
    { name: '   ', category: 'dog' },
    { name: 'Rex', category: 'dragon' },
    { name: 'x'.repeat(101), category: 'dog' },
    { name: 'Rex', category: 'dog', notes: 'x'.repeat(2001) },
    { name: 'Rex', category: 'dog', animal_type: '' },
  ]) {
    const res = await request(app).post('/pets').set(...AUTH).send(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(db.queries.length, 0);
});

test('GET /pets: only my pets, sorted by name, categories as names, loaded from the table once', async () => {
  const { app, db, anon } = setup(() => ({ data: [row(), row({ id: randomUUID(), name: 'Tom', category_id: CAT, animal_type: 'cat' })], error: null }));
  const first = await request(app).get('/pets').set(...AUTH);
  await request(app).get('/pets').set(...AUTH);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.items.map((p) => p.category), ['dog', 'cat']);
  assert.ok(first.body.items.every((p) => !('category_id' in p)));
  assert.deepEqual(db.queries[0].op('eq'), ['owner_id', ME], 'a caretaker must not see the pets of their bookings in "my pets"');
  assert.deepEqual(db.queries[0].op('order'), ['name']);
  assert.equal(anon.queries.length, 1, 'reference data cached');
});

test('GET /pets/:id: found, not visible → 404, bad id → 400', async () => {
  const found = await request(setup().app).get(`/pets/${PET}`).set(...AUTH);
  assert.equal(found.status, 200);
  assert.equal(found.body.name, 'Rex');

  assert.equal((await request(setup(() => ({ data: null, error: null })).app).get(`/pets/${PET}`).set(...AUTH)).status, 404);
  assert.equal((await request(setup().app).get('/pets/abc').set(...AUTH)).status, 400);
});

test('PATCH /pets/:id: only allowed fields, scoped to the owner, category mapped', async () => {
  const { app, db } = setup();
  const res = await request(app)
    .patch(`/pets/${PET}`)
    .set(...AUTH)
    .send({ name: ' Max ', category: 'cat', owner_id: randomUUID(), id: randomUUID() });
  assert.equal(res.status, 200);
  const q = db.queries[0];
  assert.deepEqual(q.op('update')[0], { name: 'Max', category_id: CAT });
  assert.deepEqual(q.all('eq'), [['id', PET], ['owner_id', ME]]);
});

test('PATCH /pets/:id: notes can be cleared with null or an empty string', async () => {
  for (const notes of [null, '', '   ']) {
    const { app, db } = setup();
    const res = await request(app).patch(`/pets/${PET}`).set(...AUTH).send({ notes });
    assert.equal(res.status, 200, JSON.stringify(notes));
    assert.deepEqual(db.queries[0].op('update')[0], { notes: null });
  }
});

test('PATCH /pets/:id: needs at least one real field', async () => {
  const { app, db } = setup();
  for (const body of [{}, { owner_id: randomUUID() }, { category: 'dragon' }, { name: '' }]) {
    const res = await request(app).patch(`/pets/${PET}`).set(...AUTH).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal(db.queries.length, 0);
});

test('PATCH / DELETE on a pet that is not mine (no row) → 404', async () => {
  const { app } = setup(() => ({ data: null, error: null }));
  assert.equal((await request(app).patch(`/pets/${PET}`).set(...AUTH).send({ name: 'x' })).status, 404);
  assert.equal((await request(app).delete(`/pets/${PET}`).set(...AUTH)).status, 404);
});

test('DELETE /pets/:id: 204, scoped to the owner', async () => {
  const { app, db } = setup(() => ({ data: { id: PET }, error: null }));
  const res = await request(app).delete(`/pets/${PET}`).set(...AUTH);
  assert.equal(res.status, 204);
  assert.deepEqual(db.queries[0].all('eq'), [['id', PET], ['owner_id', ME]]);
});

test('the database guard for open bookings becomes a 409 on update and delete', async () => {
  const blocked = () => ({ data: null, error: { code: 'P0001', message: 'pet_in_open_booking' } });
  const { app } = setup(blocked);
  const del = await request(app).delete(`/pets/${PET}`).set(...AUTH);
  assert.equal(del.status, 409);
  assert.equal(del.body.error.code, 'pet_in_open_booking');
  const upd = await request(app).patch(`/pets/${PET}`).set(...AUTH).send({ category: 'cat' });
  assert.equal(upd.status, 409);
  assert.equal(upd.body.error.code, 'pet_in_open_booking');
});

test('other database errors keep their normal mapping', async () => {
  const { app } = setup(() => ({ data: null, error: { code: '42501', message: 'rls' } }));
  assert.equal((await request(app).post('/pets').set(...AUTH).send({ name: 'Rex', category: 'dog' })).status, 403);
});

test('a failed category load is retried on the next request', async () => {
  let calls = 0;
  const anon = fakeClient({
    onQuery: () => (++calls === 1 ? { data: null, error: { code: 'XX000' } } : { data: [{ id: DOG, name: 'dog' }], error: null }),
  });
  const db = fakeClient({ onQuery: () => ({ data: [row()], error: null }) });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, anon }),
    services: { pets: createPetService({ anon }) },
  });
  assert.equal((await request(app).get('/pets').set(...AUTH)).status, 500);
  assert.equal((await request(app).get('/pets').set(...AUTH)).status, 200);
});
