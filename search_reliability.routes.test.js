import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createSearchService } from '../src/modules/search/search.service.js';
import { createReliabilityService } from '../src/modules/reliability/reliability.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

function searchApp(onRpc = () => ({ data: { total: 0, items: [] }, error: null })) {
  const anon = fakeClient({ onRpc });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ anon }),
    services: { search: createSearchService({ anon }), reliability: {}, bookings: {} },
  });
  return { app, anon };
}

test('GET /providers: public, maps query to search_providers with defaults', async () => {
  const { app, anon } = searchApp(() => ({ data: { total: 1, items: [{ provider_id: 'x' }] }, error: null }));
  const res = await request(app).get('/providers?lat=59.437&lng=24.753&category=dog');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { total: 1, limit: 20, offset: 0, items: [{ provider_id: 'x' }] });
  assert.deepEqual(anon.rpcs[0], {
    name: 'search_providers',
    args: {
      p_lat: 59.437, p_lng: 24.753, p_radius_km: 10, p_category: 'dog', p_service_type: null,
      p_min_price: null, p_max_price: null, p_min_rating: null, p_from: null, p_to: null,
      p_sort: 'relevance', p_limit: 20, p_offset: 0,
    },
  });
});

test('GET /providers: rejects invalid queries before touching the database', async () => {
  const { app, anon } = searchApp();
  const from = '2026-12-20T09:00:00Z';
  for (const qs of [
    '',
    'lat=91&lng=0',
    'lat=59&lng=24&radius_km=500',
    'lat=59&lng=24&category=dragon',
    'lat=59&lng=24&sort=random',
    'lat=59&lng=24&min_price=50&max_price=10',
    `lat=59&lng=24&available_from=${from}`,
    `lat=59&lng=24&available_from=${from}&available_to=2026-12-20T08:00:00Z`,
    'lat=59&lng=24&limit=500',
  ]) {
    const res = await request(app).get(`/providers?${qs}`);
    assert.equal(res.status, 400, qs);
  }
  assert.equal(anon.rpcs.length, 0);
});

test('GET /providers: availability window is passed through', async () => {
  const { app, anon } = searchApp();
  const from = '2026-12-20T09:00:00Z';
  const to = '2026-12-20T10:00:00Z';
  await request(app).get(`/providers?lat=59&lng=24&available_from=${from}&available_to=${to}&sort=price`);
  assert.equal(anon.rpcs[0].args.p_from, from);
  assert.equal(anon.rpcs[0].args.p_to, to);
  assert.equal(anon.rpcs[0].args.p_sort, 'price');
});

function reliabilityApp({ profile = { user_id: 'p' }, stats } = {}) {
  const admin = fakeClient({
    onQuery: (chain) => (chain.op('update') ? { data: null, error: null } : { data: profile, error: null }),
    onRpc: () => ({ data: stats, error: null }),
  });
  const reliability = createReliabilityService({ admin, log: { error() {} } });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ admin }),
    services: { reliability, search: {}, bookings: {} },
  });
  return { app, admin, reliability };
}

const goodStats = {
  completed: 10, provider_cancel_late: 0, provider_cancel_early: 0, owner_cancelled: 1,
  responded: 10, expired: 0, avg_response_minutes: 20, review_count: 8, rating_sum: 39,
};

test('GET /providers/:id/reliability: public score with readable stats', async () => {
  const id = randomUUID();
  const { app, admin } = reliabilityApp({ stats: goodStats });
  const res = await request(app).get(`/providers/${id}/reliability`);
  assert.equal(res.status, 200);
  assert.equal(res.body.provider_id, id);
  assert.equal(res.body.label, 'high');
  assert.equal(res.body.summary.completion_rate, 100);
  assert.equal(res.body.summary.rating_avg, 4.88);
  assert.deepEqual(admin.rpcs[0], { name: 'provider_stats', args: { p_provider: id } });
});

test('GET /providers/:id/reliability: unknown provider → 404, bad id → 400', async () => {
  const { app } = reliabilityApp({ profile: null });
  assert.equal((await request(app).get(`/providers/${randomUUID()}/reliability`)).status, 404);
  assert.equal((await request(app).get('/providers/abc/reliability')).status, 400);
});

test('refresh stores the computed score; refreshSafe swallows failures', async () => {
  const { admin, reliability } = reliabilityApp({ stats: goodStats });
  const score = await reliability.refresh('p1');
  const update = admin.queries.find((q) => q.op('update'));
  assert.deepEqual(update.op('update'), [{ reliability_score: score }]);
  assert.deepEqual(update.op('eq'), ['user_id', 'p1']);

  const broken = createReliabilityService({
    admin: fakeClient({ onRpc: () => ({ data: null, error: { code: 'XX000' } }) }),
    log: { error() {} },
  });
  await broken.refreshSafe('p1'); // must not throw
});
