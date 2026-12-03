// Feature C: admin bulk import of Student and Teacher accounts. Rules, file
// reading, the two requests and every sentence the dialog shows. Row checks
// reuse the Create User rules (validateUserForm); the server checks again.
import { supabase } from '../../../../../config/supabase';
import { API_BASE } from '../../../../../lib/backendApi';
import { friendlyError } from '../../../../../lib/friendlyError';
import { validateUserForm } from '../userForm';
import { parseCsv, toCsv } from './csv';

/** OFF unless VITE_BULK_USER_IMPORT_ENABLED is exactly '1' (read at call time). */
export const bulkUserImportEnabled = (env = import.meta.env) => env?.VITE_BULK_USER_IMPORT_ENABLED === '1';

export const MAX_ROWS = 2000;
export const MAX_FILE_BYTES = 1024 * 1024;
export const CHUNK_SIZE = 50;
export const CHECK_SIZE = 200;
export const IMPORT_ROLES = Object.freeze(['student', 'teacher']);
export const TEXT_LIMIT = 120;
export const COLUMNS = Object.freeze(['role', 'full_name', 'email', 'lrn', 'department']);
const REQUIRED_COLUMNS = ['role', 'full_name', 'email'];
const ALIASES = Object.freeze({ name: 'full_name' });

export const TEMPLATE_NAME = 'eduscribe-user-import-template.csv';
export const templateCsv = () => toCsv([COLUMNS]);

export const FILE_MESSAGES = Object.freeze({
  notCsv: 'Choose a .csv file. In Excel, use File > Save As > CSV UTF-8.',
  tooLarge: 'This file is larger than 1 MB. Split it into smaller files.',
  empty: 'This file has no rows to import.',
  columns: 'The file needs the columns role, full_name and email. Download the template to see the layout.',
  tooManyRows: `This file has more than ${MAX_ROWS} rows. Split it into smaller files.`,
  unreadable: "This file couldn't be read. Save it again as CSV UTF-8 and try again.",
  unclosedQuote: 'A quote mark in this file is never closed. Check the file in Excel, save it again and try again.',
});

export const ROW_MESSAGES = Object.freeze({
  roleMissing: 'Enter the role: Student or Teacher.',
  role_not_allowed: 'Only Student or Teacher accounts can be imported.',
  invalid_name: `Enter the full name (up to ${TEXT_LIMIT} characters).`,
  invalid_email: 'Enter a valid email address.',
  lrn_required: 'A 12-digit LRN is required for a student.',
  invalid_department: `Keep the department under ${TEXT_LIMIT} characters.`,
  duplicate_email: 'This email appears more than once in the file.',
  duplicate_lrn: 'This LRN appears more than once in the file.',
  lrn_taken: 'This LRN is already used by another student.',
  invite_failed: 'The invitation could not be sent. No account was added. Try this row again.',
  hourly_limit: "Not sent yet: this hour's sending limit was reached.",
  email_limit: "Not sent yet: the email service's hourly limit was reached.",
  unconfirmed: "We couldn't confirm this row. Import the same file again to finish it.",
  stopped: 'Not sent: the import was stopped.',
});
export const rowReason = code => ROW_MESSAGES[code] ?? ROW_MESSAGES.invite_failed;

const REQUEST_MESSAGES = Object.freeze({
  bulk_import_disabled: 'Importing users is not available.',
  invalid_request: 'The import request was not valid. Check the file and try again.',
  lookup_failed: "Existing accounts couldn't be checked. Nothing was sent. Try again in a moment.",
  cap_unavailable: "The sending limit couldn't be checked. Nothing was sent. Try again in a moment.",
  network: "We couldn't reach EduScribe. Check your connection, then try again.",
  session: 'Your session has ended. Please sign in again.',
});
export const requestErrorMessage = error => friendlyError(error, { overrides: REQUEST_MESSAGES,
  fallback: 'The import could not continue. Try again in a moment.' });

const header = cell => ALIASES[cell.trim().toLowerCase().replace(/[\s-]+/g, '_')] ?? cell.trim().toLowerCase().replace(/[\s-]+/g, '_');
// Control characters (tabs and line breaks inside quotes too) become nothing.
// eslint-disable-next-line no-control-regex
const tidy = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();

function decode(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  // Excel's plain "CSV" is Windows-1252, not UTF-8: names like Peña still read right.
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}

/**
 * Read a chosen file into rows. Never throws.
 * @returns {{ error: string } | { rows: object[] }}
 */
export async function readImportFile(file) {
  if (!file) return { error: FILE_MESSAGES.empty };
  if (!/\.csv$/i.test(file.name || '')) return { error: FILE_MESSAGES.notCsv };
  if (file.size > MAX_FILE_BYTES) return { error: FILE_MESSAGES.tooLarge };
  let text;
  try { text = decode(await file.arrayBuffer()); } catch { return { error: FILE_MESSAGES.unreadable }; }
  return parseImportText(text);
}

