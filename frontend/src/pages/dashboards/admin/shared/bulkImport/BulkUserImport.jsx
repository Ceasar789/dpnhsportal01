// ============================================
// Feature C: "Import users" button and dialog, shared by the classic UsersTab
// and the Clarity Users tab. Renders nothing unless
// VITE_BULK_USER_IMPORT_ENABLED is exactly '1'.
//
// Steps: choose a CSV (template made here, in the browser) -> review (Ready /
// Already exists / Needs fixing) -> send in batches of 50 with a progress bar
// -> summary (Sent / Skipped / Failed / Not sent yet, failed rows download).
// Every message is written here; server text is never shown. Cells that a
// spreadsheet would run as a formula are shown and saved with an apostrophe.
// ============================================

import { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import Modal from '../../../../../components/ui/Modal';
import ConfirmDialog from '../../../../../components/ui/ConfirmDialog';
import SegmentedChoice from '../../../../../components/ui/form/SegmentedChoice';
import { SkeletonGroup, SkeletonRows } from '../../../../../components/ui/Skeleton';
import { useAdminContext } from '../../AdminContext';
import { roleLabel } from '../helpers';
import { safeCell } from './csv';
import {
  applyCheck, bulkUserImportEnabled, CHECK_SIZE, CHUNK_SIZE, checkExisting, chunk, downloadCsv, failedRowsCsv,
  MAX_ROWS, readImportFile, requestErrorMessage, reviewRows, ROW_MESSAGES, rowReason, sendChunk, TEMPLATE_NAME, templateCsv,
} from './bulkImportModel';
import './bulk-import.css';

const STATUS_LABEL = Object.freeze({ ready: 'Ready', exists: 'Already exists', fix: 'Needs fixing',
  sent: 'Sent', failed: 'Failed', notSent: 'Not sent yet' });
const FILTERS = [['all', 'All'], ['ready', 'Ready'], ['exists', 'Already exists'], ['fix', 'Needs fixing']];
const NOT_STARTED = 'Not sent yet. Import the same file again to send it.';

const resetTime = iso => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
};

function Person({ row }) {
  return (
    <>
      <span className="bui-name">{safeCell(row.name) || '(no name)'}</span>
      <span className="bui-email">{safeCell(row.email) || '(no email)'}</span>
    </>
  );
}

