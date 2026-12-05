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
const send = async (who, booking, content) =>
  (await db.query(`select send_message($1, $2, $3) as m`, [who, booking, content])).rows[0].m;
const countIn = async (booking) =>
  Number((await db.query(`select count(*) as n from messages where booking_id = $1`, [booking])).rows[0].n);

let day = 1;
async function setupBooking() {
  const prov = await addProvider(db);
  const owner = await addUser(db);
  const dog = await addPet(db, owner);
  day += 0.1;
  const b = await book(db, owner, prov.serviceId, inDays(day), [dog]);
  return { prov, owner, booking: b.id };
}

test('send_message: either party, recipient is the other one, content trimmed', async () => {
  const { prov, owner, booking } = await setupBooking();
  const a = await send(owner, booking, '  Hello!  ');
  assert.equal(a.sender_id, owner);
  assert.equal(a.recipient_id, prov.id);
  assert.equal(a.content, 'Hello!');
  assert.equal(a.read_at, null);
  const b = await send(prov.id, booking, 'Hi');
  assert.equal(b.recipient_id, owner);
  assert.equal(await countIn(booking), 2);
});

test('send_message: strangers, missing bookings and bad content are rejected with stable codes', async () => {
  const { owner, booking } = await setupBooking();
  const stranger = await addUser(db);
  assert.equal(await errorOf(() => send(stranger, booking, 'hi')), 'booking_not_found');
  assert.equal(await errorOf(() => send(owner, '00000000-0000-0000-0000-000000000000', 'hi')), 'booking_not_found');
  assert.equal(await errorOf(() => send(owner, booking, '   ')), 'empty_message');
  assert.equal(await errorOf(() => send(owner, booking, null)), 'empty_message');
  assert.equal(await errorOf(() => send(owner, booking, 'x'.repeat(2001))), 'message_too_long');
  await send(owner, booking, 'x'.repeat(2000));
  assert.equal(await countIn(booking), 1);
});

test('chat stays open for finished bookings for 7 days after their last change', async () => {
  for (const status of ['completed', 'cancelled', 'rejected', 'expired']) {
    const { owner, booking } = await setupBooking();
    await db.query(
      `update bookings set status = $2, cancelled_at = case when $2 = 'cancelled' then now() end where id = $1`,
      [booking, status],
    );
    await send(owner, booking, 'thanks');
    // Push the last change into the past (the trigger would reset updated_at).
    await db.query(`alter table bookings disable trigger bookings_set_updated_at`);
    await db.query(`update bookings set updated_at = now() - interval '8 days' where id = $1`, [booking]);
    await db.query(`alter table bookings enable trigger bookings_set_updated_at`);
    assert.equal(await errorOf(() => send(owner, booking, 'still there?')), 'chat_closed', status);
  }
  // Active bookings never close, however old.
  const { owner, booking } = await setupBooking();
  await db.query(`alter table bookings disable trigger bookings_set_updated_at`);
  await db.query(`update bookings set updated_at = now() - interval '30 days' where id = $1`, [booking]);
  await db.query(`alter table bookings enable trigger bookings_set_updated_at`);
  await send(owner, booking, 'pending is open');
});

test('flood guard: 20 messages per minute per sender per booking', async () => {
  const { prov, owner, booking } = await setupBooking();
  for (let i = 0; i < 20; i += 1) await send(owner, booking, `m${i}`);
  assert.equal(await errorOf(() => send(owner, booking, 'one more')), 'too_many_messages');
  await send(prov.id, booking, 'the other party is not limited by it');
  await db.query(`update messages set created_at = now() - interval '2 minutes' where booking_id = $1`, [booking]);
  await send(owner, booking, 'after a minute it is fine');
});

test('first message of a booking request still lands in the chat', async () => {
  const prov = await addProvider(db);
  const owner = await addUser(db);
  const dog = await addPet(db, owner);
  const b = await book(db, owner, prov.serviceId, inDays(3.5), [dog], 'Can you walk him twice?');
  const rows = (await db.query(`select sender_id, recipient_id, content from messages where booking_id = $1`, [b.id])).rows;
  assert.deepEqual(rows, [{ sender_id: owner, recipient_id: prov.id, content: 'Can you walk him twice?' }]);
});

test('clients read only their own chats and can mark only their incoming messages read', async () => {
  const { prov, owner, booking } = await setupBooking();
  const stranger = await addUser(db);
  const m = await send(owner, booking, 'hi');
  const read = (uid) => as(db, 'authenticated', uid, () => db.query(`select id from messages where booking_id = $1`, [booking]));
  assert.equal((await read(owner)).rows.length, 1);
  assert.equal((await read(prov.id)).rows.length, 1);
  assert.equal((await read(stranger)).rows.length, 0);
  assert.equal((await as(db, 'anon', null, () => db.query(`select id from messages`))).rows.length, 0);

  const mark = (uid) =>
    as(db, 'authenticated', uid, () => db.query(`update messages set read_at = now() where id = $1 returning id`, [m.id]));
  assert.equal((await mark(owner)).rows.length, 0, 'sender cannot');
  assert.equal((await mark(stranger)).rows.length, 0, 'stranger cannot');
  assert.equal((await mark(prov.id)).rows.length, 1, 'recipient can');
});

test('send_message is not callable by clients', async () => {
  const { owner, booking } = await setupBooking();
  for (const role of ['anon', 'authenticated']) {
    assert.match(
      await errorOf(() => as(db, role, owner, () => db.query(`select send_message($1, $2, 'x')`, [owner, booking]))),
      /permission denied/,
      role,
    );
  }
});
