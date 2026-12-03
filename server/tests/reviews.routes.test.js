import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createReviewService } from '../src/modules/reviews/review.service.js';
import { createBookingService } from '../src/modules/bookings/booking.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const BOOKING = randomUUID();
const PROV = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const created = { id: randomUUID(), booking_id: BOOKING, provider_id: PROV, rating: 5, comment: 'Great', created_at: 'x' };
const listing = { provider_id: PROV, total: 1, rating_avg: 5, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 }, limit: 10, offset: 0, items: [] };

function setup({ rpc = () => ({ data: created, error: null }), anonRpc = () => ({ data: listing, error: null }) } = {}) {
  const changed = [];
  const admin = fakeClient({ onRpc: rpc });
  const anon = fakeClient({ onRpc: anonRpc });
  const db = fakeClient();
  const onProviderChanged = async (id) => changed.push(id);
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, admin, anon }),
    services: {
      reviews: createReviewService({ admin, anon, onProviderChanged }),
      // The real bookings service, to prove /review is not mistaken for an action.
      bookings: createBookingService({ admin }),
    },
  });
  return { app, admin, anon, changed };
}

test('POST /bookings/:id/review requires authentication', async () => {
  const { app, admin } = setup();
  const res = await request(app).post(`/bookings/${BOOKING}/review`).send({ rating: 5 });
  assert.equal(res.status, 401);
  assert.equal(admin.rpcs.length, 0);
});

test('POST /bookings/:id/review: reviewer from the token, trimmed comment, reliability refreshed', async () => {
  const { app, admin, changed } = setup();
  const res = await request(app)
    .post(`/bookings/${BOOKING}/review`)
    .set(...AUTH)
    .send({ rating: 5, comment: '  Great  ', reviewer_id: randomUUID(), provider_id: randomUUID() });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, created);
  assert.deepEqual(admin.rpcs, [
    { name: 'create_review', args: { p_reviewer: ME, p_booking: BOOKING, p_rating: 5, p_comment: 'Great' } },
  ]);
  assert.deepEqual(changed, [PROV], 'the reviewed provider gets a fresh reliability score');
});

test('POST /bookings/:id/review: comment is optional, blank becomes null', async () => {
  const { app, admin } = setup();
  for (const body of [{ rating: 3 }, { rating: 3, comment: '   ' }, { rating: 3, comment: null }]) {
    assert.equal((await request(app).post(`/bookings/${BOOKING}/review`).set(...AUTH).send(body)).status, 201);
  }
  assert.deepEqual(admin.rpcs.map((r) => r.args.p_comment), [null, null, null]);
});

test('POST /bookings/:id/review: validation', async () => {
  const { app, admin } = setup();
  const bad = [{}, { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }, { rating: null }, { rating: 5, comment: 'x'.repeat(1001) }, { rating: 5, comment: 12 }];
  for (const b of bad) {
    const res = await request(app).post(`/bookings/${BOOKING}/review`).set(...AUTH).send(b);
    assert.equal(res.status, 400, JSON.stringify(b).slice(0, 60));
  }
  assert.equal((await request(app).post('/bookings/not-a-uuid/review').set(...AUTH).send({ rating: 5 })).status, 400);
  assert.equal(admin.rpcs.length, 0);
});

test('database rule codes become API errors and the score is not refreshed', async () => {
  for (const [code, status] of [
    ['booking_not_found', 404],
    ['booking_not_completed', 409],
    ['already_reviewed', 409],
    ['invalid_rating', 400],
    ['comment_too_long', 400],
  ]) {
    const { app, changed } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: code } }) });
    const res = await request(app).post(`/bookings/${BOOKING}/review`).set(...AUTH).send({ rating: 5 });
    assert.equal(res.status, status, code);
    assert.equal(res.body.error.code, code);
    assert.deepEqual(changed, []);
  }
  const { app } = setup({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'boom secret' } }) });
  const res = await request(app).post(`/bookings/${BOOKING}/review`).set(...AUTH).send({ rating: 5 });
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(res.body).includes('secret'));
});

test('unknown booking actions are still rejected next to /review', async () => {
  const { app } = setup();
  const res = await request(app).post(`/bookings/${BOOKING}/explode`).set(...AUTH).send({});
  assert.equal(res.status, 400, 'unknown actions are still rejected by the bookings router');
});

test('GET /providers/:id/reviews: public, via the anon client, with pagination', async () => {
  const { app, anon, admin } = setup();
  const res = await request(app).get(`/providers/${PROV}/reviews`).query({ limit: 5, offset: 10 });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, listing);
  assert.deepEqual(anon.rpcs, [{ name: 'provider_reviews', args: { p_provider: PROV, p_limit: 5, p_offset: 10 } }]);
  assert.equal(admin.rpcs.length, 0);

  await request(app).get(`/providers/${PROV}/reviews`);
  assert.deepEqual(anon.rpcs[1].args, { p_provider: PROV, p_limit: 10, p_offset: 0 });
});

test('GET /providers/:id/reviews: validation and unknown provider', async () => {
  const { app } = setup();
  for (const q of [{ limit: 0 }, { limit: 51 }, { limit: 'a' }, { offset: -1 }, { offset: 1.5 }]) {
    assert.equal((await request(app).get(`/providers/${PROV}/reviews`).query(q)).status, 400, JSON.stringify(q));
  }
  assert.equal((await request(app).get('/providers/nope/reviews')).status, 400);

  const missing = setup({ anonRpc: () => ({ data: null, error: null }) });
  const res = await request(missing.app).get(`/providers/${PROV}/reviews`);
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'not_found');
});
