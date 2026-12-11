// Feature D: the "Generate from a topic" card on Lesson Plans.
// Mounted only when VITE_AI_TOPIC_LESSON_PLAN_ENABLED is '1'; with the flag
// off this file is never rendered and makes no request.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import Field from '../../../../components/ui/form/Field';
import { supabase } from '../../../../config/supabase';
import { withRetry } from '../../../../lib/supabaseRetry';
import { Badge, Btn, Card } from '../shared/ui';
import { eligibleQuickCreateSubjects, TEACHING_STRATEGIES } from './quickCreateModel';
import useQuickCreateAssignments from './useQuickCreateAssignments';
import { buildTopicRequest, emptyTopicDraft, requestTopicLessonPlan, TOPIC_CLIENT_TIMEOUT_MS,
  TOPIC_LIMITS, topicErrorMessage, validateTopicDraft } from './topicLessonPlan';
import './topic-lesson-plan.css';

const validYear = value => typeof value === 'string' && /^\d{4}-\d{4}$/.test(value)
  && Number(value.slice(5)) === Number(value.slice(0, 4)) + 1;

export default function TopicLessonPlanCard({ teacherId, apiBase, onGenerated, onGeneratedAssignment, fetchImpl }) {
  const [year, setYear] = useState({ status: 'loading', value: null });
  const [yearAttempt, setYearAttempt] = useState(0);
  const [draft, setDraft] = useState(emptyTopicDraft);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const attemptRef = useRef(null);

  useEffect(() => {
    let active = true;
    withRetry(() => supabase.from('school_settings').select('school_year').eq('id', 1).single(),
      { label: 'Official academic year fetch' })
      .then(({ data, error }) => {
        if (active) setYear(error || !validYear(data?.school_year)
          ? { status: 'error', value: null } : { status: 'ready', value: data.school_year });
      }, () => { if (active) setYear({ status: 'error', value: null }); });
    return () => { active = false; };
  }, [yearAttempt]);
  useEffect(() => () => attemptRef.current?.abort(), []);

  const loads = useQuickCreateAssignments(teacherId, year.value);
  const subjects = eligibleQuickCreateSubjects(loads.assignmentRows);
  const failed = year.status === 'error' || loads.loadState === 'error';
  const loading = !failed && (year.status === 'loading' || loads.loadState === 'loading');
  const ready = !failed && !loading && loads.loadState === 'ready';
  const subjectId = subjects.length === 1 ? subjects[0].id : draft.subjectId;
  const subject = subjects.find(item => item.id === subjectId);
  const gradeLevel = subject?.grades.length === 1 ? subject.grades[0] : draft.gradeLevel;
  const current = { ...draft, subjectId, gradeLevel };
  const context = { subjects, teacherId, sourceTeacherId: loads.sourceTeacherId, schoolYear: year.value,
    sourceSchoolYear: loads.sourceSchoolYear };

  const update = patch => {
    setDraft(previous => ({ ...previous, ...patch }));
    setFailure('');
    setErrors(previous => {
      const next = { ...previous };
      for (const key of Object.keys(patch)) delete next[key === 'customStrategy' || key === 'strategyChoice' ? 'strategy' : key];
      return next;
    });
  };
  const retryLoad = () => { if (year.status === 'error') setYearAttempt(n => n + 1); else loads.retry(); };

  const generate = async () => {
    if (busy) return;
    const found = validateTopicDraft(current, context);
    setErrors(found);
    if (Object.keys(found).length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TOPIC_CLIENT_TIMEOUT_MS);
    const attempt = { abort: () => controller.abort(), cancelled: false };
    attemptRef.current = attempt;
    setBusy(true);
    setFailure('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw Object.assign(new Error('session'), { status: 401 });
      const result = await requestTopicLessonPlan(apiBase, buildTopicRequest(current),
        { token: session.access_token, signal: controller.signal, ...(fetchImpl ? { fetchImpl } : {}) });
      if (attemptRef.current !== attempt) return;
      setDraft(emptyTopicDraft());
      onGeneratedAssignment?.({ subjectId: current.subjectId, gradeLevel: current.gradeLevel });
      onGenerated({ ...result, topic: current.topic.trim() });
    } catch (error) {
      if (attemptRef.current !== attempt || attempt.cancelled) return;
      console.warn('[topic-lesson-plan] generation failed', error?.code ?? error?.status ?? error?.name);
      setFailure(topicErrorMessage(error));
    } finally {
      clearTimeout(timer);
      if (attemptRef.current === attempt) { attemptRef.current = null; setBusy(false); }
    }
  };
  const cancel = () => {
    const attempt = attemptRef.current;
    if (!attempt) return;
    attempt.cancelled = true;
    attemptRef.current = null;
    attempt.abort();
    setBusy(false);
  };

  const strategyLong = draft.strategyChoice === 'custom';
  const help = failed ? 'Your teaching load could not be loaded.'
    : loading ? 'Loading your teaching load…'
      : subjects.length ? `From your teaching load for S.Y. ${year.value}.`
        : 'No teaching load for this school year yet. Ask the admin to assign one.';

  return <Card className="p-4 sm:p-5 tlp-topic" style={{ backgroundColor: 'var(--card-bg)', borderColor: 'var(--border)' }}>
    <section aria-labelledby="topic-plan-heading">
      <div className="flex items-start gap-3">
        <Sparkles size={20} className="shrink-0 mt-0.5" style={{ color: 'var(--banner-accent)' }} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="topic-plan-heading" className="text-base font-semibold" style={{ color: 'var(--text)' }}>Generate from a topic</h2>
            <Badge color="var(--banner-accent)" bg="var(--card2)">AI-Generated</Badge>
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            Type a topic and EduScribe will draft an ILAW lesson plan for you.</p>
        </div>
      </div>

      {busy ? <div className="tlp-topic-busy mt-4 rounded-lg border p-4 grid gap-3 min-w-0"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--card2)' }}>
        <p role="status" aria-live="polite" className="font-semibold flex items-center gap-2" style={{ color: 'var(--text)' }}>
          <Loader2 size={18} className="animate-spin motion-reduce:animate-none shrink-0" aria-hidden="true" />
          Writing your ILAW lesson plan…</p>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>This usually takes under a minute. Keep this page open.</p>
        <div className="flex justify-end"><Btn variant="outline" className="min-h-[44px]" onClick={cancel}>Cancel</Btn></div>
      </div> : <form className="tlp-topic-form mt-4" noValidate aria-label="Generate from a topic"
        onSubmit={event => { event.preventDefault(); generate(); }}>
        <Field label="Topic" error={errors.topic} help={`Up to ${TOPIC_LIMITS.topic} characters.`} id="topic-plan-topic">
          <input value={draft.topic} maxLength={TOPIC_LIMITS.topic} placeholder="e.g. The water cycle"
            onChange={event => update({ topic: event.target.value })} />
        </Field>
        <div className="tlp-topic-pair">
          <Field label="Assigned Subject" error={errors.subject || errors.assignment} help={help} helpLive id="topic-plan-subject">
            <select value={ready ? subjectId : ''} disabled={!ready || !subjects.length}
              onChange={event => update({ subjectId: event.target.value, gradeLevel: '' })}>
              <option value="">Choose a subject</option>
              {ready && subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field label="Assigned Grade Level" error={errors.gradeLevel} id="topic-plan-grade">
            <select value={ready ? gradeLevel || '' : ''} disabled={!ready || !subject}
              onChange={event => update({ gradeLevel: event.target.value })}>
              <option value="">Choose a grade</option>
              {ready && subject?.grades.map(grade => <option key={grade} value={grade}>{grade}</option>)}
            </select>
          </Field>
        </div>
        {failed && <button type="button" onClick={retryLoad} className="tlp-topic-retry min-h-[44px] px-3 rounded-lg text-sm font-medium"
          style={{ color: 'var(--text)', border: '1px solid var(--border)' }}>Retry loading teaching load</button>}
        <div className="tlp-topic-pair">
          <Field label="Class Duration (minutes)" optional error={errors.durationMinutes} id="topic-plan-duration">
            <input type="number" min="1" max={TOPIC_LIMITS.minutes} step="1" inputMode="numeric" placeholder="e.g. 60"
              value={draft.durationMinutes} onChange={event => update({ durationMinutes: event.target.value })} />
          </Field>
          <Field label="Teaching Strategy" optional error={strategyLong ? undefined : errors.strategy} id="topic-plan-strategy">
            <select value={draft.strategyChoice} onChange={event => update({ strategyChoice: event.target.value })}>
              <option value="">Choose a strategy</option>
              {TEACHING_STRATEGIES.map(item => <option key={item} value={item}>{item}</option>)}
              <option value="custom">Other / Custom Strategy</option>
            </select>
          </Field>
        </div>
        {strategyLong && <Field label="Custom Teaching Strategy" optional error={errors.strategy} id="topic-plan-custom-strategy">
          <input value={draft.customStrategy} maxLength={TOPIC_LIMITS.strategy}
            onChange={event => update({ customStrategy: event.target.value })} />
        </Field>}
        <Field label="Learning Objectives" optional error={errors.objectives} id="topic-plan-objectives"
          help="One per line. Leave blank and the AI will suggest objectives.">
          <textarea rows={3} value={draft.objectives} maxLength={TOPIC_LIMITS.objectives}
            onChange={event => update({ objectives: event.target.value })} />
        </Field>
        <button type="submit" disabled={!ready || !subjects.length}
          className="tlp-topic-submit min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2">
          <Sparkles size={16} aria-hidden="true" />Generate ILAW lesson plan</button>
        <p className="tlp-topic-note text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
          You can edit everything before saving. Only the topic and lesson details are sent to the AI, never student information.</p>
        {failure && <div role="alert" className="mt-3 rounded-lg px-4 py-3 flex gap-3 items-start"
          style={{ backgroundColor: 'var(--badge-red-bg)', border: '1px solid var(--badge-red-border)' }}>
          <AlertTriangle size={17} className="shrink-0 mt-0.5" style={{ color: 'var(--badge-red-fg)' }} aria-hidden="true" />
          <p className="text-sm" style={{ color: 'var(--badge-red-fg)' }}>{failure}</p>
        </div>}
      </form>}
    </section>
  </Card>;
}