export function parseImportText(text) {
  const { records, unclosedQuote } = parseCsv(text);
  if (unclosedQuote) return { error: FILE_MESSAGES.unclosedQuote };
  if (records.length === 0) return { error: FILE_MESSAGES.empty };
  const columns = records[0].map(header);
  if (!REQUIRED_COLUMNS.every(c => columns.includes(c))) return { error: FILE_MESSAGES.columns };
  const body = records.slice(1);
  if (body.length === 0) return { error: FILE_MESSAGES.empty };
  if (body.length > MAX_ROWS) return { error: FILE_MESSAGES.tooManyRows };
  const at = name => columns.indexOf(name);
  const cell = (record, name) => (at(name) === -1 ? '' : tidy(record[at(name)]));
  return { rows: body.map((record, i) => ({
    line: i + 2,
    role: cell(record, 'role').toLowerCase(),
    name: cell(record, 'full_name'),
    email: cell(record, 'email').toLowerCase(),
    lrn: cell(record, 'lrn'),
    department: cell(record, 'department'),
    original: record,
    columns: records[0],
  })) };
}

/** The first problem with one row, as a sentence; null when it is fine. */
export function rowIssue(row) {
  if (!row.role) return ROW_MESSAGES.roleMissing;
  if (!IMPORT_ROLES.includes(row.role)) return ROW_MESSAGES.role_not_allowed;
  const [first] = validateUserForm({ name: row.name, email: row.email, role: row.role, lrn: row.lrn, editing: false });
  if (first) return first.message;
  if (row.name.length > TEXT_LIMIT) return ROW_MESSAGES.invalid_name;
  if (row.role === 'teacher' && row.department.length > TEXT_LIMIT) return ROW_MESSAGES.invalid_department;
  return null;
}

/** Ready / Needs fixing for every row, before the server check. */
export function reviewRows(rows) {
  const emails = new Map();
  const lrns = new Map();
  return rows.map(row => {
    let reason = rowIssue(row);
    if (!reason && emails.has(row.email)) reason = `This email is already on row ${emails.get(row.email)}.`;
    if (!reason && row.role === 'student' && lrns.has(row.lrn)) reason = `This LRN is already on row ${lrns.get(row.lrn)}.`;
    if (!reason) {
      emails.set(row.email, row.line);
      if (row.role === 'student') lrns.set(row.lrn, row.line);
    }
    return { ...row, status: reason ? 'fix' : 'ready', reason };
  });
}

/** After the server check: existing emails are skipped, taken LRNs need fixing. */
export function applyCheck(rows, existing, lrnTaken) {
  const known = new Set(existing);
  const taken = new Set(lrnTaken);
  return rows.map(row => {
    if (row.status !== 'ready') return row;
    if (known.has(row.email)) return { ...row, status: 'exists', reason: null };
    if (row.role === 'student' && taken.has(row.lrn)) return { ...row, status: 'fix', reason: ROW_MESSAGES.lrn_taken };
    return row;
  });
}

export const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Only what the invite needs: no passwords, nothing else from the file. */
export const toPayloadRow = row => ({ line: row.line, role: row.role, name: row.name, email: row.email,
  lrn: row.role === 'student' ? row.lrn : '', department: row.role === 'teacher' ? row.department : '' });

const KNOWN_CODES = new Set(Object.keys(REQUEST_MESSAGES));

async function post(path, payload, { fetchImpl = fetch, getSession = () => supabase.auth.getSession() } = {}) {
  let token;
  try { token = (await getSession())?.data?.session?.access_token; } catch { token = null; }
  if (!token) throw Object.assign(new Error('session'), { code: 'session' });
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/api/admin/users/bulk-import${path}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
  } catch {
    throw Object.assign(new Error('network'), { code: 'network', unconfirmed: true });
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error('bulk import failed'), { status: response.status,
      code: typeof body?.code === 'string' && KNOWN_CODES.has(body.code) ? body.code : undefined });
  }
  if (!body || typeof body !== 'object') throw Object.assign(new Error('empty'), { status: 502 });
  return body;
}

export async function checkExisting(rows, options) {
  const body = await post('/check', { emails: rows.map(r => r.email), lrns: rows.filter(r => r.role === 'student').map(r => r.lrn) }, options);
  return { existing: Array.isArray(body.existing) ? body.existing : [], lrnTaken: Array.isArray(body.lrnTaken) ? body.lrnTaken : [] };
}

export async function sendChunk(rows, options) {
  const body = await post('', { rows: rows.map(toPayloadRow) }, options);
  if (!Array.isArray(body.results) || body.results.length !== rows.length) throw Object.assign(new Error('shape'), { status: 502, unconfirmed: true });
  return { results: body.results, stopped: typeof body.stopped === 'string' ? body.stopped : null,
    resetsAt: typeof body.cap?.resetsAt === 'string' ? body.cap.resetsAt : null };
}

/** The failed and not-sent rows as they were in the file, plus a reason column. */
export function failedRowsCsv(rows) {
  const columns = rows[0]?.columns ?? COLUMNS;
  return toCsv([[...columns, 'reason'], ...rows.map(r => [...columns.map((_, i) => r.original?.[i] ?? ''), r.reason ?? ''])]);
}

export function downloadCsv(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
