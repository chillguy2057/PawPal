import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book as bookRaw, errorOf, inDays } from './fixtures.js';

let db;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
});

const book = async (...args) => (await bookRaw(...args)).rows[0];
const review = async (who, booking, rating, comment) =>
  (await db.query(`select create_review($1, $2, $3, $4) as r`, [who, booking, rating, comment ?? null])).rows[0].r;
const list = async (provider, limit = 10, offset = 0) =>
  (await db.query(`select provider_reviews($1, $2, $3) as r`, [provider, limit, offset])).rows[0].r;

// A completed booking between a fresh owner and the given provider.
async function completed(prov, { first = 'Anna', last = 'Kask', day = 2 } = {}) {
  const owner = await addUser(db, { first, last });
  const dog = await addPet(db, owner);
  const b = await book(db, owner, prov.serviceId, inDays(day), [dog]);
  await db.query(`update bookings set status = 'completed', completed_at = now() where id = $1`, [b.id]);
  return { owner, booking: b.id };
}

test('create_review: owner of a completed booking, provider from the booking, text normalized', async () => {
  const prov = await addProvider(db);
  const { owner, booking } = await completed(prov);
  const r = await review(owner, booking, 4, '  Great walk  ');
  assert.equal(r.provider_id, prov.id);
  assert.equal(r.booking_id, booking);
  assert.equal(r.rating, 4);
  assert.equal(r.comment, 'Great walk');
  assert.equal(Object.hasOwn(r, 'reviewer_id'), false);

  const empty = await completed(prov, { day: 3 });
  assert.equal((await review(empty.owner, empty.booking, 5, '   ')).comment, null, 'blank comment becomes null');
});

test('create_review: rejects everything else with stable codes, and stores nothing', async () => {
  const prov = await addProvider(db);
  const stranger = await addUser(db);
  const { owner, booking } = await completed(prov);
  const pendingOwner = await addUser(db);
  const dog = await addPet(db, pendingOwner);
  const pending = await book(db, pendingOwner, prov.serviceId, inDays(5), [dog]);

  const cases = [
    ['booking_not_found', stranger, booking, 5],
    ['booking_not_found', prov.id, booking, 5], // provider cannot review themselves
    ['booking_not_found', owner, '00000000-0000-0000-0000-000000000000', 5],
    ['booking_not_completed', pendingOwner, pending.id, 5],
    ['invalid_rating', owner, booking, 0],
    ['invalid_rating', owner, booking, 6],
    ['invalid_rating', owner, booking, null],
  ];
  for (const [code, who, b, rating] of cases) {
    assert.equal(await errorOf(() => review(who, b, rating)), code, code);
  }
  assert.equal(await errorOf(() => review(owner, booking, 5, 'x'.repeat(2001))), 'comment_too_long');
  assert.equal(Number((await db.query(`select count(*) as n from reviews where provider_id = $1`, [prov.id])).rows[0].n), 0);

  for (const [i, status] of ['rejected', 'cancelled', 'expired', 'confirmed', 'in_progress'].entries()) {
    const o = await addUser(db);
    const p = await addPet(db, o);
    const x = await book(db, o, prov.serviceId, inDays(6 + i * 0.5), [p]);
    await db.query(
      `update bookings set status = $2, cancelled_at = case when $2 = 'cancelled' then now() end where id = $1`,
      [x.id, status],
    );
    assert.equal(await errorOf(() => review(o, x.id, 5)), 'booking_not_completed', status);
  }
});

test('create_review: one review per booking', async () => {
  const prov = await addProvider(db);
  const { owner, booking } = await completed(prov);
  await review(owner, booking, 5);
  assert.equal(await errorOf(() => review(owner, booking, 1, 'changed my mind')), 'already_reviewed');
  const rows = (await db.query(`select rating from reviews where booking_id = $1`, [booking])).rows;
  assert.deepEqual(rows.map((r) => r.rating), [5], 'the first review stays');
});

