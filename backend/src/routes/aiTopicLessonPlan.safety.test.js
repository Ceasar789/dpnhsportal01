// Feature D: the Grade 7-10 topic filter and the AI refusal, end to end.
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createAiTopicLessonPlanRouter } from './aiTopicLessonPlan.js';
import { TOPIC_REFUSED, buildTopicPrompt, generateTopicLessonPlanHtml } from '../lib/topicLessonPlan.js';
import { TOPIC_NOT_ALLOWED } from '../../../shared/topicSafety.js';

const subjectId = '33333333-3333-4333-8333-333333333333';
const body = (extra = {}) => ({ topic: 'Photosynthesis', subjectId, gradeLevel: 'Grade 8',
  durationMinutes: '60', strategy: '', objectives: '', ...extra });

function harness(generate = async () => ({ html: '<div>ok</div>', truncated: false })) {
  const calls = { reserve: 0, release: 0, generate: 0 };
  const router = createAiTopicLessonPlanRouter({
    env: { AI_TOPIC_LESSON_PLAN_ENABLED: '1' }, log: { log() {}, error() {} },
    auth: (req, _res, next) => { req.user = { id: '11111111-1111-4111-8111-111111111111', role: 'teacher' }; next(); },
    loadAssignment: async () => ({ subjectName: 'Science' }),
    quota: { reserve: async () => { calls.reserve++; return { allowed: true, used: 1, limit: 5, usage_day: '2026-12-06' }; },
      release: async () => { calls.release++; } },
    generate: async prompt => { calls.generate++; return generate(prompt); },
  });
  const app = express();
  app.use(express.json());
  app.use('/t', router);
  return { app, calls };
}

async function post(app, payload) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/t`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise(r => server.close(r));
  }
}

test('a blocked topic, strategy or objective is refused before the quota or the AI', async () => {
  for (const extra of [{ topic: 'Creating bombs' }, { topic: 'How killl people' }, { topic: 'Ethical hacking and online safety' },
    { strategy: 'Hacking Lesson' }, { objectives: 'Learn how to make a bomb' }]) {
    const { app, calls } = harness();
    const res = await post(app, body(extra));
    assert.equal(res.status, 422, JSON.stringify(extra));
    assert.deepEqual([res.body.code, res.body.error], ['topic_not_allowed', TOPIC_NOT_ALLOWED]);
    assert.deepEqual(calls, { reserve: 0, release: 0, generate: 0 });
  }
});

test('school topics still generate', async () => {
  for (const topic of ['World War II', 'Drug abuse prevention', 'Cybersecurity awareness']) {
    const { app, calls } = harness();
    const res = await post(app, body({ topic }));
    assert.equal(res.status, 200, topic);
    assert.deepEqual(calls, { reserve: 1, release: 0, generate: 1 });
  }
});

test('an AI refusal answers topic_not_allowed and uses the quota (no release)', async () => {
  const { app, calls } = harness(async () => { throw Object.assign(new Error('refused'), { code: 'refused' }); });
  const res = await post(app, body());
  assert.deepEqual([res.status, res.body.code, res.body.error], [422, 'topic_not_allowed', TOPIC_NOT_ALLOWED]);
  assert.deepEqual(calls, { reserve: 1, release: 0, generate: 1 });
});

test('Gemini call sends safety settings and turns refusals into the refused code', async () => {
  let sent;
  const reply = data => async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => data }; };
  const codeOf = data => generateTopicLessonPlanHtml('P', { apiKey: 'k', fetchImpl: reply(data) }).then(() => null, e => e.code);
  const text = t => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: t }] } }] });

  assert.equal(await codeOf(text(TOPIC_REFUSED)), 'refused');
  assert.equal(await codeOf(text(`<p>${TOPIC_REFUSED}</p>`)), 'refused');
  assert.equal(await codeOf({ promptFeedback: { blockReason: 'SAFETY' } }), 'refused');
  assert.equal(await codeOf({ candidates: [{ finishReason: 'SAFETY' }] }), 'refused');
  assert.equal(await codeOf(text('<div>Plan</div>')), null);
  assert.ok(sent.safetySettings.some(s => s.category === 'HARM_CATEGORY_DANGEROUS_CONTENT' && s.threshold === 'BLOCK_MEDIUM_AND_ABOVE'));
  assert.match(buildTopicPrompt({ topic: 'x', subjectName: 'Science', gradeLevel: 'Grade 8' }), new RegExp(`reply with exactly ${TOPIC_REFUSED}`));
});
