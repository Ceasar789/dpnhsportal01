import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createApp } from '../app.js';
import { CHECK_SIZE, CHUNK_SIZE, cleanRow, createAdminBulkImportRouter, DEFAULT_MAX_INVITES_PER_HOUR,
  maxInvitesPerHour, rowProblem } from './adminBulkImport.js';

const ON = { BULK_USER_IMPORT_ENABLED: '1', BULK_IMPORT_MAX_INVITES_PER_HOUR: '100' };
const adminId = '99999999-9999-4999-8999-999999999999';
const student = (n, extra = {}) => ({ line: n + 1, role: 'Student', name: `Student ${n}`, email: `S${n}@School.test`,
  lrn: String(100000000000 + n), department: '', ...extra });
const teacher = (n, extra = {}) => ({ line: n + 1, role: 'teacher', name: `Teacher ${n}`, email: `t${n}@school.test`,
  lrn: '', department: 'Science', ...extra });

function harness({ env = ON, existing = [], taken = [], grant = null, provision, now, budgetMs,
  lookupFails = false, reserveFails = false } = {}) {
  const calls = { auth: 0, existing: [], taken: [], reserve: [], release: [], provision: [], logs: [] };
  const log = { log: m => calls.logs.push(m), error: m => calls.logs.push(m) };
  const router = createAdminBulkImportRouter({
    env, log, now, budgetMs,
    auth: (req, res, next) => {
      calls.auth++;
      if (req.get('authorization') !== 'Bearer admin-token') return res.status(403).json({ error: 'Your account may not do this.' });
      req.user = { id: adminId, email: 'admin@school.test', role: 'main_admin' };
      return next();
    },
    getClient: () => ({ auth: { admin: { listUsers: () => { throw new Error('listUsers must never be called'); } } } }),
    lookups: {
      existingEmails: async emails => { calls.existing.push(emails); if (lookupFails) throw Object.assign(new Error('relation "profiles" raw db text'), { code: 'XX000' }); return new Set(existing); },
      takenLrns: async lrns => { calls.taken.push(lrns); return new Set(taken); },
    },
    cap: {
      reserve: async (requested, limit) => { calls.reserve.push([requested, limit]);
        if (reserveFails) throw Object.assign(new Error('function raw db text'), { code: '42883' });
        const g = grant ?? requested; return { granted: Math.min(g, requested), reservation_id: 7, used: Math.min(g, requested), limit, resets_at: '2026-12-03T08:00:00Z' }; },
      release: async (...args) => { calls.release.push(args); },
    },
    provision: async (_client, row) => { calls.provision.push(row); return provision ? provision(row) : { profile: { id: 'x' } }; },
  });
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/t', router);
  return { app, calls };
}

async function post(app, path, payload, token = 'admin-token') {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  } finally { await new Promise(r => server.close(r)); }
}

const statuses = body => body.results.map(r => r.status + (r.code ? `:${r.code}` : ''));

test('flag: off unless exactly "1"; when off nothing runs, not even the token check', async () => {
  for (const value of [undefined, '', '0', 'true', '1 ']) {
    const { app, calls } = harness({ env: { BULK_USER_IMPORT_ENABLED: value } });
    const res = await post(app, '/t', { rows: [student(1)] });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { code: 'bulk_import_disabled', error: 'Importing users is not available.' });
    assert.equal(calls.auth, 0);
    assert.equal(calls.provision.length, 0);
  }
});

test('the real app: off by default (404 before auth), and on it asks for a token', async () => {
  const off = await post(createApp({ env: {} }), '/api/admin/users/bulk-import', { rows: [student(1)] }, null);
  assert.equal(off.status, 404);
  assert.equal(off.body.code, 'bulk_import_disabled');
  const on = await post(createApp({ env: ON }), '/api/admin/users/bulk-import/check', { emails: [] }, null);
  assert.equal(on.status, 401);
});

