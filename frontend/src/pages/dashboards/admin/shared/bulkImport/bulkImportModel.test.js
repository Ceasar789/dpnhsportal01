import { describe, expect, it, vi } from 'vitest';
import { parseCsv } from './csv';
import {
  applyCheck, bulkUserImportEnabled, checkExisting, chunk, COLUMNS, failedRowsCsv, FILE_MESSAGES, MAX_ROWS, parseImportText,
  readImportFile, requestErrorMessage, reviewRows, ROW_MESSAGES, rowIssue, sendChunk, templateCsv, toPayloadRow,
} from './bulkImportModel';

vi.mock('../../../../../config/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'admin-token' } } }) } } }));

const HEAD = 'role,full_name,email,lrn,department';
const file = (text, name = 'users.csv', bytes) => ({ name, size: bytes ?? text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const rows = text => parseImportText(`${HEAD}\r\n${text}`).rows;
const row = extra => ({ line: 2, role: 'student', name: 'Ana Cruz', email: 'ana@school.test', lrn: '123456789012', department: '', ...extra });

describe('flag', () => {
  it('is on only for exactly "1"', () => {
    expect(bulkUserImportEnabled({ VITE_BULK_USER_IMPORT_ENABLED: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', '1 ', 1]) expect(bulkUserImportEnabled({ VITE_BULK_USER_IMPORT_ENABLED: value })).toBe(false);
    expect(bulkUserImportEnabled(undefined)).toBe(false);
  });
});

describe('template', () => {
  it('is the header only (no sample rows that could be sent by mistake)', () => {
    expect(parseCsv(templateCsv()).records).toEqual([COLUMNS]);
    expect(templateCsv()).toBe(`\uFEFF${HEAD}\r\n`);
  });
});

describe('reading a file', () => {
  it('refuses a non-CSV name, a big file and an empty file', async () => {
    expect(await readImportFile(file(HEAD, 'users.xlsx'))).toEqual({ error: FILE_MESSAGES.notCsv });
    expect(await readImportFile(file(HEAD, 'users.csv', 1024 * 1024 + 1))).toEqual({ error: FILE_MESSAGES.tooLarge });
    expect(await readImportFile(file(`${HEAD}\r\n\r\n`))).toEqual({ error: FILE_MESSAGES.empty });
    expect(await readImportFile(file(''))).toEqual({ error: FILE_MESSAGES.empty });
    expect(await readImportFile(null)).toEqual({ error: FILE_MESSAGES.empty });
  });

  it('an Excel CSV UTF-8 file: BOM, CRLF, quoted commas, trailing blank lines', async () => {
    const read = await readImportFile(file(`\uFEFF${HEAD}\r\nStudent,"Cruz, Ana",ANA@School.test ,123456789012,\r\nTeacher,Ben Peña,ben@school.test,,"Math, Grade 8"\r\n\r\n,,,,\r\n`));
    expect(read.rows.map(r => ({ line: r.line, role: r.role, name: r.name, email: r.email, lrn: r.lrn, department: r.department }))).toEqual([
      { line: 2, role: 'student', name: 'Cruz, Ana', email: 'ana@school.test', lrn: '123456789012', department: '' },
      { line: 3, role: 'teacher', name: 'Ben Peña', email: 'ben@school.test', lrn: '', department: 'Math, Grade 8' }]);
  });

  it('a plain Excel "CSV" (Windows-1252) still reads names like Peña', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(`${HEAD}\r\nteacher,Pe`), 0xf1, ...new TextEncoder().encode('a,p@s.test,,\r\n')]);
    const read = await readImportFile({ name: 'x.CSV', size: bytes.length, arrayBuffer: async () => bytes.buffer });
    expect(read.rows[0].name).toBe('Peña');
  });

  it('headers: any case and spacing, extra columns ignored, "name" accepted; missing ones refused', () => {
    const read = parseImportText('Email, Full Name ,ROLE,notes\r\na@b.co,Ana,teacher,hello');
    expect(read.rows[0]).toMatchObject({ email: 'a@b.co', name: 'Ana', role: 'teacher', lrn: '', department: '' });
    expect(parseImportText('name,email,role\r\nAna,a@b.co,teacher').rows[0].name).toBe('Ana');
    expect(parseImportText('full_name,email\r\nAna,a@b.co')).toEqual({ error: FILE_MESSAGES.columns });
  });

  it(`at most ${MAX_ROWS} rows`, () => {
    const line = 'teacher,T,t@s.test,,\r\n';
    expect(parseImportText(`${HEAD}\r\n${line.repeat(MAX_ROWS)}`).rows).toHaveLength(MAX_ROWS);
    expect(parseImportText(`${HEAD}\r\n${line.repeat(MAX_ROWS + 1)}`)).toEqual({ error: FILE_MESSAGES.tooManyRows });
  });

  it('a quote that is never closed is refused', () => {
    expect(parseImportText(`${HEAD}\r\nteacher,"Ana,a@b.co,,`)).toEqual({ error: FILE_MESSAGES.unclosedQuote });
  });

  it('control characters are removed from cells', () => {
    expect(rows('teacher,"Ana\u0007\tCruz",a@b.co,,')[0].name).toBe('AnaCruz');
  });
});

describe('row rules (the Create User rules, plus Student/Teacher only)', () => {
  it.each([
    [{}, null],
    [{ role: '' }, ROW_MESSAGES.roleMissing],
    [{ role: 'main_admin' }, ROW_MESSAGES.role_not_allowed],
    [{ role: 'admin' }, ROW_MESSAGES.role_not_allowed],
    [{ role: 'principal' }, ROW_MESSAGES.role_not_allowed],
    [{ name: '' }, 'Enter the full name.'],
    [{ email: '' }, 'Enter the email address.'],
    [{ email: 'ana@school' }, 'Enter a valid email address, for example JuanDelacruz@gmail.com.'],
    [{ lrn: '' }, "Enter the student's 12-digit LRN."],
    [{ lrn: '1.08123E+11' }, 'Digits only (0-9).'],
    [{ lrn: '12345678901' }, "The LRN must be 12 digits. You've entered 11."],
    [{ role: 'teacher', lrn: '' }, null],
    [{ name: 'n'.repeat(121) }, ROW_MESSAGES.invalid_name],
    [{ role: 'teacher', department: 'd'.repeat(121) }, ROW_MESSAGES.invalid_department],
  ])('%j -> %s', (patch, message) => {
    expect(rowIssue(row(patch))).toBe(message);
  });

  it('review marks duplicates inside the file against the first row', () => {
    const reviewed = reviewRows([row(), row({ line: 3, lrn: '999999999999' }), row({ line: 4, email: 'b@school.test' }), row({ line: 5, role: 'x' })]);
    expect(reviewed.map(r => [r.status, r.reason])).toEqual([['ready', null], ['fix', 'This email is already on row 2.'],
      ['fix', 'This LRN is already on row 2.'], ['fix', ROW_MESSAGES.role_not_allowed]]);
  });

  it('the server check: existing emails are skipped, taken LRNs need fixing', () => {
    const reviewed = reviewRows([row(), row({ line: 3, email: 'b@school.test', lrn: '222222222222' }), row({ line: 4, email: 'c@school.test', lrn: '333333333333' }), row({ line: 5, role: '' })]);
    expect(applyCheck(reviewed, ['ana@school.test'], ['222222222222']).map(r => r.status)).toEqual(['exists', 'fix', 'ready', 'fix']);
  });

  it('the payload carries only the invite fields', () => {
    expect(toPayloadRow({ ...row({ department: 'x' }), original: ['secret'], columns: ['c'], status: 'ready' }))
      .toEqual({ line: 2, role: 'student', name: 'Ana Cruz', email: 'ana@school.test', lrn: '123456789012', department: '' });
    expect(toPayloadRow(row({ role: 'teacher', department: 'Sci' })).lrn).toBe('');
  });

  it('chunks of 50', () => {
    expect(chunk(Array.from({ length: 120 }, (_, i) => i), 50).map(c => c.length)).toEqual([50, 50, 20]);
  });
});

describe('requests', () => {
  it('check and send post to the bulk route with the session token', async () => {
    const fetchImpl = vi.fn(async (_url, init) => ({ ok: true, json: async () => (JSON.parse(init.body).rows
      ? { results: [{ status: 'sent' }], stopped: null, cap: { resetsAt: null } } : { existing: ['ana@school.test'], lrnTaken: [] }) }));
    expect(await checkExisting([row()], { fetchImpl })).toEqual({ existing: ['ana@school.test'], lrnTaken: [] });
    expect(fetchImpl.mock.calls[0][0]).toMatch(/\/api\/admin\/users\/bulk-import\/check$/);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer admin-token');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ emails: ['ana@school.test'], lrns: ['123456789012'] });
    expect(await sendChunk([row()], { fetchImpl })).toEqual({ results: [{ status: 'sent' }], stopped: null, resetsAt: null });
    expect(fetchImpl.mock.calls[1][0]).toMatch(/\/api\/admin\/users\/bulk-import$/);
  });

  it.each([
    [404, { code: 'bulk_import_disabled', error: 'RAW' }, 'Importing users is not available.'],
    [503, { code: 'lookup_failed', error: 'relation "profiles" RAW' }, "Existing accounts couldn't be checked. Nothing was sent. Try again in a moment."],
    [503, { code: 'cap_unavailable' }, "The sending limit couldn't be checked. Nothing was sent. Try again in a moment."],
    [401, { error: 'Invalid or expired session.' }, 'Your session has ended. Please sign in again.'],
    [403, { error: 'Your account may not do this.' }, "You don't have permission to do that."],
    [500, { code: 'secret_internal', error: 'stack' }, 'The server had a problem. Please try again in a moment.'],
  ])('a %s answer becomes a sentence written here', async (status, body, message) => {
    const err = await sendChunk([row()], { fetchImpl: async () => ({ ok: false, status, json: async () => body }) }).catch(e => e);
    expect(requestErrorMessage(err)).toBe(message);
  });

  it('a network failure and a reply of the wrong shape are "unconfirmed"', async () => {
    const lost = await sendChunk([row()], { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }).catch(e => e);
    expect(lost.unconfirmed).toBe(true);
    expect(requestErrorMessage(lost)).toBe("We couldn't reach EduScribe. Check your connection, then try again.");
    const odd = await sendChunk([row(), row()], { fetchImpl: async () => ({ ok: true, json: async () => ({ results: [] }) }) }).catch(e => e);
    expect(odd.unconfirmed).toBe(true);
  });

  it('no session: nothing is sent', async () => {
    const fetchImpl = vi.fn();
    const err = await sendChunk([row()], { fetchImpl, getSession: async () => ({ data: { session: null } }) }).catch(e => e);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(requestErrorMessage(err)).toBe('Your session has ended. Please sign in again.');
  });
});

describe('failed rows download', () => {
  it('the original columns plus a reason, formula cells neutralised', () => {
    const [failed] = parseImportText(`${HEAD}\r\nadmin,=cmd|' /C calc'!A0,@x.test,+123,-dept`).rows;
    const text = failedRowsCsv([{ ...failed, reason: ROW_MESSAGES.role_not_allowed }]);
    expect(parseCsv(text).records).toEqual([[...COLUMNS, 'reason'],
      ['admin', "'=cmd|' /C calc'!A0", "'@x.test", "'+123", "'-dept", ROW_MESSAGES.role_not_allowed]]);
  });
});