test('provider_reviews: summary, newest first, reviewer shown as first name + initial', async () => {
  const prov = await addProvider(db);
  const a = await completed(prov, { first: 'Anna', last: 'kask', day: 2 });
  const b = await completed(prov, { first: 'Mari', last: 'Tamm', day: 3 });
  const c = await completed(prov, { first: 'Jüri', last: '  ', day: 4 });
  await review(a.owner, a.booking, 5, 'first');
  await review(b.owner, b.booking, 4, 'second');
  await review(c.owner, c.booking, 4, null);
  await db.query(`update reviews set created_at = now() - interval '3 days' where comment = 'first'`);
  await db.query(`update reviews set created_at = now() - interval '2 days' where comment = 'second'`);

  const r = await list(prov.id);
  assert.equal(r.provider_id, prov.id);
  assert.equal(r.total, 3);
  assert.equal(r.rating_avg, 4.33);
  assert.deepEqual(r.distribution, { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 });
  assert.deepEqual(r.items.map((i) => i.reviewer), ['Jüri', 'Mari T.', 'Anna K.'], 'newest first, no empty initial');
  assert.deepEqual(r.items.map((i) => i.comment), [null, 'second', 'first']);
  assert.equal(r.items[0].service_type, 'dog_walking');
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['comment', 'created_at', 'id', 'rating', 'reviewer', 'service_type']);
  assert.equal(JSON.stringify(r).includes(a.owner), false, 'reviewer ids are never exposed');
});

test('provider_reviews: pagination, empty provider, unknown provider', async () => {
  const prov = await addProvider(db);
  for (let i = 0; i < 5; i += 1) {
    const x = await completed(prov, { day: 2 + i });
    await review(x.owner, x.booking, 1 + (i % 5), `c${i}`);
    await db.query(`update reviews set created_at = now() - ($2 || ' hours')::interval where booking_id = $1`, [x.booking, String(10 - i)]);
  }
  const page1 = await list(prov.id, 2, 0);
  const page2 = await list(prov.id, 2, 2);
  const page3 = await list(prov.id, 2, 4);
  assert.deepEqual(page1.items.map((i) => i.comment), ['c4', 'c3']);
  assert.deepEqual(page2.items.map((i) => i.comment), ['c2', 'c1']);
  assert.deepEqual(page3.items.map((i) => i.comment), ['c0']);
  assert.equal(page1.total, 5);
  assert.deepEqual((await list(prov.id, 2, 10)).items, []);
  assert.equal((await list(prov.id, 1000, -5)).limit, 50, 'limit capped, offset floored');
  assert.equal((await list(prov.id, 1000, -5)).offset, 0);

  const none = await addProvider(db);
  const empty = await list(none.id);
  assert.equal(empty.total, 0);
  assert.equal(empty.rating_avg, null);
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.distribution, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });

  const plain = await addUser(db);
  assert.equal(await list(plain), null, 'no provider profile');
  assert.equal(await list('00000000-0000-0000-0000-000000000000'), null);
});

test('permissions: create_review only for the backend, provider_reviews public', async () => {
  const prov = await addProvider(db);
  const { owner, booking } = await completed(prov);
  for (const role of ['anon', 'authenticated']) {
    assert.match(
      await errorOf(() => as(db, role, owner, () => db.query(`select create_review($1, $2, 5, 'x')`, [owner, booking]))),
      /permission denied/,
      role,
    );
  }
  await review(owner, booking, 5, 'ok');
  const res = await as(db, 'anon', null, () => db.query(`select provider_reviews($1, 10, 0) as r`, [prov.id]));
  assert.equal(res.rows[0].r.total, 1);
});

test('the reliability inputs see a new review', async () => {
  const prov = await addProvider(db);
  const before = (await db.query(`select provider_stats($1) as s`, [prov.id])).rows[0].s;
  const { owner, booking } = await completed(prov);
  await review(owner, booking, 5);
  const after = (await db.query(`select provider_stats($1) as s`, [prov.id])).rows[0].s;
  assert.equal(after.review_count, before.review_count + 1);
  assert.equal(after.rating_sum, before.rating_sum + 5);
});
