// ============================================
// FILE: backend/src/routes/aiTopicLessonPlan.js
// POST /api/ai/lesson-plan-from-topic  (Feature D)
//
// Off unless AI_TOPIC_LESSON_PLAN_ENABLED is exactly '1'. Teachers only.
// 5 generations per teacher per day, counted in the database
// (eduscribe_ai_topic_quota_reserve_v1, called with the teacher's own JWT);
// a failed or timed-out generation is handed back with the service-role-only
// eduscribe_ai_topic_quota_release_v1, so it does not use the quota. An AI
// refusal of an unsafe topic does use it; the topic filter (shared/topicSafety.js)
// rejects before the quota is touched.
// Every response body is { code, error } with a sentence written here.
// ============================================

import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import { adminClient, requireAuth } from '../middleware/requireAuth.js';
import { buildTopicPrompt, generateTopicLessonPlanHtml, validateTopicRequest } from '../lib/topicLessonPlan.js';
import { TOPIC_NOT_ALLOWED } from '../../../shared/topicSafety.js';

export const topicPlanEnabled = env => env?.AI_TOPIC_LESSON_PLAN_ENABLED === '1';

const NOT_USED = 'Your daily limit was not used.';
const SAFE = Object.freeze({
  topic_plan_disabled: [404, 'Generating a lesson plan from a topic is not available.'],
  invalid_request: [400, 'Check the lesson details and try again.'],
  topic_not_allowed: [422, TOPIC_NOT_ALLOWED],
  not_assigned: [403, 'Choose a subject and grade from your teaching load.'],
  not_teacher: [403, 'Only teachers can generate lesson plans from a topic.'],
  quota_exceeded: [429, 'You have reached today\'s limit of 5 lesson plans from a topic. You can generate more tomorrow.'],
  quota_unavailable: [503, 'Generation is not available right now. Try again in a moment.'],
  ai_unavailable: [503, `Generation is not available right now. ${NOT_USED} Try again later.`],
  generation_timeout: [504, `The AI took too long to answer. ${NOT_USED} Try again.`],
  generation_failed: [502, `The AI could not write this lesson plan. ${NOT_USED} Try again in a moment.`],
});
const send = (res, code, extra = {}, { refunded = true } = {}) => {
  const [status, message] = SAFE[code];
  const error = refunded ? message : message.replace(` ${NOT_USED}`, '');
  res.set('Cache-Control', 'no-store');
  return res.status(status).json({ code, error, ...extra });
};
const upstreamCode = code => code === 'upstream_timeout' ? 'generation_timeout'
  : code === 'not_configured' ? 'ai_unavailable' : 'generation_failed';

const bearer = req => {
  const header = req.get('authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

async function defaultLoadAssignment(teacherId, subjectId, gradeLevel) {
  const db = adminClient();
  const { data: settings, error: yearError } = await db.from('school_settings')
    .select('school_year').eq('id', 1).single();
  if (yearError || !settings?.school_year) throw new Error('school year unavailable');
  const { data, error } = await db.from('teacher_subjects')
    .select('subject_id, grade_level, subjects(name)')
    .eq('teacher_id', teacherId).eq('subject_id', subjectId)
    .eq('grade_level', gradeLevel).eq('school_year', settings.school_year).limit(1);
  if (error) throw error;
  const name = data?.[0]?.subjects?.name;
  return typeof name === 'string' && name.trim() ? { subjectName: name.trim() } : null;
}

const defaultQuota = () => ({
  reserve: async token => {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      accessToken: async () => token,
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await client.rpc('eduscribe_ai_topic_quota_reserve_v1');
    if (error) throw error;
    return data;
  },
  release: async (teacherId, usageDay) => {
    const { error } = await adminClient().rpc('eduscribe_ai_topic_quota_release_v1',
      { p_teacher_id: teacherId, p_usage_day: usageDay });
    if (error) throw error;
  },
});

export function createAiTopicLessonPlanRouter({ env = process.env, auth = requireAuth(['teacher']),
  loadAssignment = defaultLoadAssignment, quota, generate = generateTopicLessonPlanHtml,
  log = console } = {}) {
  const router = Router();
  const quotaApi = () => (quota ??= defaultQuota());

  // Flag first: when off, nothing else runs (no token check, no database, no AI).
  router.use((_req, res, next) => (topicPlanEnabled(env) ? next() : send(res, 'topic_plan_disabled')));
  router.use(auth);

  router.post('/', async (req, res) => {
    const teacherId = req.user?.id;
    if (req.user?.role !== 'teacher' || !teacherId) return send(res, 'not_teacher');
    const checked = validateTopicRequest(req.body);
    // The filter answers before the quota is reserved, so a blocked topic uses none of it.
    if (!checked.ok) return send(res, Object.values(checked.fields).includes('not_allowed')
      ? 'topic_not_allowed' : 'invalid_request', { fields: checked.fields });
    const input = checked.value;

    let assignment;
    try {
      assignment = await loadAssignment(teacherId, input.subjectId, input.gradeLevel);
    } catch (err) {
      log.error(`[ai-topic] teaching load check failed teacher=${teacherId} code=${err?.code ?? 'unknown'}`);
      return send(res, 'quota_unavailable');
    }
    if (!assignment) return send(res, 'not_assigned');

    let reservation;
    try {
      reservation = await quotaApi().reserve(bearer(req));
    } catch (err) {
      log.error(`[ai-topic] quota reserve failed teacher=${teacherId} code=${err?.code ?? 'unknown'}`);
      return send(res, err?.code === '42501' ? 'not_teacher' : 'quota_unavailable');
    }
    if (reservation?.allowed !== true) {
      return send(res, 'quota_exceeded', { quota: { used: reservation?.used ?? null, limit: reservation?.limit ?? null } });
    }

    const started = Date.now();
    try {
      const { html, truncated } = await generate(buildTopicPrompt({ ...input, subjectName: assignment.subjectName }));
      log.log(`[ai-topic] generated teacher=${teacherId} in ${((Date.now() - started) / 1000).toFixed(1)}s`
        + ` used=${reservation.used}/${reservation.limit}${truncated ? ' (truncated)' : ''}`);
      res.set('Cache-Control', 'no-store');
      return res.json({ html, truncated: Boolean(truncated),
        quota: { used: reservation.used, limit: reservation.limit } });
    } catch (err) {
      // An AI refusal keeps the reservation: the generation was used.
      if (err?.code === 'refused') {
        log.error(`[ai-topic] generation refused teacher=${teacherId}`);
        return send(res, 'topic_not_allowed');
      }
      const code = upstreamCode(err?.code);
      log.error(`[ai-topic] generation failed teacher=${teacherId} after ${((Date.now() - started) / 1000).toFixed(1)}s`
        + ` code=${err?.code ?? 'unknown'} status=${err?.upstreamStatus ?? '-'}`);
      let refunded = true;
      try {
        await quotaApi().release(teacherId, reservation.usage_day);
      } catch (releaseErr) {
        refunded = false;
        log.error(`[ai-topic] quota release failed teacher=${teacherId} code=${releaseErr?.code ?? 'unknown'}`);
      }
      return send(res, code, {}, { refunded });
    }
  });

  return router;
}
