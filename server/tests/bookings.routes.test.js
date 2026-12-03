import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createBookingService } from '../src/modules/bookings/booking.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const OWNER = randomUUID();
const PROVIDER = randomUUID();
const BOOKING = randomUUID();
const SERVICE = randomUUID();
const PET = randomUUID();
const users = { owner: { id: OWNER, email: 'o@x.ee' }, provider: { id: PROVIDER, email: 'p@x.ee' } };
const START = '2026-12-20T09:00:00Z';
const NOW = new Date('2026-12-10T10:00:00Z');

const bookingRow = (over = {}) => ({
  id: BOOKING,
  status: 'pending',
  start_time: START,
  owner_id: OWNER,
  provider_id: PROVIDER,
  owner: { id: OWNER, first_name: 'O', last_name: 'W' },
  provider: { id: PROVIDER, first_name: 'P', last_name: 'R' },
  service: { id: SERVICE, service_type: 'dog_walking' },
  pets: [{ pet: { id: PET, name: 'Rex', animal_type: 'dog' } }],
  review: null,
  ...over,
});

// Builds an app whose bookings service talks to fake clients.
function setup({ dbRow = bookingRow(), updateResult, rpc } = {}) {
  const changed = [];
  const db = fakeClient({
    onQuery: (chain) => (chain.table === 'bookings' ? { data: dbRow, error: null, count: dbRow ? 1 : 0 } : { data: null, error: null }),
  });
  const admin = fakeClient({
    onQuery: () => updateResult ?? { data: { id: BOOKING }, error: null },
    onRpc: rpc ?? (() => ({ data: { id: BOOKING, status: 'pending' }, error: null })),
  });
  const bookings = createBookingService({
    admin,
    onProviderChanged: async (id) => changed.push(id),
    now: () => NOW,
  });
  const app = createApp({ config: testConfig, supabase: fakeSupabase({ users, db, admin }), services: { bookings } });
  return { app, db, admin, changed };
}

const validBody = { service_id: SERVICE, start_time: START, pet_ids: [PET], message: ' hello ' };

test('POST /bookings requires auth', async () => {
  const { app } = setup();
  assert.equal((await request(app).post('/bookings').send(validBody)).status, 401);
});

test('POST /bookings: owner comes from the token, never the body', async () => {
  const { app, admin } = setup();
  const res = await request(app)
    .post('/bookings')
    .set('Authorization', 'Bearer owner')
    .send({ ...validBody, owner_id: PROVIDER, status: 'completed', agreed_price: 0 });
  assert.equal(res.status, 201);
  assert.deepEqual(admin.rpcs[0], {
    name: 'create_booking',
    args: { p_owner: OWNER, p_service: SERVICE, p_start: START, p_pet_ids: [PET], p_message: 'hello' },
  });
});

test('POST /bookings: validation errors', async () => {
  const { app, admin } = setup();
  for (const body of [
    { ...validBody, service_id: 'nope' },
    { ...validBody, start_time: 'tomorrow' },
    { ...validBody, pet_ids: [] },
    { ...validBody, message: 'x'.repeat(1001) },
  ]) {
    const res = await request(app).post('/bookings').set('Authorization', 'Bearer owner').send(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal(admin.rpcs.length, 0);
});

test('POST /bookings: SQL error codes become API errors', async () => {
  for (const [code, status] of [
    ['outside_availability', 409],
    ['provider_busy', 409],
    ['duplicate_request', 409],
    ['animal_not_accepted', 400],
    ['service_unavailable', 404],
  ]) {
    const { app } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: code } }) });
    const res = await request(app).post('/bookings').set('Authorization', 'Bearer owner').send(validBody);
    assert.equal(res.status, status, code);
    assert.equal(res.body.error.code, code);
  }
});

