import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations } from './harness.js';
import { addUser, addPet, addProvider, book, errorOf, inDays, inHours } from './fixtures.js';

let db, owner, prov, dog, dog2, cat;

before(async () => {
  db = await newDb();
  await applyMigrations(db);
  owner = await addUser(db);
  prov = await addProvider(db, { price: 20, duration: 90, maxAnimals: 2, categories: ['dog'] });
  dog = await addPet(db, owner, { name: 'Rex' });
  dog2 = await addPet(db, owner, { name: 'Bella' });
  cat = await addPet(db, owner, { name: 'Tom', category: 'cat' });
});

test('create_booking derives provider, end time and price from the service', async () => {
  const start = inDays(2);
  const { rows } = await book(db, owner, prov.serviceId, start, [dog, dog, dog2], '  Hi! Rex pulls a bit. ');
  const b = rows[0];
  assert.equal(b.provider_id, prov.id);
  assert.equal(b.status, 'pending');
  assert.equal(Number(b.agreed_price), 20);
  assert.equal(new Date(b.end_time) - new Date(b.start_time), 90 * 60e3);

  const pets = await db.query(`select pet_id from booking_pets where booking_id = $1`, [b.id]);
  assert.equal(pets.rows.length, 2, 'duplicate pet ids collapsed');

  const msg = await db.query(`select sender_id, recipient_id, content from messages where booking_id = $1`, [b.id]);
  assert.deepEqual(msg.rows[0], { sender_id: owner, recipient_id: prov.id, content: 'Hi! Rex pulls a bit.' });
});

test('create_booking rejects invalid requests with stable error codes', async () => {
  const stranger = await addUser(db);
  const strangerPet = await addPet(db, stranger);
  const inactive = await addProvider(db, { first: 'Inactive' });
  await db.query(`update services set is_active = false where id = $1`, [inactive.serviceId]);
  const noSlots = await addProvider(db, { first: 'NoSlots', availability: false });
  const self = await addProvider(db, { first: 'Self' });
  const selfPet = await addPet(db, self.id);

  const cases = [
    ['service_unavailable', () => book(db, owner, inactive.serviceId, inDays(2), [dog])],
    ['service_unavailable', () => book(db, owner, '00000000-0000-0000-0000-000000000000', inDays(2), [dog])],
    ['own_service', () => book(db, self.id, self.serviceId, inDays(2), [selfPet])],
    ['start_in_past', () => book(db, owner, prov.serviceId, inHours(-1), [dog])],
    ['no_pets', () => book(db, owner, prov.serviceId, inDays(3), [])],
    ['too_many_pets', () => book(db, owner, prov.serviceId, inDays(3), [dog, dog2, cat])],
    ['pet_not_found', () => book(db, owner, prov.serviceId, inDays(3), [strangerPet])],
    ['animal_not_accepted', () => book(db, owner, prov.serviceId, inDays(3), [cat])],
    ['outside_availability', () => book(db, owner, noSlots.serviceId, inDays(2), [dog])],
    ['outside_availability', () => book(db, owner, prov.serviceId, inDays(30), [dog])],
  ];
  for (const [code, run] of cases) {
    assert.equal(await errorOf(run), code);
  }
});

test('duplicate request → duplicate_request; re-request allowed after cancellation', async () => {
  const start = inDays(4);
  const { rows } = await book(db, owner, prov.serviceId, start, [dog]);
  assert.equal(await errorOf(() => book(db, owner, prov.serviceId, start, [dog])), 'duplicate_request');
  await db.query(`update bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = $2 where id = $1`, [rows[0].id, owner]);
  await book(db, owner, prov.serviceId, start, [dog]);
});

test('double booking: overlapping requests allowed, overlapping confirmations are not', async () => {
  const p = await addProvider(db, { first: 'Busy', duration: 60 });
  const a = await addUser(db);
  const b = await addUser(db);
  const petA = await addPet(db, a);
  const petB = await addPet(db, b);
  const start = new Date(inDays(5));
  const startB = new Date(start.getTime() + 30 * 60e3).toISOString();

  const r1 = (await book(db, a, p.serviceId, start.toISOString(), [petA])).rows[0];
  const r2 = (await book(db, b, p.serviceId, startB, [petB])).rows[0];

  await db.query(`update bookings set status = 'confirmed', confirmed_at = now() where id = $1`, [r1.id]);
  const err = await errorOf(() =>
    db.query(`update bookings set status = 'confirmed', confirmed_at = now() where id = $1`, [r2.id]));
  assert.match(err, /bookings_no_double_booking/);

  // New requests overlapping a confirmed booking are refused up front.
  const c = await addUser(db);
  const petC = await addPet(db, c);
  assert.equal(await errorOf(() => book(db, c, p.serviceId, startB, [petC])), 'provider_busy');
});

test('constraints: cancelled status requires cancelled_at; parties must differ', async () => {
  const { rows } = await book(db, owner, prov.serviceId, inDays(6), [dog]);
  assert.match(
    await errorOf(() => db.query(`update bookings set status = 'cancelled' where id = $1`, [rows[0].id])),
    /bookings_cancelled_has_timestamp/,
  );
  assert.match(
    await errorOf(() => db.query(`update bookings set owner_id = provider_id where id = $1`, [rows[0].id])),
    /bookings_parties_differ/,
  );
});

test('expire_stale_bookings expires only past pending requests and returns providers', async () => {
  const p = await addProvider(db, { first: 'Slow' });
  const o = await addUser(db);
  const pet = await addPet(db, o);
  const future = (await book(db, o, p.serviceId, inDays(2), [pet])).rows[0];
  const stale = (await book(db, o, p.serviceId, inDays(3), [pet])).rows[0];
  // Simulate time passing for one request.
  await db.query(`update bookings set start_time = now() - interval '1 hour', end_time = now() where id = $1`, [stale.id]);

  const { rows } = await db.query(`select expire_stale_bookings() as provider_id`);
  assert.ok(rows.some((r) => r.provider_id === p.id));

  const status = async (id) => (await db.query(`select status from bookings where id = $1`, [id])).rows[0].status;
  assert.equal(await status(stale.id), 'expired');
  assert.equal(await status(future.id), 'pending');
});
