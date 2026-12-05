import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createMessageService } from '../src/modules/messages/message.service.js';
import { createBookingService } from '../src/modules/bookings/booking.service.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const ME = randomUUID();
const OTHER = randomUUID();
const BOOKING = randomUUID();
const B2 = randomUUID();
const users = { me: { id: ME, email: 'me@x.ee' } };
const AUTH = ['Authorization', 'Bearer me'];

const msg = (i) => ({
  id: randomUUID(), booking_id: BOOKING, sender_id: OTHER, recipient_id: ME,
  content: `m${i}`, created_at: `2030-01-01T10:0${i}:00.000Z`, read_at: null,
});

// bookingVisible: what RLS lets the caller see of the booking.
function setup({ bookingVisible = true, messages = [], updated = [], unread = [], rpc } = {}) {
  const db = fakeClient({
    onQuery(chain) {
      if (chain.table === 'bookings') return { data: bookingVisible ? { id: BOOKING } : null, error: null };
      if (chain.op('update')) return { data: updated, error: null };
      if (chain.op('is') && chain.op('select')?.[0] === 'booking_id') return { data: unread, error: null };
      return { data: messages, error: null };
    },
  });
  const sent = { ...msg(0), sender_id: ME, recipient_id: OTHER, content: 'Hello' };
  const admin = fakeClient({ onRpc: rpc ?? (() => ({ data: sent, error: null })) });
  const app = createApp({
    config: testConfig,
    supabase: fakeSupabase({ users, db, admin, anon: fakeClient() }),
    services: { messages: createMessageService({ admin }), bookings: createBookingService({ admin }) },
  });
  return { app, db, admin, sent };
}

test('message routes require authentication', async () => {
  const { app, admin } = setup();
  assert.equal((await request(app).get(`/bookings/${BOOKING}/messages`)).status, 401);
  assert.equal((await request(app).post(`/bookings/${BOOKING}/messages`).send({ content: 'hi' })).status, 401);
  assert.equal((await request(app).post(`/bookings/${BOOKING}/messages/read`)).status, 401);
  assert.equal((await request(app).get('/messages/unread')).status, 401);
  assert.equal(admin.rpcs.length, 0);
});

test('POST /bookings/:id/messages: sender from the token, content trimmed, one atomic call', async () => {
  const { app, admin, sent } = setup();
  const res = await request(app)
    .post(`/bookings/${BOOKING}/messages`)
    .set(...AUTH)
    .send({ content: '  Hello  ', sender_id: OTHER, recipient_id: randomUUID() });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, sent);
  assert.deepEqual(admin.rpcs, [{ name: 'send_message', args: { p_sender: ME, p_booking: BOOKING, p_content: 'Hello' } }]);
});

test('POST /bookings/:id/messages: validation', async () => {
  const { app, admin } = setup();
  for (const b of [{}, { content: '' }, { content: '   ' }, { content: 5 }, { content: 'x'.repeat(2001) }]) {
    assert.equal((await request(app).post(`/bookings/${BOOKING}/messages`).set(...AUTH).send(b)).status, 400, JSON.stringify(b).slice(0, 40));
  }
  assert.equal((await request(app).post('/bookings/nope/messages').set(...AUTH).send({ content: 'hi' })).status, 400);
  assert.equal(admin.rpcs.length, 0);
});

test('database rule codes become API errors', async () => {
  for (const [code, status] of [
    ['booking_not_found', 404],
    ['chat_closed', 409],
    ['empty_message', 400],
    ['message_too_long', 400],
    ['too_many_messages', 429],
  ]) {
    const { app } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: code } }) });
    const res = await request(app).post(`/bookings/${BOOKING}/messages`).set(...AUTH).send({ content: 'hi' });
    assert.equal(res.status, status, code);
    assert.equal(res.body.error.code, code);
  }
  const { app } = setup({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'secret boom' } }) });
  const res = await request(app).post(`/bookings/${BOOKING}/messages`).set(...AUTH).send({ content: 'hi' });
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(res.body).includes('secret'));
});

