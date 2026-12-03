import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book, inDays } from './fixtures.js';

let db;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
});

const search = async (args) => {
  const keys = Object.keys(args);
  const sql = `select search_providers(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  return (await db.query(sql, Object.values(args))).rows[0].r;
};

test('provider_stats counts outcomes, late vs early provider cancellations, responses, reviews', async () => {
  const p = await addProvider(db, { first: 'Stats', lat: 10, lng: 10 });
  const o = await addUser(db);
  const pet = await addPet(db, o);
  const ids = [];
  for (let d = 2; d <= 8; d++) ids.push((await book(db, o, p.serviceId, inDays(d), [pet])).rows[0].id);
  const set = (id, sql, params = []) => db.query(`update bookings set ${sql} where id = $1`, [id, ...params]);

  // created_at is "now"; responses 30 and 90 minutes later -> avg 60.
  await set(ids[0], `status='completed', responded_at=created_at+interval '30 min', confirmed_at=now(), completed_at=now()`);
  await set(ids[1], `status='completed', responded_at=created_at+interval '90 min', confirmed_at=now(), completed_at=now()`);
  // provider cancels a confirmed booking 2 hours before start -> late
  await set(ids[2], `status='cancelled', confirmed_at=now(), cancelled_by=provider_id, cancelled_at=start_time-interval '2 hours'`);
  // provider cancels a confirmed booking 3 days before start -> early
  await set(ids[3], `status='cancelled', confirmed_at=now(), cancelled_by=provider_id, cancelled_at=start_time-interval '3 days'`);
  // provider cancels a pending request -> just declining, not counted
  await set(ids[4], `status='cancelled', cancelled_by=provider_id, cancelled_at=now()`);
  // owner cancels
  await set(ids[5], `status='cancelled', cancelled_by=owner_id, cancelled_at=now()`);
  await set(ids[6], `status='expired'`);
  await db.query(`insert into reviews (booking_id, reviewer_id, rating) values ($1, $2, 5), ($3, $2, 3)`, [ids[0], o, ids[1]]);

  const { rows } = await db.query(`select provider_stats($1) as s`, [p.id]);
  assert.deepEqual(rows[0].s, {
    completed: 2,
    provider_cancel_late: 1,
    provider_cancel_early: 1,
    owner_cancelled: 1,
    responded: 2,
    expired: 1,
    avg_response_minutes: 60,
    review_count: 2,
    rating_sum: 8,
  });

  const empty = await addProvider(db, { first: 'Fresh', lat: 10, lng: 10 });
  const e = (await db.query(`select provider_stats($1) as s`, [empty.id])).rows[0].s;
  assert.equal(e.completed, 0);
  assert.equal(e.avg_response_minutes, null);
});

test('search: radius, provider service radius, snapped coordinates, privacy', async () => {
  // Searcher in Tallinn centre.
  const here = { p_lat: 59.437, p_lng: 24.7536 };
  const near = await addProvider(db, { first: 'Near', lat: 59.4402, lng: 24.7611 }); // ~0.5 km
  const mid = await addProvider(db, { first: 'Mid', lat: 59.4711, lng: 24.8402 }); // ~6 km
  const far = await addProvider(db, { first: 'Far', lat: 58.378, lng: 26.729 }); // Tartu, ~160 km
  const picky = await addProvider(db, { first: 'Picky', lat: 59.4711, lng: 24.8402, radius: 2 }); // serves only 2 km

  const r = await search({ ...here, p_radius_km: 10 });
  const names = r.items.map((i) => i.first_name);
  assert.ok(names.includes('Near') && names.includes('Mid'));
  assert.ok(!names.includes('Far'), 'outside search radius');
  assert.ok(!names.includes('Picky'), 'outside provider service radius');

  const n = r.items.find((i) => i.provider_id === near.id);
  assert.equal(n.approx_lat * 200, Math.round(n.approx_lat * 200), 'lat snapped to 0.005 grid');
  assert.equal(n.approx_lng * 200, Math.round(n.approx_lng * 200), 'lng snapped to 0.005 grid');
  assert.equal(n.last_initial, 'I');
  assert.equal(n.services.length, 1);
  assert.deepEqual(n.services[0].animal_categories, ['dog'], 'accepted animals, for filtering in the UI');
  assert.equal(n.service_radius_km, null);
  assert.equal(r.items.find((i) => i.provider_id === mid.id).service_radius_km, null);
  assert.ok(!('latitude' in n) && !('last_name' in n));

  const small = await search({ ...here, p_radius_km: 2 });
  assert.deepEqual(small.items.map((i) => i.provider_id).filter((id) => [near.id, mid.id].includes(id)), [near.id]);

  // Anonymous callers may search.
  const anonRes = await as(db, 'anon', null, () => search({ ...here, p_radius_km: 10 }));
  assert.equal(anonRes.total, r.total);
  void far; void picky;
});

test('search: filters by category, service type, price, rating and availability window', async () => {
  const base = { p_lat: 40.0, p_lng: -3.7, p_radius_km: 20 };
  const dogs = await addProvider(db, { first: 'Dogs', lat: 40.01, lng: -3.7, price: 10, categories: ['dog'] });
  const cats = await addProvider(db, { first: 'Cats', lat: 40.02, lng: -3.7, price: 30, categories: ['cat'], serviceType: 'feeding_visit' });
  const noSlots = await addProvider(db, { first: 'Never', lat: 40.03, lng: -3.7, price: 10, availability: false });

  const ids = async (args) => (await search({ ...base, ...args })).items.map((i) => i.provider_id).sort();
  assert.deepEqual(await ids({ p_category: 'cat' }), [cats.id]);
  assert.deepEqual(await ids({ p_service_type: 'dog_walking' }), [dogs.id, noSlots.id].sort());
  assert.deepEqual(await ids({ p_max_price: 12 }), [dogs.id, noSlots.id].sort());
  assert.deepEqual(await ids({ p_min_price: 25 }), [cats.id]);

  // Availability window: slot exists for Dogs/Cats, not for Never; then Dogs gets busy.
  const from = inDays(3);
  const to = new Date(new Date(from).getTime() + 3600e3).toISOString();
  assert.deepEqual(await ids({ p_from: from, p_to: to }), [dogs.id, cats.id].sort());
  const o = await addUser(db);
  const pet = await addPet(db, o);
  const b = (await book(db, o, dogs.serviceId, from, [pet])).rows[0];
  await db.query(`update bookings set status = 'confirmed', confirmed_at = now() where id = $1`, [b.id]);
  assert.deepEqual(await ids({ p_from: from, p_to: to }), [cats.id]);

  // Rating filter uses the raw average and excludes unrated providers.
  await db.query(`update bookings set status = 'completed' where id = $1`, [b.id]);
  await db.query(`insert into reviews (booking_id, reviewer_id, rating) values ($1, $2, 4)`, [b.id, o]);
  assert.deepEqual(await ids({ p_min_rating: 4 }), [dogs.id]);
  assert.deepEqual(await ids({ p_min_rating: 4.5 }), []);
});

test('search: sorting, Bayesian rating, neutral score for new providers, pagination', async () => {
  const base = { p_lat: 35.0, p_lng: 139.0, p_radius_km: 30 };
  const close = await addProvider(db, { first: 'Close', lat: 35.0, lng: 139.01, price: 50 });
  const trusted = await addProvider(db, { first: 'Trusted', lat: 35.1, lng: 139.0, price: 20, reliability: 95 });
  const cheap = await addProvider(db, { first: 'Cheap', lat: 35.15, lng: 139.0, price: 5, reliability: 40 });

  const order = async (sort, extra = {}) =>
    (await search({ ...base, p_sort: sort, ...extra })).items.map((i) => i.first_name);

  assert.deepEqual(await order('distance'), ['Close', 'Trusted', 'Cheap']);
  assert.deepEqual(await order('price'), ['Cheap', 'Trusted', 'Close']);
  assert.deepEqual(await order('reliability'), ['Trusted', 'Cheap', 'Close'], 'unknown reliability sorts last');

  // One 5-star review must not beat ten 4.8-ish reviews.
  const o = await addUser(db);
  const pet = await addPet(db, o);
  const review = async (provider, rating, day) => {
    const b = (await book(db, o, provider.serviceId, inDays(day), [pet])).rows[0];
    await db.query(`update bookings set status = 'completed' where id = $1`, [b.id]);
    await db.query(`insert into reviews (booking_id, reviewer_id, rating) values ($1, $2, $3)`, [b.id, o, rating]);
  };
  await review(close, 5, 1.5);
  for (let i = 0; i < 10; i++) await review(trusted, i < 8 ? 5 : 4, 2 + i * 0.3);
  assert.deepEqual((await order('rating')).slice(0, 2), ['Trusted', 'Close']);

  const page1 = await search({ ...base, p_sort: 'distance', p_limit: 2 });
  const page2 = await search({ ...base, p_sort: 'distance', p_limit: 2, p_offset: 2 });
  assert.equal(page1.total, 3);
  assert.deepEqual([...page1.items, ...page2.items].map((i) => i.first_name), ['Close', 'Trusted', 'Cheap']);

  const relevance = await search(base);
  for (const item of relevance.items) assert.ok(item.relevance >= 0 && item.relevance <= 100);
  void cheap;
});
