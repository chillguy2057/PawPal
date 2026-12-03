import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { validate } from '../src/middleware/validate.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { requireAuth } from '../src/middleware/auth.js';
import { fromDbError, unwrap, AppError } from '../src/lib/errors.js';
import { loadConfig } from '../src/config/env.js';
import { fakeSupabase, testConfig } from './helpers/fakeSupabase.js';

const supabase = fakeSupabase({ users: { good: { id: 'u1', email: 'a@b.ee' } } });
const app = createApp({ config: testConfig, supabase });

test('GET /health', async () => {
  const res = await request(app).get('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

// requireAuth is tested on its own tiny app, so these tests do not depend on
// any real route.
function authApp() {
  const mini = express();
  mini.get('/protected', requireAuth(supabase), (req, res) => res.json({ user: req.user, hasDb: Boolean(req.db) }));
  mini.use(errorHandler);
  return mini;
}

test('auth: missing token → 401', async () => {
  const res = await request(authApp()).get('/protected');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'unauthorized');
});

test('auth: wrong scheme → 401', async () => {
  const res = await request(authApp()).get('/protected').set('Authorization', 'Basic good');
  assert.equal(res.status, 401);
});

test('auth: invalid token → 401', async () => {
  const res = await request(authApp()).get('/protected').set('Authorization', 'Bearer bad');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'unauthorized');
  assert.equal(res.body.error.message, 'Sessioon on aegunud või vigane, logi uuesti sisse');
});

test('auth: valid token → user and user-scoped client attached', async () => {
  const res = await request(authApp()).get('/protected').set('Authorization', 'Bearer good');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { user: { id: 'u1', email: 'a@b.ee' }, hasDb: true });
});

test('unknown route → 404', async () => {
  const res = await request(app).get('/nope');
  assert.equal(res.status, 404);
});

test('malformed JSON → 400 invalid_json', async () => {
  const res = await request(app)
    .post('/health')
    .set('Content-Type', 'application/json')
    .send('{bad');
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'invalid_json');
});

test('validate: parses body, rejects bad input with details', async () => {
  const mini = express();
  mini.use(express.json());
  mini.post(
    '/x',
    validate({ body: z.object({ n: z.coerce.number().int().positive() }) }),
    (req, res) => res.json(req.valid.body),
  );
  mini.use(errorHandler);

  const ok = await request(mini).post('/x').send({ n: '5', extra: 1 });
  assert.deepEqual(ok.body, { n: 5 });

  const bad = await request(mini).post('/x').send({ n: -1 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'validation_error');
  assert.equal(bad.body.error.details[0].path, 'n');
});

test('fromDbError maps Postgres codes', () => {
  assert.equal(fromDbError({ code: 'PGRST116' }).status, 404);
  assert.equal(fromDbError({ code: '23505' }).status, 409);
  assert.equal(fromDbError({ code: '23514' }).status, 400);
  assert.equal(fromDbError({ code: '42501' }).status, 403);
  assert.equal(fromDbError({ code: 'XX000' }).status, 500);
});

test('unwrap returns data or throws AppError', () => {
  assert.deepEqual(unwrap({ data: [1], error: null }), [1]);
  assert.throws(() => unwrap({ data: null, error: { code: '23505' } }), AppError);
});

test('loadConfig fails fast on missing env', () => {
  assert.throws(() => loadConfig({}), /SUPABASE_URL/);
  const c = loadConfig({ SUPABASE_URL: 'u', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' });
  assert.equal(c.port, 3000);
});
