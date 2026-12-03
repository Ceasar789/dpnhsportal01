// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BulkUserImport from './BulkUserImport';
import { parseCsv } from './csv';

const h = vi.hoisted(() => ({ ctx: {} }));
vi.mock('../../AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../../../config/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'admin-token' } } }) } } }));

const HEAD = 'role,full_name,email,lrn,department';
const csvFile = (text, name = 'users.csv') => ({ name, size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const students = n => Array.from({ length: n }, (_, i) => `student,Student ${i},s${i}@school.test,${100000000000 + i},`).join('\r\n');
const ok = body => ({ ok: true, json: async () => body });

let fetchMock;
let downloads;
let server;
beforeEach(() => {
  vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', '1');
  h.ctx = { fetchUsers: vi.fn(), logActivity: vi.fn(async () => {}) };
  server = { existing: [], lrnTaken: [], reply: rows => ({ results: rows.map(() => ({ status: 'sent' })), stopped: null, cap: { resetsAt: null } }) };
  fetchMock = vi.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    return url.endsWith('/check') ? ok({ existing: server.existing, lrnTaken: server.lrnTaken }) : ok(await server.reply(body.rows));
  });
  vi.stubGlobal('fetch', fetchMock);
  downloads = [];
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: blob => { downloads.push(blob); return 'blob:x'; }, revokeObjectURL: () => {} }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const open = () => { render(<BulkUserImport className="btn" />); fireEvent.click(screen.getByRole('button', { name: 'Import users' })); };
const choose = text => fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [csvFile(text)] } });
const sendCalls = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/bulk-import'));
const blobText = blob => blob.text();
const confirmSend = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Send \d+ invitations?$/ }));
  const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog', { name: /Send \d+ invitation/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
};

