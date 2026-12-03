import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createListingService } from '../src/modules/listings/listing.service.js';
import { createCategoryDirectory } from '../src/lib/categories.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const SVC = randomUUID();
const DOG = randomUUID();
const CAT = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const svcRow = (over = {}) => ({
  id: SVC, provider_id: ME, service_type: 'dog_walking', description: null, price: 15,
  duration_minutes: 60, max_animals: 2, is_active: true, created_at: 'x', updated_at: 'x', ...over,
});
const created = { id: SVC, provider_id: ME, animal_categories: ['dog'] };

// `rows` answers reads of the services table, `links` the category links.
function setup({ rows = [svcRow()], links = [{ service_id: SVC, category_id: DOG }], rpc, tableResult } = {}) {
  const db = fakeClient({
    onQuery(chain) {
      if (tableResult) {
        const custom = tableResult(chain);
        if (custom) return custom;
      }
      if (chain.table === 'service_animal_categories') return { data: links, error: null };
      return { data: Array.isArray(rows) ? rows : rows, error: null };
    },
  });
  const admin = fakeClient({ onRpc: rpc ?? (() => ({ data: created, error: null })) });
  const anon = fakeClient({
    onQuery: () => ({ data: [{ id: DOG, name: 'dog' }, { id: CAT, name: 'cat' }], error: null }),
  });
  const categories = createCategoryDirectory({ anon });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, admin, anon }),
    services: { listings: createListingService({ admin, categories }) },
  });
  return { app, db, admin };
}

const body = {
  service_type: 'dog_walking', description: '  Long walks ', price: 12.99, duration_minutes: 45, max_animals: 3,
  animal_categories: ['dog', 'cat', 'dog'],
};

test('service routes require authentication', async () => {
  const { app } = setup();
  assert.equal((await request(app).post('/services').send(body)).status, 401);
  assert.equal((await request(app).get('/services')).status, 401);
  assert.equal((await request(app).get(`/services/${SVC}`)).status, 401);
  assert.equal((await request(app).patch(`/services/${SVC}`).send({ price: 1 })).status, 401);
  assert.equal((await request(app).delete(`/services/${SVC}`)).status, 401);
});

test('POST /services: provider from the token, input normalized, saved by one atomic call', async () => {
  const { app, admin, db } = setup();
  const res = await request(app)
    .post('/services')
    .set(...AUTH)
    .send({ ...body, provider_id: randomUUID(), is_active: false, id: randomUUID() });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, created);
  assert.deepEqual(admin.rpcs, [
    {
      name: 'create_service',
      args: {
        p_provider: ME,
        p_service_type: 'dog_walking',
        p_description: 'Long walks',
        p_price: 12.99,
        p_duration_minutes: 45,
        p_max_animals: 3,
        p_categories: ['dog', 'cat'],
      },
    },
  ]);
  assert.equal(db.queries.length, 0, 'no separate table writes that could half-succeed');
});

test('POST /services: defaults and empty description', async () => {
  const { app, admin } = setup();
  await request(app).post('/services').set(...AUTH).send({
    service_type: 'pet_sitting', price: 0, duration_minutes: 5, animal_categories: ['cat'], description: '  ',
  });
  const args = admin.rpcs[0].args;
  assert.equal(args.p_max_animals, 1);
  assert.equal(args.p_description, null);
  assert.equal(args.p_price, 0);
});

test('POST /services: validation', async () => {
  const { app, admin } = setup();
  const bad = [
    {},
    { ...body, service_type: 'teleporting' },
    { ...body, price: -1 },
    { ...body, price: 10001 },
    { ...body, price: 12.999 },
    { ...body, price: '12' },
    { ...body, duration_minutes: 4 },
    { ...body, duration_minutes: 20161 },
    { ...body, duration_minutes: 30.5 },
    { ...body, max_animals: 0 },
    { ...body, max_animals: 21 },
    { ...body, animal_categories: [] },
    { ...body, animal_categories: ['dragon'] },
    { ...body, animal_categories: undefined },
    { ...body, description: 'x'.repeat(1001) },
  ];
  for (const b of bad) {
    const res = await request(app).post('/services').set(...AUTH).send(b);
    assert.equal(res.status, 400, JSON.stringify(b).slice(0, 90));
  }
  assert.equal(admin.rpcs.length, 0);
});

test('POST /services: prices with two decimals are accepted', async () => {
  const { app } = setup();
  for (const price of [0, 0.1, 0.07, 12.99, 19.9, 100, 9999.99]) {
    const res = await request(app).post('/services').set(...AUTH).send({ ...body, price });
    assert.equal(res.status, 201, String(price));
  }
});

test('database rule codes become API errors', async () => {
  for (const [code, status] of [
    ['caretaker_role_required', 403],
    ['provider_profile_required', 409],
    ['too_many_services', 409],
    ['unknown_animal_category', 400],
    ['no_animal_categories', 400],
  ]) {
    const { app } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: code } }) });
    const res = await request(app).post('/services').set(...AUTH).send(body);
    assert.equal(res.status, status, code);
    assert.equal(res.body.error.code, code);
  }
  const { app } = setup({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'boom' } }) });
  assert.equal((await request(app).post('/services').set(...AUTH).send(body)).status, 500);
});