test('admin only: the default guard is requireAuth for main_admin, and the guard runs first', async () => {
  const source = readFileSync(new URL('./adminBulkImport.js', import.meta.url), 'utf8');
  assert.match(source, /auth = requireAuth\(\['main_admin'\]\)/);
  const { app, calls } = harness();
  const res = await post(app, '/t', { rows: [student(1)] }, 'teacher-token');
  assert.equal(res.status, 403);
  assert.equal(calls.provision.length, 0);
});

test('chunk size: 1 to 50 rows; anything else is refused before any lookup', async () => {
  const { app, calls } = harness();
  for (const rows of [[], Array.from({ length: CHUNK_SIZE + 1 }, (_, i) => student(i)), 'x', null]) {
    const res = await post(app, '/t', { rows });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'invalid_request');
  }
  assert.equal(calls.existing.length, 0);
  const ok = await post(app, '/t', { rows: Array.from({ length: CHUNK_SIZE }, (_, i) => student(i)) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.results.filter(r => r.status === 'sent').length, CHUNK_SIZE);
});

test('role enforcement: only student and teacher, whatever the client sends', async () => {
  const { app, calls } = harness();
  const res = await post(app, '/t', { rows: [teacher(1, { role: 'main_admin' }), teacher(2, { role: 'admin' }),
    teacher(3, { role: 'principal' }), teacher(4, { role: 'Teacher' }), student(5)] });
  assert.deepEqual(statuses(res.body), ['failed:role_not_allowed', 'failed:role_not_allowed', 'failed:role_not_allowed', 'sent', 'sent']);
  assert.deepEqual(calls.provision.map(r => r.role), ['teacher', 'student']);
});

