import assert from 'node:assert/strict';
import test from 'node:test';
import { findPasswordResetAccount, passwordResetPostHandler } from './passwordReset.js';

const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  set() { return this; },
  json(body) { this.body = body; return this; },
});
const request = (body = {}, origin = 'https://portal.example.test') => ({
  body, get: name => name === 'origin' ? origin : undefined,
});
const env = { NODE_ENV: 'production', CORS_ORIGINS: 'https://portal.example.test' };

test('missing profile returns a clear 404 without sending a reset email', async () => {
  let sent = 0;
  const res = response();
  await passwordResetPostHandler(request({ email: 'missing@example.test' }), res, {
    env,
    verifyCaptcha: async () => true,
    lookupAccount: async () => null,
    sendReset: async () => { sent++; },
  });

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, {
    code: 'account_not_found',
    error: 'No account found with that email address.',
  });
  assert.equal(sent, 0);
});

test('untrusted redirect origins are rejected before account lookup', async () => {
  let lookups = 0;
  const res = response();
  await passwordResetPostHandler(request({ email: 'teacher@example.test' }, 'https://attacker.example.test'),
    res, {
      env,
      verifyCaptcha: async () => true,
      lookupAccount: async () => { lookups++; return { id: 'auth-user-id', email: 'teacher@example.test' }; },
      sendReset: async () => assert.fail('untrusted origin must not trigger a reset email'),
    });

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'invalid_request');
  assert.equal(lookups, 0);
});

test('a profile without a matching Auth user is not a resettable account', async () => {
  const client = {
    from: table => {
      assert.equal(table, 'profiles');
      return { select: () => ({ eq: (_column, email) => ({
        maybeSingle: async () => {
          assert.equal(email, 'missing@example.test');
          return { data: { id: 'profile-id', email }, error: null };
        },
      }) }) };
    },
    auth: { admin: { getUserById: async () => ({
      data: { user: null }, error: { code: 'user_not_found' },
    }) } },
  };

  assert.equal(await findPasswordResetAccount('missing@example.test', client), null);
});

test('valid account triggers one reset email with the fixed recovery destination', async () => {
  const sent = [];
  const res = response();
  await passwordResetPostHandler(request({ email: 'teacher@example.test' }), res, {
    env,
    verifyCaptcha: async () => true,
    lookupAccount: async email => ({ id: 'auth-user-id', email }),
    sendReset: async (...args) => { sent.push(args); },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.deepEqual(sent, [[
    'teacher@example.test',
    'https://portal.example.test/reset-password',
  ]]);
});
