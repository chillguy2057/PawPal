import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book, errorOf, inDays } from './fixtures.js';

let db;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
});

// A caretaker with a provider profile and no services yet.
async function addBareProvider(role = 'caretaker', { profile = true } = {}) {
  const id = await addUser(db, { role });
  if (profile) await db.query(`insert into provider_profiles (user_id, latitude, longitude) values ($1, 59.4, 24.7)`, [id]);
  return id;
}

const create = async (provider, over = {}) => {
  const a = { type: 'dog_walking', desc: 'Walks', price: 15, minutes: 60, max: 2, cats: ['dog'], ...over };
  return (
    await db.query(`select create_service($1, $2, $3, $4, $5, $6, $7::text[]) as r`, [
      provider, a.type, a.desc, a.price, a.minutes, a.max, a.cats,
    ])
  ).rows[0].r;
};
const update = async (provider, id, fields, cats = null) =>
  (await db.query(`select update_service($1, $2, $3::jsonb, $4::text[]) as r`, [provider, id, JSON.stringify(fields), cats])).rows[0].r;
const serviceCount = async (provider) =>
  Number((await db.query(`select count(*) as n from services where provider_id = $1`, [provider])).rows[0].n);

test('create_service saves the service and its categories together', async () => {
  const p = await addBareProvider();
  const s = await create(p, { cats: ['dog', 'cat', 'dog'], desc: 'Long walks', price: 12.5, minutes: 45, max: 3 });
  assert.equal(s.provider_id, p);
  assert.equal(s.service_type, 'dog_walking');
  assert.equal(s.description, 'Long walks');
  assert.equal(s.price, 12.5);
  assert.equal(s.duration_minutes, 45);
  assert.equal(s.max_animals, 3);
  assert.equal(s.is_active, true);
  assert.deepEqual(s.animal_categories, ['cat', 'dog'], 'sorted, duplicates collapsed');
  const rows = await db.query(`select count(*) as n from service_animal_categories where service_id = $1`, [s.id]);
  assert.equal(Number(rows.rows[0].n), 2);
});

test('create_service rejects what cannot work, with stable codes, and saves nothing', async () => {
  const owner = await addBareProvider('owner', { profile: false });
  const noProfile = await addBareProvider('caretaker', { profile: false });
  const ok = await addBareProvider();

  assert.equal(await errorOf(() => create(owner)), 'caretaker_role_required');
  assert.equal(await errorOf(() => create(noProfile)), 'provider_profile_required');
  assert.equal(await errorOf(() => create(ok, { cats: [] })), 'no_animal_categories');
  assert.equal(await errorOf(() => create(ok, { cats: null })), 'no_animal_categories');
  assert.equal(await errorOf(() => create(ok, { cats: ['dog', 'dragon'] })), 'unknown_animal_category');
  assert.match(await errorOf(() => create(ok, { price: -1 })), /services_price_nonneg/);
  assert.match(await errorOf(() => create(ok, { type: 'teleporting' })), /services_type_known/);
  assert.equal(await serviceCount(ok), 0);
  assert.equal(await serviceCount(owner), 0);
});

test('a provider can have at most 20 services', async () => {
  const p = await addBareProvider();
  for (let i = 0; i < 20; i++) await create(p);
  assert.equal(await errorOf(() => create(p)), 'too_many_services');
  assert.equal(await serviceCount(p), 20);
});

test('update_service changes only the fields that are given', async () => {
  const p = await addBareProvider();
  const s = await create(p, { desc: 'Original', price: 10, minutes: 30, max: 1, cats: ['dog'] });
  const pick = (r) => ({
    description: r.description, price: r.price, duration_minutes: r.duration_minutes,
    max_animals: r.max_animals, is_active: r.is_active, service_type: r.service_type,
    animal_categories: r.animal_categories,
  });
  let expected = {
    description: 'Original', price: 10, duration_minutes: 30, max_animals: 1,
    is_active: true, service_type: 'dog_walking', animal_categories: ['dog'],
  };

  // Each step changes one thing; everything else must stay exactly as it was.
  for (const change of [
    { price: 18.5 },
    { max_animals: 3 },
    { duration_minutes: 90 },
    { description: 'Updated' },
    { description: null },
    { is_active: false },
    { price: 7 }, // a deactivated service stays deactivated
    { is_active: true },
    { price: 0 },
  ]) {
    expected = { ...expected, ...change };
    assert.deepEqual(pick(await update(p, s.id, change)), expected, JSON.stringify(change));
  }
  assert.deepEqual(pick(await update(p, s.id, {})), expected, 'an empty patch changes nothing');
});

