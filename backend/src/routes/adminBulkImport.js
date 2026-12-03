// ============================================
// FILE: backend/src/routes/adminBulkImport.js
// Feature C: admin bulk import of Student and Teacher accounts.
//
//   POST /api/admin/users/bulk-import/check  { emails, lrns }  (up to 200 each)
//        -> which emails already have an account, which LRNs are taken.
//   POST /api/admin/users/bulk-import        { rows }  (up to 50)
//        -> one result per row: sent | exists | failed | pending.
//
// Off unless BULK_USER_IMPORT_ENABLED is exactly '1' (checked first, before
// the token). Admins only (main_admin, from the profile, never from the body).
// Each new row goes through provisionInvite, the same code as the single
// invite. Duplicates are found with targeted lookups (.in on email / lrn),
// never by listing every account. Sends are capped per rolling hour in the
// database (eduscribe_bulk_invite_reserve_v1); unused sends are handed back.
// Responses carry codes and sentences written here; provider and database
// text is never returned or logged, and neither are emails.
// ============================================

import { Router } from 'express';
import { adminClient, requireAuth } from '../middleware/requireAuth.js';
import { EMAIL, LRN_PATTERN, isEmailRateLimit, provisionInvite } from './onboarding.js';

export const bulkImportEnabled = env => env?.BULK_USER_IMPORT_ENABLED === '1';

export const IMPORT_ROLES = Object.freeze(['student', 'teacher']);
export const CHUNK_SIZE = 50;
export const CHECK_SIZE = 200;
const IN_BATCH = 100;
export const DEFAULT_MAX_INVITES_PER_HOUR = 20;
// Stop starting new rows after this; a chunk then ends well inside Vercel's 120 s.
export const TIME_BUDGET_MS = 60_000;
const CONCURRENCY = 5;
export const LIMITS = Object.freeze({ name: 120, department: 120, email: 254 });

/** BULK_IMPORT_MAX_INVITES_PER_HOUR as a whole number; anything else is the default. */
export function maxInvitesPerHour(env) {
  const raw = String(env?.BULK_IMPORT_MAX_INVITES_PER_HOUR ?? '').trim();
  return /^\d{1,6}$/.test(raw) ? Number(raw) : DEFAULT_MAX_INVITES_PER_HOUR;
}

const SAFE = Object.freeze({
  bulk_import_disabled: [404, 'Importing users is not available.'],
  invalid_request: [400, 'The import request was not valid. Check the file and try again.'],
  lookup_failed: [503, 'Existing accounts could not be checked. Nothing was sent. Try again in a moment.'],
  cap_unavailable: [503, 'The sending limit could not be checked. Nothing was sent. Try again in a moment.'],
});
const send = (res, code) => {
  const [status, error] = SAFE[code];
  res.set('Cache-Control', 'no-store');
  return res.status(status).json({ code, error });
};

// Control characters (tabs and line breaks too) become nothing.
// eslint-disable-next-line no-control-regex
const clean = value => (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f]/g, '').trim();

export function cleanRow(row) {
  const role = clean(row?.role).toLowerCase();
  return {
    line: Number.isInteger(row?.line) && row.line > 0 && row.line < 100000 ? row.line : null,
    name: clean(row?.name),
    email: clean(row?.email).toLowerCase(),
    role,
    lrn: role === 'student' ? clean(row?.lrn) : '',
    department: role === 'teacher' ? clean(row?.department) : '',
  };
}

/** The first problem with a cleaned row, as a code; null when it can be sent. */
export function rowProblem(row) {
  if (!IMPORT_ROLES.includes(row.role)) return 'role_not_allowed';
  if (!row.name || row.name.length > LIMITS.name) return 'invalid_name';
  if (row.email.length > LIMITS.email || !EMAIL.test(row.email)) return 'invalid_email';
  if (row.role === 'student' && !LRN_PATTERN.test(row.lrn)) return 'lrn_required';
  if (row.department.length > LIMITS.department) return 'invalid_department';
  return null;
}

async function inBatches(values, lookup) {
  const found = new Set();
  for (let i = 0; i < values.length; i += IN_BATCH) {
    for (const value of await lookup(values.slice(i, i + IN_BATCH))) found.add(value);
  }
  return found;
}

const defaultLookups = getClient => ({
  existingEmails: emails => inBatches(emails, async batch => {
    const { data, error } = await getClient().from('profiles').select('email').in('email', batch);
    if (error) throw error;
    return (data || []).map(r => String(r.email || '').toLowerCase());
  }),
  takenLrns: lrns => inBatches(lrns, async batch => {
    const { data, error } = await getClient().from('students').select('lrn').in('lrn', batch);
    if (error) throw error;
    return (data || []).map(r => String(r.lrn));
  }),
});

const defaultCap = getClient => ({
  reserve: async (requested, limit) => {
    const { data, error } = await getClient().rpc('eduscribe_bulk_invite_reserve_v1', { p_requested: requested, p_limit: limit });
    if (error) throw error;
    return data;
  },
  release: async (reservationId, unused) => {
    const { error } = await getClient().rpc('eduscribe_bulk_invite_release_v1', { p_reservation_id: reservationId, p_unused: unused });
    if (error) throw error;
  },
});

// Supabase answers this when an auth account already uses the email.
const isEmailTaken = err => err?.code === 'email_exists' || err?.code === 'user_already_exists';
const stringList = (value, max) => (Array.isArray(value) && value.length <= max && value.every(v => typeof v === 'string') ? value : null);

