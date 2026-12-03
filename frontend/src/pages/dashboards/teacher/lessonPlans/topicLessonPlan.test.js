import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { aiTopicLessonPlanEnabled, buildTopicRequest, emptyTopicDraft, requestTopicLessonPlan,
  TOPIC_CLIENT_TIMEOUT_MS, topicErrorMessage, validateTopicDraft } from './topicLessonPlan';

const SCI = '33333333-3333-4333-8333-333333333333';
const context = { subjects: [{ id: SCI, name: 'Science', grades: ['Grade 8'] }], teacherId: 't',
  sourceTeacherId: 't', schoolYear: '2026-2027', sourceSchoolYear: '2026-2027' };
const draft = patch => ({ ...emptyTopicDraft(), topic: 'Cells', subjectId: SCI, gradeLevel: 'Grade 8', ...patch });

afterEach(() => vi.unstubAllGlobals());

describe('flag', () => {
  it('is on only for exactly "1"', () => {
    expect(aiTopicLessonPlanEnabled({ VITE_AI_TOPIC_LESSON_PLAN_ENABLED: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', '1 ', 1]) expect(aiTopicLessonPlanEnabled({ VITE_AI_TOPIC_LESSON_PLAN_ENABLED: value })).toBe(false);
    expect(aiTopicLessonPlanEnabled(undefined)).toBe(false);
  });
});

describe('rules', () => {
  it('reuses the quick-create rules with topic wording, plus the caps', () => {
    expect(validateTopicDraft(draft(), context)).toEqual({});
    expect(validateTopicDraft(draft({ topic: '  ' }), context)).toEqual({ topic: 'Enter a topic.' });
    expect(validateTopicDraft(draft({ topic: 'x'.repeat(201) }), context).topic).toMatch(/under 200/);
    expect(validateTopicDraft(draft({ strategyChoice: 'custom', customStrategy: 's'.repeat(101) }), context).strategy).toMatch(/under 100/);
    expect(validateTopicDraft(draft({ objectives: 'o'.repeat(2001) }), context).objectives).toMatch(/under 2000/);
    expect(validateTopicDraft(draft({ durationMinutes: '60.5' }), context).durationMinutes).toMatch(/whole number/);
    expect(validateTopicDraft(draft({ subjectId: 'other' }), context).subject).toBe('Choose an assigned subject.');
  });

  it('the request carries lesson details only', () => {
    expect(buildTopicRequest(draft({ topic: ' Cells ', durationMinutes: ' 40 ', strategyChoice: 'custom',
      customStrategy: ' Stations ', objectives: ' a\nb ' }))).toEqual({ topic: 'Cells', subjectId: SCI,
      gradeLevel: 'Grade 8', durationMinutes: '40', strategy: 'Stations', objectives: 'a\nb' });
  });

  it('the client waits longer than the server attempt (90 s) and less than forever', () => {
    expect(TOPIC_CLIENT_TIMEOUT_MS).toBeGreaterThan(90_000);
    expect(TOPIC_CLIENT_TIMEOUT_MS).toBeLessThanOrEqual(120_000);
  });
});

describe('request and messages', () => {
  it('ignores unknown server codes and never returns server text', async () => {
    const err = await requestTopicLessonPlan('', {}, { token: 't', fetchImpl: async () => ({ ok: false, status: 502,
      json: async () => ({ code: 'secret_internal', error: 'Gemini said: key=AIza' }) }) }).catch(e => e);
    expect(err.code).toBeUndefined();
    expect(topicErrorMessage(err)).toBe('The server had a problem. Please try again in a moment.');
  });

  it('an empty success body is treated as a failed generation', async () => {
    const err = await requestTopicLessonPlan('', {}, { token: 't', fetchImpl: async () => ({ ok: true, json: async () => ({ html: ' ' }) }) }).catch(e => e);
    expect(topicErrorMessage(err)).toBe('The AI could not write this lesson plan. Try again in a moment.');
  });

  it('a timeout (AbortError) reads as a retry message', () => {
    expect(topicErrorMessage(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('The AI took too long to answer. Try again.');
  });

  it('the card never shows a server message (no body.error in the source)', () => {
    const source = readFileSync(fileURLToPath(new URL('./TopicLessonPlanCard.jsx', import.meta.url)), 'utf8')
      + readFileSync(fileURLToPath(new URL('./topicLessonPlan.js', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/body\??\.error|\.message\)/);
  });
});