test('update_service replaces categories as a set', async () => {
  const p = await addBareProvider();
  const s = await create(p, { cats: ['dog', 'cat'] });
  assert.deepEqual((await update(p, s.id, {}, ['bird'])).animal_categories, ['bird']);
  assert.deepEqual((await update(p, s.id, { price: 99 }, ['reptile', 'cat'])).animal_categories, ['cat', 'reptile']);
});

test('update_service is atomic: an invalid category list changes nothing', async () => {
  const p = await addBareProvider();
  const s = await create(p, { price: 10, cats: ['dog'] });
  assert.equal(await errorOf(() => update(p, s.id, { price: 99 }, ['dog', 'dragon'])), 'unknown_animal_category');
  assert.equal(await errorOf(() => update(p, s.id, { price: 99 }, [])), 'no_animal_categories');
  assert.match(await errorOf(() => update(p, s.id, { price: -5 }, ['cat'])), /services_price_nonneg/);

  const row = (await db.query(`select service_json($1) as r`, [s.id])).rows[0].r;
  assert.equal(row.price, 10);
  assert.deepEqual(row.animal_categories, ['dog']);
});

test('update_service refuses other providers and unknown services', async () => {
  const a = await addBareProvider();
  const b = await addBareProvider();
  const s = await create(a);
  assert.equal(await errorOf(() => update(b, s.id, { price: 1 })), 'service_not_found');
  assert.equal(await errorOf(() => update(a, '00000000-0000-0000-0000-000000000000', { price: 1 })), 'service_not_found');
  assert.equal((await db.query(`select service_json($1) as r`, [s.id])).rows[0].r.price, 15);
});

test('service_type cannot be changed through update_service', async () => {
  const p = await addBareProvider();
  const s = await create(p);
  const after = await update(p, s.id, { service_type: 'pet_sitting' });
  assert.equal(after.service_type, 'dog_walking');
});

test('the functions are not callable by clients', async () => {
  const p = await addBareProvider();
  const s = await create(p);
  await as(db, 'authenticated', p, async () => {
    assert.match(await errorOf(() => db.query(`select create_service($1, 'dog_walking', null, 1, 30, 1, array['dog'])`, [p])), /permission denied/);
    assert.match(await errorOf(() => db.query(`select update_service($1, $2, '{}'::jsonb, null)`, [p, s.id])), /permission denied/);
    assert.match(await errorOf(() => db.query(`select service_json($1)`, [s.id])), /permission denied/);
  });
});

test('a deactivated service leaves search; reactivating brings it back', async () => {
  const p = await addProvider(db, { first: 'Toggle', lat: 20, lng: 20 });
  const found = async () =>
    (await db.query(`select search_providers(p_lat => 20, p_lng => 20, p_radius_km => 5) as r`)).rows[0].r.items
      .some((i) => i.provider_id === p.id);
  assert.equal(await found(), true);
  await update(p.id, p.serviceId, { is_active: false });
  assert.equal(await found(), false);
  await update(p.id, p.serviceId, { is_active: true });
  assert.equal(await found(), true);
});

test('deleting: a service with bookings is protected, one without goes with its categories', async () => {
  const p = await addProvider(db, { first: 'Del', categories: ['dog'] });
  const owner = await addUser(db);
  const pet = await addPet(db, owner);
  await book(db, owner, p.serviceId, inDays(2), [pet]);
  const free = await create(p.id, { cats: ['dog', 'cat'] });

  await as(db, 'authenticated', p.id, async () => {
    assert.match(await errorOf(() => db.query(`delete from services where id = $1`, [p.serviceId])), /foreign key|violates/);
    const gone = await db.query(`delete from services where id = $1 returning id`, [free.id]);
    assert.equal(gone.rows.length, 1);
  });
  const left = await db.query(`select count(*) as n from service_animal_categories where service_id = $1`, [free.id]);
  assert.equal(Number(left.rows[0].n), 0);
  assert.equal(Number((await db.query(`select count(*) as n from services where id = $1`, [p.serviceId])).rows[0].n), 1);
});
