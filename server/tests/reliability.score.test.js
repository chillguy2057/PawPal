import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeReliability, labelFor } from '../src/modules/reliability/reliability.score.js';

const stats = (over = {}) => ({
  completed: 0, provider_cancel_late: 0, provider_cancel_early: 0, owner_cancelled: 0,
  responded: 0, expired: 0, avg_response_minutes: null, review_count: 0, rating_sum: 0, ...over,
});

test('no history → new provider, null score', () => {
  const r = computeReliability(stats());
  assert.equal(r.score, null);
  assert.equal(r.label, 'new');
  assert.equal(r.summary.completion_rate, null);
});

test('fewer than 3 finished bookings → still new, components still reported', () => {
  const r = computeReliability(stats({ completed: 2, responded: 2, avg_response_minutes: 10 }));
  assert.equal(r.score, null);
  assert.equal(r.components.completion, 100);
});

test('perfect record scores high', () => {
  const r = computeReliability(stats({
    completed: 20, responded: 20, avg_response_minutes: 30, review_count: 20, rating_sum: 100,
  }));
  assert.ok(r.score >= 95, `score ${r.score}`);
  assert.equal(r.label, 'high');
});

test('late provider cancellations hurt twice as much as early ones', () => {
  const late = computeReliability(stats({ completed: 8, provider_cancel_late: 2 }));
  const early = computeReliability(stats({ completed: 8, provider_cancel_early: 2 }));
  assert.equal(late.components.completion, 80);
  assert.equal(early.components.completion, 88.9);
  assert.ok(early.score > late.score);
});

test('owner cancellations do not affect the provider', () => {
  const a = computeReliability(stats({ completed: 5 }));
  const b = computeReliability(stats({ completed: 5, owner_cancelled: 10 }));
  assert.equal(a.score, b.score);
});

test('responsiveness: expired requests lower it, slow answers lower it', () => {
  const fast = computeReliability(stats({ completed: 5, responded: 10, avg_response_minutes: 30 }));
  const slow = computeReliability(stats({ completed: 5, responded: 10, avg_response_minutes: 24 * 60 }));
  const ignores = computeReliability(stats({ completed: 5, responded: 5, expired: 5, avg_response_minutes: 30 }));
  assert.equal(fast.components.responsiveness, 100);
  assert.equal(slow.components.responsiveness, 70);
  assert.equal(ignores.components.responsiveness, 65);
  assert.equal(ignores.summary.response_rate, 50);
});

test('one 5-star review does not beat a long 4.8 track record', () => {
  const one = computeReliability(stats({ completed: 3, review_count: 1, rating_sum: 5 }));
  const many = computeReliability(stats({ completed: 3, review_count: 50, rating_sum: 240 }));
  assert.ok(many.components.satisfaction > one.components.satisfaction);
});

test('missing components are skipped and weights rescaled', () => {
  // only completion (100) and experience (3/20 → 15) known
  const r = computeReliability(stats({ completed: 3 }));
  // (0.4*100 + 0.1*15) / 0.5 = 83
  assert.equal(r.score, 83);
  assert.equal(r.components.satisfaction, null);
  assert.equal(r.components.responsiveness, null);
});

test('string numbers from Postgres are handled', () => {
  const r = computeReliability(stats({ completed: '4', avg_response_minutes: '45.5', responded: '4' }));
  assert.equal(r.summary.completed, 4);
  assert.equal(r.summary.avg_response_minutes, 45.5);
});

test('labels', () => {
  assert.equal(labelFor(null), 'new');
  assert.equal(labelFor(90), 'high');
  assert.equal(labelFor(70), 'good');
  assert.equal(labelFor(40), 'low');
});
