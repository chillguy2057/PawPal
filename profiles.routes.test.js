import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createProfileService } from '../src/modules/profiles/profile.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const profileRow = (over = {}) => ({
  id: ME, first_name: 'Anna', last_name: 'Tamm', role: 'both', created_at: '2026-12-01T10:00:00Z', ...over,
});
const providerRow = {
  user_id: ME, bio: 'Hi', latitude: 59.43717, longitude: 24.75361, location_label: 'Kesklinn',
  service_radius_km: 5, reliability_score: null,
};

// state decides what each table "contains"; the fake records every query.
function setup({ profile = profileRow(), provider = null, openBookings = [], card = null } = {}) {
  const state = { provider, profile };

  const db = fakeClient({
    onQuery(chain) {
      if (chain.table === 'profiles') {
        if (chain.op('update')) return { data: state.profile ? { id: ME } : null, error: null };
        return { data: state.profile, error: null };
      }
      if (chain.table === 'provider_profiles') {
        if (chain.op('insert')) state.provider = providerRow; // visible to the read-back afterwards
        if (chain.op('insert') || chain.op('update') || chain.op('delete')) return { data: null, error: null };
        return { data: state.provider ? { user_id: ME } : null, error: null };
      }
      if (chain.table === 'bookings') return { data: openBookings, error: null };
      return { data: null, error: null };
    },
  });
  // the service role reads the caller's own exact provider profile
  const admin = fakeClient({ onQuery: () => ({ data: state.provider, error: null }) });
  const anon = fakeClient({ onRpc: () => ({ data: card, error: null }) });

  const profiles = createProfileService({ admin, anon });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, admin, anon }),
    services: { profiles },
  });
  return { app, db, admin, anon, state };
}

test('/me routes require authentication', async () => {
  const { app } = setup();
  assert.equal((await request(app).get('/me')).status, 401);
  assert.equal((await request(app).patch('/me').send({ role: 'both' })).status, 401);
  assert.equal((await request(app).put('/me/provider-profile').send({})).status, 401);
  assert.equal((await request(app).delete('/me/provider-profile')).status, 401);
});

test('GET /me: account, email from the token, and own exact position via the service role', async () => {
  const { app, db, admin } = setup({ provider: providerRow });
  const res = await request(app).get('/me').set(...AUTH);
  assert.equal(res.status, 200);
  assert.equal(res.body.email, 'me@x.ee');
  assert.equal(res.body.first_name, 'Anna');
  assert.equal(res.body.provider_profile.latitude, 59.43717, 'the provider sees their own exact position');

  assert.equal(db.queries.some((q) => q.table === 'provider_profiles'), false, 'exact position is never read with the user client');
  assert.deepEqual(admin.queries[0].op('eq'), ['user_id', ME], 'service role is scoped to the caller');
});

test('GET /me: no provider profile → null; missing profile row → 404', async () => {
  const res = await request(setup().app).get('/me').set(...AUTH);
  assert.equal(res.body.provider_profile, null);
  assert.equal((await request(setup({ profile: null }).app).get('/me').set(...AUTH)).status, 404);
});

test('PATCH /me: only first_name, last_name and role reach the database', async () => {
  const { app, db } = setup();
  const res = await request(app)
    .patch('/me')
    .set(...AUTH)
    .send({ first_name: '  Mari ', id: randomUUID(), email: 'x@y.ee', created_at: 'now', reliability_score: 100 });
  assert.equal(res.status, 200);
  const update = db.queries.find((q) => q.table === 'profiles' && q.op('update'));
  assert.deepEqual(update.op('update'), [{ first_name: 'Mari' }]);
  assert.deepEqual(update.op('eq'), ['id', ME]);
});

