// Feature D: "Generate from a topic". Rules, request and messages.
// The server re-checks every rule; these only give the teacher early answers.
import { friendlyError } from '../../../../lib/friendlyError';
import { validateQuickCreateDraft } from './quickCreateModel';
import { TOPIC_NOT_ALLOWED, topicBlocked } from '../../../../../../shared/topicSafety.js';

/** OFF unless VITE_AI_TOPIC_LESSON_PLAN_ENABLED is exactly '1' (read at call time). */
export const aiTopicLessonPlanEnabled = (env = import.meta.env) => env?.VITE_AI_TOPIC_LESSON_PLAN_ENABLED === '1';

export const TOPIC_LIMITS = Object.freeze({ topic: 200, objectives: 2000, strategy: 100, minutes: 600 });
// Above the server's single 90 s attempt plus its auth and quota checks, so the
// browser never abandons a plan the server is still about to return.
export const TOPIC_CLIENT_TIMEOUT_MS = 105_000;

export const emptyTopicDraft = () => ({ topic: '', subjectId: '', gradeLevel: '', durationMinutes: '',
  strategyChoice: '', customStrategy: '', objectives: '' });

export const topicStrategy = draft => (draft.strategyChoice === 'custom' ? draft.customStrategy : draft.strategyChoice).trim();

export function validateTopicDraft(draft, context) {
  const { title, ...errors } = validateQuickCreateDraft({ ...draft, title: draft.topic }, context);
  if (title) errors.topic = 'Enter a topic.';
  else if (draft.topic.trim().length > TOPIC_LIMITS.topic) errors.topic = `Keep the topic under ${TOPIC_LIMITS.topic} characters.`;
  if (!errors.durationMinutes && Number(draft.durationMinutes) > TOPIC_LIMITS.minutes)
    errors.durationMinutes = `Enter ${TOPIC_LIMITS.minutes} minutes or fewer.`;
  if (topicStrategy(draft).length > TOPIC_LIMITS.strategy) errors.strategy = `Keep the strategy under ${TOPIC_LIMITS.strategy} characters.`;
  if (draft.objectives.trim().length > TOPIC_LIMITS.objectives)
    errors.objectives = `Keep the objectives under ${TOPIC_LIMITS.objectives} characters.`;
  for (const [key, value] of Object.entries({ topic: draft.topic, strategy: topicStrategy(draft), objectives: draft.objectives }))
    if (!errors[key] && topicBlocked(value)) errors[key] = TOPIC_NOT_ALLOWED;
  return errors;
}

/** Only lesson details: no names, emails or IDs other than the subject's own ID. */
export const buildTopicRequest = draft => ({ topic: draft.topic.trim(), subjectId: draft.subjectId,
  gradeLevel: draft.gradeLevel, durationMinutes: String(draft.durationMinutes ?? '').trim(),
  strategy: topicStrategy(draft), objectives: draft.objectives.trim() });

const TOPIC_MESSAGES = Object.freeze({
  topic_plan_disabled: 'Generating a lesson plan from a topic is not available.',
  not_assigned: 'Choose a subject and grade from your teaching load.',
  not_teacher: 'Only teachers can generate lesson plans from a topic.',
  quota_exceeded: "You have reached today's limit of 5 lesson plans from a topic. You can generate more tomorrow.",
  quota_unavailable: 'Generation is not available right now. Try again in a moment.',
  ai_unavailable: 'Generation is not available right now. Try again later.',
  generation_timeout: 'The AI took too long to answer. Try again.',
  generation_failed: 'The AI could not write this lesson plan. Try again in a moment.',
  invalid_request: 'Check the lesson details and try again.',
  topic_not_allowed: TOPIC_NOT_ALLOWED,
  timeout: 'The AI took too long to answer. Try again.',
  network: "We couldn't reach EduScribe. Check your connection, then try again.",
});

/** A sentence written here for every failure; server text is never shown. */
export const topicErrorMessage = error => friendlyError(error, { overrides: TOPIC_MESSAGES,
  fallback: 'The lesson plan could not be generated. Try again in a moment.' });

export async function requestTopicLessonPlan(apiBase, payload, { token, signal, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(`${apiBase}/api/ai/lesson-plan-from-topic`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload), signal });
  } catch (error) {
    throw error?.name === 'AbortError' ? error : Object.assign(new Error('network'), { code: 'network' });
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error('topic plan failed'), { status: response.status,
    code: typeof body?.code === 'string' && Object.hasOwn(TOPIC_MESSAGES, body.code) ? body.code : undefined });
  if (typeof body?.html !== 'string' || !body.html.trim()) throw Object.assign(new Error('empty'), { code: 'generation_failed' });
  return { html: body.html, truncated: body.truncated === true,
    quota: Number.isInteger(body.quota?.used) && Number.isInteger(body.quota?.limit) ? body.quota : null };
}