test('POST /bookings/:id/confirm: provider confirms with compare-and-set', async () => {
  const { app, admin, changed } = setup();
  const res = await request(app).post(`/bookings/${BOOKING}/confirm`).set('Authorization', 'Bearer provider');
  assert.equal(res.status, 200);

  const update = admin.queries.find((q) => q.op('update'));
  assert.equal(update.table, 'bookings');
  assert.equal(update.op('update')[0].status, 'confirmed');
  assert.deepEqual(update.all('eq'), [['id', BOOKING], ['status', 'pending']]);
  assert.deepEqual(changed, [PROVIDER], 'reliability refresh triggered');
  assert.equal(res.body.pets[0].name, 'Rex', 'response is the flattened booking');
});

test('POST /bookings/:id/confirm by the owner → 403, nothing written', async () => {
  const { app, admin } = setup();
  const res = await request(app).post(`/bookings/${BOOKING}/confirm`).set('Authorization', 'Bearer owner');
  assert.equal(res.status, 403);
  assert.equal(admin.queries.length, 0);
});

test('transition on a booking hidden by RLS → 404', async () => {
  const { app } = setup({ dbRow: null });
  const res = await request(app).post(`/bookings/${BOOKING}/cancel`).set('Authorization', 'Bearer owner');
  assert.equal(res.status, 404);
});

test('concurrent change (CAS matched no row) → 409', async () => {
  const { app, changed } = setup({ updateResult: { data: null, error: null } });
  const res = await request(app).post(`/bookings/${BOOKING}/confirm`).set('Authorization', 'Bearer provider');
  assert.equal(res.status, 409);
  assert.deepEqual(changed, []);
});

test('confirming into an overlapping slot (exclusion constraint) → 409', async () => {
  const { app } = setup({ updateResult: { data: null, error: { code: '23P01', message: 'conflicting key' } } });
  const res = await request(app).post(`/bookings/${BOOKING}/confirm`).set('Authorization', 'Bearer provider');
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /juba kinnitatud broneering/);
});

test('cancel passes the reason; unknown action → 400', async () => {
  const { app, admin } = setup({ dbRow: bookingRow({ status: 'confirmed' }) });
  const res = await request(app)
    .post(`/bookings/${BOOKING}/cancel`)
    .set('Authorization', 'Bearer owner')
    .send({ reason: '  Vet visit ' });
  assert.equal(res.status, 200);
  const patch = admin.queries.find((q) => q.op('update')).op('update')[0];
  assert.equal(patch.cancel_reason, 'Vet visit');
  assert.equal(patch.cancelled_by, OWNER);

  const bad = await request(app).post(`/bookings/${BOOKING}/teleport`).set('Authorization', 'Bearer owner');
  assert.equal(bad.status, 400);
});

test('GET /bookings: role and status filters, pagination', async () => {
  const { app, db } = setup({ dbRow: [bookingRow()] });
  const res = await request(app)
    .get('/bookings?role=provider&status=pending,confirmed&limit=5&offset=10')
    .set('Authorization', 'Bearer provider');
  assert.equal(res.status, 200);
  const q = db.queries[0];
  assert.deepEqual(q.op('eq'), ['provider_id', PROVIDER]);
  assert.deepEqual(q.op('in'), ['status', ['pending', 'confirmed']]);
  assert.deepEqual(q.op('range'), [10, 14]);
  assert.equal(res.body.items[0].provider_id, PROVIDER);

  const bad = await request(app).get('/bookings?status=weird').set('Authorization', 'Bearer provider');
  assert.equal(bad.status, 400);
});

test('expireStale refreshes each affected provider once', async () => {
  const admin = fakeClient({ onRpc: () => ({ data: [PROVIDER, PROVIDER, OWNER], error: null }) });
  const changed = [];
  const svc = createBookingService({ admin, onProviderChanged: async (id) => changed.push(id) });
  assert.equal(await svc.expireStale(), 3);
  assert.deepEqual(changed.sort(), [OWNER, PROVIDER].sort());
});