describe('flag and opening', () => {
  it.each([[undefined], ['0'], ['true']])('flag %s: renders nothing', value => {
    vi.unstubAllEnvs();
    if (value !== undefined) vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', value);
    const { container } = render(<BulkUserImport className="btn" />);
    expect(container.innerHTML).toBe('');
  });

  it('opens the dialog on the choose step; the template is made in the browser', async () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Import users' })).toBeTruthy();
    expect(screen.getByText(/No passwords go in the file/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download template' }));
    expect(parseCsv(await blobText(downloads[0])).records).toEqual([['role', 'full_name', 'email', 'lrn', 'department']]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a bad file shows a friendly message and sends nothing', async () => {
    open();
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [csvFile('x', 'users.xlsx')] } });
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a .csv file. In Excel, use File > Save As > CSV UTF-8.');
    choose('full_name,email\r\nAna,a@b.co');
    expect((await screen.findByRole('alert')).textContent).toMatch(/needs the columns role, full_name and email/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('review', () => {
  it('marks every row Ready / Already exists / Needs fixing and filters them', async () => {
    server.existing = ['ben@school.test'];
    server.lrnTaken = ['222222222222'];
    open();
    choose(`${HEAD}\r\nstudent,Ana Cruz,ana@school.test,111111111111,\r\nteacher,Ben Uy,BEN@school.test,,Math\r\n`
      + 'main_admin,Cora Lim,cora@school.test,,\r\nstudent,Dan Go,dan@school.test,222222222222,\r\nstudent,=HYPERLINK("x"),eve@school.test,123,\r\n');
    await screen.findByText('Rows by status', { exact: false }).catch(() => null);
    const counts = await screen.findByRole('list', { name: 'Rows by status' });
    expect(counts.textContent).toBe('Ready 1Already exists 1Needs fixing 3');
    const table = screen.getByRole('table');
    const statuses = within(table).getAllByRole('row').slice(1).map(r => r.cells[3].textContent);
    expect(statuses).toEqual(['Ready', 'Already exists', 'Needs fixingOnly Student or Teacher accounts can be imported.',
      'Needs fixingThis LRN is already used by another student.', "Needs fixingThe LRN must be 12 digits. You've entered 3."]);
    expect(table.textContent).toContain('\'=HYPERLINK("x")');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ emails: ['ana@school.test', 'ben@school.test', 'dan@school.test'],
      lrns: ['111111111111', '222222222222'] });
    fireEvent.click(screen.getByRole('radio', { name: 'Needs fixing (3)' }));
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(sendCalls()).toHaveLength(0);
  });

  it('nothing ready: a friendly note and no send button', async () => {
    server.existing = ['ana@school.test'];
    open();
    choose(`${HEAD}\r\nstudent,Ana Cruz,ana@school.test,111111111111,\r\n`);
    expect(await screen.findByText(/Nothing to send/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('the check failing returns to the choose step with a friendly message', async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, status: 503, json: async () => ({ code: 'lookup_failed', error: 'relation RAW' }) }));
    open();
    choose(`${HEAD}\r\nstudent,Ana Cruz,ana@school.test,111111111111,\r\n`);
    expect((await screen.findByRole('alert')).textContent).toBe("Existing accounts couldn't be checked. Nothing was sent. Try again in a moment.");
    expect(document.body.textContent).not.toContain('RAW');
  });

  it('closing after review asks first (in-app dialog, not the browser)', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    open();
    choose(`${HEAD}\r\n${students(1)}`);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Close without sending?')).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe('sending', () => {
  it('asks first, sends ready rows in chunks of 50 with progress, then the summary and one activity entry', async () => {
    const gates = [];
    server.reply = rows => new Promise(resolve => gates.push(() => resolve({ results: rows.map(() => ({ status: 'sent' })), stopped: null, cap: {} })));
    open();
    choose(`${HEAD}\r\n${students(120)}`);
    await screen.findByRole('table');
    await confirmSend();
    await waitFor(() => expect(gates).toHaveLength(1));
    const bar = screen.getByLabelText('Sending invitations');
    expect([bar.getAttribute('max'), bar.getAttribute('value')]).toEqual(['120', '0']);
    gates[0]();
    await screen.findByText(/50 of 120 processed \(42%\)/);
    gates[1]();
    await screen.findByText(/100 of 120 processed/);
    gates[2]();
    const summary = await screen.findByRole('list', { name: 'Import summary' });
    expect(summary.textContent).toBe('Sent 120Skipped (already exist) 0Failed 0');
    expect(sendCalls().map(([, init]) => JSON.parse(init.body).rows.length)).toEqual([50, 50, 20]);
    expect(JSON.parse(sendCalls()[0][1].body).rows[0]).toEqual({ line: 2, role: 'student', name: 'Student 0', email: 's0@school.test', lrn: '100000000000', department: '' });
    expect(h.ctx.logActivity).toHaveBeenCalledTimes(1);
    expect(h.ctx.logActivity).toHaveBeenCalledWith('Imported users', 'Sent 120, skipped 0, failed 0, not sent yet 0');
    expect(h.ctx.fetchUsers).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Every row was handled/)).toBeTruthy();
  });

  it('rows the server had no time for are sent again in the next request', async () => {
    let call = 0;
    server.reply = rows => { call += 1; return { results: rows.map((_, i) => (call === 1 && i >= 45 ? { status: 'pending', code: 'not_processed' } : { status: 'sent' })), stopped: 'time', cap: {} }; };
    open();
    choose(`${HEAD}\r\n${students(60)}`);
    await screen.findByRole('table');
    await confirmSend();
    expect((await screen.findByRole('list', { name: 'Import summary' })).textContent).toBe('Sent 60Skipped (already exist) 0Failed 0');
    expect(sendCalls().map(([, init]) => JSON.parse(init.body).rows.length)).toEqual([50, 15]);
    expect(JSON.parse(sendCalls()[1][1].body).rows[0].line).toBe(47);
  });

  it('hourly cap reached: stops cleanly, says how many wait, and they are in the failed-rows download', async () => {
    server.reply = rows => ({ results: rows.map((_, i) => {
      if (i === 0) return { status: 'exists' };
      if (i === 1) return { status: 'failed', code: 'invite_failed' };
      return i < 30 ? { status: 'sent' } : { status: 'pending', code: 'hourly_limit' };
    }), stopped: 'hourly_limit', cap: { resetsAt: '2026-12-03T08:00:00Z' } });
    open();
    choose(`${HEAD}\r\n${students(80)}\r\nadmin,X,x@school.test,,`);
    await screen.findByRole('table');
    await confirmSend();
    const summary = await screen.findByRole('list', { name: 'Import summary' });
    expect(summary.textContent).toBe('Sent 28Skipped (already exist) 1Failed 2Not sent yet 50');
    expect(sendCalls()).toHaveLength(1);
    expect(screen.getByText(/The hourly sending limit was reached, so 50 invitations are waiting/).textContent).toMatch(/Choose the same file again after/);
    expect(h.ctx.logActivity).toHaveBeenCalledWith('Imported users', 'Sent 28, skipped 1, failed 2, not sent yet 50');
    fireEvent.click(screen.getByRole('button', { name: 'Download failed rows' }));
    const records = parseCsv(await blobText(downloads.at(-1))).records;
    expect(records[0]).toEqual(['role', 'full_name', 'email', 'lrn', 'department', 'reason']);
    expect(records).toHaveLength(1 + 52);
    expect(records.filter(r => r[5] === "Not sent yet: this hour's sending limit was reached.")).toHaveLength(50);
    expect(records.find(r => r[2] === 's1@school.test')[5]).toBe('The invitation could not be sent. No account was added. Try this row again.');
    expect(records.find(r => r[2] === 'x@school.test')[5]).toBe('Only Student or Teacher accounts can be imported.');
  });

  it('a lost connection mid-run: a friendly alert, the rows are "unconfirmed", the rest not started', async () => {
    let call = 0;
    server.reply = rows => { call += 1; if (call === 2) throw new TypeError('Failed to fetch https://raw'); return { results: rows.map(() => ({ status: 'sent' })), stopped: null, cap: {} }; };
    fetchMock.mockImplementation(async (url, init) => {
      if (url.endsWith('/check')) return ok({ existing: [], lrnTaken: [] });
      return ok(await server.reply(JSON.parse(init.body).rows));
    });
    open();
    choose(`${HEAD}\r\n${students(120)}`);
    await screen.findByRole('table');
    await confirmSend();
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't reach EduScribe. Check your connection, then try again.");
    expect(screen.getByRole('list', { name: 'Import summary' }).textContent).toBe('Sent 50Skipped (already exist) 0Failed 0Not sent yet 70');
    expect(screen.getAllByText("We couldn't confirm this row. Import the same file again to finish it.")).toHaveLength(50);
    expect(screen.getAllByText('Not sent yet. Import the same file again to send it.')).toHaveLength(20);
    expect(document.body.textContent).not.toContain('raw');
  });

  it('Stop finishes the current batch and sends no more', async () => {
    const gates = [];
    server.reply = rows => new Promise(resolve => gates.push(() => resolve({ results: rows.map(() => ({ status: 'sent' })), stopped: null, cap: {} })));
    open();
    choose(`${HEAD}\r\n${students(120)}`);
    await screen.findByRole('table');
    await confirmSend();
    await waitFor(() => expect(gates).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByRole('button', { name: 'Stopping after this batch…' })).toBeTruthy();
    gates[0]();
    expect((await screen.findByRole('list', { name: 'Import summary' })).textContent).toBe('Sent 50Skipped (already exist) 0Failed 0Not sent yet 70');
    expect(sendCalls()).toHaveLength(1);
    expect(screen.getByText('The import was stopped. Invitations already sent stay sent.')).toBeTruthy();
  });
});
