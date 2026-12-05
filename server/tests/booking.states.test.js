import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTransition, START_EARLY_MINUTES } from '../src/modules/bookings/booking.states.js';
import { AppError } from '../src/lib/errors.js';

const OWNER = 'owner-1';
const PROVIDER = 'prov-1';
const NOW = new Date('2026-12-10T10:00:00Z');
const booking = (status, startOffsetMin = 120) => ({
  id: 'b1',
  status,
  owner_id: OWNER,
  provider_id: PROVIDER,
  start_time: new Date(NOW.getTime() + startOffsetMin * 60e3).toISOString(),
});
const plan = (b, action, actorId, extra = {}) => planTransition({ booking: b, action, actorId, now: NOW, ...extra });
const fails = (fn, status) => {
  assert.throws(fn, (e) => e instanceof AppError && e.status === status);
};

test('provider confirms a pending booking; timestamps recorded', () => {
  const { from, patch } = plan(booking('pending'), 'confirm', PROVIDER);
  assert.equal(from, 'pending');
  assert.deepEqual(patch, {
    status: 'confirmed',
    responded_at: NOW.toISOString(),
    confirmed_at: NOW.toISOString(),
  });
});

test('only the right party may act', () => {
  fails(() => plan(booking('pending'), 'confirm', OWNER), 403);
  fails(() => plan(booking('pending'), 'reject', OWNER), 403);
  fails(() => plan(booking('confirmed', -10), 'complete', OWNER), 403);
  fails(() => plan(booking('pending'), 'cancel', 'stranger'), 404);
});

test('illegal transitions are conflicts', () => {
  for (const [status, action] of [
    ['confirmed', 'confirm'],
    ['completed', 'cancel'],
    ['in_progress', 'cancel'],
    ['rejected', 'confirm'],
    ['expired', 'confirm'],
    ['pending', 'start'],
    ['pending', 'complete'],
    ['cancelled', 'cancel'],
  ]) {
    fails(() => plan(booking(status, -10), action, PROVIDER), 409);
  }
});

test('unknown action → 400', () => {
  fails(() => plan(booking('pending'), 'teleport', PROVIDER), 400);
});

test('cannot confirm once the start time has passed', () => {
  fails(() => plan(booking('pending', -1), 'confirm', PROVIDER), 409);
});

test('start allowed at most 30 minutes early', () => {
  fails(() => plan(booking('confirmed', START_EARLY_MINUTES + 1), 'start', PROVIDER), 409);
  const { patch } = plan(booking('confirmed', START_EARLY_MINUTES), 'start', PROVIDER);
  assert.equal(patch.status, 'in_progress');
  assert.equal(patch.started_at, NOW.toISOString());
});

test('complete: from confirmed or in_progress, never before start', () => {
  fails(() => plan(booking('confirmed', 5), 'complete', PROVIDER), 409);
  assert.equal(plan(booking('confirmed', -60), 'complete', PROVIDER).patch.status, 'completed');
  assert.equal(plan(booking('in_progress', -60), 'complete', PROVIDER).patch.completed_at, NOW.toISOString());
});

test('cancel records who, when and why', () => {
  const { patch } = plan(booking('confirmed'), 'cancel', OWNER, { reason: 'Sick dog' });
  assert.deepEqual(patch, {
    status: 'cancelled',
    cancelled_at: NOW.toISOString(),
    cancelled_by: OWNER,
    cancel_reason: 'Sick dog',
  });
});

test('provider cancelling a pending request counts as a response', () => {
  assert.equal(plan(booking('pending'), 'cancel', PROVIDER).patch.responded_at, NOW.toISOString());
  assert.equal(plan(booking('pending'), 'cancel', OWNER).patch.responded_at, undefined);
  assert.equal(plan(booking('confirmed'), 'cancel', PROVIDER).patch.responded_at, undefined);
});

test('reject stores the reason', () => {
  const { patch } = plan(booking('pending'), 'reject', PROVIDER, { reason: 'Away that week' });
  assert.equal(patch.status, 'rejected');
  assert.equal(patch.cancel_reason, 'Away that week');
  assert.equal(patch.responded_at, NOW.toISOString());
});