function RowsTable({ rows, label, reasonOnly = false }) {
  return (
    <div className="bui-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="bui-table">
        <thead>
          <tr><th scope="col">Row</th><th scope="col">Person</th>{!reasonOnly && <th scope="col">Role</th>}<th scope="col">{reasonOnly ? 'Reason' : 'Status'}</th></tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.line}>
              <td>{row.line}</td>
              <td><Person row={row} /></td>
              {!reasonOnly && <td>{['student', 'teacher'].includes(row.role) ? roleLabel(row.role) : safeCell(row.role) || '—'}</td>}
              <td>
                {!reasonOnly && <span className={`bui-status bui-status-${row.status}`}>{STATUS_LABEL[row.status]}</span>}
                {row.reason && <span className="bui-reason">{safeCell(row.reason)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ImportDialog({ onClose }) {
  const { fetchUsers, logActivity } = useAdminContext();
  const [step, setStep] = useState('choose');
  const [fileError, setFileError] = useState('');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('all');
  const [confirmSend, setConfirmSend] = useState(false);
  const [confirmClose, setConfirmClose] = useState(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [stopping, setStopping] = useState(false);
  const [summary, setSummary] = useState(null);
  const stop = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // StrictMode mounts twice: the first cleanup must not stick
    return () => { alive.current = false; stop.current = true; };
  }, []);

  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileError('');
    const read = await readImportFile(file);
    if (read.error) { setFileError(read.error); return; }
    const reviewed = reviewRows(read.rows);
    setFileName(file.name);
    setStep('checking');
    try {
      const existing = [];
      const taken = [];
      for (const part of chunk(reviewed.filter(r => r.status === 'ready'), CHECK_SIZE)) {
        const found = await checkExisting(part);
        if (!alive.current) return;
        existing.push(...found.existing);
        taken.push(...found.lrnTaken);
      }
      setRows(applyCheck(reviewed, existing, taken));
      setFilter('all');
      setStep('review');
    } catch (err) {
      if (!alive.current) return;
      setFileError(requestErrorMessage(err));
      setStep('choose');
    }
  };

  const send = async () => {
    setConfirmSend(false);
    setStep('sending');
    stop.current = false;
    const ready = rows.filter(r => r.status === 'ready');
    const outcome = new Map();
    let queue = [...ready];
    let halt = null;
    let resetsAt = null;
    let error = '';
    setProgress({ done: 0, total: ready.length });
    while (queue.length && !halt) {
      if (stop.current) { halt = 'stopped'; break; }
      const part = queue.slice(0, CHUNK_SIZE);
      let reply;
      try {
        reply = await sendChunk(part);
      } catch (err) {
        error = requestErrorMessage(err);
        for (const row of part) outcome.set(row.line, { status: 'notSent', reason: err?.unconfirmed ? ROW_MESSAGES.unconfirmed : NOT_STARTED });
        queue = queue.slice(part.length);
        halt = 'error';
        break;
      }
      const again = [];
      reply.results.forEach((result, i) => {
        const row = part[i];
        if (result?.status === 'sent' || result?.status === 'exists') outcome.set(row.line, { status: result.status });
        else if (result?.status === 'pending' && result.code === 'not_processed') again.push(row);
        else if (result?.status === 'pending') outcome.set(row.line, { status: 'notSent', reason: rowReason(result.code) });
        else outcome.set(row.line, { status: 'failed', reason: rowReason(result?.code) });
      });
      queue = [...again, ...queue.slice(part.length)];
      if (again.length === part.length) halt = 'error';
      if (reply.stopped === 'hourly_limit' || reply.stopped === 'email_limit') { halt = reply.stopped; resetsAt = reply.resetsAt; }
      if (alive.current) setProgress({ done: ready.length - queue.length, total: ready.length });
    }
    const leftReason = halt === 'stopped' ? ROW_MESSAGES.stopped
      : halt === 'hourly_limit' || halt === 'email_limit' ? rowReason(halt) : NOT_STARTED;
    for (const row of queue) outcome.set(row.line, { status: 'notSent', reason: leftReason });

    const final = rows.map(row => (row.status === 'ready' ? { ...row, ...outcome.get(row.line) } : row));
    const count = status => final.filter(r => r.status === status).length;
    const result = { sent: count('sent'), skipped: count('exists'), failed: count('fix') + count('failed'),
      notSent: count('notSent'), halt, resetsAt, error,
      problems: final.filter(r => ['fix', 'failed', 'notSent'].includes(r.status)) };
    // One activity entry per run, counts only.
    await logActivity?.('Imported users', `Sent ${result.sent}, skipped ${result.skipped}, failed ${result.failed}, not sent yet ${result.notSent}`);
    fetchUsers?.();
    if (!alive.current) return;
    setSummary(result);
    setStep('done');
  };

  const restart = () => { setRows([]); setSummary(null); setFileName(''); setFileError(''); setStopping(false); setStep('choose'); };
  const close = () => { stop.current = true; onClose(); };

  const counts = { ready: 0, exists: 0, fix: 0 };
  for (const row of rows) counts[row.status] += 1;
  const shown = filter === 'all' ? rows : rows.filter(r => r.status === filter);
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const sending = step === 'sending';

  const footer = requestClose => (
    <div className="fk-footer">
      {step === 'review' && <button type="button" className="fk-btn" onClick={restart}>Choose another file</button>}
      {step === 'done' && <button type="button" className="fk-btn" onClick={restart}>Import another file</button>}
      {sending ? (
        <button type="button" className="fk-btn" aria-busy={stopping || undefined} onClick={() => { stop.current = true; setStopping(true); }}>
          {stopping ? 'Stopping after this batch…' : 'Stop'}
        </button>
      ) : (
        <button type="button" className="fk-btn" onClick={requestClose}>{step === 'done' ? 'Done' : 'Cancel'}</button>
      )}
      {step === 'review' && counts.ready > 0 && (
        <button type="button" className="fk-btn fk-primary" onClick={() => setConfirmSend(true)}>
          {`Send ${counts.ready} ${counts.ready === 1 ? 'invitation' : 'invitations'}`}
        </button>
      )}
    </div>
  );

  return (
    <Modal
      open
      title="Import users"
      onClose={close}
      isDirty={() => step === 'review' || sending}
      onDiscardRequest={proceed => setConfirmClose(() => proceed)}
      keysSuspended={Boolean(confirmSend || confirmClose)}
      cardStyle={{ maxWidth: 760 }}
      footer={footer}
    >
      <div className="bui">
        {step === 'choose' && (
          <>
            <p className="fk-help bui-lead">
              Add up to {MAX_ROWS.toLocaleString()} students and teachers from a CSV file. Each person gets an email
              invitation to set their own password. No passwords go in the file.
            </p>
            <ol className="bui-steps">
              <li>Download the template.</li>
              <li>Fill in one person per row. The role is Student or Teacher. Students need their 12-digit LRN; a teacher can have a department.</li>
              <li>Save it as CSV UTF-8, then choose it below.</li>
            </ol>
            <button type="button" className="fk-btn bui-template" onClick={() => downloadCsv(TEMPLATE_NAME, templateCsv())}>Download template</button>
            <div className="fk-field">
              <label className="fk-label" htmlFor="bui-file">CSV file</label>
              <input id="bui-file" className="bui-file" type="file" accept=".csv,text/csv" onChange={chooseFile}
                aria-describedby={fileError ? 'bui-file-help bui-file-error' : 'bui-file-help'} aria-invalid={fileError ? 'true' : undefined} />
              <p className="fk-help" id="bui-file-help">In Excel, format the LRN column as Text so no digits are lost. Accounts that already exist are skipped, so the same file can be imported again.</p>
              {fileError && <p className="fk-error" id="bui-file-error" role="alert">{fileError}</p>}
            </div>
          </>
        )}

        {step === 'checking' && (
          <SkeletonGroup>
            <p className="fk-help" role="status">Checking {fileName} for accounts that already exist…</p>
            <SkeletonRows count={4} />
          </SkeletonGroup>
        )}

        {step === 'review' && (
          <>
            <p className="fk-help bui-lead"><strong>{safeCell(fileName)}</strong>: {rows.length} {rows.length === 1 ? 'row' : 'rows'}. Check them before anything is sent.</p>
            <ul className="bui-counts" aria-label="Rows by status">
              <li><span className="bui-status bui-status-ready">Ready</span> {counts.ready}</li>
              <li><span className="bui-status bui-status-exists">Already exists</span> {counts.exists}</li>
              <li><span className="bui-status bui-status-fix">Needs fixing</span> {counts.fix}</li>
            </ul>
            {counts.ready === 0 && (
              <p className="fk-help bui-note">Nothing to send. Fix the rows marked Needs fixing in the file, then choose it again.</p>
            )}
            {counts.fix > 0 && counts.ready > 0 && (
              <p className="fk-help bui-note">Rows that need fixing are not sent. Fix them in the file and import it again later; rows sent now will then show as Already exists.</p>
            )}
            <SegmentedChoice id="bui-filter" legend="Show" name="bui-filter" value={filter} onChange={setFilter}
              options={FILTERS.map(([value, label]) => ({ value, label: value === 'all' ? `${label} (${rows.length})` : `${label} (${counts[value]})` }))} />
            {shown.length ? <RowsTable rows={shown} label="Rows in the file" />
              : <p className="fk-help bui-empty">No rows with this status.</p>}
          </>
        )}

        {sending && (
          <div className="bui-progress-box">
            <label className="fk-label" htmlFor="bui-progress">Sending invitations</label>
            <progress id="bui-progress" className="bui-progress" max={progress.total} value={progress.done} />
            <p className="fk-help" role="status" aria-live="polite">{`${progress.done} of ${progress.total} processed (${percent}%)`}. Keep this window open.</p>
          </div>
        )}

        {step === 'done' && summary && (
          <>
            <ul className="bui-counts bui-summary" aria-label="Import summary">
              <li><span className="bui-status bui-status-sent">Sent</span> {summary.sent}</li>
              <li><span className="bui-status bui-status-exists">Skipped (already exist)</span> {summary.skipped}</li>
              <li><span className="bui-status bui-status-failed">Failed</span> {summary.failed}</li>
              {summary.notSent > 0 && <li><span className="bui-status bui-status-notSent">Not sent yet</span> {summary.notSent}</li>}
            </ul>
            {(summary.halt === 'hourly_limit' || summary.halt === 'email_limit') && (
              <p className="fk-help bui-note" role="status">
                {`The hourly sending limit was reached, so ${summary.notSent} ${summary.notSent === 1 ? 'invitation is' : 'invitations are'} waiting. `}
                {`Choose the same file again ${resetTime(summary.resetsAt) ? `after ${resetTime(summary.resetsAt)}` : 'in about an hour'}; rows already sent will show as Already exists.`}
              </p>
            )}
            {summary.halt === 'stopped' && <p className="fk-help bui-note" role="status">The import was stopped. Invitations already sent stay sent.</p>}
            {summary.error && <p className="fk-error" role="alert">{summary.error}</p>}
            {summary.problems.length > 0 ? (
              <>
                <button type="button" className="fk-btn bui-template" onClick={() => downloadCsv('eduscribe-import-failed-rows.csv', failedRowsCsv(summary.problems))}>
                  Download failed rows
                </button>
                <RowsTable rows={summary.problems} label="Rows not sent" reasonOnly />
              </>
            ) : <p className="fk-help bui-empty">Every row was handled. New users appear in the list as Invited.</p>}
          </>
        )}
      </div>

      {confirmSend && (
        <ConfirmDialog
          title={`Send ${counts.ready} ${counts.ready === 1 ? 'invitation' : 'invitations'}?`}
          message="Each person gets an email to set their own password. Rows that already exist or need fixing are skipped."
          confirmLabel="Send invitations"
          cancelLabel="Not yet"
          destructive={false}
          onCancel={() => setConfirmSend(false)}
          onConfirm={send}
        />
      )}
      {confirmClose && (
        <ConfirmDialog
          title={sending ? 'Stop the import?' : 'Close without sending?'}
          message={sending ? 'Invitations already sent stay sent. The rest can be imported later from the same file.' : 'Nothing has been sent yet.'}
          confirmLabel={sending ? 'Stop and close' : 'Close'}
          cancelLabel={sending ? 'Keep importing' : 'Keep reviewing'}
          onCancel={() => setConfirmClose(null)}
          onConfirm={() => { const proceed = confirmClose; setConfirmClose(null); proceed(); }}
        />
      )}
    </Modal>
  );
}

function ImportButton({ className, icon }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${className} bui-open`} onClick={() => setOpen(true)}>
        {icon && <Upload size={16} aria-hidden="true" />}{icon ? ' ' : ''}Import users
      </button>
      {open && <ImportDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** The button and its dialog; nothing at all while the flag is off. */
export default function BulkUserImport({ className = '', icon = false }) {
  return bulkUserImportEnabled() ? <ImportButton className={className} icon={icon} /> : null;
}
