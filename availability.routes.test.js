import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAvailabilityService } from '../src/modules/availability/availability.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const SLOT = randomUUID();
const PROV = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const slotRow = { id: SLOT, provider_id: ME, start_time: '2030-01-05T08:00:00+00:00', end_time: '2030-01-05T12:00:00+00:00', created_at: 'x' };

function setup({ rows = [slotRow], rpc = () => ({ data: slotRow, error: null }), anonRpc = () => ({ data: [], error: null }) } = {}) {
  const db = fakeClient({ onQuery: () => ({ data: rows, error: null }) });
  const admin = fakeClient({ onRpc: rpc });
  const anon = fakeClient({ onRpc: anonRpc });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, admin, anon }),
    services: { availability: createAvailabilityService({ admin, anon }) },
  });
  return { app, db, admin, anon };
}

const body = { start_time: '2030-01-05T10:00:00+02:00', end_time: '2030-01-05T14:00:00+02:00' };

test('availability routes require authentication; the public one does not', async () => {
  const { app } = setup();
  assert.equal((await request(app).post('/availability').send(body)).status, 401);
  assert.equal((await request(app).get('/availability')).status, 401);
  assert.equal((await request(app).patch(`/availability/${SLOT}`).send(body)).status, 401);
  assert.equal((await request(app).delete(`/availability/${SLOT}`)).status, 401);
  assert.equal((await request(app).get(`/providers/${PROV}/availability`)).status, 200);
});

test('POST /availability: provider from the token, times normalized to UTC', async () => {
  const { app, admin } = setup();
  const res = await request(app).post('/availability').set(...AUTH).send({ ...body, provider_id: randomUUID() });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, slotRow);
  assert.deepEqual(admin.rpcs, [
    {
      name: 'create_availability',
      args: { p_provider: ME, p_start: '2030-01-05T08:00:00.000Z', p_end: '2030-01-05T12:00:00.000Z' },
    },
  ]);
});

test('POST /availability: validation', async () => {
  const { app, admin } = setup();
  const bad = [
    {},
    { start_time: body.start_time },
    { ...body, start_time: 'tomorrow' },
    { ...body, start_time: '2030-01-05T10:00:00' }, // no offset
    { ...body, end_time: 12345 },
    { start_time: body.end_time, end_time: body.start_time },
    { start_time: body.start_time, end_time: body.start_time },
  ];
  for (const b of bad) {
    const res = await request(app).post('/availability').set(...AUTH).send(b);
    assert.equal(res.status, 400, JSON.stringify(b));
    assert.equal(res.body.error.code, 'validation_error');
  }
  assert.equal(admin.rpcs.length, 0);
});

test('GET /availability: own slots touching the window, default 30 days from now', async () => {
  const { app, db } = setup();
  const res = await request(app).get('/availability').set(...AUTH);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { items: [slotRow] });
  const q = db.queries[0];
  assert.equal(q.table, 'availability');
  assert.deepEqual(q.op('eq'), ['provider_id', ME]);
  const [, from] = q.op('gt');
  const [, to] = q.op('lt');
  assert.ok(Math.abs(Date.parse(from) - Date.now()) < 5000);
  assert.equal(Math.round((Date.parse(to) - Date.parse(from)) / 86400e3), 30);
  assert.deepEqual(q.op('order'), ['start_time']);
});

test('GET /availability: explicit window, and bad windows are rejected', async () => {
  const { app, db } = setup();
  const ok = await request(app).get('/availability').query({ from: '2030-01-01T00:00:00Z', to: '2030-02-01T00:00:00Z' }).set(...AUTH);
  assert.equal(ok.status, 200);
  assert.deepEqual(db.queries[0].op('gt'), ['end_time', '2030-01-01T00:00:00.000Z']);
  assert.deepEqual(db.queries[0].op('lt'), ['start_time', '2030-02-01T00:00:00.000Z']);

  for (const q of [
    { from: '2030-02-01T00:00:00Z', to: '2030-01-01T00:00:00Z' },
    { from: '2030-01-01T00:00:00Z', to: '2030-01-01T00:00:00Z' },
    { from: '2030-01-01T00:00:00Z', to: '2030-06-01T00:00:00Z' }, // > 90 days
    { from: 'yesterday' },
  ]) {
    assert.equal((await request(app).get('/availability').query(q).set(...AUTH)).status, 400, JSON.stringify(q));
  }
});