test('rows are cleaned and validated; the lookups are targeted (no account listing)', async () => {
  const { app, calls } = harness({ existing: ['s1@school.test'], taken: ['100000000002'] });
  const res = await post(app, '/t', { rows: [
    student(1), student(2), student(3, { name: 'Ana\u0007 Cruz\t', email: '  S3@School.TEST ' }),
    student(4, { lrn: '12345' }), student(5, { email: 'not-an-email' }), student(6, { name: '  ' }),
    student(7, { email: 's3@school.test' }), student(8, { lrn: '100000000003' }),
    teacher(9, { department: 'd'.repeat(121) }), teacher(10, { lrn: '1' }) ] });
  assert.deepEqual(statuses(res.body), ['exists', 'failed:lrn_taken', 'sent', 'failed:lrn_required', 'failed:invalid_email',
    'failed:invalid_name', 'failed:duplicate_email', 'failed:duplicate_lrn', 'failed:invalid_department', 'sent']);
  assert.deepEqual(res.body.results.map(r => r.line), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(calls.provision[0], { name: 'Ana Cruz', email: 's3@school.test', role: 'student', department: null, lrn: '100000000003' });
  assert.deepEqual(calls.provision[1], { name: 'Teacher 10', email: 't10@school.test', role: 'teacher', department: 'Science', lrn: null });
  assert.deepEqual(calls.existing, [['s1@school.test', 's2@school.test', 's3@school.test', 't10@school.test']]);
  assert.deepEqual(calls.taken, [['100000000001', '100000000002', '100000000003']]);
  assert.deepEqual(calls.reserve, [[2, 100]]);
});

test('re-run safe: everything already there is skipped and nothing is reserved or sent', async () => {
  const rows = [student(1), teacher(2)];
  const { app, calls } = harness({ existing: ['s1@school.test', 't2@school.test'] });
  const res = await post(app, '/t', { rows });
  assert.deepEqual(statuses(res.body), ['exists', 'exists']);
  assert.equal(calls.reserve.length, 0);
  assert.equal(calls.provision.length, 0);
  assert.equal(res.body.stopped, null);
});

test('cap reached: only the granted rows are sent, the rest wait for the next hour', async () => {
  const { app, calls } = harness({ grant: 2 });
  const res = await post(app, '/t', { rows: [student(1), student(2), student(3), student(4)] });
  assert.deepEqual(statuses(res.body), ['sent', 'sent', 'pending:hourly_limit', 'pending:hourly_limit']);
  assert.equal(res.body.stopped, 'hourly_limit');
  assert.deepEqual(res.body.cap, { limit: 100, used: 2, resetsAt: '2026-12-03T08:00:00Z' });
  assert.equal(calls.release.length, 0);
  const none = harness({ grant: 0 });
  const zero = await post(none.app, '/t', { rows: [student(1)] });
  assert.deepEqual(statuses(zero.body), ['pending:hourly_limit']);
  assert.equal(none.calls.provision.length, 0);
});

test('the limit is the server setting, with a conservative default', async () => {
  for (const raw of [undefined, '', 'abc', '-1', '1.5', '1e3']) assert.equal(maxInvitesPerHour({ BULK_IMPORT_MAX_INVITES_PER_HOUR: raw }), DEFAULT_MAX_INVITES_PER_HOUR);
  assert.equal(maxInvitesPerHour({ BULK_IMPORT_MAX_INVITES_PER_HOUR: '0' }), 0);
  assert.equal(maxInvitesPerHour({ BULK_IMPORT_MAX_INVITES_PER_HOUR: ' 250 ' }), 250);
  assert.ok(DEFAULT_MAX_INVITES_PER_HOUR <= 30);
  const { app, calls } = harness({ env: { BULK_USER_IMPORT_ENABLED: '1' } });
  await post(app, '/t', { rows: [student(1)] });
  assert.deepEqual(calls.reserve, [[1, DEFAULT_MAX_INVITES_PER_HOUR]]);
});

test('partial failure: one row fails, the others are sent, unused sends are handed back, no raw text', async () => {
  const secret = 'duplicate key value violates unique constraint "profiles_pkey" s2@school.test';
  const { app, calls } = harness({ provision: row => {
    if (row.email === 's2@school.test') throw Object.assign(new Error(secret), { code: '23505', status: 500 });
    if (row.email === 's3@school.test') throw Object.assign(new Error('A user with this email address has already been registered'), { code: 'email_exists', status: 422 });
    if (row.email === 's4@school.test') return { lrnTaken: true };
    return { profile: {} };
  } });
  const res = await post(app, '/t', { rows: [student(1), student(2), student(3), student(4), student(5)] });
  assert.deepEqual(statuses(res.body), ['sent', 'failed:invite_failed', 'exists', 'failed:lrn_taken', 'sent']);
  assert.deepEqual(calls.release, [[7, 3]]);
  assert.equal(res.body.cap.used, 2);
  const everything = JSON.stringify(res.body) + calls.logs.join('\n');
  assert.ok(!everything.includes(secret) && !everything.includes('duplicate key'));
  assert.ok(!calls.logs.join('\n').includes('@school.test'), 'no email in the logs');
  assert.match(calls.logs.join('\n'), /row failed admin=.* line=3 code=23505 status=500/);
});

test('Supabase email limit: that row and every row not started yet wait, and their sends are handed back', async () => {
  let n = 0;
  const { app, calls } = harness({ provision: () => { n += 1; if (n === 2) throw Object.assign(new Error('email rate limit exceeded'), { status: 429, code: 'over_email_send_rate_limit' }); return { profile: {} }; } });
  const rows = Array.from({ length: 12 }, (_, i) => student(i));
  const res = await post(app, '/t', { rows });
  assert.equal(res.body.stopped, 'email_limit');
  const sent = res.body.results.filter(r => r.status === 'sent').length;
  const waiting = res.body.results.filter(r => r.status === 'pending' && r.code === 'email_limit').length;
  assert.equal(sent + waiting, 12);
  assert.ok(waiting >= 7, `waiting ${waiting}`);
  assert.deepEqual(calls.release, [[7, 12 - sent]]);
});

test('time budget: rows not started in time come back as not processed', async () => {
  let t = 0;
  const { app } = harness({ now: () => t, budgetMs: 1000, provision: () => { t += 400; return { profile: {} }; } });
  const res = await post(app, '/t', { rows: Array.from({ length: 20 }, (_, i) => student(i)) });
  assert.equal(res.body.stopped, 'time');
  const left = res.body.results.filter(r => r.code === 'not_processed').length;
  assert.ok(left > 0 && left < 20, `left ${left}`);
  assert.equal(res.body.results.filter(r => r.status === 'sent').length + left, 20);
});

test('friendly errors only when a lookup or the cap fails; nothing is sent', async () => {
  for (const [opts, code] of [[{ lookupFails: true }, 'lookup_failed'], [{ reserveFails: true }, 'cap_unavailable']]) {
    const { app, calls } = harness(opts);
    const res = await post(app, '/t', { rows: [student(1)] });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, code);
    assert.match(res.body.error, /Nothing was sent/);
    assert.ok(!JSON.stringify(res.body).includes('raw db text'));
    assert.ok(!calls.logs.join('\n').includes('raw db text'));
    assert.equal(calls.provision.length, 0);
  }
});

