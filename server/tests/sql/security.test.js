import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, migrationFiles, as } from './harness.js';
import { addUser, addPet, addProvider, book, errorOf, inDays } from './fixtures.js';

let db, owner, other, prov, pet, bookingId;

before(async () => {
  db = await newDb();
  await applyMigrations(db);
  owner = await addUser(db, { role: 'owner' });
  other = await addUser(db, { role: 'owner' });
  prov = await addProvider(db);
  pet = await addPet(db, owner);
  const { rows } = await book(db, owner, prov.serviceId, inDays(2), [pet]);
  bookingId = rows[0].id;
});

test('migrations apply from scratch in filename order, with unique versions', () => {
  const versions = migrationFiles().map((f) => f.split('_')[0]);
  assert.equal(new Set(versions).size, versions.length, 'duplicate migration versions');
  assert.ok(versions.every((v) => /^\d{14}$/.test(v)), 'versions must be 14 digits');
});

test('signup trigger: valid role kept, invalid role falls back to owner', async () => {
  const good = await addUser(db, { role: 'both', first: '  Anna ' });
  const bad = await addUser(db, { role: 'admin' });
  const { rows } = await db.query(`select id, role, first_name from profiles where id in ($1, $2)`, [good, bad]);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(byId[good].role, 'both');
  assert.equal(byId[good].first_name, 'Anna');
  assert.equal(byId[bad].role, 'owner');
});

test('bookings: clients cannot insert, update or delete', async () => {
  await as(db, 'authenticated', owner, async () => {
    const ins = await errorOf(() =>
      db.query(
        `insert into bookings (owner_id, provider_id, service_id, start_time, end_time, status, agreed_price)
         values ($1, $2, $3, now() + interval '1 day', now() + interval '2 days', 'completed', 0.01)`,
        [owner, prov.id, prov.serviceId],
      ),
    );
    assert.match(ins, /permission denied/);
    const upd = await errorOf(() => db.query(`update bookings set status = 'completed' where id = $1`, [bookingId]));
    assert.match(upd, /permission denied/);
    const del = await errorOf(() => db.query(`delete from bookings where id = $1`, [bookingId]));
    assert.match(del, /permission denied/);
  });
});

test('bookings: only the two parties can read them', async () => {
  const seen = async (uid) => as(db, 'authenticated', uid, async () => (await db.query(`select id from bookings`)).rows.length);
  assert.equal(await seen(owner), 1);
  assert.equal(await seen(prov.id), 1);
  assert.equal(await seen(other), 0);
  await as(db, 'anon', null, async () => assert.equal((await db.query(`select id from bookings`)).rows.length, 0));
});

test('booking_pets: clients cannot attach pets', async () => {
  await as(db, 'authenticated', owner, async () => {
    const err = await errorOf(() => db.query(`insert into booking_pets values ($1, $2)`, [bookingId, pet]));
    assert.match(err, /permission denied/);
  });
});

test('provider_profiles: exact coordinates and reliability_score are protected', async () => {
  await as(db, 'authenticated', prov.id, async () => {
    assert.match(await errorOf(() => db.query(`select latitude from provider_profiles`)), /permission denied/);
    assert.match(await errorOf(() => db.query(`select * from provider_profiles`)), /permission denied/);
    assert.match(
      await errorOf(() => db.query(`update provider_profiles set reliability_score = 100 where user_id = $1`, [prov.id])),
      /permission denied/,
    );
    await db.query(`update provider_profiles set bio = 'Loves dogs' where user_id = $1`, [prov.id]);
    const { rows } = await db.query(`select bio, reliability_score from provider_profiles where user_id = $1`, [prov.id]);
    assert.deepEqual(rows[0], { bio: 'Loves dogs', reliability_score: null });
  });
  await as(db, 'anon', null, async () => {
    assert.match(await errorOf(() => db.query(`select longitude from provider_profiles`)), /permission denied/);
    const { rows } = await db.query(`select user_id, location_label from provider_profiles`);
    assert.equal(rows.length, 1);
  });
});

test('provider_profiles: only caretakers can create one, and only for themselves', async () => {
  const ownerOnly = await addUser(db, { role: 'owner' });
  await as(db, 'authenticated', ownerOnly, async () => {
    const err = await errorOf(() =>
      db.query(`insert into provider_profiles (user_id, latitude, longitude) values ($1, 59, 24)`, [ownerOnly]),
    );
    assert.match(err, /row-level security/);
  });
  await as(db, 'authenticated', other, async () => {
    const err = await errorOf(() =>
      db.query(`insert into provider_profiles (user_id, latitude, longitude) values ($1, 59, 24)`, [prov.id]),
    );
    assert.match(err, /row-level security|duplicate key/);
  });
});