test('PATCH /me: validation', async () => {
  const { app, db } = setup();
  for (const body of [{}, { id: randomUUID() }, { role: 'admin' }, { first_name: '   ' }, { last_name: 'x'.repeat(101) }]) {
    const res = await request(app).patch('/me').set(...AUTH).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal(db.queries.length, 0);
});

test('PATCH /me: cannot switch to owner while a provider profile exists', async () => {
  const { app, db } = setup({ provider: providerRow });
  const res = await request(app).patch('/me').set(...AUTH).send({ role: 'owner' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'provider_profile_exists');
  assert.equal(db.queries.some((q) => q.op('update')), false);
});

test('PATCH /me: switching to owner is fine without one; other roles skip the check', async () => {
  assert.equal((await request(setup().app).patch('/me').set(...AUTH).send({ role: 'owner' })).status, 200);
  const { app, db } = setup({ provider: providerRow });
  assert.equal((await request(app).patch('/me').set(...AUTH).send({ role: 'caretaker' })).status, 200);
  assert.equal(db.queries.some((q) => q.table === 'provider_profiles'), false);
});

const body = { latitude: 59.4372, longitude: 24.7536, location_label: ' Kesklinn ', bio: '', service_radius_km: 7.5 };

test('PUT /me/provider-profile: creates (201) with normalized input and the caller as owner', async () => {
  const { app, db } = setup();
  const created = await request(app)
    .put('/me/provider-profile')
    .set(...AUTH)
    .send({ ...body, user_id: randomUUID(), reliability_score: 100 });
  assert.equal(created.status, 201);
  assert.equal(created.body.user_id, ME, 'responds with the stored profile');
  const insert = db.queries.find((q) => q.op('insert'));
  assert.deepEqual(insert.op('insert')[0], {
    user_id: ME,
    latitude: 59.4372,
    longitude: 24.7536,
    location_label: 'Kesklinn',
    bio: null,
    service_radius_km: 7.5,
  });
});

test('PUT /me/provider-profile: replaces an existing one (200); omitted fields become null', async () => {
  const { app, db } = setup({ provider: providerRow });
  const res = await request(app)
    .put('/me/provider-profile')
    .set(...AUTH)
    .send({ latitude: 10, longitude: 20 });
  assert.equal(res.status, 200);
  const update = db.queries.find((q) => q.table === 'provider_profiles' && q.op('update'));
  assert.deepEqual(update.op('update')[0], {
    latitude: 10, longitude: 20, location_label: null, bio: null, service_radius_km: null,
  });
  assert.deepEqual(update.op('eq'), ['user_id', ME]);
  assert.equal(db.queries.some((q) => q.op('insert')), false);
});

test('PUT /me/provider-profile: owners are refused with a clear code', async () => {
  const { app, db } = setup({ profile: profileRow({ role: 'owner' }) });
  const res = await request(app).put('/me/provider-profile').set(...AUTH).send(body);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'caretaker_role_required');
  assert.equal(db.queries.some((q) => q.op('insert') || q.op('update')), false);
});

test('PUT /me/provider-profile: validation', async () => {
  const { app, db } = setup();
  for (const bad of [
    {},
    { latitude: 59 },
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 181 },
    { latitude: '59.4', longitude: 24 },
    { latitude: 59, longitude: 24, service_radius_km: 0 },
    { latitude: 59, longitude: 24, service_radius_km: 101 },
    { latitude: 59, longitude: 24, bio: 'x'.repeat(1001) },
    { latitude: 59, longitude: 24, location_label: 'x'.repeat(121) },
  ]) {
    const res = await request(app).put('/me/provider-profile').set(...AUTH).send(bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(db.queries.length, 0);
});

test('DELETE /me/provider-profile: blocked by open bookings', async () => {
  const { app, db } = setup({ provider: providerRow, openBookings: [{ id: 'b1' }] });
  const res = await request(app).delete('/me/provider-profile').set(...AUTH);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'open_bookings');
  const check = db.queries.find((q) => q.table === 'bookings');
  assert.deepEqual(check.op('in'), ['status', ['pending', 'confirmed', 'in_progress']]);
  assert.equal(db.queries.some((q) => q.op('delete')), false);
});

test('DELETE /me/provider-profile: deactivates services first, then deletes (204)', async () => {
  const { app, db } = setup({ provider: providerRow });
  const res = await request(app).delete('/me/provider-profile').set(...AUTH);
  assert.equal(res.status, 204);
  const writes = db.queries.filter((q) => q.op('update') || q.op('delete')).map((q) => [q.table, q.op('update') ? 'update' : 'delete']);
  assert.deepEqual(writes, [['services', 'update'], ['provider_profiles', 'delete']]);
  const services = db.queries.find((q) => q.table === 'services');
  assert.deepEqual(services.op('update'), [{ is_active: false }]);
  assert.deepEqual(services.op('eq'), ['provider_id', ME]);
});

test('GET /providers/:id: public, calls public_provider, 404 when absent, 400 for a bad id', async () => {
  const id = randomUUID();
  const found = setup({ card: { provider_id: id, first_name: 'Anna', approx_lat: 59.435 } });
  const res = await request(found.app).get(`/providers/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.first_name, 'Anna');
  assert.deepEqual(found.anon.rpcs[0], { name: 'public_provider', args: { p_id: id } });

  assert.equal((await request(setup().app).get(`/providers/${id}`)).status, 404);
  assert.equal((await request(setup().app).get('/providers/not-a-uuid')).status, 400);
});
