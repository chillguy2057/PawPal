import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book as bookRaw, errorOf, inDays, inHours } from './fixtures.js';

let db;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
});

// The booking row (fixtures return the whole query result).
const book = async (...args) => (await bookRaw(...args)).rows[0];

async function bare(role = 'caretaker', { profile = true } = {}) {
  const id = await addUser(db, { role });
  if (profile) await db.query(`insert into provider_profiles (user_id, latitude, longitude) values ($1, 59.4, 24.7)`, [id]);
  return id;
}
const create = async (p, s, e) => (await db.query(`select create_availability($1, $2, $3) as r`, [p, s, e])).rows[0].r;
const update = async (p, id, s, e) =>
  (await db.query(`select update_availability($1, $2, $3, $4) as r`, [p, id, s ?? null, e ?? null])).rows[0].r;
const remove = (p, id) => db.query(`select delete_availability($1, $2)`, [p, id]);
const count = async (p) =>
  Number((await db.query(`select count(*) as n from availability where provider_id = $1`, [p])).rows[0].n);
const free = async (p, from, to) =>
  (await db.query(`select provider_free_windows($1, $2, $3) as r`, [p, from, to])).rows[0].r;
const at = (days, hour) => {
  const d = new Date(Date.now() + days * 86400e3);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

test('create_availability saves a slot owned by the caller', async () => {
  const p = await bare();
  const s = await create(p, at(3, 8), at(3, 18));
  assert.equal(s.provider_id, p);
  assert.equal(new Date(s.start_time).toISOString(), at(3, 8));
  assert.equal(new Date(s.end_time).toISOString(), at(3, 18));
  assert.equal(await count(p), 1);
});

test('create_availability rejects what cannot work, with stable codes, and saves nothing', async () => {
  const owner = await bare('owner', { profile: false });
  const noProfile = await bare('caretaker', { profile: false });
  const p = await bare();
  const cases = [
    ['caretaker_role_required', owner, at(3, 8), at(3, 18)],
    ['provider_profile_required', noProfile, at(3, 8), at(3, 18)],
    ['invalid_range', p, at(3, 18), at(3, 8)],
    ['invalid_range', p, at(3, 8), at(3, 8)],
    ['invalid_range', p, null, at(3, 8)],
    ['start_in_past', p, inHours(-2), inHours(5)],
    ['slot_too_short', p, at(3, 8), new Date(Date.parse(at(3, 8)) + 29 * 60e3).toISOString()],
    ['slot_too_long', p, at(3, 8), at(34, 8)],
    ['too_far_ahead', p, at(400, 8), at(401, 8)],
  ];
  for (const [code, who, s, e] of cases) {
    assert.equal(await errorOf(() => create(who, s, e)), code, code);
  }
  assert.equal(await count(p), 0);
  // Exactly 30 minutes and exactly 30 days are fine.
  await create(p, at(3, 8), new Date(Date.parse(at(3, 8)) + 30 * 60e3).toISOString());
  await create(p, at(10, 8), at(40, 8));
  assert.equal(await count(p), 2);
});

test('slots of one provider cannot overlap, touching is fine, other providers are independent', async () => {
  const p = await bare();
  const q = await bare();
  await create(p, at(3, 8), at(3, 12));
  assert.equal(await errorOf(() => create(p, at(3, 11), at(3, 14))), 'slot_overlaps');
  assert.equal(await errorOf(() => create(p, at(3, 7), at(3, 9))), 'slot_overlaps');
  assert.equal(await errorOf(() => create(p, at(3, 9), at(3, 10))), 'slot_overlaps');
  await create(p, at(3, 12), at(3, 15)); // touches
  await create(q, at(3, 8), at(3, 12)); // someone else
  assert.equal(await count(p), 2);
});

test('at most 100 upcoming slots per provider', async () => {
  const p = await bare();
  await db.query(
    `insert into availability (provider_id, start_time, end_time)
     select $1, now() + (g || ' days')::interval, now() + (g || ' days')::interval + interval '2 hours'
     from generate_series(1, 100) g`,
    [p],
  );
  assert.equal(await errorOf(() => create(p, at(200, 8), at(200, 10))), 'too_many_slots');
  await db.query(`delete from availability where provider_id = $1 and start_time < now() + interval '2 days'`, [p]);
  await create(p, at(200, 8), at(200, 10));
});

test('update_availability changes only the given side, checks the result, and is owner-only', async () => {
  const p = await bare();
  const other = await bare();
  const s = await create(p, at(5, 8), at(5, 12));

  const longer = await update(p, s.id, null, at(5, 16));
  assert.equal(new Date(longer.start_time).toISOString(), at(5, 8), 'start kept');
  assert.equal(new Date(longer.end_time).toISOString(), at(5, 16));
  const earlier = await update(p, s.id, at(5, 6), null);
  assert.equal(new Date(earlier.start_time).toISOString(), at(5, 6));
  assert.equal(new Date(earlier.end_time).toISOString(), at(5, 16), 'end kept');

  assert.equal(await errorOf(() => update(other, s.id, null, at(5, 20))), 'availability_not_found');
  assert.equal(await errorOf(() => update(p, s.id, at(5, 17), null)), 'invalid_range');
  assert.equal(await errorOf(() => update(p, s.id, inHours(-3), null)), 'start_in_past');
  assert.equal(await errorOf(() => update(p, s.id, at(5, 6), at(5, 6))), 'invalid_range');
  assert.equal(await errorOf(() => update(p, s.id, at(5, 15), at(5, 15))), 'invalid_range');
  assert.equal(await errorOf(() => update(p, s.id, null, at(40, 8))), 'slot_too_long');
  assert.equal(await errorOf(() => update(p, '00000000-0000-0000-0000-000000000000', null, at(5, 20))), 'availability_not_found');

  const next = await create(p, at(6, 8), at(6, 12));
  assert.equal(await errorOf(() => update(p, next.id, at(5, 15), null)), 'slot_overlaps');
  const row = (await db.query(`select start_time, end_time from availability where id = $1`, [next.id])).rows[0];
  assert.equal(new Date(row.start_time).toISOString(), at(6, 8), 'failed update changed nothing');
});

test('a slot that already started keeps its start; an ended slot cannot change', async () => {
  const p = await bare();
  const running = (await db.query(
    `insert into availability (provider_id, start_time, end_time) values ($1, now() - interval '1 hour', now() + interval '5 hours') returning id, start_time`,
    [p],
  )).rows[0];
  const ended = (await db.query(
    `insert into availability (provider_id, start_time, end_time) values ($1, now() - interval '9 hours', now() - interval '5 hours') returning id`,
    [p],
  )).rows[0];

  const extended = await update(p, running.id, null, inHours(8));
  assert.equal(new Date(extended.start_time).getTime(), new Date(running.start_time).getTime());
  assert.equal(await errorOf(() => update(p, running.id, inHours(-2), null)), 'start_in_past');
  assert.equal(await errorOf(() => update(p, ended.id, null, inHours(2))), 'slot_in_past');
});

test('delete_availability: owner only, and not under active bookings', async () => {
  const prov = await addProvider(db, { availability: false });
  const owner = await addUser(db);
  const dog = await addPet(db, owner);
  const slot = await create(prov.id, at(8, 6), at(8, 20));
  const stranger = await bare();

  assert.equal(await errorOf(() => remove(stranger, slot.id)), 'availability_not_found');
  assert.equal(await count(prov.id), 1);

  const booking = await book(db, owner, prov.serviceId, at(8, 10), [dog]);
  assert.equal(await errorOf(() => remove(prov.id, slot.id)), 'slot_has_bookings', 'pending booking inside');
  assert.equal(await count(prov.id), 1, 'rolled back');

  await db.query(`update bookings set status = 'confirmed' where id = $1`, [booking.id]);
  assert.equal(await errorOf(() => remove(prov.id, slot.id)), 'slot_has_bookings', 'confirmed booking inside');

  await db.query(`update bookings set status = 'cancelled', cancelled_at = now() where id = $1`, [booking.id]);
  await remove(prov.id, slot.id);
  assert.equal(await count(prov.id), 0);
});

test('update_availability cannot shrink a slot away from an active booking, but can shrink around it', async () => {
  const prov = await addProvider(db, { availability: false });
  const owner = await addUser(db);
  const dog = await addPet(db, owner);
  const slot = await create(prov.id, at(9, 6), at(9, 20));
  await book(db, owner, prov.serviceId, at(9, 10), [dog]); // 10:00-11:00

  assert.equal(await errorOf(() => update(prov.id, slot.id, at(9, 12), null)), 'slot_has_bookings');
  assert.equal(await errorOf(() => update(prov.id, slot.id, null, at(9, 10))), 'slot_has_bookings');
  const row = (await db.query(`select start_time, end_time from availability where id = $1`, [slot.id])).rows[0];
  assert.equal(new Date(row.start_time).toISOString(), at(9, 6), 'rolled back');
  assert.equal(new Date(row.end_time).toISOString(), at(9, 20));

  const ok = await update(prov.id, slot.id, at(9, 9), at(9, 12));
  assert.equal(new Date(ok.start_time).toISOString(), at(9, 9));
});

test('clients cannot write availability directly any more, but still read it', async () => {
  const p = await bare();
  const s = await create(p, at(12, 8), at(12, 12));
  const write = (sql, params) => as(db, 'authenticated', p, () => db.query(sql, params));
  assert.match(
    await errorOf(() => write(`insert into availability (provider_id, start_time, end_time) values ($1, $2, $3)`, [p, at(13, 8), at(13, 12)])),
    /permission denied/,
  );
  assert.match(await errorOf(() => write(`update availability set end_time = $2 where id = $1`, [s.id, at(12, 20)])), /permission denied/);
  assert.match(await errorOf(() => write(`delete from availability where id = $1`, [s.id])), /permission denied/);

  const anon = await as(db, 'anon', null, () => db.query(`select id from availability where id = $1`, [s.id]));
  assert.equal(anon.rows.length, 1);
});

test('the write functions are not callable by clients; free windows are public', async () => {
  const p = await bare();
  for (const role of ['anon', 'authenticated']) {
    assert.match(
      await errorOf(() => as(db, role, p, () => db.query(`select create_availability($1, $2, $3)`, [p, at(14, 8), at(14, 12)]))),
      /permission denied/,
      role,
    );
    assert.match(await errorOf(() => as(db, role, p, () => db.query(`select delete_availability($1, $1)`, [p]))), /permission denied/);
  }
  const res = await as(db, 'anon', null, () => db.query(`select provider_free_windows($1, $2, $3) as r`, [p, at(1, 0), at(20, 0)]));
  assert.deepEqual(res.rows[0].r, []);
});

test('free windows: slots minus confirmed/running bookings, clipped to the window and the future', async () => {
  const prov = await addProvider(db, { availability: false });
  const owner = await addUser(db);
  const dog = await addPet(db, owner);
  const other = await addUser(db);
  const dog2 = await addPet(db, other);
  await create(prov.id, at(20, 6), at(20, 20));
  const win = (r) => r.map((w) => [new Date(w.start_time).toISOString(), new Date(w.end_time).toISOString()]);

  assert.deepEqual(win(await free(prov.id, at(19, 0), at(22, 0))), [[at(20, 6), at(20, 20)]]);

  // A pending request does not block time.
  const b1 = await book(db, owner, prov.serviceId, at(20, 10), [dog]); // 10-11
  assert.deepEqual(win(await free(prov.id, at(19, 0), at(22, 0))), [[at(20, 6), at(20, 20)]]);

  // Confirmed cuts the slot in two.
  await db.query(`update bookings set status = 'confirmed' where id = $1`, [b1.id]);
  assert.deepEqual(win(await free(prov.id, at(19, 0), at(22, 0))), [
    [at(20, 6), at(20, 10)],
    [at(20, 11), at(20, 20)],
  ]);

  // In progress counts too; cancelled does not.
  const b2 = await book(db, other, prov.serviceId, at(20, 14), [dog2]);
  await db.query(`update bookings set status = 'in_progress' where id = $1`, [b2.id]);
  assert.equal((await free(prov.id, at(19, 0), at(22, 0))).length, 3);
  await db.query(`update bookings set status = 'cancelled', cancelled_at = now() where id = $1`, [b2.id]);
  assert.equal((await free(prov.id, at(19, 0), at(22, 0))).length, 2);

  // Clipped to the requested window.
  assert.deepEqual(win(await free(prov.id, at(20, 8), at(20, 9))), [[at(20, 8), at(20, 9)]]);
  assert.deepEqual(win(await free(prov.id, at(20, 9), at(20, 13))), [
    [at(20, 9), at(20, 10)],
    [at(20, 11), at(20, 13)],
  ]);
  assert.deepEqual(await free(prov.id, at(30, 0), at(31, 0)), []);

  // Touching slots are merged into one window.
  await create(prov.id, at(20, 20), at(20, 23));
  assert.deepEqual(win(await free(prov.id, at(20, 18), at(21, 0))), [[at(20, 18), at(20, 23)]]);
});

test('free windows never go into the past, and unknown providers give an empty list', async () => {
  const p = await bare();
  await db.query(
    `insert into availability (provider_id, start_time, end_time) values ($1, now() - interval '2 hours', now() + interval '2 hours')`,
    [p],
  );
  const r = await free(p, inHours(-10), inHours(10));
  assert.equal(r.length, 1);
  assert.ok(new Date(r[0].start_time) >= new Date(Date.now() - 5000), 'starts now, not two hours ago');
  assert.deepEqual(await free('00000000-0000-0000-0000-000000000000', inHours(0), inDays(5)), []);
});
