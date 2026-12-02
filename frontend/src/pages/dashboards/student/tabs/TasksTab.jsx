// ============================================
// FILE: src/pages/dashboards/student/tabs/TasksTab.jsx
// Tasks assigned to this student (task_assignees), and the answering surface.
// Never selects worksheet_item_keys — the answer key is not readable here and
// must not be requested. Never imports checkItem/scoreSubmission — those run
// only in the teacher's browser, where the key is actually readable.
// ============================================

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../../context/AuthContext';
import { supabase } from '../../../../config/supabase';
import { FileText, Clock, CalendarClock, Check } from 'lucide-react';
import { useTheme, useToast, Card, Badge } from '../hooks';
import { withRetry } from '../../../../lib/supabaseRetry';
import { TRUE_FALSE_VALUES } from '../../../../lib/worksheetChecking';
import { formatCountdown, formatManila, manilaInstant } from '../../../../lib/taskFormatting';
import { useStudentData } from '../StudentDataContext';
import { SUBMISSION_STATE_FIELDS } from '../../../../lib/studentTaskGraph';
import StudentWorksheetHeader from './StudentWorksheetHeader';
import { essayRuleText } from '../../../../lib/essayRule';
import { hasStudentAnswer, isAttachmentTask, isHandout, submittedMessage } from './studentAnswers';
import YourWorkPanel from '../submissions/YourWorkPanel';
import { attachmentHeading, attachmentStatus } from '../submissions/attachmentRules';
import { Btn, Modal } from '../../teacher/shared/ui';
import { ThemeContext as TeacherThemeContext } from '../../teacher/hooks';
import PageHeader from '../PageHeader';
import { countdownTone, GREEN, INFO, NEUTRAL, RED, YELLOW } from '../badgeTones';
import { groupStudentViews, isMissing, isOverdue, STUDENT_VIEWS, STUDENT_VIEW_LABELS, studentView, taskRowPills, taskTypeLabel, taskTypeOptions } from '../taskGroups';
import { Skeleton, SkeletonGroup } from '../../../../components/ui/Skeleton';
import { normalizeGradeLevel } from '../../../../lib/academicRules';
import { chosenStyle, useTaskResultMarks, wrongBoxStyle } from './taskResults';
import { ResultLabel, ResultMarker, YourAnswer } from './TaskResultMarks';

// What each view says when it has nothing in it.
const EMPTY_VIEW_TEXT = {
  all: 'No tasks.',
  pending: 'Nothing pending right now.',
  submitted: 'Nothing waiting for a result.',
  graded: 'No graded work yet.',
};

// A deterrent, not a guarantee: the paper cannot be selected, copied, cut,
// dragged or right-clicked, while answer fields keep working as before.
const inAnswerField = event => Boolean(event.target?.closest?.('input, textarea, select'));
const blockOutsideFields = (event) => { if (!inAnswerField(event)) event.preventDefault(); };
const PAPER_GUARD = { onCopy: blockOutsideFields, onCut: blockOutsideFields,
  onDragStart: blockOutsideFields, onContextMenu: blockOutsideFields };
const FIELD_SELECT = { userSelect: 'text', WebkitUserSelect: 'text' };

// Badge colors come from badgeTones.js (theme variables, shared with
// SubjectCards.jsx), using the teacher dashboard's meanings: released green,
// awaiting the teacher yellow, late red, anything else neutral.
const statusTone = (row) => {
  const s = row.submission;
  if (!s) return NEUTRAL;
  if (s.released) return GREEN;
  if (s.status === 'submitted' || s.status === 'checked') return YELLOW;
  return NEUTRAL;
};

const PAPER_GROUPS = [
  ['multiple_choice', 'Multiple choice'], ['true_false', 'True or false'],
  ['identification', 'Identification'], ['enumeration', 'Enumeration'],
  ['essay', 'Essay'],
];
const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

// Debounce window for autosaving free-typed answers (identification,
// enumeration, essay) as the student types, in addition to the existing
// save-on-blur. Long enough that ordinary typing does not storm the
// connection pool this project's hosting tier already struggles with;
// short enough that leaving the worksheet, or navigating away inside the
// app, loses at most the last fraction of a second of typing — both of
// those fire the pending write rather than dropping it. Closing the browser
// tab outright is NOT covered: there is no beforeunload handler, so React's
// cleanup never runs and anything newer than the last write is gone.
const TYPING_SAVE_DEBOUNCE_MS = 800;

// Maps a Postgres/PostgREST error to a sentence a student can act on,
// while keeping the raw message (trigger text, RLS denial, constraint
// name, etc.) in the console for whoever debugs it later.
const toStudentMessage = (error, fallback) => {
  console.warn(fallback, '—', error?.message);
  return fallback;
};

