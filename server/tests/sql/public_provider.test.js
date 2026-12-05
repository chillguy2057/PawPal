import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book, inDays } from './fixtures.js';

let db;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
});

const card = async (id) => (await db.query(`select public_provider($1) as r`, [id])).rows[0].r;

test('public_provider: public fields only, coordinates snapped, no private data', async () => {
  const p = await addProvider(db, {
    first: 'Anna', last: 'Tamm', lat: 59.43717, lng: 24.75361, label: 'Kesklinn', categories: ['dog', 'cat'],
  });
  await db.query(`update provider_profiles set bio = 'Loves long walks', service_radius_km = 8 where user_id = $1`, [p.id]);

  const r = await card(p.id);
  assert.equal(r.provider_id, p.id);
  assert.equal(r.first_name, 'Anna');
  assert.equal(r.last_initial, 'T');
  assert.equal(r.bio, 'Loves long walks');
  assert.equal(r.location_label, 'Kesklinn');
  assert.equal(Number(r.service_radius_km), 8);
  assert.ok(Math.abs(r.approx_lat - 59.435) < 1e-9, `approx_lat ${r.approx_lat}`);
  assert.ok(Math.abs(r.approx_lng - 24.755) < 1e-9, `approx_lng ${r.approx_lng}`);
  assert.equal(r.reliability_score, null);
  assert.equal(r.review_count, 0);
  assert.equal(r.rating_avg, null);

  const serialized = JSON.stringify(r);
  for (const secret of ['latitude', 'longitude', 'last_name', 'Tamm', '59.43717', '24.75361']) {
    assert.ok(!serialized.includes(secret), `leaked: ${secret}`);
  }
});

test('public_provider: lists only active services, with animal category names', async () => {
  const p = await addProvider(db, { first: 'Svc', categories: ['cat', 'dog'], price: 12 });
  const hidden = await db.query(
    `insert into services (provider_id, service_type, price, duration_minutes, is_active)
     values ($1, 'pet_sitting', 5, 60, false) returning id`,
    [p.id],
  );
  assert.ok(hidden.rows[0].id);
  await db.query(
    `insert into services (provider_id, service_type, price, duration_minutes) values ($1, 'home_visit', 30, 45)`,
    [p.id],
  );

  const r = await card(p.id);
  assert.deepEqual(r.services.map((s) => s.service_type), ['dog_walking', 'home_visit'], 'sorted by price, inactive hidden');
  assert.deepEqual(r.services[0].animal_categories, ['cat', 'dog']);
  assert.deepEqual(r.services[1].animal_categories, []);
});

test('public_provider: rating summary comes from reviews', async () => {
  const p = await addProvider(db, { first: 'Rated' });
  const o = await addUser(db);
  const pet = await addPet(db, o);
  for (const [day, rating] of [[2, 5], [3, 4]]) {
    const b = (await book(db, o, p.serviceId, inDays(day), [pet])).rows[0];
    await db.query(`update bookings set status = 'completed' where id = $1`, [b.id]);
    await db.query(`insert into reviews (booking_id, reviewer_id, rating) values ($1, $2, $3)`, [b.id, o, rating]);
  }
  const r = await card(p.id);
  assert.equal(r.review_count, 2);
  assert.equal(Number(r.rating_avg), 4.5);
});

test('public_provider: unknown id and users without a provider profile → null', async () => {
  assert.equal(await card('00000000-0000-0000-0000-000000000000'), null);
  assert.equal(await card(await addUser(db)), null);
});

test('public_provider: callable by anonymous visitors', async () => {
  const p = await addProvider(db, { first: 'Visible' });
  const r = await as(db, 'anon', null, () => card(p.id));
  assert.equal(r.first_name, 'Visible');
});

test('public_provider and search_providers report the same snapped position', async () => {
  const p = await addProvider(db, { first: 'Same', lat: 48.8566, lng: 2.3522 });
  const found = (
    await db.query(`select search_providers(p_lat => 48.85, p_lng => 2.35, p_radius_km => 5) as r`)
  ).rows[0].r.items.find((i) => i.provider_id === p.id);
  const r = await card(p.id);
  assert.ok(found, 'provider found by search');
  assert.equal(found.approx_lat, r.approx_lat);
  assert.equal(found.approx_lng, r.approx_lng);
});