test('GET /services: my services (incl. inactive) with category names merged in', async () => {
  const other = randomUUID();
  const { app, db } = setup({
    rows: [svcRow(), svcRow({ id: other, is_active: false, service_type: 'pet_sitting' })],
    links: [
      { service_id: SVC, category_id: DOG },
      { service_id: SVC, category_id: CAT },
      { service_id: other, category_id: CAT },
    ],
  });
  const res = await request(app).get('/services').set(...AUTH);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((s) => [s.id === SVC, s.is_active, s.animal_categories]), [
    [true, true, ['cat', 'dog']],
    [false, false, ['cat']],
  ]);
  assert.deepEqual(db.queries[0].op('eq'), ['provider_id', ME]);
  assert.deepEqual(db.queries[1].op('in'), ['service_id', [SVC, other]]);
});

test('GET /services with no services does not query categories', async () => {
  const { app, db } = setup({ rows: [] });
  const res = await request(app).get('/services').set(...AUTH);
  assert.deepEqual(res.body, { items: [] });
  assert.equal(db.queries.length, 1);
});

test('GET /services/:id: visible → 200, hidden by RLS → 404, bad id → 400', async () => {
  const ok = await request(setup({ rows: svcRow() }).app).get(`/services/${SVC}`).set(...AUTH);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.animal_categories, ['dog']);
  assert.equal((await request(setup({ rows: null }).app).get(`/services/${SVC}`).set(...AUTH)).status, 404);
  assert.equal((await request(setup().app).get('/services/nope').set(...AUTH)).status, 400);
});

test('PATCH /services/:id: only the given fields reach update_service; service_type is ignored', async () => {
  const { app, admin } = setup();
  const res = await request(app)
    .patch(`/services/${SVC}`)
    .set(...AUTH)
    .send({ price: 20, is_active: false, service_type: 'pet_sitting', provider_id: randomUUID() });
  assert.equal(res.status, 200);
  assert.deepEqual(admin.rpcs[0], {
    name: 'update_service',
    args: { p_provider: ME, p_id: SVC, p_fields: { price: 20, is_active: false }, p_categories: null },
  });
});

test('PATCH /services/:id: description can be cleared; categories are replaced as a set', async () => {
  const { app, admin } = setup();
  await request(app).patch(`/services/${SVC}`).set(...AUTH).send({ description: '' });
  assert.deepEqual(admin.rpcs[0].args.p_fields, { description: null });
  await request(app).patch(`/services/${SVC}`).set(...AUTH).send({ description: null, animal_categories: ['cat', 'cat'] });
  assert.deepEqual(admin.rpcs[1].args.p_fields, { description: null });
  assert.deepEqual(admin.rpcs[1].args.p_categories, ['cat']);
  await request(app).patch(`/services/${SVC}`).set(...AUTH).send({ animal_categories: ['bird'] });
  assert.deepEqual(admin.rpcs[2].args.p_fields, {});
  assert.deepEqual(admin.rpcs[2].args.p_categories, ['bird']);
});

test('PATCH /services/:id: validation', async () => {
  const { app, admin } = setup();
  for (const b of [
    {},
    { service_type: 'pet_sitting' },
    { provider_id: randomUUID() },
    { price: -5 },
    { price: 1.005 },
    { is_active: 'yes' },
    { max_animals: 0 },
    { animal_categories: [] },
    { animal_categories: ['dragon'] },
  ]) {
    const res = await request(app).patch(`/services/${SVC}`).set(...AUTH).send(b);
    assert.equal(res.status, 400, JSON.stringify(b));
  }
  assert.equal((await request(app).patch('/services/nope').set(...AUTH).send({ price: 1 })).status, 400);
  assert.equal(admin.rpcs.length, 0);
});

test('PATCH /services/:id: someone else\'s or unknown service → 404', async () => {
  const { app } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: 'service_not_found' } }) });
  const res = await request(app).patch(`/services/${SVC}`).set(...AUTH).send({ price: 1 });
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'service_not_found');
});

test('DELETE /services/:id: 204, scoped to the provider', async () => {
  const { app, db } = setup({ tableResult: () => ({ data: { id: SVC }, error: null }) });
  const res = await request(app).delete(`/services/${SVC}`).set(...AUTH);
  assert.equal(res.status, 204);
  assert.deepEqual(db.queries[0].all('eq'), [['id', SVC], ['provider_id', ME]]);
});

test('DELETE /services/:id: not mine / unknown → 404; with bookings → 409 service_has_bookings', async () => {
  const none = setup({ tableResult: () => ({ data: null, error: null }) });
  assert.equal((await request(none.app).delete(`/services/${SVC}`).set(...AUTH)).status, 404);

  const fk = setup({ tableResult: () => ({ data: null, error: { code: '23503', message: 'fk' } }) });
  const res = await request(fk.app).delete(`/services/${SVC}`).set(...AUTH);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'service_has_bookings');
  assert.match(res.body.error.message, /Deaktiveeri see selle asemel/);
});