// U-PDF-S: `pdf` is set only by the Clarity route (TasksTabSwitch) and draws the
// list as design p9 (one card of rows with a due pill, a status pill and Open).
// Without it (the classic shell, ?clarity=0) the tab is exactly as before.
const StudentTasksTab = ({ pdf = false }) => {
  const { dark } = useTheme();
  const { userData } = useAuth();
  const { showToast, Toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const subjectFilter = searchParams.get('subject');
  // The view chip lives in the URL (?view=) next to ?subject=, so the two
  // combine and the Overview can link straight to one. All is the default
  // (design p9); older values (todo, upcoming, done, activities) are mapped.
  const view = studentView(searchParams.get('view'));
  const setView = (next) => setSearchParams(prev => {
    const params = new URLSearchParams(prev);
    params.set('view', next);
    return params;
  }, { replace: true });
  // U-S3: the worksheet type (?type=, next to ?view= and ?subject=); empty = All types.
  const typeParam = searchParams.get('type') || '';
  const setType = (next) => setSearchParams(prev => {
    const params = new URLSearchParams(prev);
    if (next) params.set('type', next); else params.delete('type');
    return params;
  }, { replace: true });

  // Every read this tab needs comes from the one shared graph held by
  // StudentDataProvider — the same rows OverviewTab reads. `fetchTasks`
  // refreshes that graph, so both screens move together.
  const { graph, loading, refresh: fetchTasks } = useStudentData();

  // A schedule failure is NOT fatal here, unlike on Overview, which cannot
  // draw its subject cards without it. This tab lists every assigned task
  // whatever the schedule says, so a failed schedule read costs it nothing.
  const loadError = !!graph && !!graph.fatalError;


  // Held as state rather than derived, because Start and Submit patch a
  // single row's submission in place (see patchSubmission) without paying
  // for a refetch. The effect below rebuilds it whenever the graph changes.
  const [rows, setRows] = useState([]);
  const [active, setActive] = useState(null);
  const [items, setItems] = useState([]);
  const [answers, setAnswers] = useState({});
  const [submission, setSubmission] = useState(null);
  const marks = useTaskResultMarks(submission); // Feature B: null unless flagged on and released
  const [busy, setBusy] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  // { row, title }: a task that could not be opened, shown inline with Retry
  // (the toast says why; this stays until the student retries or opens another).
  const [openError, setOpenError] = useState(null);
  const submittingRef = useRef(false);
  const [worksheetView, setWorksheetView] = useState(null);
  const unansweredCount = items.filter(item => !hasStudentAnswer(answers[item.id])).length;
  const viewRequestRef = useRef(0);
  // The Your work panel's unsaved-changes guard (S3), asked before Back.
  const leaveGuardRef = useRef(null);
  const registerLeaveGuard = useCallback((guard) => { leaveGuardRef.current = guard; }, []);
  useEffect(() => () => { viewRequestRef.current += 1; }, []);

  // Drives the live countdown on every row from ONE interval for the whole
  // list — a class with thirty tasks would otherwise hold thirty timers.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // itemId -> pending debounce timer id; itemId -> the currently in-flight
  // write promise for that item, removed the instant it settles (this map
  // must only ever describe writes actually in flight right now — an entry
  // left behind after settling would be re-inspected by every later flush,
  // permanently blocking Submit over one long-past failure); itemId -> true
  // for an item whose most recent write is known to have failed, cleared
  // the moment a later write for that same item succeeds.
  const saveTimers = useRef({});
  const pendingWrites = useRef({});
  const failedWrites = useRef({});

  useEffect(() => () => {
    // Fire, don't drop: an unmount mid-typing (the student uses the sidebar)
    // would otherwise lose whatever has not yet been blurred or debounced.
    Object.values(saveTimers.current).forEach(({ timer, run }) => {
      clearTimeout(timer);
      run({ silent: true });
    });
  }, []);

  // All three maps are keyed by item id, and item ids belong to ONE worksheet.
  // The refs, though, live as long as the component, while opening another
  // worksheet swaps `items`, `answers` and `submission` underneath them. Left
  // uncleared, a failure recorded against worksheet A's item would block
  // submitting worksheet B — naming a question B does not have — and a debounce
  // timer left over from A would fire with B's submission id, writing an answer
  // whose item belongs to a different worksheet. Clearing on every switch is
  // what keeps this per-worksheet state honest.
  // Bumped on every worksheet switch. A write already in flight when the
  // student leaves still completes — their answer is saved — but its
  // bookkeeping is discarded, so a failure belonging to the worksheet they
  // left cannot block the one they just opened.
  const saveGenRef = useRef(0);

  const resetSaveState = useCallback(() => {
    // Timers are fired, not dropped: a pending timer holds typing the student
    // has done but not yet blurred, and the closure that fires it still has
    // the correct submission. Cancelling them would silently lose that work.
    Object.values(saveTimers.current).forEach(({ timer, run }) => {
      clearTimeout(timer);
      run({ silent: true });
    });
    saveTimers.current = {};
    pendingWrites.current = {};
    failedWrites.current = {};
    saveGenRef.current += 1;
  }, []);

  const muted = { color: 'var(--text-muted)' };

  // Rebuilds the list whenever the shared graph changes. The graph already
  // holds the assignments newest-first (the order the student learned about
  // the work), their worksheets, every submission's state, and the released
  // scores — all fetched once for the whole dashboard.
  //
  // The score is merged in only for released submissions, which is the only
  // case statusLabel renders a number for anyway. A failed submissions read
  // never reaches here: the graph reports it as fatalError, so an
  // already-submitted student is never shown an unanswered task they would
  // then fail to insert against the UNIQUE(worksheet_id, student_id)
  // constraint.
  useEffect(() => {
    if (!graph || graph.fatalError) { setRows([]); return; }
    setRows(graph.assignees.map(a => {
      const sheet = graph.sheetById.get(a.task_id);
      if (!sheet) return null; // task deleted out from under the assignment
      const state = graph.submissionStates.find(s => s.worksheet_id === sheet.id) || null;
      const score = state ? graph.releasedScores.find(s => s.worksheet_id === sheet.id) : null;
      return {
        assignee: a,
        sheet,
        // A missing subject name is decoration, not something a wrong value
        // could corrupt — it falls back to the worksheet's own legacy
        // subject text at render time.
        subjectName: sheet.subject_id ? (graph.subjectsById.get(sheet.subject_id) || null) : null,
        submission: state ? (score ? { ...state, ...score } : state) : null,
      };
    }).filter(Boolean));
  }, [graph]);


  // ?subject=<id> narrows the list to that subject. Every card is a subject,
  // so there is no bucket filter any more.
  const visibleRows = subjectFilter
    ? rows.filter(r => r.sheet.subject_id === subjectFilter)
    : rows;
  // U-S3: the types listed are the ones in the student's (subject-filtered)
  // tasks; a ?type= that is not among them counts as All types.
  const typeOptions = taskTypeOptions(visibleRows);
  const activeType = typeOptions.some(([label]) => label === typeParam) ? typeParam : '';
  const typedRows = activeType ? visibleRows.filter(r => taskTypeLabel(r.sheet) === activeType) : visibleRows;
  // Grouped within the ?subject= and ?type= filters, so the chip counts are
  // for what the student is actually looking at.
  const groups = groupStudentViews(typedRows, now);
  const shownRows = groups[view];

  // Writes one submission's `submission` field into the matching `rows`
  // entry in place, without a full refetch. Called the instant a
  // worksheet_submissions row exists (created here, or recovered below) —
  // BEFORE any further read that might fail — so backing out (or a failed
  // saved-answers read) never leaves the list showing "Not started" for a
  // worksheet that already has a row. Without this, the student's only way
  // back in is a second INSERT, which UNIQUE(worksheet_id, student_id)
  // rejects.
  const rememberSubmission = (taskId, sub) => {
    setRows(prev => prev.map(r => (r.assignee.task_id === taskId ? { ...r, submission: sub } : r)));
  };

  const open = async (row) => {
    const viewRequest = ++viewRequestRef.current;
    setWorksheetView(null);
    setConfirmingSubmit(false);
    resetSaveState();
    setOpenError(null);
    setBusy(true);
    const failOpen = () => { setOpenError({ row, title: row.sheet.title }); setBusy(false); };
    const { data: itemRows, error } = await withRetry(
      () => supabase.from('worksheet_items')
        .select('id, position, question, item_type, options, points, essay_min_sentences, essay_min_words')
        .eq('worksheet_id', row.sheet.id).order('position'),
      { label: 'Student worksheet items fetch' }
    );
    if (error) {
      showToast('Could not load the questions. Check your connection.', 'error');
      failOpen(); return;
    }

    // The real items win: a stale count on the row must not hide real questions.
    // An attachment task has no questions either; its Your work panel reads its own state.
    if ((isHandout(row.sheet) || isAttachmentTask(row.sheet)) && (itemRows || []).length === 0) {
      setItems([]);
      setAnswers({});
      setSubmission(null);
      setWorksheetView({ id: row.sheet.id, instructions: row.sheet.instructions });
      setActive(row);
      setBusy(false);
      return;
    }

    let sub = row.submission;
    if (!sub) {
      const { data, error: createError } = await supabase.from('worksheet_submissions').insert([{
        worksheet_id: row.sheet.id,
        student_id: userData.uid,
        // Must equal task_assignees.section_id for this (task, student) pair
        // — the database's student_assigned_task_in_section RLS check pins
        // worksheet_submissions.section_id to exactly that value. row.assignee
        // IS that task_assignees row, so this is always the right one.
        section_id: row.assignee.section_id,
        source: 'online',
        status: 'in_progress',
      // State only, for the same reason as the recovery read below. The
      // INSERT policy pins the scoring columns NULL anyway, so there would be
      // nothing to return.
      }]).select(SUBMISSION_STATE_FIELDS).single();

      if (createError) {
        if (createError.code === '23505') {
          // UNIQUE(worksheet_id, student_id) fired: a submission already
          // exists for this worksheet (most likely this same lockout from
          // before this fix — a stale `rows` snapshot after backing out).
          // Recover by reading the existing row instead of leaving the
          // student stuck with no way back in.
          const { data: existing, error: fetchError } = await withRetry(
            // State only: this path reopens a worksheet, and the answering
            // view never renders a score, so there is no reason to pull one.
            () => supabase.from('worksheet_submissions').select(SUBMISSION_STATE_FIELDS)
              .eq('worksheet_id', row.sheet.id).eq('student_id', userData.uid).single(),
            { label: 'Student existing submission recovery fetch' }
          );
          if (fetchError || !existing) {
            showToast('Could not reopen this worksheet. Check your connection and try again.', 'error');
            failOpen(); return;
          }
          sub = existing;
          showToast(existing.status === 'in_progress'
            ? 'Reopening the worksheet you already started.'
            : 'This worksheet was already submitted.');
        } else {
          showToast(toStudentMessage(createError, 'Could not start this worksheet. Check your connection and try again.'), 'error');
          failOpen(); return;
        }
      } else {
        sub = data;
      }

      // Recorded immediately — before the saved-answers read below, which
      // can itself fail — so either failure path still leaves `rows`
      // knowing this submission exists.
      rememberSubmission(row.assignee.task_id, sub);
      row = { ...row, submission: sub };
    }

    if (sub.released === true && (sub.score == null || sub.total_points == null)) {
      try {
        const { data: released, error: scoreError } = await withRetry(
          () => supabase.from('worksheet_submissions').select('score, total_points')
            .eq('id', sub.id).eq('student_id', userData.uid).eq('released', true).single(),
          { label: 'Student own released score fetch' }
        );
        if (scoreError) console.warn('Student released score fetch failed');
        else if (released?.score != null && released?.total_points != null) {
          sub = { ...sub, score: released.score, total_points: released.total_points };
          rememberSubmission(row.assignee.task_id, sub);
        }
      } catch {
        console.warn('Student released score fetch failed');
      }
    }

    // A failed read here must not render as "no answers saved yet" — for a
    // submission the student already has in progress (or submitted), that
    // would show blank inputs over real saved work, inviting them to
    // re-type answers or, worse, mis-representing what they actually
    // submitted in the read-only view.
    const { data: saved, error: savedError } = await withRetry(
      () => supabase.from('worksheet_answers').select('item_id, answer').eq('submission_id', sub.id),
      { label: 'Student saved answers fetch' }
    );
    if (savedError) {
      showToast('Could not load your saved answers. Check your connection and try again.', 'error');
      failOpen(); return;
    }

    setItems(itemRows || []);
    setAnswers(Object.fromEntries((saved || []).map(a => [a.item_id, a.answer])));
    setSubmission(sub);
    setActive(row);
    setBusy(false);
    // Optional presentation data. Answering stays available if this read fails.
    try {
      const { data: view, error: viewError } = await supabase.from('worksheets')
        .select('id, instructions, sections').eq('id', row.sheet.id).single();
      if (viewError) console.warn('Student worksheet presentation fetch failed', viewError.message);
      if (viewRequestRef.current === viewRequest && !viewError && view?.id === row.sheet.id) {
        setWorksheetView(view);
      }
    } catch (error) {
      console.warn('Student worksheet presentation fetch failed', error?.message);
    }
  };

  // The actual write. Records its own promise in pendingWrites — removed
  // the instant it settles — so submit() can await every write genuinely
  // in flight right now before it locks the submission by moving its
  // status to 'submitted'. `.catch` turns even an unexpected rejection
  // into a normal `{ error }` result, so a failed write can never leave an
  // unhandled rejection or skip the pendingWrites cleanup below. `silent`
  // is used by the flush path, which reports one clear failure of its own
  // instead of stacking a duplicate per-field toast.
  const writeAnswer = useCallback((itemId, value, { silent = false } = {}) => {
    const gen = saveGenRef.current;
    let selfPromise;
    selfPromise = supabase.from('worksheet_answers').upsert([{
      submission_id: submission.id, item_id: itemId, answer: value,
    }], { onConflict: 'submission_id,item_id' })
      .then(({ error }) => ({ error }))
      .catch((err) => ({ error: err }))
      .then((result) => {
        // Only clear the map if this write is still the latest one for
        // this item — an older write settling after a newer one started
        // must not delete the newer write's still-in-flight entry.
        if (pendingWrites.current[itemId] === selfPromise) delete pendingWrites.current[itemId];

        // The student has moved to another worksheet since this write began.
        // It still completed against the right submission, but recording its
        // outcome now would attach it to a worksheet it has nothing to do with.
        if (gen !== saveGenRef.current) {
          if (result.error) {
            console.warn('Answer save failed after leaving the worksheet —', result.error.message);
            // Still tell them. The generation guard exists to stop a failure
            // in the worksheet they left from BLOCKING the one they opened —
            // not to hide it. Without this, typing the last line of an essay
            // and clicking Back would lose it in silence.
            showToast('An answer in the worksheet you just left could not be saved.', 'error');
          }
          return result;
        }

        if (result.error) {
          failedWrites.current[itemId] = true;
          console.warn('Answer save failed —', result.error.message);
          if (!silent) showToast('Could not save that answer. Check your connection.', 'error');
        } else {
          delete failedWrites.current[itemId];
        }
        return result;
      });
    pendingWrites.current[itemId] = selfPromise;
    return selfPromise;
  }, [submission, showToast]);

  // Saved as the student works — this project's hosting tier drops
  // connections, and losing a half-finished worksheet would be worse than
  // an extra write per answer.
  const saveAnswer = useCallback((itemId, value) => {
    setAnswers(prev => ({ ...prev, [itemId]: value }));
    if (saveTimers.current[itemId]) {
      clearTimeout(saveTimers.current[itemId].timer);
      delete saveTimers.current[itemId];
    }
    writeAnswer(itemId, value);
  }, [writeAnswer]);

  // Debounced save-on-change for free-typed answers (identification,
  // enumeration, essay). A write per keystroke would storm the connection
  // pool this project's hosting tier already struggles with, so the write
  // waits for a short pause in typing — but text typed and never blurred
  // (leaving via the sidebar, closing the tab) is no longer silently lost.
  const debouncedSaveAnswer = useCallback((itemId, value) => {
    setAnswers(prev => ({ ...prev, [itemId]: value }));
    if (saveTimers.current[itemId]) clearTimeout(saveTimers.current[itemId].timer);
    // `run` lets the flush and the worksheet-switch reset fire this same
    // pending write immediately, with the value and submission captured here
    // rather than whatever is current when they call it.
    const run = (opts) => {
      delete saveTimers.current[itemId];
      return writeAnswer(itemId, value, opts);
    };
    saveTimers.current[itemId] = { timer: setTimeout(() => run(), TYPING_SAVE_DEBOUNCE_MS), run };
  }, [writeAnswer]);

  // Flushes every pending debounced save and waits for every write
  // currently in flight to settle. Submitting blurs the focused field,
  // which fires its own save — but that save and the status UPDATE below
  // would otherwise race as two independent requests; if the UPDATE won,
  // submission_open() would already be false and the student's last
  // answer would be rejected with no way to recover it, since the
  // submission is now read-only. This makes submit() wait the extra
  // moment instead.
  //
  // Failure is judged from failedWrites, not from the settled outcomes of
  // this call's own Promise.all: pendingWrites only ever holds writes that
  // are still running, so a write that failed minutes ago (and was never
  // retried) must not silently re-fail every later submit attempt forever
  // — only an item whose most recent write is still in the failed state
  // blocks submission, and answering that item again (which fires a new
  // write and clears the flag on success) is what un-blocks it.
  const flushPendingSaves = useCallback(async () => {
    Object.values(saveTimers.current).forEach(({ timer, run }) => {
      clearTimeout(timer);
      run({ silent: true });
    });
    await Promise.all(Object.values(pendingWrites.current));

    // Retry anything still marked failed, once, before judging. A transient
    // blip then heals itself with no action from the student — which matters
    // most for multiple choice and true/false, where "answer it again" is not
    // advice they can follow: re-clicking the option already selected fires no
    // change event, so there would be no way to clear the flag at all.
    const stale = Object.keys(failedWrites.current);
    if (stale.length > 0) {
      await Promise.all(stale.map((itemId) => writeAnswer(itemId, answers[itemId], { silent: true })));
    }

    const failedIds = Object.keys(failedWrites.current);
    if (failedIds.length === 0) return { ok: true };

    const label = (itemId) => {
      const idx = items.findIndex((i) => i.id === itemId);
      return idx === -1 ? 'One of your answers' : `Question ${idx + 1}`;
    };
    const extra = failedIds.length - 1;
    const message = extra > 0
      ? `${label(failedIds[0])} and ${extra} other answer${extra > 1 ? 's' : ''} could not be saved — answer ${extra > 1 ? 'them' : 'it'} again, then submit.`
      : `${label(failedIds[0])} could not be saved — answer it again, then submit.`;
    return { ok: false, message };
  }, [answers, items, writeAnswer]);

  const submit = async () => {
    if (busy || submittingRef.current || submission?.status !== 'in_progress') return;
    submittingRef.current = true;
    setBusy(true);
    try {
      const flushResult = await flushPendingSaves();
      if (!flushResult.ok) {
        showToast(flushResult.message, 'error');
        return;
      }
      // submitted_at is stamped server-side by guard_worksheet_submission_write
      // (in_progress -> submitted); a student is not allowed to set it, and
      // sending it here would be pointless even though the trigger overwrites it.
      const { error } = await supabase.from('worksheet_submissions').update({
        status: 'submitted',
      }).eq('id', submission.id);
      if (error) {
        showToast(toStudentMessage(error, 'Could not submit. Check your connection and try again.'), 'error');
        return;
      }
      // Re-read the row: an Auto task with no essay is scored and released by the
      // database on submit. The score is read only once released is true.
      let state = null;
      let scored = null;
      try {
        const reread = await withRetry(() => supabase.from('worksheet_submissions').select(SUBMISSION_STATE_FIELDS)
          .eq('id', submission.id).eq('student_id', userData.uid).single(), { label: 'Student submitted state fetch' });
        state = reread.error ? null : reread.data;
        if (state?.released === true) {
          const score = await withRetry(() => supabase.from('worksheet_submissions').select('score, total_points')
            .eq('id', submission.id).eq('student_id', userData.uid).eq('released', true).single(),
          { label: 'Student submitted score fetch' });
          scored = score.error ? null : score.data;
        }
      } catch {
        state = null;
      }
      // Only an unreleased essay task needs the mode; a failed read keeps the general line.
      const hasEssay = items.some(it => it.item_type === 'essay');
      let auto = false;
      if (state && state.released !== true && hasEssay) {
        try {
          const mode = await withRetry(() => supabase.from('worksheets').select('checking_mode')
            .eq('id', state.worksheet_id).single(), { label: 'Student task checking mode fetch' });
          auto = !mode.error && mode.data?.checking_mode === 'auto';
        } catch {
          auto = false;
        }
      }
      showToast(submittedMessage(state, scored, { auto, hasEssay }));
      setSubmission(prev => prev ? { ...prev, status: 'submitted' } : prev);
      setActive(null);
      fetchTasks();
    } finally {
      // Always released, even if flushPendingSaves or the update throws
      // unexpectedly — otherwise the button is stuck reading "Submitting…"
      // forever with no toast telling the student anything went wrong.
      submittingRef.current = false;
      setBusy(false);
      setConfirmingSubmit(false);
    }
  };

  const closeConfirm = () => { if (!submittingRef.current) setConfirmingSubmit(false); };

  const statusLabel = (row) => {
    if (isHandout(row.sheet)) return 'Activity';
    const s = row.submission;
    if (!s) return 'Not started';
    // The release gate: a score, however it is phrased, may only appear once
    // released is true — never before, regardless of status.
    if (s.released) return `Score: ${s.score}/${s.total_points}`;
    if (s.status === 'submitted' || s.status === 'checked') return 'Submitted — awaiting result';
    return 'In progress';
  };

  if (active) {
    const done = submission?.status !== 'in_progress';
    const handout = items.length === 0 && isHandout(active.sheet);
    const attachment = items.length === 0 && isAttachmentTask(active.sheet);
    const back = () => { viewRequestRef.current += 1; setWorksheetView(null); resetSaveState(); setActive(null); };
    const enrolled = graph?.enrolments?.find(entry => entry.section_id === active.assignee.section_id);
    const orderedItems = [...items].sort((a, b) => Number(a.position) - Number(b.position));
    const knownTypes = new Set(PAPER_GROUPS.map(([type]) => type));
    const paperGroups = PAPER_GROUPS.map(([type, title]) => ({ title,
      items: orderedItems.filter(item => item.item_type === type) })).filter(entry => entry.items.length);
    const otherItems = orderedItems.filter(item => !knownTypes.has(item.item_type));
    if (otherItems.length) paperGroups.push({ title: 'Other questions', items: otherItems });
    let nextNumber = 1;
    paperGroups.forEach(entry => {
      entry.start = nextNumber;
      nextNumber += entry.items.length;
      const points = Number(entry.items[0].points);
      entry.pointsEach = Number.isFinite(points) && entry.items.every(item => Number(item.points) === points)
        ? `${points} ${points === 1 ? 'point' : 'points'} each` : null;
    });
    // U-PDF-S (design p22), Clarity only: a title with "Subject · points · Due",
    // the Assigned / Turned in / Marked steps, and the paper beside Your work and
    // Details (placed by CSS grid areas, so the classic view's markup is unchanged).
    const step = submission?.released === true ? 2 : done && submission ? 1 : 0;
    const points = Number(active.sheet.max_points);
    const metaLine = [active.subjectName || active.sheet.subject, Number.isFinite(points) && points > 0 && `${points} ${points === 1 ? 'point' : 'points'}`,
      active.assignee.due_at && `Due ${formatManila(active.assignee.due_at)}`].filter(Boolean).join(' · ');
    const sectionLine = [normalizeGradeLevel(enrolled?.sections?.grade_level), enrolled?.sections?.name].filter(Boolean).join(' – ');
    // U-PDF-S2, Clarity only: the paper and Submit sit in their own labelled,
    // focusable scroll area, and Details with Your work in one side column
    // aligned with its top. The classic view gets a Fragment (no extra element).
    const PaperArea = pdf ? 'div' : React.Fragment;
    const paperAreaProps = pdf ? { className: 'x-std-scroll', role: 'region', 'aria-label': 'Worksheet', tabIndex: 0 } : {};
    return (
      <div className="p-6">
        <Toast />
        <div className={pdf ? 'mx-auto x-std-grid' : 'mx-auto'} style={{ maxWidth: 1100 }}>
          <button onClick={() => (leaveGuardRef.current ? leaveGuardRef.current(back) : back())}
            className={pdf ? 'text-sm min-h-11 px-1 x-std-back' : 'text-sm mb-4 min-h-11 px-1'} style={muted}>{pdf ? '‹ Back to Tasks' : '← Back'}</button>
          {pdf && (
            <header className="x-std-head">
              <h1 className="x-h1">{active.sheet.title}</h1>
              {metaLine && <p className="x-sub">{metaLine}</p>}
            </header>
          )}
          {pdf && !handout && (
            <ol className="x-card x-std-steps" aria-label="Progress">
              {['Assigned', 'Turned in', 'Marked'].map((label, index) => {
                // U-PDF-S3: the look only, from the same `step`: reached steps are done
                // (Assigned once turned in, Marked once released); the next unfinished
                // one is in progress; the rest are upcoming. aria-current is unchanged.
                const look = index < step || (index === step && step > 0) ? 'done'
                  : index === (step === 0 ? 0 : step + 1) ? 'now' : 'next';
                const strong = look === 'now' || (look === 'done' && index === 2);
                return (
                  <li key={label} className={strong ? `${look} x-std-strong` : look} aria-current={index === step ? 'step' : undefined}>
                    <span className="x-std-dot" aria-hidden="true">
                      {look === 'done' ? <Check size={18} strokeWidth={3} /> : look === 'now' ? <Clock size={18} strokeWidth={2.5} /> : null}
                    </span>
                    <span>{label}<span className="sr-only">{look === 'done' ? ', done' : look === 'now' ? ', in progress' : ', not yet'}</span></span>
                    {index === 2 && step === 1 && <span className="x-std-wait">Waiting for your teacher</span>}
                  </li>
                );
              })}
            </ol>
          )}
          <PaperArea {...paperAreaProps}>
          <article aria-label="Worksheet test paper" className={pdf ? 'rounded border p-5 sm:p-8 shadow-sm x-std-paper' : 'rounded border p-5 sm:p-8 shadow-sm'} {...PAPER_GUARD}
            style={{ backgroundColor: '#fffefb', borderColor: '#c9c3b8', color: '#1f1f1f',
              fontFamily: "Georgia, 'Times New Roman', serif", userSelect: 'none', WebkitUserSelect: 'none' }}>
            <StudentWorksheetHeader title={active.sheet.title} subject={active.sheet.subject}
              grade={enrolled?.sections?.grade_level} section={enrolled?.sections?.name}
              schoolYear={enrolled?.sections?.school_year} studentName={userData?.name}
              instructions={worksheetView?.instructions} items={items} handout={handout || attachment}
              heading={attachment ? attachmentHeading(active.sheet) : null}
              releasedScore={submission?.released === true && submission.score != null
                && submission.total_points != null
                ? { score: submission.score, total: submission.total_points } : null} />
        {items.length === 0 ? (
          <p className="mt-6 text-center text-sm" style={{ color: '#4b443d' }}>
            {handout ? "This is an activity. Follow your teacher's directions."
              : attachment ? 'Add your work below, then turn it in.' : 'Ask your teacher for this task.'}
          </p>
        ) : (
          <div className="mt-7 space-y-6">
            {paperGroups.map((paperGroup, groupIndex) => <section key={paperGroup.title}
              aria-label={paperGroup.title}>
              <h2 className="border-b pb-2 text-base font-bold" style={{ borderColor: '#b7a999', color: '#1f1f1f' }}>
                {ROMAN_NUMERALS[groupIndex]}. {paperGroup.title}
                {paperGroup.pointsEach && <> <span className="text-sm font-normal">({paperGroup.pointsEach})</span></>}
              </h2>
            {paperGroup.items.map((it, index) => (
              <div key={it.id} className="border-b py-4 last:border-b-0" style={{ borderColor: '#e2d9cc' }}>
                <p id={`question-${it.id}`} className="text-sm font-medium mb-2 [overflow-wrap:anywhere]" style={{ color: '#1f1f1f' }}>
                  <ResultLabel mark={marks?.get(it.id)} /><ResultMarker mark={marks?.get(it.id)} />{paperGroup.start + index}. {it.question} <span className="text-xs" style={{ color: '#5b5147' }}>({it.points} pts)</span>
                </p>
                {it.item_type === 'essay' && essayRuleText({ minSentences: it.essay_min_sentences ?? null, minWords: it.essay_min_words ?? null })
                  && <p className="text-xs mb-2" style={{ color: '#5b5147' }}>
                    {essayRuleText({ minSentences: it.essay_min_sentences ?? null, minWords: it.essay_min_words ?? null })}</p>}

                {/* Disabled on `busy` too, not just `done`: submit() awaits
                    a flush that can take a real moment on a congested pool,
                    and an answer changed during that window would otherwise
                    fire a write that races the status UPDATE exactly like
                    the bug this flush was built to fix. */}
                {it.item_type === 'multiple_choice' && <div role="radiogroup" aria-labelledby={`question-${it.id}`}>{(it.options || []).map(opt => (
                  <label key={opt} className="flex items-center gap-2 text-sm py-1 min-w-0 [overflow-wrap:anywhere]" style={{ color: '#1f1f1f', ...chosenStyle(marks?.get(it.id), answers[it.id] === opt) }}>
                    <input type="radio" name={it.id} disabled={done || busy} checked={answers[it.id] === opt}
                      onChange={() => saveAnswer(it.id, opt)} style={{ accentColor: '#1908DF', ...FIELD_SELECT }} />
                    {opt}<YourAnswer mark={marks?.get(it.id)} chosen={answers[it.id] === opt} />
                  </label>
                ))}</div>}

                {/* Submitted as exactly "True"/"False" — TRUE_FALSE_VALUES,
                    not retyped — because that is what the teacher's key
                    stores those two options as. */}
                {it.item_type === 'true_false' && <div role="radiogroup" aria-labelledby={`question-${it.id}`}>{TRUE_FALSE_VALUES.map(opt => (
                  <label key={opt} className="flex items-center gap-2 text-sm py-1 min-w-0 [overflow-wrap:anywhere]" style={{ color: '#1f1f1f', ...chosenStyle(marks?.get(it.id), answers[it.id] === opt) }}>
                    <input type="radio" name={it.id} disabled={done || busy} checked={answers[it.id] === opt}
                      onChange={() => saveAnswer(it.id, opt)} style={{ accentColor: '#1908DF', ...FIELD_SELECT }} />
                    {opt}<YourAnswer mark={marks?.get(it.id)} chosen={answers[it.id] === opt} />
                  </label>
                ))}</div>}

                {it.item_type === 'identification' && (
                  <input type="text" aria-labelledby={`question-${it.id}`} autoComplete="off" disabled={done || busy} defaultValue={answers[it.id] || ''}
                    onChange={e => debouncedSaveAnswer(it.id, e.target.value)}
                    onBlur={e => saveAnswer(it.id, e.target.value)}
                    className="w-full min-h-11 px-3 rounded-lg text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1908DF]"
                    style={{ backgroundColor: '#ffffff', border: '1px solid #9b948a',
                             color: '#1f1f1f', ...FIELD_SELECT, ...wrongBoxStyle(marks?.get(it.id)) }} />
                )}

                {it.item_type === 'enumeration' && (
                  <textarea aria-labelledby={`question-${it.id}`} disabled={done || busy} rows={3}
                    defaultValue={Array.isArray(answers[it.id]) ? answers[it.id].join('\n') : ''}
                    onChange={e => debouncedSaveAnswer(it.id, e.target.value.split('\n').map(s => s.trim()).filter(Boolean))}
                    onBlur={e => saveAnswer(it.id, e.target.value.split('\n').map(s => s.trim()).filter(Boolean))}
                    placeholder="One answer per line"
                    className="w-full px-3 py-2 rounded-lg text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1908DF]"
                    style={{ backgroundColor: '#ffffff', border: '1px solid #9b948a',
                             color: '#1f1f1f', ...FIELD_SELECT }} />
                )}

                {it.item_type === 'essay' && (
                  <textarea aria-labelledby={`question-${it.id}`} disabled={done || busy} rows={5} defaultValue={answers[it.id] || ''}
                    onChange={e => debouncedSaveAnswer(it.id, e.target.value)}
                    onBlur={e => saveAnswer(it.id, e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1908DF]"
                    style={{ backgroundColor: '#ffffff', border: '1px solid #9b948a',
                             color: '#1f1f1f', ...FIELD_SELECT }} />
                )}
              </div>
            ))}
            </section>)}
          </div>
        )}
          </article>
          {items.length > 0 && <div className={pdf ? 'mt-5 space-y-3 x-std-submit' : 'mt-5 space-y-3'}>
            {!done && (
              <Btn className="min-h-11 px-5" onClick={() => setConfirmingSubmit(true)} disabled={busy || unansweredCount > 0}>
                Submit
              </Btn>
            )}
            {!done && unansweredCount > 0 &&
              <p role="status" className="text-sm" style={{ color: 'var(--text)' }}>{unansweredCount} question(s) unanswered.</p>}
            {done && <p className="text-sm" style={{ color: 'var(--text)' }}>Submitted. You cannot change your answers now.</p>}
          </div>}
          </PaperArea>
          {pdf ? (
            <div className="x-std-side">
              <section className="x-card x-std-details" aria-labelledby="x-std-details-h">
                <h2 id="x-std-details-h" className="x-ct">Details</h2>
                <dl>
                  {sectionLine && <div><dt>Section</dt><dd>{sectionLine}</dd></div>}
                  {!handout && <div><dt>Checking</dt><dd>{active.sheet.checking_mode === 'auto' ? 'Auto-check' : 'By teacher'}</dd></div>}
                  {active.assignee.due_at && <div><dt>Due</dt><dd>{formatManila(active.assignee.due_at)}</dd></div>}
                </dl>
              </section>
              {attachment && <div className="x-std-work"><YourWorkPanel row={active} onChanged={fetchTasks} showToast={showToast} registerLeaveGuard={registerLeaveGuard} /></div>}
            </div>
          ) : attachment && <YourWorkPanel row={active} onChanged={fetchTasks} showToast={showToast} registerLeaveGuard={registerLeaveGuard} />}
        </div>
        {/* Modal reads the teacher theme context, so the student's value is passed through it. */}
        {confirmingSubmit && <TeacherThemeContext.Provider value={{ dark }}>
          <Modal title="Submit your answers?" onClose={closeConfirm} escapeCloses closeDisabled={busy}>
            <p className="text-sm mb-5" style={{ color: 'var(--text)' }}>You cannot change your answers after submitting.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Btn variant="outline" className="min-h-11" onClick={closeConfirm} disabled={busy}>Cancel</Btn>
              <Btn variant="primary" className="min-h-11" onClick={submit} disabled={busy} busy={busy}>
                {busy ? 'Submitting…' : 'Submit'}
              </Btn>
            </div>
          </Modal>
        </TeacherThemeContext.Provider>}
      </div>
    );
  }

  return (
    <div className="p-6">
      <Toast />
      <PageHeader title="Tasks" subtitle={pdf ? 'Worksheets and activities from your teachers' : 'Work your teachers have assigned to you.'}
        onRefresh={fetchTasks} refreshLabel="Refresh tasks" />
      {openError && !loading && !loadError && (
        <Card className="p-4 mb-4 flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm" style={{ color: 'var(--text)' }}>
            Could not open “{openError.title}”. Check your connection and try again.
          </p>
          <Btn className="min-h-11" onClick={() => open(rows.find(r => r.assignee.task_id === openError.row.assignee.task_id) || openError.row)}
            disabled={busy}>Retry</Btn>
        </Card>
      )}

      {loading ? (
        // L2: the filter card and task cards, in bars (purely presentational).
        <SkeletonGroup>
          <Card className="p-4 mb-4">
            <div className="flex flex-wrap gap-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} w={96} h={44} r={9999} />)}</div>
          </Card>
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="p-4 flex items-center justify-between">
                <div className="min-w-0" style={{ flex: 1 }}>
                  <p className="text-sm font-semibold"><Skeleton inline h="0.8em" w="55%" /></p>
                  <p className="text-xs"><Skeleton inline h="0.8em" w="30%" /></p>
                  <p className="text-xs mt-1"><Skeleton inline h="0.8em" w="40%" /></p>
                </div>
              </Card>
            ))}
          </div>
        </SkeletonGroup>
      ) : loadError ? (
        <Card className="p-8 text-center">
          <p className="text-sm font-semibold mb-2" style={{ color: 'var(--text)' }}>Could not load your tasks.</p>
          <p className="text-sm mb-3" style={muted}>Check your connection and try again.</p>
          <div className="flex justify-center">
            <Btn className="min-h-11" onClick={fetchTasks}>Retry</Btn>
          </div>
        </Card>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center">
          <FileText size={40} className="mx-auto mb-3" style={{ color: 'var(--text-dim)' }} />
          <p style={muted}>No tasks have been assigned to you yet.</p>
        </Card>
      ) : visibleRows.length === 0 ? (
        <Card className="p-8 text-center">
          <FileText size={40} className="mx-auto mb-3" style={{ color: 'var(--text-dim)' }} />
          <p style={muted}>No tasks match this subject.</p>
        </Card>
      ) : (<>
        <Card className={pdf ? 'x-stk-bar mb-4' : 'p-4 mb-4'} style={pdf ? { backgroundColor: 'transparent', border: 0 } : undefined}>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter tasks">
            {STUDENT_VIEWS.map(value => (
              <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
                className="min-h-11 px-3 rounded-full text-sm font-semibold"
                style={view === value
                  ? { color: 'var(--on-accent)', backgroundColor: 'var(--banner-accent)', border: '1px solid var(--banner-accent)' }
                  : { color: 'var(--text)', backgroundColor: 'var(--card-bg)', border: '1px solid var(--border)' }}>
                {pdf ? <>{STUDENT_VIEW_LABELS[value]} <span className="x-stk-n">{groups[value].length}</span></>
                  : <>{STUDENT_VIEW_LABELS[value]} <span>({groups[value].length})</span></>}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-sm font-semibold min-w-0" style={{ color: 'var(--text)' }}>
            Type
            <select value={activeType} onChange={e => setType(e.target.value)}
              className="min-h-11 rounded-lg px-3 text-base font-normal max-w-full"
              style={{ color: 'var(--text)', backgroundColor: 'var(--card-bg)', border: '1px solid var(--border)' }}>
              <option value="">All types ({visibleRows.length})</option>
              {typeOptions.map(([label, count]) => <option key={label} value={label}>{label} ({count})</option>)}
            </select>
          </label>
          </div>
        </Card>
        {shownRows.length === 0 ? (
        <Card className="p-8 text-center">
          <FileText size={40} className="mx-auto mb-3" style={{ color: 'var(--text-dim)' }} />
          <p style={muted}>{EMPTY_VIEW_TEXT[view]}</p>
        </Card>
        ) : pdf ? (
        <Card className="x-stk-list">
          <ul aria-label="Tasks">
            {shownRows.map(row => {
              const pills = taskRowPills(row, now);
              const handedIn = Boolean(row.submission) && row.submission.status !== 'in_progress';
              const handoutRow = isHandout(row.sheet);
              const attachmentRow = isAttachmentTask(row.sheet);
              // Q3: the type and the finer status ride in the grey line (nothing is dropped).
              const detail = [
                row.subjectName || row.sheet.subject,
                row.assignee.assigned_at && `Assigned ${formatManila(row.assignee.assigned_at, { time: false }).replace(/, \d{4}$/, '')}`,
                taskTypeLabel(row.sheet),
                !handoutRow && (attachmentRow ? attachmentStatus(row.submission).label : statusLabel(row)),
                handedIn && row.submission.is_late === true && 'Submitted late',
                handedIn && !handoutRow && (row.submission.released === true
                  ? (row.sheet.checking_mode === 'auto' && 'Checked automatically')
                  : 'Pending teacher review'),
              ].filter(Boolean);
              return (
                <li key={row.assignee.task_id} className="x-stk-row">
                  <span className="x-stk-ico" aria-hidden="true"><FileText size={16} /></span>
                  <div className="x-stk-copy">
                    <p className="x-stk-title">{row.sheet.title}</p>
                    <p className="x-stk-meta">{detail.join(' · ')}</p>
                    {row.assignee.due_at && <p className="x-sr">Due {formatManila(row.assignee.due_at)}</p>}
                  </div>
                  <div className="x-stk-pills">
                    {pills.due && <span className={`x-stk-pill${pills.due.tone ? ` ${pills.due.tone}` : ''}`}>{pills.due.text}</span>}
                    {pills.status && <span className={`x-stk-pill dot ${pills.status.tone}`}>{pills.status.text}</span>}
                  </div>
                  <Btn variant="outline" className="min-h-11 x-stk-open" onClick={() => open(row)} disabled={busy}>
                    Open{' '}<span className="sr-only">{row.sheet.title}</span>
                  </Btn>
                </li>
              );
            })}
          </ul>
        </Card>
        ) : (
        <div className="space-y-3">
          {shownRows.map(row => {
            // due_at is Manila wall-clock time; anchored to +08:00 so the
            // countdown and the due text are right in any browser timezone.
            const countdown = formatCountdown(manilaInstant(row.assignee.due_at), now);
            const countdownColors = countdownTone(countdown.tone);
            const handoutRow = isHandout(row.sheet);
            // A teacher Activity is stored as task_type 'worksheet' with no
            // questions; isHandout is that rule, so its badge reads Activity.
            const attachmentRow = isAttachmentTask(row.sheet);
            const typeLabel = taskTypeLabel(row.sheet);
            const tone = attachmentRow ? attachmentStatus(row.submission).tone : statusTone(row);
            // Once handed in, the deadline no longer counts down or reads as late.
            const handedIn = Boolean(row.submission) && row.submission.status !== 'in_progress';
            return (
              <Card key={row.assignee.task_id} className="p-4 flex items-center justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold min-w-0 [overflow-wrap:anywhere]" style={{ color: 'var(--text)' }}>{row.sheet.title}</p>
                    <Badge color={INFO.color} bg={INFO.bg}>{typeLabel}</Badge>
                  </div>
                  <p className="text-xs" style={muted}>{row.subjectName || row.sheet.subject}</p>
                  {row.assignee.assigned_at && (
                    <p className="text-xs flex items-center gap-1 mt-1" style={muted}>
                      <CalendarClock size={12} aria-hidden="true" /> Assigned {formatManila(row.assignee.assigned_at, { time: false })}
                    </p>
                  )}
                  {row.assignee.due_at && (
                    <p className="text-xs flex items-center gap-1 mt-1" style={muted}>
                      <Clock size={12} aria-hidden="true" /> Due {formatManila(row.assignee.due_at)}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                    {isMissing(row, now) && <Badge color={RED.color} bg={RED.bg}>Missing</Badge>}
                    {isOverdue(row, now) && <Badge color={RED.color} bg={RED.bg}>Overdue</Badge>}
                    {!handedIn && !(handoutRow && countdown.isLate) && <Badge color={countdownColors.color} bg={countdownColors.bg}>{countdown.text}</Badge>}
                    {/* An Activity's status would only repeat its Activity badge. */}
                    {!handoutRow && <Badge color={tone.color} bg={tone.bg}>{attachmentRow ? attachmentStatus(row.submission).label : statusLabel(row)}</Badge>}
                    {handedIn && row.submission.is_late === true && <Badge color={RED.color} bg={RED.bg}>Submitted late</Badge>}
                    {/* Student #12 (4s): how this work is checked. */}
                    {handedIn && !handoutRow && (row.submission.released === true
                      ? (row.sheet.checking_mode === 'auto' && <Badge color={INFO.color} bg={INFO.bg}>Checked automatically</Badge>)
                      : <Badge color={INFO.color} bg={INFO.bg}>Pending teacher review</Badge>)}
                  </div>
                  <div className="flex justify-end mt-2">
                    <Btn variant="pastel" className="min-h-11" onClick={() => open(row)} disabled={busy}>
                      {handoutRow || attachmentRow || row.submission ? 'Open' : 'Start'}
                    </Btn>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
        )}
      </>)}
    </div>
  );
};

export default StudentTasksTab;