test('check: targeted lookups for up to 200 emails and LRNs', async () => {
  const { app, calls } = harness({ existing: ['a@school.test'], taken: ['123456789012'] });
  const res = await post(app, '/t/check', { emails: [' A@School.test ', 'a@school.test', 'bad', 'b@school.test'], lrns: ['123456789012', 'x'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { existing: ['a@school.test'], lrnTaken: ['123456789012'] });
  assert.deepEqual(calls.existing, [['a@school.test', 'b@school.test']]);
  const big = await post(app, '/t/check', { emails: Array.from({ length: CHECK_SIZE + 1 }, (_, i) => `u${i}@s.test`) });
  assert.equal(big.status, 400);
  const failing = harness({ lookupFails: true });
  const bad = await post(failing.app, '/t/check', { emails: ['a@school.test'] });
  assert.deepEqual([bad.status, bad.body.code], [503, 'lookup_failed']);
});

test('the default send path is the single invite\'s own provisionInvite (same invitation)', async () => {
  process.env.APP_URL = 'https://portal.example.test/';
  const log = [];
  const insert = (table, row) => { log.push(['insert', table, row.role ?? row.lrn]);
    return { select: () => ({ single: async () => ({ data: row, error: null }) }), then: r => r({ error: null }) }; };
  const client = {
    auth: { admin: {
      listUsers: () => { throw new Error('listUsers must never be called'); },
      generateLink: async ({ type, email }) => { log.push(['generateLink', type, email]); return { data: { user: { id: 'new-id', app_metadata: {} } }, error: null }; },
      updateUserById: async (_id, attrs) => { log.push(['intended_role', attrs.app_metadata.intended_role]); return { error: null }; },
      inviteUserByEmail: async (email, opts) => { log.push(['inviteUserByEmail', email, opts.redirectTo, opts.data.portal_role]); return { error: null }; },
    } },
    from: table => ({ insert: row => insert(table, row) }),
  };
  const router = createAdminBulkImportRouter({ env: ON, log: { log() {}, error() {} }, getClient: () => client,
    auth: (req, _res, next) => { req.user = { id: adminId, role: 'main_admin' }; next(); },
    lookups: { existingEmails: async () => new Set(), takenLrns: async () => new Set() },
    cap: { reserve: async n => ({ granted: n, reservation_id: 1, used: n }), release: async () => {} } });
  const app = express();
  app.use(express.json());
  app.use('/t', router);
  const res = await post(app, '/t', { rows: [student(1)] });
  assert.deepEqual(statuses(res.body), ['sent']);
  assert.deepEqual(log, [['generateLink', 'invite', 's1@school.test'], ['intended_role', 'student'],
    ['insert', 'profiles', 'guest'], ['insert', 'students', '100000000001'],
    ['inviteUserByEmail', 's1@school.test', 'https://portal.example.test/setup-password', 'student']]);
});

test('cleanRow and rowProblem directly', () => {
  assert.deepEqual(cleanRow({ role: ' TEACHER ', name: ' A ', email: ' X@Y.Z ', lrn: '123', department: ' D ', line: 0 }),
    { line: null, name: 'A', email: 'x@y.z', role: 'teacher', lrn: '', department: 'D' });
  assert.equal(rowProblem(cleanRow({ role: 'student', name: 'n'.repeat(121), email: 'a@b.c', lrn: '123456789012' })), 'invalid_name');
  assert.equal(rowProblem(cleanRow({ role: 'student', name: 'A', email: 'a@b.c', lrn: '123456789012' })), null);
});