test('services: inactive hidden from the public, visible to provider and past customers', async () => {
  const p2 = await addProvider(db, { first: 'Hidden' });
  const pastCustomer = await addUser(db);
  const customerPet = await addPet(db, pastCustomer);
  await book(db, pastCustomer, p2.serviceId, inDays(2), [customerPet]);
  await db.query(`update services set is_active = false where id = $1`, [p2.serviceId]);
  const count = (uid, role = 'authenticated') =>
    as(db, role, uid, async () =>
      (await db.query(`select id from services where id = $1`, [p2.serviceId])).rows.length);
  assert.equal(await count(other), 0);
  assert.equal(await count(null, 'anon'), 0);
  assert.equal(await count(p2.id), 1);
  assert.equal(await count(pastCustomer), 1);
});

test('services: non-caretaker cannot create a service', async () => {
  await as(db, 'authenticated', other, async () => {
    const err = await errorOf(() =>
      db.query(`insert into services (provider_id, service_type, price, duration_minutes) values ($1, 'dog_walking', 10, 30)`, [other]),
    );
    assert.match(err, /row-level security/);
  });
});

test('services/availability: constraints reject nonsense', async () => {
  assert.match(
    await errorOf(() => db.query(`insert into services (provider_id, service_type, price, duration_minutes) values ($1, 'dog_walking', -5, 30)`, [prov.id])),
    /services_price_nonneg/,
  );
  assert.match(
    await errorOf(() => db.query(`insert into services (provider_id, service_type, price, duration_minutes) values ($1, 'teleporting', 5, 30)`, [prov.id])),
    /services_type_known/,
  );
  assert.match(
    await errorOf(() => db.query(`insert into availability (provider_id, start_time, end_time) values ($1, $2, $3)`, [prov.id, inDays(2), inDays(3)])),
    /availability_no_overlap/,
  );
});

test('reviews: clients cannot write them any more (create_review does), everyone can read', async () => {
  await db.query(`update bookings set status = 'completed', completed_at = now() where id = $1`, [bookingId]);
  await as(db, 'authenticated', owner, async () => {
    assert.match(
      await errorOf(() => db.query(`insert into reviews (booking_id, reviewer_id, rating, comment) values ($1, $2, 5, 'ok')`, [bookingId, owner])),
      /permission denied/,
    );
    assert.match(await errorOf(() => db.query(`update reviews set rating = 1`)), /permission denied/);
    assert.match(await errorOf(() => db.query(`delete from reviews`)), /permission denied/);
  });
  // The backend path: provider_id comes from the booking, never from the client.
  const { rows } = await db.query(`select create_review($1, $2, 5, 'ok') as r`, [owner, bookingId]);
  assert.equal(rows[0].r.provider_id, prov.id);
  await as(db, 'anon', null, async () =>
    assert.equal((await db.query(`select id from reviews`)).rows.length, 1, 'reviews are public'));
});

test('messages: clients only read and mark as read; sending goes through send_message', async () => {
  await as(db, 'authenticated', owner, async () => {
    assert.match(
      await errorOf(() => db.query(`insert into messages (booking_id, sender_id, recipient_id, content) values ($1, $2, $3, 'hi')`, [bookingId, owner, prov.id])),
      /permission denied/,
    );
    assert.match(await errorOf(() => db.query(`select send_message($1, $2, 'hi')`, [owner, bookingId])), /permission denied/);
  });
  const sent = (await db.query(`select send_message($1, $2, 'hi') as m`, [owner, bookingId])).rows[0].m;
  assert.equal(sent.recipient_id, prov.id, 'recipient is the other party');

  await as(db, 'authenticated', prov.id, async () => {
    await db.query(`update messages set read_at = now() where id = $1`, [sent.id]);
    assert.match(await errorOf(() => db.query(`update messages set content = 'edited' where id = $1`, [sent.id])), /permission denied/);
    assert.match(await errorOf(() => db.query(`delete from messages where id = $1`, [sent.id])), /permission denied/);
  });
  await as(db, 'authenticated', owner, async () => {
    const n = await db.query(`update messages set read_at = now() where id = $1 returning id`, [sent.id]);
    assert.equal(n.rows.length, 0, 'sender cannot mark own message read');
  });
  await as(db, 'authenticated', other, async () =>
    assert.equal((await db.query(`select id from messages`)).rows.length, 0, 'strangers see nothing'));
});

test('create_booking / expire_stale_bookings are not callable by clients', async () => {
  await as(db, 'authenticated', owner, async () => {
    assert.match(
      await errorOf(() => db.query(`select create_booking($1, $2, now() + interval '3 days', array[$3]::uuid[], null)`, [owner, prov.serviceId, pet])),
      /permission denied/,
    );
    assert.match(await errorOf(() => db.query(`select expire_stale_bookings()`)), /permission denied/);
    assert.match(await errorOf(() => db.query(`select provider_stats($1)`, [prov.id])), /permission denied/);
  });
});