test('GET /bookings/:id/messages: newest first, cursor pagination through RLS', async () => {
  const page = [msg(5), msg(4), msg(3)]; // limit 2 → the third row only says "there is more"
  const { app, db } = setup({ messages: page });
  const res = await request(app).get(`/bookings/${BOOKING}/messages`).query({ limit: 2 }).set(...AUTH);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((m) => m.content), ['m5', 'm4']);
  assert.equal(res.body.has_more, true);
  assert.equal(res.body.next_before, msg(4).created_at);

  const q = db.queries.find((c) => c.table === 'messages');
  assert.deepEqual(q.op('eq'), ['booking_id', BOOKING]);
  assert.deepEqual(q.op('order'), ['created_at', { ascending: false }]);
  assert.deepEqual(q.op('limit'), [3]);
  assert.equal(q.op('lt'), undefined);

  const { app: app2, db: db2 } = setup({ messages: [msg(1)] });
  const res2 = await request(app2)
    .get(`/bookings/${BOOKING}/messages`)
    .query({ before: '2030-01-01T12:04:00+02:00' })
    .set(...AUTH);
  assert.equal(res2.body.has_more, false);
  assert.equal(res2.body.next_before, null);
  const q2 = db2.queries.find((c) => c.table === 'messages');
  assert.deepEqual(q2.op('lt'), ['created_at', '2030-01-01T10:04:00.000Z']);
  assert.deepEqual(q2.op('limit'), [51], 'default limit 50');
});

test('GET /bookings/:id/messages: 404 for bookings the caller cannot see, validation', async () => {
  const { app, db } = setup({ bookingVisible: false, messages: [msg(1)] });
  const res = await request(app).get(`/bookings/${BOOKING}/messages`).set(...AUTH);
  assert.equal(res.status, 404);
  assert.equal(db.queries.some((c) => c.table === 'messages'), false, 'messages are not even queried');

  const ok = setup();
  for (const q of [{ limit: 0 }, { limit: 101 }, { before: 'yesterday' }]) {
    assert.equal((await request(ok.app).get(`/bookings/${BOOKING}/messages`).query(q).set(...AUTH)).status, 400, JSON.stringify(q));
  }
});

test('POST /bookings/:id/messages/read: only messages to me in this booking that are unread', async () => {
  const { app, db } = setup({ updated: [{ id: 'a' }, { id: 'b' }] });
  const res = await request(app).post(`/bookings/${BOOKING}/messages/read`).set(...AUTH);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { marked: 2 });
  const q = db.queries.find((c) => c.table === 'messages');
  assert.ok(Date.parse(q.op('update')[0].read_at) > Date.now() - 5000);
  assert.deepEqual(q.all('eq'), [['booking_id', BOOKING], ['recipient_id', ME]]);
  assert.deepEqual(q.op('is'), ['read_at', null]);

  const hidden = setup({ bookingVisible: false });
  assert.equal((await request(hidden.app).post(`/bookings/${BOOKING}/messages/read`).set(...AUTH)).status, 404);
  assert.equal(hidden.db.queries.some((c) => c.table === 'messages'), false);
});

test('GET /messages/unread: counts per booking, only messages to me', async () => {
  const { app, db } = setup({ unread: [{ booking_id: BOOKING }, { booking_id: B2 }, { booking_id: BOOKING }] });
  const res = await request(app).get('/messages/unread').set(...AUTH);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    total: 3,
    bookings: [{ booking_id: BOOKING, unread: 2 }, { booking_id: B2, unread: 1 }],
  });
  const q = db.queries[0];
  assert.deepEqual(q.op('eq'), ['recipient_id', ME]);
  assert.deepEqual(q.op('is'), ['read_at', null]);
});

test('booking actions are still rejected next to /messages', async () => {
  const { app } = setup();
  assert.equal((await request(app).post(`/bookings/${BOOKING}/explode`).set(...AUTH).send({})).status, 400);
});