test('PATCH /availability/:id: partial update, owner from token, needs something to change', async () => {
  const { app, admin } = setup();
  const res = await request(app).patch(`/availability/${SLOT}`).set(...AUTH).send({ end_time: '2030-01-05T16:00:00Z', provider_id: randomUUID() });
  assert.equal(res.status, 200);
  assert.deepEqual(admin.rpcs[0], {
    name: 'update_availability',
    args: { p_provider: ME, p_id: SLOT, p_start: null, p_end: '2030-01-05T16:00:00.000Z' },
  });

  for (const b of [{}, { start_time: 'x' }, { start_time: '2030-01-05T16:00:00Z', end_time: '2030-01-05T10:00:00Z' }]) {
    assert.equal((await request(app).patch(`/availability/${SLOT}`).set(...AUTH).send(b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await request(app).patch('/availability/not-a-uuid').set(...AUTH).send(body)).status, 400);
  assert.equal(admin.rpcs.length, 1);
});

test('DELETE /availability/:id: 204 through the guarded function', async () => {
  const { app, admin } = setup({ rpc: () => ({ data: null, error: null }) });
  const res = await request(app).delete(`/availability/${SLOT}`).set(...AUTH);
  assert.equal(res.status, 204);
  assert.deepEqual(admin.rpcs, [{ name: 'delete_availability', args: { p_provider: ME, p_id: SLOT } }]);
  assert.equal((await request(app).delete('/availability/nope').set(...AUTH)).status, 400);
});

test('database rule codes become API errors', async () => {
  const table = [
    ['caretaker_role_required', 403],
    ['provider_profile_required', 409],
    ['invalid_range', 400],
    ['start_in_past', 400],
    ['slot_too_short', 400],
    ['slot_too_long', 400],
    ['too_far_ahead', 400],
    ['too_many_slots', 409],
    ['slot_overlaps', 409],
    ['slot_in_past', 409],
    ['slot_has_bookings', 409],
    ['availability_not_found', 404],
  ];
  for (const [code, status] of table) {
    const { app } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: code } }) });
    for (const res of [
      await request(app).post('/availability').set(...AUTH).send(body),
      await request(app).patch(`/availability/${SLOT}`).set(...AUTH).send(body),
      await request(app).delete(`/availability/${SLOT}`).set(...AUTH),
    ]) {
      assert.equal(res.status, status, code);
      assert.equal(res.body.error.code, code);
      assert.ok(res.body.error.message.length > 0);
    }
  }
  const { app } = setup({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'boom secret detail' } }) });
  const res = await request(app).post('/availability').set(...AUTH).send(body);
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(res.body).includes('secret'), 'internal errors are not leaked');
});

test('GET /providers/:id/availability: public free windows via the anon client', async () => {
  const windows = [{ start_time: '2030-01-05T08:00:00+00:00', end_time: '2030-01-05T10:00:00+00:00' }];
  const { app, anon, admin } = setup({ anonRpc: () => ({ data: windows, error: null }) });
  const res = await request(app).get(`/providers/${PROV}/availability`).query({ from: '2030-01-01T00:00:00Z', to: '2030-01-10T00:00:00Z' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    provider_id: PROV,
    from: '2030-01-01T00:00:00.000Z',
    to: '2030-01-10T00:00:00.000Z',
    items: windows,
  });
  assert.deepEqual(anon.rpcs, [
    { name: 'provider_free_windows', args: { p_provider: PROV, p_from: '2030-01-01T00:00:00.000Z', p_to: '2030-01-10T00:00:00.000Z' } },
  ]);
  assert.equal(admin.rpcs.length, 0, 'public reads never use the service role');
});

test('GET /providers/:id/availability: default window, validation, null result', async () => {
  const { app, anon } = setup({ anonRpc: () => ({ data: null, error: null }) });
  const res = await request(app).get(`/providers/${PROV}/availability`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items, []);
  assert.equal(Math.round((Date.parse(res.body.to) - Date.parse(res.body.from)) / 86400e3), 30);
  assert.equal((await request(app).get('/providers/nope/availability')).status, 400);
  assert.equal((await request(app).get(`/providers/${PROV}/availability`).query({ from: '2030-01-01T00:00:00Z', to: '2031-01-01T00:00:00Z' })).status, 400);
  assert.equal(anon.rpcs.length, 1);
});
