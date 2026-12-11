// ============================================
// FILE: src/pages/dashboards/teacher/tabs/LessonPlansTab.jsx
// LESSON PLANS TAB — Full Supabase CRUD + File Upload
// Split from the original monolithic TeacherDashboard.jsx (2,918 lines)
// ============================================

import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { permanentSaveUnavailable } from '../persistence/editorPersistence';
import AiPlanSaveAction from '../persistence/AiPlanSaveAction';
import { aiLessonPlanSaveFlagEnabled, saveAiLessonPlan } from '../persistence/aiLessonPlanSaveClient';
import { createManualLessonPlanPersistence, manualLessonPlanSaveFlagEnabled, MANUAL_SAVE_MESSAGES } from '../persistence/manualLessonPlanSaveClient';
import ManualAssignmentField from '../lessonPlans/ManualAssignmentField';
import { useAuth } from '../../../../context/AuthContext';
import { supabase } from '../../../../config/supabase';
import { friendlyError } from '../../../../lib/friendlyError';
import { appErrorMessage } from '../../../../lib/appErrorMessage';
import {
  Search, Trash2, Upload, Printer, FileEdit,
  FileText, Loader2, Eye, Save, FileUp, AlertTriangle, Sparkles
} from 'lucide-react';
import { useToast } from '../hooks';
import { Card, Input, Badge, Btn, Toast, Modal, ConfirmDialog } from '../shared/ui';
import useDialogSafety from '../worksheets/useDialogSafety';
import TeacherFilePicker from '../shared/TeacherFilePicker';
import { sanitizeLessonPlanHtml, syncAiLessonPlanHeading } from '../lessonPlanHtml';
import { resolveLessonPlanDownloadFilename, suggestLessonPlanFilename } from '../lessonPlanFilename';
import { validateLessonPlanTitle } from '../lessonPlanTitle';
import { lessonPlanFilenamePreferenceKey, readLessonPlanFilenamePreference, writeLessonPlanFilenamePreference, removeLessonPlanFilenamePreference } from '../lessonPlanFilenamePreference';
import IlawHybridHeader from '../ilaw/IlawHybridHeader';
import { ilawBrandAssets } from '../ilaw/ilawBrandAssets';
import { openLessonPlanPrint } from '../ilaw/printLessonPlan';
import { parseAiIlawHtml } from '../ilaw/aiIlawPdf';
import FullManualIlawEditor from '../ilaw/FullManualIlawEditor';
import IlawTemplate from '../ilaw/IlawTemplate';
import { createTemporaryManualIlawDraft } from '../ilaw/fullManualIlawModel';
import { parseManualIlawV2, validateManualIlawCompletion } from '../ilaw/manualIlawV2';
import { savedPlanType, SAVED_PLAN_TYPE_LABEL } from '../lessonPlans/savedPlanType';
import { prepareDevelopmentWorksheetContext } from '../lessonPlans/worksheetContext';
import { extractWeeklyWorksheetSource, WEEKDAYS } from '../lessonPlans/weeklyWorksheetSource';
import { savedAiMetadata } from '../lessonPlans/aiAssignment';
import { openSourcePdf } from '../lessonPlans/sourcePdf';
import { outOfSyncByPlan } from '../lessonPlans/planSync';
import { manualDraftFromAiPlan } from '../lessonPlans/aiToManual';
import { lessonPlanDocxBlocks } from '../lessonPlans/lessonPlanDocx';
import { docxFileName, downloadDocx } from '../../../../lib/docx';
import { createGeneratedDraft, validateGeneratedWorksheet } from '../worksheets/generatedDraftModel';
import { createWeeklyWorksheetCollection } from '../worksheets/weeklyWorksheetCollection';
import { weeklyJobClient } from '../persistence/weeklyJobClient';
import { weeklyWorksheetSaveFlagEnabled } from '../persistence/aiWeeklyWorksheetSaveClient';
import WeeklyGenerationProgress from './WeeklyGenerationProgress';
import GenerateDayTaskModal from '../dayTasks/GenerateDayTaskModal';
import { saveDayTaskDraft } from '../dayTasks/dayTaskSave';
import '../ilaw/IlawActivePreview.css';
import DownloadMenu from '../shared/DownloadMenu';
import PlanViewAside from '../lessonPlans/PlanViewAside';
import TopicLessonPlanCard from '../lessonPlans/TopicLessonPlanCard';
import { aiTopicLessonPlanEnabled } from '../lessonPlans/topicLessonPlan';
import { planViewDate } from '../lessonPlans/planHistory';

// Where the EduScribe API lives. Deployment sets VITE_API_BASE_URL.
//
// The fallback follows whatever host the page was opened from, rather than
// hardcoding localhost. Vite serves on every interface, so this page is
// reached at localhost, at 192.168.x.x, and from other devices during the
// sixty-user test — and on another device "localhost:3001" means THAT
// device, which is running no API at all.
//
// Note what is NOT here any more: VITE_GEMINI_API_KEY. This is only a URL —
// public by nature, and worthless to whoever finds it, which is the entire
// difference between a base URL and an API key.
// Kept in step with MAX_PDF_BYTES in backend/src/routes/ai.js by hand. The
// ceiling exists because Vercel caps a serverless request body at 4.5MB and
// base64 inflates a file by about a third.
const MAX_PDF_MB = 3;
const SCHOOL_NAME = /dela\s+paz\s+national\s+high\s+school/i;
const LESSON_PLAN_WAIT_MESSAGES = [
  'Generating an editable ILAW lesson plan from your PDF.',
  'Waiting for the lesson plan response. Please keep this page open.',
  'The request is still pending. Larger PDFs can take more time.',
  'Your editable draft will appear here if generation succeeds.',
  'Still waiting for a response from the lesson plan service.',
];
const LESSON_PLAN_LONG_WAIT = 'This is taking longer than usual. The request is still pending. Please keep this page open.';

function LessonPlanGenerationMessage() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    if (ticks >= 7) return undefined;
    const timer = window.setTimeout(() => setTicks(value => value + 1), 9000);
    return () => window.clearTimeout(timer);
  }, [ticks]);
  return ticks >= 7 ? LESSON_PLAN_LONG_WAIT : LESSON_PLAN_WAIT_MESSAGES[ticks % LESSON_PLAN_WAIT_MESSAGES.length];
}

const PLAN_STATUS = {
  draft: { color: 'var(--badge-yellow-fg)', bg: 'var(--badge-yellow-bg)' },
  published: { color: 'var(--badge-green-fg)', bg: 'var(--badge-green-bg)' },
  archived: { color: 'var(--text-muted)', bg: 'var(--card2)' },
};
// U-PDF-T: "Subject · Grade · Academic Year" from the saved row, leaving out
// whatever is not stored (never "Unknown", never a guessed year).
const planFacts = (meta, withSubject) => [
  withSubject && meta.subjectName && `Subject: ${meta.subjectName}`,
  meta.gradeLevel && `Grade: ${meta.gradeLevel}`,
  meta.schoolYear && `Academic Year: ${meta.schoolYear}`,
].filter(Boolean).join(' · ');

const planDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleDateString();
};

const insertEditorTransfer = (event, editor, transfer, onChange, drop = false) => {
  event.preventDefault();
  if (!editor || !transfer) return;
  const html = transfer.getData('text/html');
  const text = transfer.getData('text/plain');
  const fragment = document.createDocumentFragment();
  if (html) {
    const template = document.createElement('template');
    template.innerHTML = sanitizeLessonPlanHtml(html);
    fragment.appendChild(template.content);
  } else if (text) {
    // Keep plain-text line breaks without interpreting angle brackets as markup.
    text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n').forEach((line, index) => {
      if (index) fragment.appendChild(document.createElement('br'));
      fragment.appendChild(document.createTextNode(line));
    });
  }
  if (!fragment.hasChildNodes()) return;

  const selection = window.getSelection();
  let range = drop && document.caretRangeFromPoint?.(event.clientX, event.clientY);
  if (!range && selection?.rangeCount && editor.contains(selection.anchorNode)) {
    range = selection.getRangeAt(0);
  }
  if (!range || !editor.contains(range.commonAncestorContainer)) {
    range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
  }
  const lastNode = fragment.lastChild;
  range.deleteContents();
  range.insertNode(fragment);
  range.setStartAfter(lastNode);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
  onChange(editor.innerHTML);
};