export function createAdminBulkImportRouter({ env = process.env, auth = requireAuth(['main_admin']),
  getClient = adminClient, lookups, cap, provision = (client, row) => provisionInvite(client, row), now = Date.now,
  budgetMs = TIME_BUDGET_MS, log = console } = {}) {
  const router = Router();
  const lookupApi = () => (lookups ??= defaultLookups(getClient));
  const capApi = () => (cap ??= defaultCap(getClient));

  router.use((_req, res, next) => (bulkImportEnabled(env) ? next() : send(res, 'bulk_import_disabled')));
  router.use(auth);

  router.post('/check', async (req, res) => {
    const emails = stringList(req.body?.emails, CHECK_SIZE);
    const lrns = stringList(req.body?.lrns ?? [], CHECK_SIZE);
    if (!emails || !lrns) return send(res, 'invalid_request');
    const wanted = [...new Set(emails.map(e => clean(e).toLowerCase()).filter(e => EMAIL.test(e)))];
    const wantedLrns = [...new Set(lrns.map(clean).filter(l => LRN_PATTERN.test(l)))];
    try {
      const existing = await lookupApi().existingEmails(wanted);
      const taken = wantedLrns.length ? await lookupApi().takenLrns(wantedLrns) : new Set();
      res.set('Cache-Control', 'no-store');
      return res.json({ existing: [...existing], lrnTaken: [...taken] });
    } catch (err) {
      log.error(`[bulk-import] check failed admin=${req.user?.id} code=${err?.code ?? 'unknown'}`);
      return send(res, 'lookup_failed');
    }
  });

  router.post('/', async (req, res) => {
    const input = req.body?.rows;
    if (!Array.isArray(input) || input.length < 1 || input.length > CHUNK_SIZE) return send(res, 'invalid_request');
    const started = now();
    const rows = input.map(cleanRow);
    const results = new Array(rows.length);
    const fail = (i, code) => { results[i] = { status: 'failed', code }; };

    const emails = new Set();
    const lrns = new Set();
    const todo = [];
    rows.forEach((row, i) => {
      const problem = rowProblem(row);
      if (problem) return fail(i, problem);
      if (emails.has(row.email)) return fail(i, 'duplicate_email');
      if (row.lrn && lrns.has(row.lrn)) return fail(i, 'duplicate_lrn');
      emails.add(row.email);
      if (row.lrn) lrns.add(row.lrn);
      return todo.push(i);
    });

    let existing;
    let taken;
    try {
      existing = await lookupApi().existingEmails([...emails]);
      taken = lrns.size ? await lookupApi().takenLrns([...lrns]) : new Set();
    } catch (err) {
      log.error(`[bulk-import] lookup failed admin=${req.user?.id} code=${err?.code ?? 'unknown'}`);
      return send(res, 'lookup_failed');
    }
    const fresh = todo.filter(i => {
      if (existing.has(rows[i].email)) { results[i] = { status: 'exists' }; return false; }
      if (rows[i].lrn && taken.has(rows[i].lrn)) { fail(i, 'lrn_taken'); return false; }
      return true;
    });

    const limit = maxInvitesPerHour(env);
    let grant = { granted: 0, reservation_id: null, used: null, limit, resets_at: null };
    if (fresh.length) {
      try {
        grant = await capApi().reserve(fresh.length, limit);
      } catch (err) {
        log.error(`[bulk-import] cap reserve failed admin=${req.user?.id} code=${err?.code ?? 'unknown'}`);
        return send(res, 'cap_unavailable');
      }
    }
    const granted = Math.max(0, Math.min(Number(grant?.granted) || 0, fresh.length));
    const queue = fresh.slice(0, granted);
    for (const i of fresh.slice(granted)) results[i] = { status: 'pending', code: 'hourly_limit' };

    let stopped = granted < fresh.length ? 'hourly_limit' : null;
    let sent = 0;
    const worker = async () => {
      while (queue.length) {
        if (stopped === 'email_limit') return;
        if (now() - started > budgetMs) { stopped ??= 'time'; return; }
        const i = queue.shift();
        const { name, email, role, lrn, department } = rows[i];
        try {
          const outcome = await provision(getClient(), { name, email, role, department: department || null, lrn: lrn || null });
          if (outcome?.lrnTaken) fail(i, 'lrn_taken');
          else { results[i] = { status: 'sent' }; sent += 1; }
        } catch (err) {
          if (isEmailTaken(err)) results[i] = { status: 'exists' };
          else if (isEmailRateLimit(err)) { results[i] = { status: 'pending', code: 'email_limit' }; stopped = 'email_limit'; }
          else {
            fail(i, 'invite_failed');
            log.error(`[bulk-import] row failed admin=${req.user?.id} line=${rows[i].line ?? '-'} code=${err?.code ?? 'unknown'} status=${err?.status ?? '-'}`);
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    const leftCode = stopped === 'email_limit' ? 'email_limit' : 'not_processed';
    for (const i of queue) results[i] = { status: 'pending', code: leftCode };

    const unused = granted - sent;
    if (unused > 0 && grant.reservation_id != null) {
      try {
        await capApi().release(grant.reservation_id, unused);
      } catch (err) {
        log.error(`[bulk-import] cap release failed admin=${req.user?.id} code=${err?.code ?? 'unknown'}`);
      }
    }

    const count = status => results.filter(r => r.status === status).length;
    log.log(`[bulk-import] chunk admin=${req.user?.id} rows=${rows.length} sent=${sent} exists=${count('exists')}`
      + ` failed=${count('failed')} pending=${count('pending')} stopped=${stopped ?? '-'} in ${((now() - started) / 1000).toFixed(1)}s`);
    res.set('Cache-Control', 'no-store');
    return res.json({
      results: rows.map((row, i) => ({ line: row.line, ...results[i] })),
      cap: { limit, used: grant.used == null ? null : Math.max(0, grant.used - unused), resetsAt: grant.resets_at ?? null },
      stopped,
    });
  });

  return router;
}
