import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createAvailabilityService } from '../src/modules/availability/availability.service.js';
import { ET, pickLanguage, translate } from '../src/lib/i18n.js';
import { fakeClient, fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function sourceFiles(dir = SRC) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.js') ? [p] : [];
  });
}

// Every user-facing English message literal in src/.
function messagesInSource() {
  const patterns = [
    /\[\s*\d{3},\s*'([^']+)',?\s*\]/g, // RPC error tables
    /(?:notFound|conflict|badRequest|forbidden|unauthorized)\(\s*'([^']+)'/g,
    /new AppError\(\s*\d{3},\s*'[a-z_]+',\s*'([^']+)'/g,
    /message:\s*'([^']+)'/g,
    /message = '([^']+)'/g, // default parameters in errors.js
  ];
  const found = new Set();
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const re of patterns) for (const m of text.matchAll(re)) found.add(m[1]);
  }
  return [...found];
}

test('every error message in src/ has an Estonian translation', () => {
  const messages = messagesInSource();
  assert.ok(messages.length > 60, `extractor found ${messages.length} messages`);
  const missing = messages.filter((m) => !Object.hasOwn(ET, m));
  assert.deepEqual(missing, []);
});

test('messages with values are translated too', () => {
  const cases = [
    ['Cannot start a booking that is pending', 'Ootel broneeringut ei saa alustada'],
    ['Cannot cancel a booking that is completed', 'Lõpetatud broneeringut ei saa tühistada'],
    ['Cannot confirm a booking that is in_progress', 'Käimasolevat broneeringut ei saa kinnitada'],
    ['Only the provider can reject this booking', 'Ainult teenusepakkuja saab selle broneeringu tagasi lükata'],
    ['Only the owner can cancel this booking', 'Ainult omanik saab selle broneeringu tühistada'],
    ['A booking can be started at most 30 minutes early', 'Broneeringut saab alustada kõige rohkem 30 minutit varem'],
    ['Unknown action "explode"', 'Tundmatu toiming "explode"'],
    ['Unknown animal category "dragon"', 'Tundmatu loomaliik "dragon"'],
    ['Window is at most 90 days', 'Ajaaken võib olla kõige rohkem 90 päeva'],
    ['You can have at most 20 services', 'Sul võib olla kõige rohkem 20 teenust'],
  ];
  for (const [en, et] of cases) assert.equal(translate(en, 'et'), et);
  // Template literals in src/ must match a pattern: one sample each.
  const templates = sourceFiles()
    .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/(?:conflict|badRequest|notFound|forbidden)\(`([^`]+)`\)|\[\d{3}, `([^`]+)`\]|message: `([^`]+)`/g)])
    .map((m) => m[1] ?? m[2] ?? m[3]);
  assert.ok(templates.length >= 7, `found ${templates.length} template messages`);
  for (const t of templates) {
    const sample = t
      .replace('${action}', 'start')
      .replace('${booking.status}', 'pending')
      .replace('${rule.by}', 'provider')
      .replace(/\$\{[^}]+\}/g, '7');
    assert.notEqual(translate(sample, 'et'), sample, `no Estonian for: ${t}`);
  }
});

test('translate: English and unknown messages pass through unchanged', () => {
  assert.equal(translate('Booking not found', 'en'), 'Booking not found');
  assert.equal(translate('Something brand new', 'et'), 'Something brand new');
  assert.equal(translate('Cannot fly a booking that is pending', 'et'), 'Cannot fly a booking that is pending');
  assert.equal(translate(undefined, 'et'), undefined);
});

test('pickLanguage: Estonian by default, English when preferred', () => {
  assert.equal(pickLanguage(undefined), 'et');
  assert.equal(pickLanguage(''), 'et');
  assert.equal(pickLanguage('en'), 'en');
  assert.equal(pickLanguage('en-US,en;q=0.9'), 'en');
  assert.equal(pickLanguage('et-EE,et;q=0.9,en;q=0.8'), 'et');
  assert.equal(pickLanguage('ru,en;q=0.5'), 'en', 'first supported one');
  assert.equal(pickLanguage('ru,fi'), 'et', 'nothing supported → default');
  assert.equal(pickLanguage('en;q=0.3,et;q=0.7'), 'et', 'q decides, not order');
  assert.equal(pickLanguage('en;q=0'), 'et', 'q=0 means "not this"');
  assert.equal(pickLanguage('*'), 'et');
});

// A tiny app: availability routes with an RPC that fails with a given code.
function app(rpcError) {
  const admin = fakeClient({ onRpc: () => ({ data: null, error: rpcError }) });
  return createApp({
    config: testConfig,
    supabase: fakeSupabase({ users: { me: { id: 'u1', email: 'x' } }, db: fakeClient(), admin, anon: admin }),
    services: { availability: createAvailabilityService({ admin, anon: admin }) },
  });
}
const slot = { start_time: '2030-01-05T10:00:00Z', end_time: '2030-01-05T14:00:00Z' };

test('HTTP: error messages in Estonian by default, English on request; code never changes', async () => {
  const a = app({ code: 'P0001', message: 'slot_overlaps' });
  const et = await request(a).post('/availability').set('Authorization', 'Bearer me').send(slot);
  assert.equal(et.status, 409);
  assert.deepEqual(et.body, { error: { code: 'slot_overlaps', message: 'See ajavahemik kattub sinu teise ajavahemikuga' } });
  assert.equal(et.headers['content-language'], 'et');
  assert.match(et.headers.vary, /Accept-Language/);

  const en = await request(a).post('/availability').set('Authorization', 'Bearer me').set('Accept-Language', 'en-GB').send(slot);
  assert.deepEqual(en.body, { error: { code: 'slot_overlaps', message: 'This slot overlaps another one of yours' } });
  assert.equal(en.headers['content-language'], 'en');
});

test('HTTP: validation details, auth, 404 and bad JSON are translated', async () => {
  const a = app(null);
  const auth = ['Authorization', 'Bearer me'];

  const v = await request(a).post('/availability').set(...auth).send({ start_time: 'tomorrow' });
  assert.equal(v.body.error.code, 'validation_error');
  assert.equal(v.body.error.message, 'Vigane päring');
  const byPath = Object.fromEntries(v.body.error.details.map((d) => [d.path, d.message]));
  assert.match(byPath.start_time, /^Vigane aeg/);
  assert.equal(byPath.end_time, 'Kohustuslik väli');

  const order = await request(a).post('/availability').set(...auth).send({ start_time: slot.end_time, end_time: slot.start_time });
  assert.deepEqual(order.body.error.details, [{ path: 'end_time', message: 'end_time peab olema pärast start_time' }]);

  const vEn = await request(a).post('/availability').set(...auth).set('Accept-Language', 'en').send({ start_time: 'tomorrow' });
  assert.equal(vEn.body.error.message, 'Invalid request');
  assert.doesNotMatch(vEn.body.error.details[0].message, /Vigane/);

  assert.equal((await request(a).get('/availability')).body.error.message, 'Palun logi sisse');
  assert.equal((await request(a).get('/nowhere')).body.error.message, 'Sellist aadressi ei ole');
  const json = await request(a).post('/availability').set(...auth).set('Content-Type', 'application/json').send('{bad');
  assert.deepEqual(json.body.error, { code: 'invalid_json', message: 'Vigane JSON' });
});