// Where the API lives, resolved in three steps.
//
//   VITE_API_BASE_URL   set it to point anywhere; nothing else applies.
//   production          empty, so requests go to /api on the SAME ORIGIN.
//                       The whole system deploys as one Vercel project, and
//                       same-origin means there is no CORS to get wrong —
//                       which is what broke the first live upload.
//   development         the host this page was served from, port 3001. Vite
//                       serves on every interface, so the page is opened at
//                       localhost, at 192.168.x.x, and from other devices
//                       during testing — and on another device "localhost"
//                       is THAT device, which runs no API.
//
// Note what is NOT here any more: VITE_GEMINI_API_KEY. This is only a URL —
// public by nature, and worthless to whoever finds it, which is the entire
// difference between a base URL and an API key.
const API_BASE = import.meta.env.VITE_API_BASE_URL
  || (import.meta.env.DEV && typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:3001`
    : '');

const WEEKLY_JOB_STORAGE_KEY = 'eduscribe-weekly-draft-job-v1';
const WEEKLY_JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const readWeeklyJob = teacherId => {
  try {
    const value = JSON.parse(sessionStorage.getItem(WEEKLY_JOB_STORAGE_KEY));
    return value?.teacherId === teacherId && WEEKLY_JOB_ID.test(value.planId)
      && WEEKLY_JOB_ID.test(value.requestId)
      && (value.jobId === null || WEEKLY_JOB_ID.test(value.jobId))
      && [20, 30, 40].includes(value.questionCount) ? value : null;
  } catch { return null; }
};
const weeklyJobFailure = job => job.status === 'CANCELED'
  ? 'Weekly generation was canceled. No draft was opened.'
  : job.status === 'INTERRUPTED_UNKNOWN_OUTCOME'
    ? 'A provider request had an unknown outcome. Generation stopped without an editable draft.'
    : job.failureCategory === 'source_changed'
      ? 'The saved lesson plan changed during generation. No draft was opened.'
      : 'Weekly generation failed. No draft was opened.';

// Objective snippets are a convenience. A plan without readable weekday columns
// (every Manual ILAW, for one) still offers all five days.
const dayTaskDaysFor = plan => {
  let source = null;
  try { source = extractWeeklyWorksheetSource(plan.objectives); } catch { /* Snippets are optional. */ }
  return WEEKDAYS.map(day => ({ day, objective: source?.days?.find(entry => entry.day === day)?.objective }));
};

const LessonPlansTab = ({ onGeneratedDraft, onCompletedWeeklyJobDraft, generatedDraft,
  weeklySaveStates = {}, jobClient = weeklyJobClient }) => {
  const navigate = useNavigate();
  const { userData } = useAuth();
  const { toast, showToast } = useToast();
  const [worksheetRun, setWorksheetRun] = useState(null);
  const [persistedJob, setPersistedJob] = useState(() => readWeeklyJob(userData?.uid));
  const activeWeeklySave = worksheetRun?.draft?.collectionId
    ? weeklySaveStates[worksheetRun.draft.collectionId] : null;
  const [worksheetGenerationError, setWorksheetGenerationError] = useState(null);
  const [weeklyQuestionCount] = useState(30);
  const [dayTaskPlan, setDayTaskPlan] = useState(null);
  const [dayTaskSaving, setDayTaskSaving] = useState(false);
  // R40 (4c): the id of a plan just saved, to offer "generate a worksheet from it".
  const [savedPrompt, setSavedPrompt] = useState(null);
  const aiHeadingRef = useRef(null); // R34 (4g)
  // R19/R20/R23 (4d): the plan being posted; only with VITE_LESSON_PLAN_POSTING_ENABLED=1.
  // R43 (4i): worksheets made from these plans (id, created_at, source plan), best effort.
  const [planSheets, setPlanSheets] = useState([]);
  const [linkedSheets, setLinkedSheets] = useState({ planId: null, rows: [] });
  const [linkedVersion, setLinkedVersion] = useState(0);
  const dayTaskSavingRef = useRef(false);
  const worksheetGenerationRef = useRef(false);
  const worksheetRequestRef = useRef(0);
  const worksheetAbortRef = useRef(null);
  const worksheetTeacherRef = useRef(userData?.uid);
  const handedOffJobsRef = useRef(new Set());
  const cancelJobRef = useRef(false);
  const rememberWeeklyJob = useCallback(value => {
    setPersistedJob(value);
    try { sessionStorage.setItem(WEEKLY_JOB_STORAGE_KEY, JSON.stringify(value)); } catch { /* In-memory state remains usable. */ }
  }, []);
  const forgetWeeklyJob = useCallback(jobId => {
    setPersistedJob(current => current?.jobId === jobId ? null : current);
    try {
      const stored = JSON.parse(sessionStorage.getItem(WEEKLY_JOB_STORAGE_KEY));
      if (stored?.jobId === jobId) sessionStorage.removeItem(WEEKLY_JOB_STORAGE_KEY);
    } catch { /* Storage may be unavailable. */ }
  }, []);
  const finishWeeklyProgress = useCallback(() => setWorksheetRun(current => current?.status === 'generation-complete'
    ? { ...current, status: 'ready' } : current), []);

  useEffect(() => () => { worksheetRequestRef.current += 1; }, []);
  useLayoutEffect(() => {
    if (worksheetTeacherRef.current !== userData?.uid) {
      worksheetTeacherRef.current = userData?.uid;
      worksheetRequestRef.current += 1;
      worksheetAbortRef.current?.abort();
      worksheetGenerationRef.current = false;
      setWorksheetRun(null);
      setWorksheetGenerationError(null);
      setPersistedJob(readWeeklyJob(userData?.uid));
    }
  }, [userData?.uid]);

  useEffect(() => {
    if (!jobClient.enabled || worksheetRun?.status !== 'job' || !worksheetRun.job?.id) return;
    const jobId = worksheetRun.job.id;
    const attemptToken = worksheetRun.attemptToken;
    let active = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const job = await jobClient.status(jobId);
        if (!active || attemptToken !== worksheetRequestRef.current) return;
        if (['FAILED', 'CANCELED', 'INTERRUPTED_UNKNOWN_OUTCOME'].includes(job.status)) {
          forgetWeeklyJob(jobId);
          setWorksheetRun(current => current?.attemptToken === attemptToken
            ? { ...current, job, status: 'error', message: weeklyJobFailure(job) } : current);
          return;
        }
        setWorksheetRun(current => current?.attemptToken === attemptToken
          ? { ...current, job, notice: job.status === 'COMPLETED'
            && (current.cancelUnconfirmed || current.cancelCompleted)
            ? 'The job completed before cancellation. Opening its unsaved draft.'
            : current.cancelUnconfirmed
              ? 'Could not confirm cancellation. Checking the job status; you may request cancellation again.'
              : job.status === 'QUEUED' && ['unconfirmed', 'unavailable'].includes(current.wakeStatus)
                ? 'Automatic start was not confirmed. Checking the job; the scheduled worker may pick it up.' : '' }
          : current);
        if (job.status !== 'COMPLETED' || handedOffJobsRef.current.has(jobId)) return;
        const result = await jobClient.result(jobId);
        if (!active || attemptToken !== worksheetRequestRef.current) return;
        handedOffJobsRef.current.add(jobId);
        try { onCompletedWeeklyJobDraft(jobId, result); }
        catch { handedOffJobsRef.current.delete(jobId);
          throw Object.assign(new Error('handoff_failed'), { code: 'handoff_failed' }); }
        forgetWeeklyJob(jobId);
        setWorksheetRun(null);
      } catch (error) {
        if (!active || attemptToken !== worksheetRequestRef.current) return;
        if (error?.code === 'not_found' || error?.code === 'not_authenticated'
          || error?.code === 'inactive_teacher' || error?.code === 'source_denied') {
          if (error?.code === 'not_found') forgetWeeklyJob(jobId);
          setWorksheetRun(current => current?.attemptToken === attemptToken
            ? { ...current, status: 'error', message: error?.code === 'not_found'
              ? 'This weekly job is unavailable or expired. No draft was opened.'
              : 'This account cannot access the weekly job. Sign in as its Teacher to check it.' }
            : current);
        } else if (error?.code === 'not_ready' || error?.code === 'result_unconfirmed'
          || error?.code === 'malformed_response' || error?.code === 'handoff_failed') {
          setWorksheetRun(current => current?.attemptToken === attemptToken
            ? { ...current, status: 'result-unknown', message: 'Could not confirm the completed draft. Check its status before opening it.' }
            : current);
        } else {
          setWorksheetRun(current => current?.attemptToken === attemptToken
            ? { ...current, notice: 'Could not confirm the job status. Checking again shortly.' } : current);
        }
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(interval); };
  }, [jobClient, worksheetRun?.job?.id, worksheetRun?.status, worksheetRun?.attemptToken,
    forgetWeeklyJob, onCompletedWeeklyJobDraft]);

  const worksheetEligibility = plan => prepareDevelopmentWorksheetContext({ plan, teacherId: userData?.uid });

  const dayTaskDays = useMemo(() => (dayTaskPlan ? dayTaskDaysFor(dayTaskPlan) : []), [dayTaskPlan]);

  const closeDayTask = () => { if (!dayTaskSavingRef.current) setDayTaskPlan(null); };

  // A rejection reaches the modal, which keeps the draft open and shows the message.
  const saveDayTask = async (result, { day, taskType }) => {
    if (dayTaskSavingRef.current) return;
    const plan = plans.find(item => item.id === dayTaskPlan?.id && item.teacher_id === userData?.uid);
    if (!plan) throw new Error('This lesson plan is no longer available. Nothing was saved.');
    dayTaskSavingRef.current = true;
    setDayTaskSaving(true);
    try {
      await saveDayTaskDraft({ plan: { id: plan.id, title: plan.title, subject: plan.subject,
        grade_level: plan.grade_level, subject_id: plan.subject_id }, result, day, taskType, teacherId: userData.uid });
      setDayTaskPlan(null);
      setLinkedVersion(version => version + 1);
      showToast('Saved as a Draft in Worksheets', 'success');
    } finally {
      dayTaskSavingRef.current = false;
      setDayTaskSaving(false);
    }
  };

  const submitWeeklyJob = async (plan, questionCount, jobRequestId, attemptToken, ownerId) => {
    rememberWeeklyJob({ teacherId: ownerId, planId: plan.id, jobId: null,
      requestId: jobRequestId, questionCount });
    setWorksheetRun({ plan, kind: 'weekly', status: 'submitting', attemptToken, jobRequestId, questionCount });
    try {
      const job = await jobClient.submit({ requestId: jobRequestId,
        sourceLessonPlanId: plan.id, questionCount });
      if (attemptToken !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
      rememberWeeklyJob({ teacherId: ownerId, planId: plan.id, jobId: job.id,
        requestId: jobRequestId, questionCount });
      setWorksheetRun({ plan, kind: 'weekly', status: 'job', attemptToken,
        jobRequestId, questionCount, job, wakeStatus: job.wakeStatus,
        notice: ['unconfirmed', 'unavailable'].includes(job.wakeStatus)
          ? 'Automatic start was not confirmed. Checking the job; the scheduled worker may pick it up.' : '' });
    } catch (error) {
      if (attemptToken !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
      if (['submit_unconfirmed', 'malformed_response', 'job_unavailable'].includes(error?.code)) {
        setWorksheetRun({ plan, kind: 'weekly', status: 'submit-unknown', attemptToken,
          jobRequestId, questionCount,
          message: 'Could not confirm whether the job was submitted. Retry this request with the same ID.' });
        return;
      }
      forgetWeeklyJob(null);
      const message = error?.code === 'source_changed'
        ? 'The saved lesson plan changed. Reopen it before generating worksheets.'
        : error?.code === 'invalid_weekly_source'
          ? 'The saved lesson plan has no complete Monday–Friday source.'
          : error?.code === 'idempotency_conflict'
            ? 'This request ID was used with different inputs. No new job was started.'
            : 'Weekly generation could not be started. No draft was opened.';
      setWorksheetRun({ plan, kind: 'weekly', status: 'error', attemptToken,
        jobRequestId, questionCount, message });
    }
  };

  const resumeWeeklyJob = plan => {
    if (!persistedJob || persistedJob.planId !== plan.id || persistedJob.teacherId !== userData?.uid) return;
    const attemptToken = ++worksheetRequestRef.current;
    setWorksheetGenerationError(null);
    if (!persistedJob.jobId) {
      worksheetGenerationRef.current = true;
      void submitWeeklyJob(plan, persistedJob.questionCount, persistedJob.requestId,
        attemptToken, userData.uid).finally(() => { worksheetGenerationRef.current = false; });
      return;
    }
    setWorksheetRun({ plan, kind: 'weekly', status: 'job', attemptToken,
      jobRequestId: persistedJob.requestId, questionCount: persistedJob.questionCount,
      job: { id: persistedJob.jobId, status: 'QUEUED', attemptedCalls: 0,
        completedBatches: 0, plannedCalls: 5 * persistedJob.questionCount / 10 } });
  };

  const handleGenerateWorksheet = async plan => {
    if (worksheetGenerationRef.current) return;
    if (jobClient.enabled && persistedJob) {
      setWorksheetGenerationError({ planId: plan.id,
        message: 'A weekly job needs review. Resume it before starting another.' });
      return;
    }
    if (generatedDraft) {
      setWorksheetGenerationError({ planId: plan.id, message: 'A local worksheet draft already exists. Review or delete it in Worksheets before starting another sample.' });
      return;
    }
    const ownerId = userData?.uid;
    const jobPlan = jobClient.enabled && !plan.localMock && plan.teacher_id === ownerId
      && ['draft', 'published'].includes(plan.status?.toLowerCase())
      && ['ai', 'manual'].includes(savedPlanType(plan));
    if (jobClient.enabled && !plan.localMock && !jobPlan) {
      setWorksheetGenerationError({ planId: plan.id, message: 'Choose an owned, saved AI or Manual ILAW plan.' });
      return;
    }
    const weeklySource = plan.ai_generated && !jobPlan ? extractWeeklyWorksheetSource(plan.objectives) : null;
    const isWeeklyAi = Boolean(weeklySource?.days.some(day => day.objective || day.activity || day.assessment));
    const kind = jobPlan || isWeeklyAi || (plan.ai_generated && !import.meta.env.DEV) ? 'weekly' : 'sample';
    const requestId = ++worksheetRequestRef.current;
    worksheetGenerationRef.current = true;
    setWorksheetRun({ plan, status: 'validating', kind,
      sourceTitle: plan.title, sourceContent: plan.objectives });
    setWorksheetGenerationError(null);
    try {
      await Promise.resolve();
      if (requestId !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
      if (jobPlan) {
        await submitWeeklyJob(plan, weeklyQuestionCount, crypto.randomUUID(), requestId, ownerId);
        return;
      }
      const eligibility = worksheetEligibility(plan);
      if (eligibility.status !== 'ready') throw new Error(eligibility.reason);
      const aiPlan = eligibility.context.source.kind === 'ai-html-text';
      if (kind === 'weekly' && weeklySource?.issues.length) {
        const issue = weeklySource.issues[0];
        throw new Error(`${issue.message} Review the weekly ILAW before generating worksheets.`);
      }
      if (kind === 'weekly' && import.meta.env.PROD) {
        throw new Error('Durable Worksheet generation is not available yet. No Worksheets were saved.');
      }
      setWorksheetRun({ plan, status: 'generating', kind,
        sourceTitle: plan.title, sourceContent: plan.objectives });
      let draft;
      let providerCalls;
      if (aiPlan && kind === 'weekly') {
        const { data: { session } } = await supabase.auth.getSession();
        if (requestId !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
        if (!session?.access_token) throw new Error('Your session has expired. Sign in again and retry.');
        const controller = new AbortController();
        worksheetAbortRef.current = controller;
        let response;
        try {
          response = await fetch(`${API_BASE}/api/ai/weekly-worksheets`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ lessonPlanId: plan.id, sourceHtml: plan.objectives, days: weeklySource.days,
              questionCount: weeklyQuestionCount }),
            signal: controller.signal,
          });
        } catch (error) {
          if (error?.name === 'AbortError') return;
          throw new Error('Backend unavailable or the connection was interrupted. Check the backend before starting another generation.',
            { cause: error });
        } finally {
          if (worksheetAbortRef.current === controller) worksheetAbortRef.current = null;
        }
        if (requestId !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
        const result = await response.json().catch(() => null);
        if (!result) throw new Error('Backend returned an unreadable response. Check its logs before trying again.');
        if (!response.ok) throw Object.assign(new Error(result.error || 'Weekly worksheet generation failed.'),
          { retryable: result.retryable === true, providerCalls: result.providerCalls });
        providerCalls = result.providerCalls;
        if (result.status !== 'generated-weekly-drafts' || result.saved !== false
          || result.questionCount !== weeklyQuestionCount
          || result.sourceLessonPlanId !== plan.id) throw new Error('Backend returned an invalid weekly worksheet response.');
        try {
          draft = createWeeklyWorksheetCollection({ plan, teacherId: ownerId,
            sources: weeklySource.days, responses: result.worksheets, questionCount: weeklyQuestionCount,
            sourceWeek: weeklySource.sourceWeek, teachingDate: weeklySource.teachingDate });
        } catch {
          throw new Error('Weekly collection construction failed. The five daily drafts need review.');
        }
      } else {
        const { createDevelopmentWorksheetResponse } = await import('../worksheets/developmentWorksheetDraft');
        const response = createDevelopmentWorksheetResponse(eligibility.context);
        draft = createGeneratedDraft(response, aiPlan ? 'ai' : 'manual');
        if (validateGeneratedWorksheet(draft).length) throw new Error('The local worksheet fixture is incomplete. Nothing was saved.');
      }
      if (requestId !== worksheetRequestRef.current || worksheetTeacherRef.current !== ownerId) return;
      setWorksheetRun({ plan, status: 'validating-result', kind,
        sourceTitle: plan.title, sourceContent: plan.objectives });
      const handedOff = kind === 'weekly' && aiPlan && weeklyWorksheetSaveFlagEnabled();
      setWorksheetRun({ plan, status: kind === 'weekly' && aiPlan ? 'generation-complete' : 'ready', kind, draft, providerCalls, handedOff,
        sourceTitle: plan.title, sourceContent: plan.objectives });
      if (handedOff) onGeneratedDraft(draft);
    } catch (error) {
      if (requestId === worksheetRequestRef.current && worksheetTeacherRef.current === ownerId) {
        setWorksheetRun({ plan, status: 'error', kind,
          sourceTitle: plan.title, sourceContent: plan.objectives,
          retryable: kind === 'sample',
          providerCalls: error?.providerCalls,
          message: error instanceof Error ? error.message : 'Could not prepare the worksheet.' });
      }
    } finally {
      if (requestId === worksheetRequestRef.current) {
        worksheetGenerationRef.current = false;
      }
    }
  };

  const cancelWorksheetRun = () => {
    worksheetRequestRef.current += 1;
    worksheetAbortRef.current?.abort();
    worksheetAbortRef.current = null;
    worksheetGenerationRef.current = false;
    setWorksheetRun(null);
  };

  const requestJobCancel = async () => {
    if (!worksheetRun?.job?.id || cancelJobRef.current) return;
    const jobId = worksheetRun.job.id;
    const attemptToken = worksheetRun.attemptToken;
    cancelJobRef.current = true;
    try {
      const job = await jobClient.cancel(jobId);
      if (attemptToken !== worksheetRequestRef.current) return;
      if (job.status === 'CANCELED') forgetWeeklyJob(jobId);
      setWorksheetRun(current => current?.attemptToken === attemptToken && current.job?.id === jobId
        ? { ...current, job: { ...current.job, ...job },
          status: job.status === 'CANCELED' ? 'error' : 'job',
          message: job.status === 'CANCELED' ? weeklyJobFailure(job) : current.message,
          cancelCompleted: job.status === 'COMPLETED', cancelUnconfirmed: false,
          notice: job.status === 'COMPLETED'
            ? 'The job completed before cancellation. Checking its unsaved draft.'
            : ['FAILED', 'INTERRUPTED_UNKNOWN_OUTCOME'].includes(job.status)
              ? 'The job already ended. Checking its final status.' : '' }
        : current);
    } catch {
      if (attemptToken === worksheetRequestRef.current) setWorksheetRun(current => current?.attemptToken === attemptToken
        && current.job?.id === jobId ? { ...current, cancelUnconfirmed: true,
          notice: 'Could not confirm cancellation. Checking the job status; you may request cancellation again.' }
        : current);
    } finally {
      cancelJobRef.current = false;
    }
  };

  const openReadyWorksheet = () => {
    if (worksheetRun?.status !== 'ready') return;
    const currentPlan = [...mockPlans, ...plans].find(item => item.id === worksheetRun.plan.id && item.teacher_id === userData?.uid);
    if (!currentPlan || currentPlan.title !== worksheetRun.sourceTitle || currentPlan.objectives !== worksheetRun.sourceContent || generatedDraft) {
      setWorksheetRun({ ...worksheetRun, status: 'error', message: 'The source plan or local worksheet state changed. Nothing was created. Close this dialog and review the plan.' });
      return;
    }
    if (!worksheetRun.handedOff) onGeneratedDraft(worksheetRun.draft);
    setWorksheetRun(null);
    navigate('/teacher-dashboard/worksheets');
  };

  // --- List of saved plans ---
  const [plans, setPlans] = useState([]);
  const fetchSequenceRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  // --- Upload / generation state ---
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [selectedPdf, setSelectedPdf] = useState(null);
  const uploadInFlightRef = useRef(false);
  const activePdfAttemptRef = useRef(null);
  const pendingGeneratedDraftRef = useRef(null);
  const isCurrentPdfAttempt = attempt => activePdfAttemptRef.current === attempt;
  const [uploadProgress, setUploadProgress] = useState('');
  // Shown inside the upload card and left there until the next attempt.
  // A toast for this was the wrong shape: it appears in a corner away from
  // where the teacher is looking, and disappears on its own — so the one
  // message explaining why nothing happened was gone before it was read.
  const [uploadError, setUploadError] = useState('');
  const [sourcePdfWarning, setSourcePdfWarning] = useState('');

  // --- ILAW output state ---
  const [ilawOutput, setIlawOutput] = useState('');
  const [hasEmbeddedLetterhead, setHasEmbeddedLetterhead] = useState(false);
  const [hasSchoolName, setHasSchoolName] = useState(false);
  const [currentPlanMeta, setCurrentPlanMeta] = useState(null); // { title, file_name, file_url, file_path }
  const topicAssignmentRef = useRef(null);
  const [downloadName, setDownloadName] = useState('');
  const filenameDraftsRef = useRef(new Map());
  const filenameValueRef = useRef('');
  const filenameEditedRef = useRef(false);
  const filenameOwnerRef = useRef(null);
  const [savedPlanId, setSavedPlanId] = useState(null);
  const [savedTitle, setSavedTitle] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [titleError, setTitleError] = useState('');
  const openedUpdatedAtRef = useRef(null);
  const saveInFlightRef = useRef(false);
  const [savedHtml, setSavedHtml] = useState('');
  const [saveError, setSaveError] = useState('');

  // The editable area is an UNCONTROLLED node (ref-based), not driven by
  // React re-renders on every keystroke — combining contentEditable with
  // dangerouslySetInnerHTML on the same node causes the caret to jump/reset
  // and can scramble typed text, since React reapplies the HTML on every
  // render. `editorLoadKey` is bumped only when we deliberately want to push
  // NEW content into the DOM (after generation, or opening a saved plan) —
  // never as a side effect of the user's own typing.
  const editorRef = useRef(null);
  const [editorLoadKey, setEditorLoadKey] = useState(0);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = sanitizeLessonPlanHtml(ilawOutput || '<p class="ilaw-empty-placeholder">No content yet. Upload a PDF to generate.</p>');
      setHasEmbeddedLetterhead(Boolean(editorRef.current.querySelector('.ilaw-letterhead')));
      setHasSchoolName(SCHOOL_NAME.test(editorRef.current.textContent));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorLoadKey]);

  // --- View mode: 'list' | 'editor' | 'manual' ---
  const [view, setView] = useState('list');
  const [confirmAction, setConfirmAction] = useState(null);
  const requestConfirmation = (message, action, confirmLabel = 'Discard changes') =>
    setConfirmAction({ message, action, confirmLabel });
  const [temporaryPlan, setTemporaryPlan] = useState(null);
  const [manualBaseline, setManualBaseline] = useState(null);
  const [manualMockIdentity, setManualMockIdentity] = useState(null);
  const [manualErrors, setManualErrors] = useState({});
  const [manualSaveError, setManualSaveError] = useState('');
  const [manualSaving, setManualSaving] = useState(false);
  // P4b live Manual save. OFF unless the flag is set; then the local QA mock is not used.
  const manualSaveLive = manualLessonPlanSaveFlagEnabled();
  const manualPersistence = useMemo(() => createManualLessonPlanPersistence(API_BASE), []);
  const [manualRecord, setManualRecord] = useState(null);
  const [manualAssignment, setManualAssignment] = useState(null);
  const manualRequestRef = useRef(null);
  const [mockPlans, setMockPlans] = useState([]);
  const [printingManual, setPrintingManual] = useState(null);
  const [manualCardError, setManualCardError] = useState('');
  const [aiPdfError, setAiPdfError] = useState(null);
  const [aiPdfBusyId, setAiPdfBusyId] = useState(null);
  const aiPdfInFlightRef = useRef(false);
  const manualQaStoreRef = useRef(null);
  const manualSaveRef = useRef(false);
  const currentManualTeacherRef = useRef(userData?.uid);
  useLayoutEffect(() => { currentManualTeacherRef.current = userData?.uid; }, [userData?.uid]);
  useEffect(() => {
    if (!import.meta.env.DEV || !userData?.uid) return undefined;
    let active = true;
    import('../lessonPlans/localManualQaStore').then(({ getLocalManualQaStore }) => {
      if (active) setMockPlans(getLocalManualQaStore().list(userData.uid).map(row => ({ ...row, localMock: true })));
    });
    return () => { active = false; };
  }, [userData?.uid]);
  const headerRef = useRef(null);
  const manualHeadingRef = useRef(null);
  const manualResumeRef = useRef(null);

  useLayoutEffect(() => {
    if (view === 'editor' || view === 'manual') headerRef.current?.closest('main')?.scrollTo(0, 0);
    if (view === 'manual') manualHeadingRef.current?.focus({ preventScroll: true });
  }, [view]);

  const [saving, setSaving] = useState(false);
  // ── Fetch saved plans ──────────────────────────────────────
  const fetchPlans = useCallback(async () => {
    if (!userData?.uid) return;
    const requestId = ++fetchSequenceRef.current;
    setLoading(true);
    setListError('');
    try {
      let { data, error } = await supabase
        .from('lesson_plans')
        .select('*')
        .eq('teacher_id', userData.uid)
        .order('created_at', { ascending: false });

      // The project's connection pool (free-tier, small compute) is
      // occasionally saturated for a few seconds — retry once after a
      // short pause instead of leaving the list looking empty.
      if (error) {
        console.warn('Lesson plans fetch failed, retrying once:', error.message);
        await new Promise(r => setTimeout(r, 1500));
        ({ data, error } = await supabase
          .from('lesson_plans')
          .select('*')
          .eq('teacher_id', userData.uid)
          .order('created_at', { ascending: false }));
      }

      if (error) throw error;
      if (requestId === fetchSequenceRef.current) setPlans(data || []);
      // Only a plan edited after it was created can be out of sync; otherwise the read is skipped.
      const edited = (data || []).some(plan => plan?.updated_at && Date.parse(plan.updated_at) > Date.parse(plan.created_at || 0));
      if (!edited) { if (requestId === fetchSequenceRef.current) setPlanSheets([]); }
      else try {
        const linked = await supabase.from('worksheets').select('id, created_at, source_lesson_plan_id')
          .eq('teacher_id', userData.uid).not('source_lesson_plan_id', 'is', null);
        if (requestId === fetchSequenceRef.current) setPlanSheets(linked?.error ? [] : (linked?.data || []));
      } catch {
        // A failed side read only hides the out-of-sync notes; the plans stay listed.
        if (requestId === fetchSequenceRef.current) setPlanSheets([]);
      }
    } catch (err) {
      if (requestId === fetchSequenceRef.current) setListError('Lesson plans could not be loaded. Check your connection and try again.');
      console.error('Error loading lesson plans:', err);
    }
    if (requestId === fetchSequenceRef.current) setLoading(false);
  }, [userData?.uid]);

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  // ── Convert PDF file to base64 ─────────────────────────────
  const fileToBase64 = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  // ── Generate the lesson plan through the backend ───────────
  // The Gemini key used to be read here, from import.meta.env. Vite inlines
  // every VITE_* variable into the shipped bundle, so it was readable by
  // anyone who opened this page — and it is billable. The key, the ILAW
  // prompt and the retry now live in backend/src, and this sends the PDF to
  // an endpoint that requires a teacher's own session.
  const callGeminiWithPDF = async (base64PDF, fileName, attempt) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!isCurrentPdfAttempt(attempt)) return null;
    if (!session?.access_token) {
      throw new Error('Your session has expired. Sign in again and retry.');
    }

    // 100s: the server gives Gemini 90 and may retry once, so a client
    // timeout tight against that would abandon a request still on its way
    // back and charge for a plan nobody receives.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 100000);
    attempt.controller = controller;
    attempt.timeoutId = timeoutId;

    try {
      const response = await fetch(`${API_BASE}/api/ai/lesson-plan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        signal: controller.signal,
        body: JSON.stringify({ pdfBase64: base64PDF, fileName }),
      });
      if (!isCurrentPdfAttempt(attempt)) return null;

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        if (body?.error) throw new Error(body.error);

        // A 413 with no body is the HOST rejecting the request before any of
        // our code runs — Vercel caps a serverless request body at 4.5MB,
        // and says so in a way nothing here can read. Left to the generic
        // branch it surfaced as a bare "(413)", which tells a teacher
        // nothing and does not even hint that the file is the problem.
        if (response.status === 413) {
          throw new Error(
            `That PDF is too large to send. The limit is ${MAX_PDF_MB}MB — `
            + 'scanned documents are large because every page is an image, '
            + 'so export it as text from Word, or compress it further.'
          );
        }
        throw new Error(`Lesson plan generation failed (${response.status}).`);
      }

      const { html, truncated } = await response.json();
      return { html, truncated };
    } catch (err) {
      if (!isCurrentPdfAttempt(attempt)) return null;
      if (err.name === 'AbortError') {
        throw new Error('The request timed out. Try a smaller PDF.', { cause: err });
      }
      // fetch reports every network-level failure as a bare TypeError:
      // server down, CORS refused, connection blocked, body rejected. The
      // first version of this said "check that the API is running", which
      // was wrong the first time it fired — the API was running, and that
      // message sent the search in the wrong direction for an hour. It now
      // says what it actually knows: the URL it tried and what the browser
      // said, with the real cause in the console.
      if (err instanceof TypeError) {
        console.error('[lesson-plan] request to', `${API_BASE}/api/ai/lesson-plan`, 'failed:', err);
        throw new Error(
          `Could not receive a response from ${API_BASE || 'the API'} — ${err.message}. `
          + 'The request may have reached the API. Check the browser network details before retrying.',
          { cause: err }
        );
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (attempt.timeoutId === timeoutId) attempt.timeoutId = null;
      if (attempt.controller === controller) attempt.controller = null;
    }
  };

  // ── Generate the ILAW draft, then upload its source PDF ────
  const selectPdf = file => {
    pendingGeneratedDraftRef.current = null;
    setSourcePdfWarning('');
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setSelectedPdf(null);
      setUploadError('That is not a PDF. Choose a file ending in .pdf.');
      return;
    }
    // Mirrors MAX_PDF_BYTES in backend/src/routes/ai.js. Checked here so a
    // large file is rejected instantly rather than after a slow upload; the
    // server checks again, because this one can be bypassed.
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      setSelectedPdf(null);
      setUploadError(
        `This PDF is ${(file.size / 1024 / 1024).toFixed(1)}MB and the limit is ${MAX_PDF_MB}MB. `
        + 'Scanned documents are large because every page is an image — '
        + 'export it as text from Word, or compress it further.'
      );
      return;
    }

    filenameValueRef.current = suggestLessonPlanFilename(file.name.replace(/\.[^/.]+$/, ''));
    filenameEditedRef.current = false;
    filenameOwnerRef.current = userData?.uid ?? null;
    setSelectedPdf(file);
    setUploadError('');
  };

  const openGeneratedDraft = (generated, uploaded = null) => {
    const { file, safeHtml, truncated } = generated;
    const template = document.createElement('template');
    template.innerHTML = safeHtml;
    setDownloadName(suggestLessonPlanFilename(file.name.replace(/\.[^/.]+$/, '')));
    setCurrentPlanMeta({ title: file.name.replace(/\.[^/.]+$/, ''), ai_generated: true,
      file_name: file.name, file_url: uploaded?.publicUrl ?? null, file_path: uploaded?.filePath ?? null });
    setHasEmbeddedLetterhead(Boolean(template.content.querySelector('.ilaw-letterhead')));
    setHasSchoolName(SCHOOL_NAME.test(template.content.textContent));
    setIlawOutput(safeHtml);
    setSavedHtml('');
    setEditorLoadKey(k => k + 1);
    setView('editor');
    setSelectedPdf(null);
    pendingGeneratedDraftRef.current = null;
    if (uploaded) {
      setSourcePdfWarning('');
      showToast(
        truncated
          ? 'Lesson plan generated but was cut off near the end — review and finish it, or try regenerating.'
          : 'ILAW lesson plan generated. Review and edit the draft; the lesson plan has not been saved.',
        truncated ? 'error' : 'success'
      );
    }
  };

  // Feature D: a plan generated from a topic opens in the same AI editor as a
  // PDF draft, through the same sanitiser, unsaved until the teacher saves it.
  const openTopicDraft = ({ html, truncated, topic, quota }) => {
    const assignment = topicAssignmentRef.current;
    topicAssignmentRef.current = null;
    const safeHtml = sanitizeLessonPlanHtml(html);
    const template = document.createElement('template');
    template.innerHTML = safeHtml;
    filenameValueRef.current = suggestLessonPlanFilename(topic);
    filenameEditedRef.current = false;
    filenameOwnerRef.current = userData?.uid ?? null;
    setDownloadName(filenameValueRef.current);
    setCurrentPlanMeta({ title: topic, ai_generated: true, file_name: null, file_url: null, file_path: null,
      assignment });
    setHasEmbeddedLetterhead(Boolean(template.content.querySelector('.ilaw-letterhead')));
    setHasSchoolName(SCHOOL_NAME.test(template.content.textContent));
    setIlawOutput(safeHtml);
    setSavedHtml('');
    setSavedPlanId(null);
    setEditorLoadKey(k => k + 1);
    setView('editor');
    const count = quota ? ` (${quota.used} of ${quota.limit} today)` : '';
    showToast(truncated
      ? 'Lesson plan generated but was cut off near the end. Review and finish it, or try again.'
      : `ILAW lesson plan generated${count}. Review and edit the draft; it has not been saved.`, truncated ? 'error' : 'success');
  };

  const handlePdfUpload = async () => {
    const file = selectedPdf;
    if (!file || uploadInFlightRef.current) return;

    const pending = pendingGeneratedDraftRef.current;
    const uploadOnly = pending?.file === file && pending.teacherId === userData?.uid;
    if (!uploadOnly) pendingGeneratedDraftRef.current = null;
    const attempt = { controller: null, timeoutId: null };
    activePdfAttemptRef.current = attempt;
    const isCurrent = () => isCurrentPdfAttempt(attempt);
    uploadInFlightRef.current = true;
    setUploadError('');
    setUploading(true);
    setGenerating(false);
    if (!uploadOnly) {
      setIlawOutput('');
      setHasEmbeddedLetterhead(false);
      setHasSchoolName(false);
      setSavedHtml('');
      setSavedPlanId(null);
    }

    let storageUploaded = false;
    let storageAttempted = false;
    let uploadRejected = false;
    let generated = uploadOnly ? pending : null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!isCurrent()) return;
      if (!session?.access_token) throw new Error('Your session has expired. Sign in again and retry.');

      if (!generated) {
        setUploadProgress('Reading the selected PDF...');
        const base64 = await fileToBase64(file);
        if (!isCurrent()) return;
        setUploading(false);
        setGenerating(true);
        const result = await callGeminiWithPDF(base64, file.name, attempt);
        if (!isCurrent()) return;
        generated = { file, teacherId: userData?.uid,
          safeHtml: sanitizeLessonPlanHtml(result.html), truncated: result.truncated };
        pendingGeneratedDraftRef.current = generated;
      }

      setGenerating(false);
      setUploading(true);
      setUploadProgress('Uploading the source PDF...');
      const filePath = `${userData?.uid}/${Date.now()}_${Math.random().toString(36).substr(2, 9)}.pdf`;
      storageAttempted = true;
      const { error: uploadError } = await supabase.storage
        .from('lesson-pdfs')
        .upload(filePath, file, { cacheControl: '3600', upsert: false });
      if (!isCurrent()) return;
      if (uploadError) { uploadRejected = true; throw new Error('Storage upload failed: ' + uploadError.message); }
      storageUploaded = true;
      const { data: urlData } = supabase.storage.from('lesson-pdfs').getPublicUrl(filePath);
      if (!urlData?.publicUrl) throw new Error('Source PDF URL unavailable.');
      openGeneratedDraft(generated, { filePath, publicUrl: urlData.publicUrl });
    } catch (err) {
      if (!isCurrent()) return;
      console.error('PDF Upload Error:', err);
      if (generated && storageAttempted) {
        const warning = uploadRejected
          ? 'The lesson plan was generated, but its source PDF was not uploaded. Retry the PDF upload or open the editable draft without it.'
          : storageUploaded
            ? 'The source PDF was uploaded, but its link could not be prepared. Retry may create another stored copy, or open the editable draft.'
            : 'The lesson plan was generated, but the source PDF upload could not be confirmed. Retry may create another stored copy, or open the editable draft.';
        setUploadError(warning);
        setSourcePdfWarning(warning);
      } else {
        setUploadError(err.message);
      }
    }

    if (isCurrent()) {
      activePdfAttemptRef.current = null;
      uploadInFlightRef.current = false;
      setUploading(false);
      setGenerating(false);
      setUploadProgress('');
    }
  };

  const cancelPdfUpload = () => {
    const attempt = activePdfAttemptRef.current;
    if (!attempt) return;
    activePdfAttemptRef.current = null;
    pendingGeneratedDraftRef.current = null;
    if (attempt.timeoutId != null) clearTimeout(attempt.timeoutId);
    attempt.controller?.abort();
    uploadInFlightRef.current = false;
    setUploading(false);
    setGenerating(false);
    setUploadProgress('');
    setUploadError('');
    setSourcePdfWarning('');
  };

  const openGeneratedDraftWithoutPdf = () => {
    const generated = pendingGeneratedDraftRef.current;
    if (!generated || generated.file !== selectedPdf || generated.teacherId !== userData?.uid) return;
    openGeneratedDraft(generated);
    setUploadError('');
  };

  // ── Save generated ILAW plan to Supabase ──────────────────
  const handleSaveIlawPlan = async (saveCommand) => {
    if (saveInFlightRef.current) return;
    const teacherId = userData?.uid;
    const existingPlanId = savedPlanId;
    if (!existingPlanId) {
      if (!aiLessonPlanSaveFlagEnabled() || !saveCommand?.requestId) {
        setSaveError('Permanent AI Lesson Plan saving is unavailable. Your draft remains open.');
        return;
      }
      const { title, error } = validateLessonPlanTitle(currentPlanMeta?.title);
      if (error) { setSaveError(error); return; }
      const html = editorRef.current?.innerHTML ?? ilawOutput;
      if (!html.trim()) { setSaveError('Nothing to save yet.'); return; }
      saveInFlightRef.current = true;
      setSaving(true);
      setSaveError('');
      try {
        const result = await saveAiLessonPlan(API_BASE, { requestId: saveCommand.requestId,
          title, html, ...(currentPlanMeta.assignment ? {
            subjectId: currentPlanMeta.assignment.subjectId,
            gradeLevel: currentPlanMeta.assignment.gradeLevel,
          } : {}) });
        if (result.ok !== true || result.durable !== true || !result.record?.id) {
          throw new Error('The save could not be confirmed. Your draft remains open.');
        }
        const plan = result.record;
        if (editorRef.current) editorRef.current.innerHTML = plan.objectives;
        setIlawOutput(plan.objectives);
        setSavedHtml(plan.objectives);
        setSavedPlanId(plan.id);
        setSavedTitle(plan.title);
        setTitleDraft(plan.title);
        setCurrentPlanMeta(previous => ({ ...previous, title: plan.title,
          assignment: savedAiMetadata(plan), file_url: null, file_name: null, file_path: null }));
        openedUpdatedAtRef.current = plan.updated_at ?? null;
        if (filenameEditedRef.current && filenameOwnerRef.current === teacherId) {
          const key = lessonPlanFilenamePreferenceKey(teacherId, plan.id);
          if (key) filenameDraftsRef.current.set(key, filenameValueRef.current);
          writeLessonPlanFilenamePreference(teacherId, plan.id, filenameValueRef.current);
        }
        showToast('Lesson plan saved.', 'success');
        setSavedPrompt(plan.id);
        fetchPlans();
      } catch (error) {
        setSaveError(`Could not save the lesson plan. Your draft remains open. ${error.message}`);
      } finally {
        saveInFlightRef.current = false;
        setSaving(false);
      }
      return;
    }
    const { title: normalizedTitle, error: validationError } = existingPlanId
      ? validateLessonPlanTitle(titleDraft)
      : { title: currentPlanMeta?.title, error: '' };
    if (validationError) {
      setTitleError(validationError);
      return;
    }
    if (existingPlanId && !teacherId) {
      setSaveError('Your session is unavailable. Sign in again before saving.');
      return;
    }
    const editorHtml = sanitizeLessonPlanHtml(editorRef.current?.innerHTML ?? ilawOutput);
    const safeHtml = existingPlanId && currentPlanMeta?.ai_generated && normalizedTitle !== savedTitle
      ? syncAiLessonPlanHeading(editorHtml, normalizedTitle) ?? editorHtml
      : editorHtml;
    if (!safeHtml || !currentPlanMeta) {
      showToast('Nothing to save yet', 'error');
      return;
    }
    // Only reconcile the uncontrolled editor at the save boundary, never per keystroke.
    if (editorRef.current && editorRef.current.innerHTML !== safeHtml) editorRef.current.innerHTML = safeHtml;
    setIlawOutput(safeHtml);
    setSaveError('');
    setTitleError('');
    saveInFlightRef.current = true;
    setSaving(true);
    try {
      if (existingPlanId) {
        // Update existing
        let query = supabase
          .from('lesson_plans')
          .update({ title: normalizedTitle, objectives: safeHtml, updated_at: new Date().toISOString() })
          .eq('id', existingPlanId)
          .eq('teacher_id', teacherId);
        if (openedUpdatedAtRef.current) query = query.eq('updated_at', openedUpdatedAtRef.current);
        const { data, error } = await query.select('id,teacher_id,title,objectives,updated_at');
        if (error) throw error;
        if (data?.length !== 1) {
          throw new Error('This lesson plan changed or is no longer available. Your edits are still here. Reload the plan before saving again.');
        }
        const [updated] = data;
        if (updated.id !== existingPlanId || updated.teacher_id !== teacherId
          || updated.title !== normalizedTitle || updated.objectives !== safeHtml
          || typeof updated.updated_at !== 'string') {
          throw new Error('The saved lesson plan could not be verified. Your edits are still here. Please reload before trying again.');
        }
        ++fetchSequenceRef.current;
        setLoading(false);
        setPlans(previous => previous.map(plan => plan.id === existingPlanId ? { ...plan, ...updated } : plan));
        const renamed = normalizedTitle !== savedTitle;
        setSavedTitle(updated.title);
        setTitleDraft(updated.title);
        setCurrentPlanMeta(previous => ({ ...previous, title: updated.title }));
        openedUpdatedAtRef.current = updated.updated_at;
        setSavedHtml(safeHtml);
        if (renamed) {
          const key = lessonPlanFilenamePreferenceKey(teacherId, existingPlanId);
          if (key) filenameDraftsRef.current.delete(key);
          removeLessonPlanFilenamePreference(teacherId, existingPlanId);
          const suggestedName = suggestLessonPlanFilename(updated.title);
          filenameValueRef.current = suggestedName;
          filenameEditedRef.current = false;
          setDownloadName(suggestedName);
        }
        showToast('Changes saved.', 'success');
      }
    } catch (err) {
      setSaveError('Could not save the lesson plan. Your edits are still here. ' + appErrorMessage(err, 'Please try again.'));
      showToast(appErrorMessage(err, 'The lesson plan could not be saved. Please try again.'), 'error');
    }
    saveInFlightRef.current = false;
    setSaving(false);
  };

  // ── Print ──────────────────────────────────────────────────
  const handlePrint = () => {
    const filename = resolveLessonPlanDownloadFilename(downloadName, currentPlanMeta?.title);
    void openLessonPlanPrint({
      html: editorRef.current?.innerHTML ?? ilawOutput,
      filename,
      aiGenerated: Boolean(currentPlanMeta?.ai_generated),
    }).catch(error => showToast(appErrorMessage(error, 'The lesson plan could not be printed. Please try again.'), 'error'));
  };

  // Load saved plan into editor
  const handleViewPlan = (plan) => {
    const safeHtml = sanitizeLessonPlanHtml(plan.objectives);
    const template = document.createElement('template');
    template.innerHTML = safeHtml;
    setHasEmbeddedLetterhead(Boolean(template.content.querySelector('.ilaw-letterhead')));
    setHasSchoolName(SCHOOL_NAME.test(template.content.textContent));
    setIlawOutput(safeHtml);
    setSavedHtml(safeHtml);
    setSaveError('');
    setSavedTitle(plan.title || '');
    setTitleDraft(plan.title || '');
    setTitleError('');
    openedUpdatedAtRef.current = plan.updated_at ?? null;
    setEditorLoadKey(k => k + 1);
    const key = lessonPlanFilenamePreferenceKey(userData?.uid, plan.id);
    const preferredName = key
      ? filenameDraftsRef.current.get(key) ?? readLessonPlanFilenamePreference(userData?.uid, plan.id)
      : null;
    const name = preferredName ?? suggestLessonPlanFilename(plan.title);
    filenameValueRef.current = name;
    filenameEditedRef.current = false;
    filenameOwnerRef.current = userData?.uid ?? null;
    setDownloadName(name);
    setCurrentPlanMeta({
      title: plan.title,
      ai_generated: Boolean(plan.ai_generated),
      assignment: savedAiMetadata(plan),
      file_name: plan.file_name,
      file_url: plan.file_url,
      file_path: plan.file_path,
    });
    setSavedPlanId(plan.id);
    setView('editor');
  };

  // ── Delete plan ────────────────────────────────────────────
  const deletePlan = async (id) => {
    const { error } = await supabase.from('lesson_plans').delete().eq('id', id);
    if (error) showToast(friendlyError(error, { fallback: 'The lesson plan could not be deleted. Please try again.' }), 'error');
    else {
      const key = lessonPlanFilenamePreferenceKey(userData?.uid, id);
      if (key) filenameDraftsRef.current.delete(key);
      removeLessonPlanFilenamePreference(userData?.uid, id);
      showToast('Lesson plan deleted');
      if (savedPlanId === id) {
        setView('list');
        setIlawOutput('');
        setSavedPlanId(null);
      }
      fetchPlans();
    }
  };
  const handleDeletePlan = (id) => requestConfirmation(
    'Delete this saved lesson plan? This cannot be undone.', () => deletePlan(id), 'Delete lesson plan');

  // ── Quick create (manual) ──────────────────────────────────
  const activeTemporaryPlan = temporaryPlan?.teacherId === userData?.uid ? temporaryPlan : null;
  const manualDirty = Boolean(activeTemporaryPlan && manualBaseline &&
    JSON.stringify({ document: activeTemporaryPlan.document, sourceDetails: activeTemporaryPlan.sourceDetails }) !==
    JSON.stringify({ document: manualBaseline.document, sourceDetails: manualBaseline.sourceDetails }));
  const createManualPlan = () => {
    if (!userData?.uid) return;
    const start = () => {
      const draft = createTemporaryManualIlawDraft(userData.uid, userData.profile);
      setTemporaryPlan(draft);
      setManualBaseline(structuredClone(draft));
      setManualMockIdentity(null);
      setManualRecord(null);
      setManualAssignment(null);
      manualRequestRef.current = null;
      setManualErrors({});
      setManualSaveError('');
      setView('manual');
    };
    if (manualDirty) requestConfirmation('Discard unsaved Manual ILAW changes and start a new document?', start);
    else start();
  };
  // R36 (4g, Q10): copy an AI plan into a NEW Manual ILAW draft; the AI plan is never changed.
  // U-PDF-T-FIX-A: its "Edit as manual copy" button is unhooked from the plan view (the
  // user's decision); this handler is kept unchanged so the button can come back in one line.
  // eslint-disable-next-line no-unused-vars
  const editAiAsManual = plan => {
    if (!userData?.uid) return;
    const start = () => {
      const { draft } = manualDraftFromAiPlan(plan, userData.uid, userData.profile);
      setTemporaryPlan(draft);
      // Compared with a blank document, so leaving the unsaved copy asks first.
      setManualBaseline(structuredClone(createTemporaryManualIlawDraft(userData.uid, userData.profile)));
      setManualMockIdentity(null);
      setManualRecord(null);
      setManualAssignment(null);
      manualRequestRef.current = null;
      setManualErrors({});
      setManualSaveError('');
      setView('manual');
      showToast('A Manual ILAW copy is open. The AI lesson plan is unchanged.', 'success');
    };
    if (manualDirty) requestConfirmation('Discard unsaved Manual ILAW changes and open a Manual copy of this AI plan?', start);
    else start();
  };
  // R34 (4g): leave the Manual editor for the AI generator. Nothing is generated
  // until the teacher picks a PDF and asks for it (one click = one AI call).
  const generateInstead = () => {
    const go = () => {
      setView('list');
      requestAnimationFrame(() => aiHeadingRef.current?.focus({ preventScroll: false }));
    };
    if (manualDirty) requestConfirmation('Leave this Manual ILAW document with unsaved changes and generate with AI instead?', go, 'Leave document');
    else go();
  };
  const manualQaStore = async () => {
    if (!import.meta.env.DEV) throw new Error('Manual ILAW mock saving is available only in local development.');
    if (!manualQaStoreRef.current) {
      const { getLocalManualQaStore } = await import('../lessonPlans/localManualQaStore');
      manualQaStoreRef.current = getLocalManualQaStore();
    }
    return manualQaStoreRef.current;
  };
  const saveManualMock = async intent => {
    if (!import.meta.env.DEV || !activeTemporaryPlan || manualSaveRef.current) return;
    if (intent === 'saved') {
      const errors = validateManualIlawCompletion(activeTemporaryPlan.document, activeTemporaryPlan.sourceDetails);
      if (Object.keys(errors).length) {
        setManualErrors(errors);
        setManualSaveError('Complete the required information before saving this lesson plan.');
        const first = Object.keys(errors)[0];
        const target = ({ objectives: 'learningObjectives', activities: 'flow.Monday', assessment: 'formativeAssessment.Monday' })[first] || first;
        requestAnimationFrame(() => document.querySelector(`[data-ilaw-field="${target}"]`)?.focus());
        return;
      }
    }
    manualSaveRef.current = true;
    setManualSaving(true);
    setManualErrors({});
    setManualSaveError('');
    try {
      const teacherId = userData.uid;
      const store = await manualQaStore();
      if (teacherId !== currentManualTeacherRef.current) throw new Error('Teacher identity changed. Start again.');
      const row = await store.save({ teacherId, planId: manualMockIdentity?.id,
        revision: manualMockIdentity?.revision, draft: activeTemporaryPlan, intent });
      if (teacherId !== currentManualTeacherRef.current) throw new Error('Teacher identity changed. Reopen the local mock to review its result.');
      setMockPlans(store.list(teacherId).map(item => ({ ...item, localMock: true })));
      setManualMockIdentity({ id: row.id, revision: row.revision, workflowState: intent });
      setManualBaseline(structuredClone(activeTemporaryPlan));
      setTemporaryPlan(null);
      setView('list');
      showToast(`${intent === 'draft' ? 'Draft' : 'Lesson plan'} kept in this local QA session only. Nothing was saved to EduScribe.`);
    } catch (error) {
      setManualSaveError(error instanceof Error ? error.message : 'The local mock save failed. Your edits were kept.');
    } finally {
      manualSaveRef.current = false;
      setManualSaving(false);
    }
  };
  const gradeFits = (section, grade) => section === grade || [' ', ',', ';', '/'].some(mark => section.startsWith(grade + mark));
  const focusManualError = errors => {
    const first = Object.keys(errors)[0];
    const target = ({ objectives: 'learningObjectives', activities: 'flow.Monday', assessment: 'formativeAssessment.Monday' })[first] || first;
    requestAnimationFrame(() => (first === 'assignment' ? document.getElementById('manual-assignment')
      : document.querySelector(`[data-ilaw-field="${target}"]`))?.focus());
  };
  const chooseManualAssignment = assignment => {
    setManualAssignment(assignment);
    setManualErrors({});
    setManualSaveError('');
    if (!assignment || !activeTemporaryPlan) return;
    const info = activeTemporaryPlan.document.info;
    // Fill only blank fields; typed text is never replaced.
    setTemporaryPlan({ ...activeTemporaryPlan, document: { ...activeTemporaryPlan.document, info: { ...info,
      learningArea: info.learningArea.trim() ? info.learningArea : assignment.subjectName,
      gradeSection: info.gradeSection.trim() ? info.gradeSection : assignment.gradeLevel } } });
  };
  const manualLiveErrors = (plan, assignment, intent) => {
    const errors = {};
    if (!assignment) errors.assignment = 'Choose a subject and grade from your teaching load.';
    else {
      const area = plan.document.info.learningArea.trim();
      const section = plan.document.info.gradeSection.trim();
      if (area && area !== assignment.subjectName) errors.learningArea = `Learning Area/s must be ${assignment.subjectName}, the chosen subject.`;
      if (section && !gradeFits(section, assignment.gradeLevel)) errors.gradeSection = `Grade/Section must start with ${assignment.gradeLevel}.`;
    }
    return intent === 'saved' ? { ...errors, ...validateManualIlawCompletion(plan.document, plan.sourceDetails) } : errors;
  };
  // Draft -> Draft, Draft -> Saved, Saved -> Saved. A Saved plan never goes back to Draft.
  const saveManualLive = async intent => {
    if (!manualSaveLive || !activeTemporaryPlan || manualSaveRef.current) return;
    if (intent === 'draft' && manualRecord?.workflowState === 'saved') return;
    const errors = manualLiveErrors(activeTemporaryPlan, manualAssignment, intent);
    if (Object.keys(errors).length) {
      setManualErrors(errors);
      setManualSaveError(intent === 'saved' ? 'Complete the required information before saving this lesson plan.'
        : 'Check the highlighted fields before saving the draft.');
      focusManualError(errors);
      return;
    }
    manualSaveRef.current = true;
    setManualSaving(true);
    setManualErrors({});
    setManualSaveError('');
    const teacherId = userData.uid;
    const draft = activeTemporaryPlan;
    // One request id per attempt; reused only when the last outcome was unknown.
    const send = async (state, record) => {
      const args = { draft, selection: manualAssignment, id: record?.id ?? null, expectedRevision: record?.revision ?? null,
        intent: state, previousState: record?.workflowState ?? 'draft' };
      const fingerprint = JSON.stringify(args);
      if (manualRequestRef.current?.fingerprint !== fingerprint) manualRequestRef.current = { fingerprint, requestId: crypto.randomUUID() };
      const result = await manualPersistence.saveManual({ ...args, requestId: manualRequestRef.current.requestId });
      if (result?.code !== 'outcome_unknown') manualRequestRef.current = null;
      if (!result?.ok) throw result;
      return { id: result.record.id, revision: result.record.revision, workflowState: state };
    };
    try {
      let record = manualRecord;
      if (!record) {
        record = await send('draft', null);
        if (teacherId === currentManualTeacherRef.current) setManualRecord(record);
      }
      if (intent === 'saved' || manualRecord) {
        record = await send(intent, record);
        if (teacherId === currentManualTeacherRef.current) setManualRecord(record);
      }
      if (teacherId !== currentManualTeacherRef.current) return;
      setManualBaseline(structuredClone(draft));
      setTemporaryPlan(null);
      setView('list');
      fetchPlans();
      if (intent === 'saved') setSavedPrompt(record.id);
      showToast(intent === 'saved' ? 'Lesson plan saved.'
        : 'Draft saved. Complete the required fields when you are ready to save the lesson plan.', 'success');
    } catch (failure) {
      if (failure?.code === 'incomplete_lesson_plan') setManualErrors(validateManualIlawCompletion(draft.document, draft.sourceDetails));
      setManualSaveError(friendlyError(failure, { overrides: MANUAL_SAVE_MESSAGES,
        fallback: "The lesson plan couldn't be saved. Your work is still open." }));
    } finally {
      manualSaveRef.current = false;
      setManualSaving(false);
    }
  };
  const manualStateOf = plan => {
    if (!manualSaveLive || plan.localMock || savedPlanType(plan) !== 'manual') return null;
    try { return parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id }).workflowState; }
    catch { return null; }
  };
  const openSavedManual = plan => {
    const open = () => { try {
      const payload = parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id });
      const revision = Number(plan.authoring_revision);
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('not editable');
      const draft = { ...createTemporaryManualIlawDraft(userData.uid, userData.profile),
        document: payload.document, sourceDetails: payload.sourceDetails };
      setTemporaryPlan(draft);
      setManualBaseline(structuredClone(draft));
      setManualRecord({ id: plan.id, revision, workflowState: payload.workflowState });
      setManualAssignment(payload.assignment);
      manualRequestRef.current = null;
      setManualMockIdentity(null);
      setManualErrors({});
      setManualSaveError('');
      setManualCardError('');
      setView('manual');
    } catch { setManualCardError("This lesson plan can't be opened for editing."); } };
    if (manualDirty) requestConfirmation('Discard unsaved Manual ILAW changes and open this plan?', open);
    else open();
  };
  const openManualMock = plan => {
    const open = () => { try {
      const payload = parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id });
      const draft = { ...createTemporaryManualIlawDraft(userData.uid, userData.profile),
        document: payload.document, sourceDetails: payload.sourceDetails };
      setTemporaryPlan(draft);
      setManualBaseline(structuredClone(draft));
      setManualMockIdentity({ id: plan.id, revision: plan.revision, workflowState: payload.workflowState });
      setManualErrors({});
      setManualSaveError('');
      setView('manual');
    } catch (error) { setManualCardError(error.message); } };
    if (manualDirty) requestConfirmation('Discard unsaved Manual ILAW changes and open this local plan?', open);
    else open();
  };
  const printManualMock = plan => {
    try { setPrintingManual(parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id })); }
    catch (error) { setManualCardError(error.message); }
  };
  const downloadManualMock = async plan => {
    try {
      setManualCardError('');
      const payload = parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id });
      const { downloadManualIlawPdf } = await import('../ilaw/downloadManualIlawPdf');
      await downloadManualIlawPdf({ document: payload.document, sourceDetails: payload.sourceDetails,
        filename: suggestLessonPlanFilename(plan.title) });
    } catch (error) { setManualCardError(error.message); }
  };
  const downloadSavedAi = async plan => {
    if (aiPdfInFlightRef.current) return;
    aiPdfInFlightRef.current = true;
    setAiPdfBusyId(plan.id);
    setAiPdfError(null);
    try {
      const ownerId = userData?.uid;
      if (!ownerId || (plan.teacher_id && plan.teacher_id !== ownerId)) {
        throw new Error('This lesson plan is not available to the signed-in Teacher.');
      }
      const key = lessonPlanFilenamePreferenceKey(ownerId, plan.id);
      const preferredName = (key && filenameDraftsRef.current.get(key))
        ?? readLessonPlanFilenamePreference(ownerId, plan.id)
        ?? suggestLessonPlanFilename(plan.title);
      const { downloadAiIlawPdf } = await import('../ilaw/downloadAiIlawPdf');
      if (worksheetTeacherRef.current !== ownerId) throw new Error('The signed-in Teacher changed. Reopen the lesson plan before downloading.');
      await downloadAiIlawPdf({ html: plan.objectives, title: plan.title, filename: preferredName,
        isCurrentTeacher: () => worksheetTeacherRef.current === ownerId });
    } catch (error) {
      setAiPdfError({ planId: plan.id, message: error instanceof Error ? error.message : 'The PDF could not be downloaded.' });
    } finally {
      aiPdfInFlightRef.current = false;
      setAiPdfBusyId(null);
    }
  };
  useEffect(() => {
    if (!printingManual) return undefined;
    const clear = () => setPrintingManual(null);
    window.addEventListener('afterprint', clear, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', clear); };
  }, [printingManual]);
  const editorDirty = view === 'editor' && (ilawOutput !== savedHtml || (savedPlanId != null && titleDraft !== savedTitle));
  const safety = useDialogSafety({
    dirty: Boolean(manualDirty || editorDirty || selectedPdf),
    pending: saving || uploading || generating || manualSaving,
    onClose: () => setView('list'),
    discardMessage: 'Discard unsaved lesson-plan changes?',
    leaveMessage: 'Leave Lesson Plans and discard unsaved changes?',
  });
  const allPlans = [...(import.meta.env.DEV ? mockPlans.filter(plan => plan.teacher_id === userData?.uid) : []), ...plans];
  const aiPdfUnavailableById = useMemo(() => new Map(plans.filter(plan => savedPlanType(plan) === 'ai').map(plan => {
    try { parseAiIlawHtml(plan.objectives); return [plan.id, '']; }
    catch (error) { return [plan.id, error instanceof Error ? error.message : 'This plan cannot be exported as a PDF.']; }
  })), [plans]);
  // U-PDF-T (design p16): the plan view carries the exports that used to sit on
  // the card, for the SAVED version (exactly what the card buttons produced).
  const viewedPlan = view === 'editor' && savedPlanId != null ? plans.find(plan => plan.id === savedPlanId) || null
    : view === 'manual' && manualRecord ? plans.find(plan => plan.id === manualRecord.id) || null : null;
  const viewedType = viewedPlan ? savedPlanType(viewedPlan) : null;
  const viewDownloads = !viewedPlan ? [] : [
    ['ai', 'manual'].includes(viewedType) && { key: 'word', label: 'Word (.docx)', hint: 'Editable copy', icon: 'file', run: () => {
      try { downloadDocx(lessonPlanDocxBlocks(viewedPlan), docxFileName(viewedPlan.title)); }
      catch { showToast('The Word file could not be made. Please try again.', 'error'); }
    } },
    viewedType === 'ai' && { key: 'pdf', label: aiPdfBusyId === viewedPlan.id ? 'Preparing PDF…' : 'PDF (.pdf)', hint: 'For printing or sharing', icon: 'file',
      run: () => { void downloadSavedAi(viewedPlan); }, disabled: aiPdfBusyId !== null || Boolean(aiPdfUnavailableById.get(viewedPlan.id)) },
    viewedType === 'manual' && { key: 'pdf', label: 'PDF (.pdf)', hint: 'For printing or sharing', icon: 'file', run: () => { void downloadManualMock(viewedPlan); } },
  ].filter(Boolean);
  // U-PDF-T-FIX-A (design p16): the worksheets made from the viewed plan, newest first, for the
  // Linked worksheet and History cards. A failed read only hides those cards.
  const viewedPlanId = viewedPlan && !viewedPlan.localMock ? viewedPlan.id : null;
  useEffect(() => {
    if (!viewedPlanId || !userData?.uid) return undefined;
    let active = true;
    (async () => {
      try {
        const { data, error } = await supabase.from('worksheets').select('id, title, items, task_type, created_at, source_lesson_plan_id')
          .eq('teacher_id', userData.uid).eq('source_lesson_plan_id', viewedPlanId).order('created_at', { ascending: false });
        if (active) setLinkedSheets({ planId: viewedPlanId, rows: !error && Array.isArray(data) ? data : [] });
      } catch {
        if (active) setLinkedSheets({ planId: viewedPlanId, rows: [] });
      }
    })();
    return () => { active = false; };
  }, [viewedPlanId, userData?.uid, linkedVersion]);
  const linkedRows = linkedSheets.planId === viewedPlanId ? linkedSheets.rows : [];
  // The plan was edited after its newest worksheet was made (the existing planSync rule).
  const viewOutOfSync = Boolean(viewedPlan && linkedRows.length && (outOfSyncByPlan([viewedPlan], [linkedRows[0]]).get(viewedPlan.id) || 0) > 0);
  const viewedStatus = (viewedPlan?.status || 'draft').toLowerCase();
  // AI rows are stored as status draft and are saved (P4b); other plans show a stored non-draft status as before.
  const editorPill = !viewedPlan ? null : viewedType === 'ai' && viewedStatus === 'draft'
    ? { label: 'Saved', color: 'var(--badge-green-fg)', bg: 'var(--badge-green-bg)' }
    : viewedStatus !== 'draft' ? { label: viewedPlan.status, ...(PLAN_STATUS[viewedStatus] || PLAN_STATUS.draft) } : null;
  const visiblePlans = allPlans.filter(plan => {
    const mockState = plan.localMock ? parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id }).workflowState : null;
    // P4b: a saved plan is never filed under Draft (AI rows are stored as status draft).
    const liveState = manualSaveLive && !plan.localMock ? manualStateOf(plan)
      ?? (savedPlanType(plan) === 'ai' && (plan.status || 'draft') === 'draft' ? 'saved' : null) : null;
    const matchesStatus = statusFilter === 'all' || (plan.localMock ? mockState === statusFilter : (liveState || plan.status || 'draft') === statusFilter);
    const matchesType = typeFilter === 'all' || savedPlanType(plan) === typeFilter;
    const query = search.trim().toLocaleLowerCase();
    return matchesStatus && matchesType && (!query || `${plan.title || ''} ${plan.subject || ''}`.toLocaleLowerCase().includes(query));
  });
  // ── ILAW output styles ─────────────────────────────────────


  // R40/R42 (4c): offered only for a plan the Generate Task button accepts
  // (saved, owned, AI or Manual), the same rule as the plan cards below.
  const canGenerateFrom = plan => {
    const planType = savedPlanType(plan);
    return Boolean(plan) && !plan.localMock && plan.teacher_id === userData?.uid
      && (!manualSaveLive || planType !== 'manual' || manualStateOf(plan) === 'saved')
      && ['draft', 'published'].includes(plan.status?.toLowerCase())
      && ['ai', 'manual'].includes(planType);
  };
  const promptPlan = savedPrompt ? allPlans.find(plan => plan.id === savedPrompt && canGenerateFrom(plan)) || null : null;
  const outOfSync = outOfSyncByPlan(plans, planSheets);

  // ══════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════
  return (
    <div className={`p-4 sm:p-6 space-y-5${view === 'manual' ? ' teacher-manual-ilaw-active' : ''}`}>
      <Toast toast={toast} shadow />
      {promptPlan && <div role="region" aria-label="Next step" className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg"
        style={{ backgroundColor: 'var(--card2)', border: '1px solid var(--border)' }}>
        <p className="text-sm sm:flex-1 min-w-0 break-words" style={{ color: 'var(--text)' }}>
          Lesson plan saved. Continue and generate a worksheet from it?
        </p>
        <div className="flex flex-wrap gap-2">
          <Btn variant="primary" className="min-h-[44px]" disabled={dayTaskPlan !== null || dayTaskSaving}
            onClick={() => { setSavedPrompt(null); setDayTaskPlan(promptPlan); }}>
            Generate worksheet<span className="sr-only"> from {promptPlan.title || 'this lesson plan'}</span>
          </Btn>
          <Btn variant="outline" className="min-h-[44px]" onClick={() => setSavedPrompt(null)}>Not now</Btn>
        </div>
      </div>}
      {confirmAction && <ConfirmDialog title="Confirm lesson plan action" message={confirmAction.message}
        confirmLabel={confirmAction.confirmLabel} onCancel={() => setConfirmAction(null)}
        onConfirm={() => { const action = confirmAction.action; setConfirmAction(null); void action(); }} />}
      {safety.routeBlocker}
      {/* ── HEADER ── */}
      {/* U-PDF-T (design p16): in the plan view the title block and the actions share the top row on wide
          screens, and the two fields sit side by side, so the document below gets the height. */}
      <header ref={headerRef} className={view === 'editor' ? 'grid gap-x-4 gap-y-3 min-w-0 items-start lg:grid-cols-[minmax(0,1fr)_auto]' : 'flex flex-wrap items-start justify-between gap-3'}>
        <div className={view === 'editor' ? 'flex flex-col items-start gap-3 min-w-0 w-full' : view === 'manual' ? 'flex flex-col items-start gap-1 min-w-0' : 'flex flex-wrap items-center gap-3 min-w-0'}>
          {view === 'manual' && <button type="button" onClick={() => {
            const leave = () => {
              setView('list');
              requestAnimationFrame(() => manualResumeRef.current?.focus({ preventScroll: true }));
            };
            if (manualDirty) requestConfirmation('Leave this Manual ILAW document with unsaved changes?', leave, 'Leave document');
            else leave();
          }} className="flex items-center gap-1 min-h-[44px] text-sm font-medium hover:underline flex-shrink-0"
            style={{ color: 'var(--banner-accent)' }}>← Back to Lesson Plans</button>}
          {view === 'manual' && <button type="button" onClick={generateInstead}
            className="flex items-center gap-1 min-h-[44px] text-sm font-medium hover:underline flex-shrink-0"
            style={{ color: 'var(--banner-accent)' }}><Sparkles size={14} aria-hidden="true" />Generate instead</button>}
          {view === 'editor' && (
            <button type="button" disabled={saving} onClick={() => {
              const leave = () => { setView('list'); setIlawOutput(savedHtml); setTitleDraft(savedTitle); setTitleError(''); };
              if (editorDirty) requestConfirmation('Discard unsaved lesson-plan changes?', leave);
              else leave();
            }}
              className="flex items-center gap-1 min-h-[44px] text-sm font-medium hover:underline flex-shrink-0"
              style={{ color: 'var(--banner-accent)' }}>
              ← Back to Lesson Plans
            </button>
          )}
          <div className="min-w-0">
            <h1 ref={manualHeadingRef} tabIndex={view === 'manual' ? -1 : undefined} className="text-2xl font-bold break-words" style={{ color: 'var(--text)', overflowWrap: 'anywhere' }}>
              {view === 'editor' ? (currentPlanMeta?.title || 'ILAW Lesson Plan') : view === 'manual' ? 'Manual ILAW Editor' : 'Lesson Plans'}
            </h1>
            {view === 'list' && <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Create, review, and manage your lesson plans.</p>}
            {/* U-PDF-T-FIX-A (design p16): status pill, Powered by Gemini (AI plans) and Last edited (only a real date). */}
            {viewedPlan && view === 'editor' && <p className="flex flex-wrap items-center gap-2 mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              {editorPill && <Badge color={editorPill.color} bg={editorPill.bg}>{editorPill.label}</Badge>}
              {viewedType === 'ai' ? <Badge color="var(--banner-accent)" bg="var(--card2)"><Sparkles size={12} className="inline mr-1" aria-hidden="true" />Powered by Gemini</Badge>
                : SAVED_PLAN_TYPE_LABEL[viewedType] && <Badge color="var(--banner-accent)" bg="var(--card2)">{SAVED_PLAN_TYPE_LABEL[viewedType]}</Badge>}
              {planViewDate(viewedPlan.updated_at) && <span>Last edited {planViewDate(viewedPlan.updated_at)}</span>}
            </p>}
            {viewedPlan && view === 'manual' && <p className="flex flex-wrap items-center gap-2 mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              {viewedPlan.status && viewedPlan.status.toLowerCase() !== 'draft' && <Badge color={(PLAN_STATUS[viewedPlan.status] || PLAN_STATUS.draft).color}
                bg={(PLAN_STATUS[viewedPlan.status] || PLAN_STATUS.draft).bg}>{viewedPlan.status}</Badge>}
              {SAVED_PLAN_TYPE_LABEL[viewedType] && <Badge color="var(--banner-accent)" bg="var(--card2)">{SAVED_PLAN_TYPE_LABEL[viewedType]}</Badge>}
              {viewedPlan.updated_at && <span>Last edited {planDate(viewedPlan.updated_at)}</span>}
            </p>}
            {view === 'editor' && currentPlanMeta?.file_name && (
              <p className="text-xs break-all flex items-start gap-1 min-w-0" style={{ color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                <FileText size={12} className="shrink-0" aria-hidden="true" />{currentPlanMeta.file_name}
              </p>
            )}
          </div>
        </div>

        {view === 'manual' && viewDownloads.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <DownloadMenu items={viewDownloads} name={viewedPlan.title || 'lesson plan'} />
        </div>}
        {view === 'manual' && manualCardError && <p role="alert" className="w-full text-sm" style={{ color: 'var(--badge-red-fg)' }}>{manualCardError}</p>}
        {view === 'manual' && !manualSaveLive && <span role="status" className="rounded-lg px-3 py-2 text-sm font-medium" style={{ color: 'var(--text-muted)', backgroundColor: 'var(--card2)', border: '1px solid var(--border)' }}>Local QA only · Not saved to EduScribe · Use synthetic content</span>}

        {view === 'editor' && savedPlanId == null && !aiLessonPlanSaveFlagEnabled() && <p role="status" className="text-sm lg:col-span-2" style={{ color: 'var(--text-muted)' }}>
          {import.meta.env.PROD
            ? 'Permanent AI Lesson Plan save is unavailable. Your generated draft remains editable on this page.'
            : 'Permanent AI Lesson Plan save is unavailable until the local trusted writer is enabled. Your generated draft remains editable on this page.'}
        </p>}
        {view === 'editor' && ilawOutput && (
          <div className="flex items-center gap-2 flex-wrap min-w-0 lg:col-start-2 lg:row-start-1 lg:justify-end">
            <Btn variant="outline" className="min-h-[44px]" onClick={handlePrint}><Printer size={15} aria-hidden="true" /> Print</Btn>
            {viewDownloads.length > 0 && <DownloadMenu items={viewDownloads} name={viewedPlan.title || 'lesson plan'} align="left" />}
            {savedPlanId == null ? <AiPlanSaveAction apiBase={API_BASE} content={ilawOutput} title={currentPlanMeta?.title} busy={saving} onSave={handleSaveIlawPlan} />
              : <Btn variant="default" className="min-h-[44px]" onClick={handleSaveIlawPlan} busy={saving} disabled={saving}>
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                Save changes
              </Btn>}
          </div>
        )}
        {viewedType === 'ai' && aiPdfUnavailableById.get(viewedPlan.id) && <p className="text-xs lg:col-span-2" style={{ color: 'var(--text-muted)' }}>{aiPdfUnavailableById.get(viewedPlan.id)}</p>}
        {viewedType === 'ai' && aiPdfError?.planId === viewedPlan.id && <p role="alert" className="text-sm lg:col-span-2" style={{ color: 'var(--badge-red-fg)' }}>{aiPdfError.message}</p>}
      </header>
      {safety.busyNotice && <p role="status" className="text-sm" style={{ color: 'var(--text-muted)' }}>{safety.busyNotice}</p>}
      {view === 'editor' && sourcePdfWarning && <p role="alert" className="rounded-lg border px-4 py-3 text-sm"
        style={{ color: 'var(--badge-red-fg)', backgroundColor: 'var(--badge-red-bg)', borderColor: 'var(--badge-red-border)' }}>{sourcePdfWarning}</p>}
      {viewOutOfSync && <p role="note" className="flex items-start gap-2 rounded-lg px-4 py-3 text-sm font-medium"
        style={{ color: 'var(--badge-yellow-fg)', backgroundColor: 'var(--badge-yellow-bg)', border: '1px solid var(--badge-yellow-border)' }}>
        <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
        You edited this lesson plan after generating its worksheet. Update the worksheet too?</p>}

      {/* ══════════════ LIST VIEW ══════════════ */}
      {view === 'list' && (
        <>
        <div className="space-y-5">

          {/* Left: upload + saved plans */}
          <div className="min-w-0 space-y-5">

            {/* Upload card */}
            <Card className="p-5 sm:p-6 text-center" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
              <h2 ref={aiHeadingRef} tabIndex={-1} className="font-semibold text-lg mb-2" style={{ color: 'var(--text)' }}>AI-Generated ILAW Lesson Plan</h2>
              <div className="w-12 h-12 rounded-xl flex items-center justify-center mx-auto mb-3"
                style={{ backgroundColor: 'var(--card2)', color: 'var(--banner-accent)' }}>
                {(uploading || generating) ? (
                  <Loader2 size={24} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Upload size={24} aria-hidden="true" />
                )}
              </div>

              {(uploading || generating) ? (
                <div className="rounded-lg border p-4 grid gap-3 text-left min-w-0"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--card2)' }}>
                  <p role="status" aria-live="polite" className="font-semibold break-words" style={{ color: 'var(--text)' }}>
                    {generating ? <LessonPlanGenerationMessage /> : uploadProgress}
                  </p>
                  <div role="progressbar" aria-label={generating ? 'Generating ILAW lesson plan' : 'Preparing PDF for lesson plan'}
                    className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border)' }}>
                    <div className="h-full w-1/3 rounded-full motion-safe:animate-pulse"
                      style={{ backgroundColor: 'var(--accent)' }} />
                  </div>
                  <p className="text-sm break-all" style={{ color: 'var(--text)' }}>{selectedPdf?.name}</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {generating ? 'Keep this page open while we wait for the AI response.'
                      : uploadProgress === 'Uploading the source PDF...'
                        ? 'The lesson plan is generated. Its editable draft will open after the source PDF upload is confirmed.'
                        : 'Keep this page open while we prepare the PDF for generation.'}
                  </p>
                  <div className="flex justify-end"><Btn variant="outline" onClick={cancelPdfUpload}>Cancel</Btn></div>
                </div>
              ) : (
                <>
                  <p className="text-sm mb-4" style={{ color: 'var(--text-muted)' }}>
                    Upload your lesson material as a PDF and EduScribe will draft an ILAW lesson plan for you. You can review and edit the draft before saving it.
                  </p>
                  <TeacherFilePicker id="lesson-pdf-upload" accept=".pdf"
                    guidance={`PDF only · Maximum ${MAX_PDF_MB} MB`}
                    file={selectedPdf} onSelect={selectPdf}
                    onRemove={() => { pendingGeneratedDraftRef.current = null; setSelectedPdf(null); setUploadError(''); setSourcePdfWarning(''); }} />
                  <div className="mt-3">
                    <Btn variant="default" disabled={!selectedPdf} onClick={handlePdfUpload}>
                      <FileUp size={16} aria-hidden="true" />{pendingGeneratedDraftRef.current?.file === selectedPdf && pendingGeneratedDraftRef.current?.teacherId === userData?.uid ? 'Retry source PDF upload' : 'Generate lesson plan'}
                    </Btn>
                  </div>

                  {/* Inside the card, where the teacher is already looking,
                      and it stays until the next attempt. The toast this
                      replaces appeared in a far corner and faded on its own,
                      so the one sentence explaining why nothing happened was
                      usually gone before it was read. */}
                  {uploadError && (
                    <div role="alert"
                      className="mt-5 text-left rounded-lg px-4 py-3 flex gap-3 items-start"
                      style={{
                        backgroundColor: 'var(--badge-red-bg)',
                        border: '1px solid var(--badge-red-border)',
                      }}
                    >
                      <AlertTriangle size={17} className="flex-shrink-0 mt-0.5" style={{ color: 'var(--badge-red-fg)' }} />
                      <div>
                        <p className="text-sm font-semibold mb-0.5" style={{ color: 'var(--badge-red-fg)' }}>
                          {pendingGeneratedDraftRef.current ? 'Source PDF upload needs attention' : 'Could not generate the lesson plan'}
                        </p>
                        <p className="text-sm leading-relaxed" style={{ color: 'var(--badge-red-fg)' }}>
                          {uploadError}
                        </p>
                        {pendingGeneratedDraftRef.current?.file === selectedPdf && pendingGeneratedDraftRef.current?.teacherId === userData?.uid
                          && <Btn variant="outline" className="mt-3" onClick={openGeneratedDraftWithoutPdf}>Open editable draft</Btn>}
                      </div>
                    </div>
                  )}
                </>
              )}
            </Card>

            {aiTopicLessonPlanEnabled() && <TopicLessonPlanCard teacherId={userData?.uid} apiBase={API_BASE}
              onGeneratedAssignment={assignment => { topicAssignmentRef.current = assignment; }}
              onGenerated={openTopicDraft} />}

            <Card className="p-4 sm:p-5" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
              <div className="flex items-start gap-3">
                <FileEdit size={20} className="shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold" style={{ color: 'var(--text)' }}>Manual ILAW Lesson Plan</h2>
                  <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Prefer to write it yourself? Start with the blank school ILAW template.</p>
                  {activeTemporaryPlan && <div className="flex flex-col sm:flex-row sm:items-center gap-3 mt-3 p-3 rounded-lg" style={{ backgroundColor: 'var(--card2)', border: '1px solid var(--border)' }}>
                    <p className="text-sm sm:flex-1 min-w-0" style={{ color: 'var(--text-muted)' }}>Local test draft — Not saved to EduScribe</p>
                    <button ref={manualResumeRef} type="button" className="self-start sm:self-auto min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold" style={{ color: 'var(--text)', backgroundColor: 'var(--card-bg)', border: '1px solid var(--border)' }} onClick={() => setView('manual')}>Resume temporary draft</button>
                  </div>}
                  <Btn variant="outline" className="min-h-[44px] mt-3" onClick={createManualPlan} disabled={!userData?.uid}>
                    {activeTemporaryPlan ? 'Create new Manual ILAW Lesson Plan' : 'Create Manual ILAW Lesson Plan'}
                  </Btn>
                </div>
              </div>
            </Card>

            {/* Saved plans list */}
            <section aria-labelledby="saved-plans-heading" className="space-y-3">
              {manualCardError && <p role="alert" className="text-sm" style={{ color: 'var(--badge-red-fg)' }}>{manualCardError}</p>}
              {listError && mockPlans.length > 0 && <p role="alert" className="text-sm" style={{ color: 'var(--badge-red-fg)' }}>
                Real lesson plans could not be loaded. Local QA mock entries remain visible. <button type="button" className="underline" onClick={fetchPlans}>Retry real plans</button>
              </p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="saved-plans-heading" className="text-base font-semibold" style={{ color: 'var(--text)' }}>Saved lesson plans</h2>
                {!loading && !listError && <p role="status" className="text-sm" style={{ color: 'var(--text-muted)' }}>{visiblePlans.length} of {allPlans.length} plans</p>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
                <label className="sr-only" htmlFor="lesson-plan-search">Search lesson plans</label>
                <div className="relative min-w-0">
                  <Search size={16} className="absolute left-3 top-3" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                  <Input id="lesson-plan-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search title or subject" className="pl-9" />
                </div>
                <label className="sr-only" htmlFor="lesson-plan-status">Filter by status</label>
                <select id="lesson-plan-status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
                  className="h-10 px-3 rounded-lg text-sm" style={{ color: 'var(--text)', backgroundColor: 'var(--card-bg)', border: '1px solid var(--border)' }}>
                  <option value="all">All statuses</option><option value="draft">Draft</option>
                  {(import.meta.env.DEV || manualSaveLive) && <option value="saved">Saved</option>}
                  <option value="published">Published</option><option value="archived">Archived</option>
                </select>
                <label className="sr-only" htmlFor="lesson-plan-type">Filter by plan type</label>
                <select id="lesson-plan-type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
                  className="h-10 px-3 rounded-lg text-sm min-w-0" style={{ color: 'var(--text)', backgroundColor: 'var(--card-bg)', border: '1px solid var(--border)' }}>
                  <option value="all">All plan types</option><option value="ai">AI-Generated</option><option value="manual">Manual ILAW</option>
                </select>
              </div>
              {loading && mockPlans.length === 0 ? (
                <Card className="p-6" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
                  <p role="status" className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 size={16} className="animate-spin" aria-hidden="true" />Loading lesson plans…</p>
                </Card>
              ) : listError && mockPlans.length === 0 ? (
                <Card className="p-5" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm" style={{ color: 'var(--text)' }}>{listError}</p>
                    <Btn variant="outline" onClick={fetchPlans}>Retry lesson plans</Btn>
                  </div>
                </Card>
              ) : visiblePlans.length === 0 ? (
                <Card className="p-6 text-center" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
                  <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{allPlans.length ? 'No plans match your search or filters.' : 'No lesson plans yet. Create one manually or upload a PDF.'}</p>
                </Card>
              ) : (
                <ul className="relative space-y-2">
                  {visiblePlans.map(plan => {
                    const status = PLAN_STATUS[plan.status || 'draft'] || PLAN_STATUS.draft;
                    const planType = savedPlanType(plan);
                    const mockSaved = plan.localMock && parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id }).workflowState === 'saved';
                    const liveManualState = manualStateOf(plan);
                    const dayTaskEligible = !plan.localMock && plan.teacher_id === userData?.uid
                      && (!manualSaveLive || planType !== 'manual' || liveManualState === 'saved')
                      && ['draft', 'published'].includes(plan.status?.toLowerCase())
                      && ['ai', 'manual'].includes(planType);
                    const worksheetPreview = (planType === 'ai' || (import.meta.env.DEV && planType === 'manual')) && (!plan.localMock || mockSaved)
                      ? worksheetEligibility(plan) : null;
                    const mockState = plan.localMock ? parseManualIlawV2(plan.objectives, { teacherId: userData.uid, planId: plan.id }).workflowState : null;
                    return <li key={plan.id}>
                      <Card className="p-4 min-w-0" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-semibold break-words" style={{ color: 'var(--text)' }}>{plan.title || 'Untitled lesson plan'}</h3>
                            <p className="text-sm mt-1 break-words" style={{ color: 'var(--text-muted)' }}>{plan.subject || 'Subject unavailable'} · {plan.created_at ? `Created ${planDate(plan.created_at)}` : 'Local session only'}</p>
                            {planType === 'ai' && planFacts(savedAiMetadata(plan), true) && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                              {planFacts(savedAiMetadata(plan), true)}
                            </p>}
                            {liveManualState && planFacts(savedAiMetadata(plan), false) && <p className="text-xs mt-1 break-words" style={{ color: 'var(--text-muted)' }}>
                              {planFacts(savedAiMetadata(plan), false)}
                            </p>}
                            {plan.updated_at && plan.updated_at !== plan.created_at && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Updated {planDate(plan.updated_at)}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{planType === 'ai' && <Sparkles size={12} className="inline mr-1" aria-hidden="true" />}{SAVED_PLAN_TYPE_LABEL[planType]}</span>
                            {plan.localMock && <><Badge color="var(--text)" bg="var(--card2)">Local test only</Badge><Badge color="var(--banner-accent)" bg="var(--card2)">{mockState === 'saved' ? 'Saved' : 'Draft'}</Badge></>}
                            {plan.localMock && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Not saved to EduScribe · This browser session only</span>}
                            {liveManualState && <Badge color="var(--banner-accent)" bg="var(--card2)">{liveManualState === 'saved' ? 'Saved' : 'Draft'}</Badge>}
                            {plan.status?.toLowerCase() !== 'draft' && plan.status && (
                              <Badge color={status.color} bg={status.bg}>{plan.status}</Badge>
                            )}
                          </div>
                        </div>
                        {plan.file_name && <p className="text-xs mt-2 break-all" style={{ color: 'var(--text-muted)' }}><FileText size={14} className="inline mr-1" aria-hidden="true" />{plan.file_name}</p>}
                        {/* U-T2: the actions in three groups (design p3): open and work on the plan,
                            its files, then Delete on its own. Same buttons, handlers and names. */}
                        <div className="lp-actions mt-3 grid gap-3">
                          <div role="group" aria-label={`Work on ${plan.title || 'lesson plan'}`} className="flex flex-wrap items-center gap-2">
                            <Btn variant="pastel" onClick={() => plan.localMock ? openManualMock(plan) : liveManualState ? openSavedManual(plan) : handleViewPlan(plan)}><Eye size={14} aria-hidden="true" />View and edit<span className="sr-only"> {plan.title || 'lesson plan'}</span></Btn>
                            {jobClient.enabled && persistedJob?.planId === plan.id && worksheetRun === null &&
                              <Btn variant="outline" onClick={() => resumeWeeklyJob(plan)}>
                                {persistedJob.jobId ? 'Resume weekly job' : 'Retry unconfirmed weekly request'}
                              </Btn>}
                          </div>
                          {/* R43 (4i): out of sync. Sync opens Generate Task: a new draft, the old worksheets stay untouched. */}
                          {dayTaskEligible && outOfSync.get(plan.id) > 0 && <p role="note" className="w-full text-xs break-words" style={{ color: 'var(--text-muted)' }}>
                            This plan changed after {outOfSync.get(plan.id) === 1 ? 'a worksheet was' : `${outOfSync.get(plan.id)} worksheets were`} made from it.
                            The existing worksheets stay as they are.{' '}
                            <button type="button" onClick={() => setDayTaskPlan(plan)} disabled={dayTaskPlan !== null || dayTaskSaving}
                              className="min-h-11 px-2 font-semibold underline disabled:opacity-50" style={{ color: 'var(--banner-accent)' }}>
                              Sync worksheet<span className="sr-only"> (make a new draft from {plan.title || 'this lesson plan'})</span>
                            </button>
                          </p>}
                          {/* R43 (4i): end */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
                            {/* Labelled as a group only when it holds something (an empty group reads as noise). */}
                            <div role={plan.localMock || (planType !== 'manual' && (plan.file_url || plan.file_path)) ? 'group' : undefined}
                              aria-label={plan.localMock || (planType !== 'manual' && (plan.file_url || plan.file_path)) ? `Files of ${plan.title || 'lesson plan'}` : undefined}
                              className="flex flex-wrap items-center gap-2">
                              {/* U-PDF-T: Print, PDF and Word moved into the plan view's Download menu (same exports). */}
                              {plan.localMock && <>
                                <Btn variant="outline" onClick={() => printManualMock(plan)}><Printer size={14} aria-hidden="true" />Print<span className="sr-only"> saved version of {plan.title || 'lesson plan'}</span></Btn>
                                <Btn variant="outline" onClick={() => downloadManualMock(plan)}>Download PDF<span className="sr-only"> saved version of {plan.title || 'lesson plan'}</span></Btn>
                              </>}
                              {planType !== 'manual' && (plan.file_url || plan.file_path) && <button type="button" onClick={async () => { if (!(await openSourcePdf(plan, supabase))) showToast('The source PDF could not be opened. Please try again.', 'error'); }} className="min-h-11 text-sm font-semibold px-3 py-2 rounded-lg hover:underline" style={{ color: 'var(--banner-accent)' }}>Open source PDF ↗<span className="sr-only"> for {plan.title || 'lesson plan'}</span></button>}
                            </div>
                            {!plan.localMock && <button type="button" onClick={() => handleDeletePlan(plan.id)} aria-label={`Delete ${plan.title || 'lesson plan'}`}
                              className="min-h-11 px-3 py-2 rounded-lg text-sm font-semibold hover:opacity-90" style={{ color: 'var(--badge-red-fg)', border: '1px solid var(--border)' }}>
                              <Trash2 size={15} className="inline mr-1" aria-hidden="true" />Delete
                            </button>}
                          </div>
                        </div>
                        {import.meta.env.DEV && worksheetPreview?.status === 'ready'
                          && (!worksheetPreview.context.subjectId || !worksheetPreview.context.gradeLevel) &&
                          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
                            Saved subject or grade is unknown. Private unsaved worksheets will keep it unknown; distribution still requires verified authorization.
                          </p>}
                        {import.meta.env.DEV && worksheetPreview?.status === 'ineligible' &&
                          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>Worksheet preview unavailable: {worksheetPreview.reason}</p>}
                        {import.meta.env.DEV && worksheetGenerationError?.planId === plan.id &&
                          <p role="alert" className="text-sm mt-2" style={{ color: 'var(--red)' }}>{worksheetGenerationError.message}</p>}
                      </Card>
                    </li>;
                  })}
                </ul>
              )}
            </section>
          </div>

        </div>
        </>
      )}

      {dayTaskPlan && !dayTaskPlan.localMock && dayTaskPlan.teacher_id === userData?.uid && <GenerateDayTaskModal
        plan={{ id: dayTaskPlan.id, title: dayTaskPlan.title, subject: dayTaskPlan.subject, grade_level: dayTaskPlan.grade_level }} days={dayTaskDays}
        onClose={closeDayTask} onUseDraft={saveDayTask} />}

      {worksheetRun && <Modal title={worksheetRun.kind === 'weekly' ? 'Weekly worksheet generation' : 'Sample worksheet generation'} onClose={cancelWorksheetRun}
        escapeCloses description={worksheetRun.jobRequestId ? 'Generation creates five unsaved daily drafts for review.'
          : worksheetRun.job ? 'Five private drafts are saved only after the whole job validates.'
          : worksheetRun.handedOff ? 'The five drafts remain open while permanent Save is checked.'
            : 'Nothing is saved or distributed automatically.'}>
        <div className="grid gap-4 text-sm" style={{ color: 'var(--text)' }}>
          <p className="font-semibold break-words">{worksheetRun.plan.title || 'Saved lesson plan'}</p>
          {worksheetRun.kind === 'weekly' && ['generating', 'generation-complete'].includes(worksheetRun.status) &&
            <WeeklyGenerationProgress plannedCalls={5 * weeklyQuestionCount / 10}
              completed={worksheetRun.status === 'generation-complete'} onComplete={finishWeeklyProgress} />}
          {worksheetRun.jobRequestId && worksheetRun.job
            && (['job', 'result-unknown'].includes(worksheetRun.status)
              || ['FAILED', 'CANCELED', 'INTERRUPTED_UNKNOWN_OUTCOME'].includes(worksheetRun.job.status))
            && <WeeklyGenerationProgress job={worksheetRun.job} />}
          {['validating', 'generating', 'validating-result'].includes(worksheetRun.status)
            && !(worksheetRun.kind === 'weekly' && worksheetRun.status === 'generating') && <p role="status" className="flex items-center gap-2">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            {worksheetRun.status === 'validating' ? worksheetRun.kind === 'weekly' ? 'Checking five daily ILAW sections…' : 'Checking the saved Assessment…'
              : worksheetRun.status === 'generating' ? 'Matching a local test Assessment fixture…'
                : worksheetRun.kind === 'weekly' ? 'Checking the worksheet drafts…' : 'Checking the sample worksheet…'}
          </p>}
          {worksheetRun.status === 'ready' && <p role="status">{worksheetRun.kind === 'weekly'
            ? `Five separate daily drafts are ready for Teacher review in Worksheets.${Number.isInteger(worksheetRun.providerCalls) ? ` ${worksheetRun.providerCalls} provider requests were attempted.` : ''} ${worksheetRun.handedOff ? activeWeeklySave?.status === 'saved' ? 'Saved permanently.'
              : activeWeeklySave?.status === 'saving' ? 'Saving permanently...'
                : 'Review permanent Save status in Worksheets.' : 'Nothing was saved or distributed.'}`
            : 'Sample generated from a test Assessment fixture — not live AI. View the unsaved draft on Worksheets, then choose View/Edit to open the editor.'}</p>}
          {worksheetRun.status === 'submitting' && <p role="status">Submitting the weekly draft job…</p>}
          {worksheetRun.status === 'submit-unknown' && <p role="alert">{worksheetRun.message}</p>}
          {worksheetRun.notice && <p role="alert">{worksheetRun.notice}</p>}
          {worksheetRun.status === 'result-unknown' && <p role="alert">{worksheetRun.message}</p>}
          {worksheetRun.status === 'saved' && <p role="status">Saved private weekly collection. Open Worksheets to review all five days.</p>}
          {worksheetRun.status === 'error' && <p role="alert">{worksheetRun.message}
            {Number.isInteger(worksheetRun.providerCalls) ? ` ${worksheetRun.providerCalls} provider requests were attempted.` : ''}
            {!worksheetRun.job && !worksheetRun.jobRequestId && ' No worksheets were saved.'}
            {worksheetRun.jobRequestId ? '' : worksheetRun.retryable ? ' You may retry this request.' : ' Close this dialog and review the source or backend status before trying again.'}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" onClick={cancelWorksheetRun}>{worksheetRun.jobRequestId ? 'Close' : worksheetRun.job ? 'Close' : 'Cancel'}</Btn>
            {worksheetRun.status === 'job' && ['QUEUED', 'RUNNING'].includes(worksheetRun.job.status)
              && <Btn variant="outline" onClick={requestJobCancel}>Request cancellation</Btn>}
            {worksheetRun.status === 'submit-unknown' && <Btn onClick={() => resumeWeeklyJob(worksheetRun.plan)}>
              Retry same request</Btn>}
            {worksheetRun.status === 'result-unknown' && <Btn onClick={() => setWorksheetRun(current => current
              ? { ...current, status: 'job', notice: '' } : current)}>Check completed draft again</Btn>}
            {worksheetRun.status === 'error' && worksheetRun.retryable && <Btn onClick={() => handleGenerateWorksheet(worksheetRun.plan)}>Retry</Btn>}
            {worksheetRun.status === 'ready' && <Btn onClick={openReadyWorksheet}>{worksheetRun.handedOff ? 'Open in Worksheets' : 'View draft in Worksheets'}</Btn>}
          </div>
        </div>
      </Modal>}

      {/* U-PDF-T-FIX-A: a saved manual plan gets the same cards as the AI view (Linked worksheet, Details,
          History), screen only; the document keeps its natural height. Details holds the subject line. */}
      {view === 'manual' && activeTemporaryPlan && <div data-manual-print
        className={viewedPlan ? 'grid gap-4 min-w-0 items-start xl:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]' : undefined}>
        <div className="min-w-0">
        {manualSaveLive && !(manualRecord && manualAssignment) && <div data-manual-screen-only><ManualAssignmentField teacherId={userData?.uid} value={manualAssignment} error={manualErrors.assignment}
            onChange={chooseManualAssignment} /></div>}
        {manualSaveLive && manualRecord && manualAssignment && !viewedPlan && <p data-manual-screen-only className="mb-4 text-sm break-words" style={{ color: 'var(--text-muted)' }}>
          Subject and grade: {manualAssignment.subjectName} · {manualAssignment.gradeLevel} · S.Y. {manualAssignment.schoolYear}</p>}
        <FullManualIlawEditor mode="active" manualDraft={activeTemporaryPlan} onManualDraftChange={next => {
          setTemporaryPlan(next); setManualErrors({}); setManualSaveError('');
        }} baselineDraft={manualBaseline} validationErrors={manualErrors}
          onFocusHeading={() => manualHeadingRef.current?.focus({ preventScroll: true })} />
        {manualSaveError && <p role="alert" data-manual-screen-only className="mt-3 text-sm" style={{ color: 'var(--badge-red-fg)' }}>{manualSaveError}</p>}
        {manualSaveLive ? <div data-manual-screen-only role="group" aria-label="Manual ILAW save actions" className="mt-5 pt-4 flex flex-wrap items-center gap-3" style={{ borderTop: '1px solid var(--border)' }}>
          {manualRecord?.workflowState !== 'saved' && <Btn variant="outline" className="min-h-[44px]" onClick={() => saveManualLive('draft')} busy={manualSaving}
            disabled={manualSaving}>Save as draft</Btn>}
          <Btn variant="primary" className="min-h-[44px]" onClick={() => saveManualLive('saved')} busy={manualSaving} disabled={manualSaving}>Save lesson plan</Btn>
          {manualRecord && <span className="text-sm" style={{ color: 'var(--text-muted)' }}>Status: {manualRecord.workflowState === 'saved' ? 'Saved' : 'Draft'}</span>}
          {manualSaving && <span role="status" className="text-sm">Saving…</span>}
        </div> : import.meta.env.DEV ? <div role="group" aria-label="Local Manual ILAW save actions" className="mt-5 pt-4 flex flex-wrap gap-3" style={{ borderTop: '1px solid var(--border)' }}>
          <Btn variant="outline" onClick={() => saveManualMock('draft')} busy={manualSaving}
            disabled={manualSaving || manualMockIdentity?.workflowState === 'saved'}>Save Incomplete Draft (local)</Btn>
          <Btn variant="primary" onClick={() => saveManualMock('saved')} busy={manualSaving} disabled={manualSaving}>Save Lesson Plan</Btn>
          {manualSaving && <span role="status">Saving to this local QA session…</span>}
        </div> : <p role="status" className="mt-4 text-sm">{permanentSaveUnavailable}</p>}
        <div data-manual-discard className="mt-5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
          <button type="button" className="min-h-[44px] px-3 rounded-lg text-sm font-medium" style={{ color: 'var(--badge-red-fg)', border: '1px solid var(--border)' }}
          onClick={() => {
            const discard = () => { setTemporaryPlan(null); setManualMockIdentity(null); setView('list'); };
            requestConfirmation(!manualSaveLive ? 'Discard this temporary Manual ILAW draft? Any changes in this editor will be lost.'
              : manualRecord ? 'Discard your unsaved changes? The last saved version is kept.'
                : 'Discard this lesson plan? Nothing has been saved yet.', discard);
          }}>{!manualSaveLive ? 'Discard temporary draft' : manualRecord ? 'Discard changes' : 'Discard lesson plan'}</button>
        </div>
        </div>
        {viewedPlan && <div data-manual-screen-only className="min-w-0"><PlanViewAside plan={viewedPlan} worksheets={linkedRows}
          canSync={canGenerateFrom(viewedPlan)} syncDisabled={dayTaskPlan !== null || dayTaskSaving}
          onSync={() => setDayTaskPlan(viewedPlan)}
          details={manualSaveLive && manualAssignment ? <p className="text-sm break-words" style={{ color: 'var(--text-muted)' }}>
            Subject and grade: {manualAssignment.subjectName} · {manualAssignment.gradeLevel} · S.Y. {manualAssignment.schoolYear}</p> : null} /></div>}
      </div>}
      {printingManual && <div className="teacher-manual-saved-print"><IlawTemplate value={printingManual.document}
        sourceDetails={printingManual.sourceDetails} editable={false} sourceDetailsTitle="Lesson-wide details" /></div>}

      {/* ══════════════ EDITOR VIEW ══════════════ */}
      {/* U-PDF-T-FIX-A (design p16): the document at its natural height (the page scrolls, no inner
          scroll area) beside the Linked worksheet, Details and History cards; one column below xl. */}
      {view === 'editor' && (
        <div className="grid gap-4 min-w-0 items-start xl:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">

          {/* Editable ILAW output */}
          <Card className="p-4 sm:p-6" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
            <h2 className="text-base font-semibold mb-2" style={{ color: 'var(--text)' }}>Lesson plan editor</h2>
            {saveError && <p role="alert" className="text-sm mb-3" style={{ color: 'var(--badge-red-fg)' }}>{saveError}</p>}
            {saving && <p role="status" className="text-sm mb-3" style={{ color: 'var(--text-muted)' }}>Saving lesson plan…</p>}
            {currentPlanMeta?.ai_generated && ilawOutput && (
              <div className="flex items-start gap-2 rounded-lg px-3 py-2.5 mb-3"
                style={{
                  backgroundColor: 'var(--badge-yellow-bg)',
                  border: '1px solid var(--badge-yellow-border)',
                }}>
                <AlertTriangle size={14} style={{ color: 'var(--badge-yellow-fg)', flexShrink: 0, marginTop: 2 }} />
                <p className="text-xs" style={{ color: 'var(--badge-yellow-fg)' }}>
                  This lesson plan was generated with AI (Gemini) and can make mistakes. Please review and verify all
                  content — objectives, activities, and assessments — before using it in class.
                </p>
              </div>
            )}
            <p id="lesson-editor-help" className="text-sm mb-3" style={{ color: 'var(--text-muted)' }}>
              Review the plan below. Select the editor to make changes, then print or download your draft.
            </p>
            <div className={currentPlanMeta?.ai_generated ? "ilaw-active-header" : undefined}>{currentPlanMeta?.ai_generated && ilawOutput && !hasEmbeddedLetterhead && <IlawHybridHeader showLetterhead={!hasSchoolName} />}</div>
            {currentPlanMeta?.ai_generated && ilawOutput && hasEmbeddedLetterhead && (
              <span className="sr-only">DepEd logo, school seal, and EduScribe logo frame the existing lesson plan letterhead.</span>
            )}
            <div
              ref={editorRef}
              contentEditable={!saving}
              role="textbox"
              aria-label="Lesson plan content"
              aria-describedby="lesson-editor-help"
              aria-multiline="true"
              tabIndex={0}
              suppressContentEditableWarning
              onInput={e => {
                setIlawOutput(e.currentTarget.innerHTML);
                setHasEmbeddedLetterhead(Boolean(e.currentTarget.querySelector('.ilaw-letterhead')));
                setHasSchoolName(SCHOOL_NAME.test(e.currentTarget.textContent));
              }}
              onPaste={e => saving ? e.preventDefault() : insertEditorTransfer(e, e.currentTarget, e.clipboardData, setIlawOutput)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => saving ? e.preventDefault() : insertEditorTransfer(e, e.currentTarget, e.dataTransfer, setIlawOutput, true)}
              className={`min-h-96 min-w-0 overflow-x-auto focus-visible:ring-2${currentPlanMeta?.ai_generated ? ' ilaw-active-editor' : ''}`}
              style={{
                '--ilaw-deped-logo': `url("${ilawBrandAssets.depedLogo}")`,
                '--ilaw-school-seal': `url("${ilawBrandAssets.schoolSeal}")`,
                '--ilaw-eduscribe-logo': `url("${ilawBrandAssets.eduscribeLogo}")`,
                padding: '16px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                backgroundColor: currentPlanMeta?.ai_generated ? '#ffffff' : 'var(--card2)',
                color: currentPlanMeta?.ai_generated ? '#172b40' : 'var(--text)',
              }}
            />
          </Card>
          {(savedPlanId != null || ilawOutput) && <PlanViewAside plan={viewedPlan} worksheets={linkedRows}
            canSync={Boolean(viewedPlan) && canGenerateFrom(viewedPlan)} syncDisabled={dayTaskPlan !== null || dayTaskSaving}
            onSync={() => setDayTaskPlan(viewedPlan)}
            details={<div className="grid gap-4 min-w-0">
              {view === 'editor' && savedPlanId != null && (
                <div className="min-w-0 w-full">
                  <label htmlFor="saved-lesson-plan-title" className="block text-sm font-medium mb-1" style={{ color: 'var(--text)' }}>Lesson Plan Title</label>
                  <Input id="saved-lesson-plan-title" value={titleDraft} disabled={saving} aria-invalid={Boolean(titleError)}
                    aria-describedby={`saved-lesson-plan-title-help${titleError ? ' saved-lesson-plan-title-error' : ''}`}
                    onChange={event => {
                      const title = event.target.value;
                      setTitleDraft(title);
                      setTitleError('');
                      if (!currentPlanMeta?.ai_generated || !editorRef.current || validateLessonPlanTitle(title).error) return;
                      const html = syncAiLessonPlanHeading(editorRef.current.innerHTML, title.trim());
                      if (html !== null) {
                        editorRef.current.innerHTML = html;
                        setIlawOutput(html);
                      }
                    }} />
                  <p id="saved-lesson-plan-title-help" className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    This is the title shown in Saved lesson plans. Choose Save changes to rename the saved plan.
                  </p>
                  {titleError && <p id="saved-lesson-plan-title-error" role="alert" className="text-xs mt-1" style={{ color: 'var(--badge-red-fg)' }}>{titleError}</p>}
                </div>
              )}
              {view === 'editor' && ilawOutput && <div className="min-w-0 w-full">
                <label htmlFor="lesson-plan-download-name" className="block text-sm font-medium mb-1" style={{ color: 'var(--text)' }}>Suggested PDF filename</label>
                <Input id="lesson-plan-download-name" className="w-full" value={downloadName} onChange={event => {
                  const name = event.target.value;
                  filenameValueRef.current = name;
                  filenameEditedRef.current = true;
                  setDownloadName(name);
                  if (savedPlanId != null && filenameOwnerRef.current === userData?.uid) {
                    const key = lessonPlanFilenamePreferenceKey(userData?.uid, savedPlanId);
                    if (key) filenameDraftsRef.current.set(key, name);
                    writeLessonPlanFilenamePreference(userData?.uid, savedPlanId, name);
                  }
                }} aria-describedby="lesson-plan-download-name-help" autoComplete="off" spellCheck={false} />
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Choose Save as PDF in the browser print dialog. Check the filename there before saving.</p>
                <p id="lesson-plan-download-name-help" className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  The suggested PDF filename is saved only on this device. It does not rename the Lesson Plan Title or the original uploaded PDF.
                </p>
              </div>}
              {view === 'editor' && savedPlanId != null && currentPlanMeta?.ai_generated && planFacts(currentPlanMeta.assignment, true) && <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                Saved metadata — {planFacts(currentPlanMeta.assignment, true)}
              </p>}
            </div>} />}
        </div>
      )}
    </div>
  );
};

export default LessonPlansTab;
