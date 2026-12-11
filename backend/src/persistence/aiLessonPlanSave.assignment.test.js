import assert from 'node:assert/strict';
import test from 'node:test';
import { createAiLessonPlanSave } from './aiLessonPlanSave.js';

const owner = 'teacher-synthetic';
const subjectId = '33333333-3333-4333-8333-333333333333';
const planId = '22222222-2222-4222-8222-222222222222';

test('assigned topic lesson plan saves through the assignment-aware RPC', async () => {
  const calls = [];
  const service = createAiLessonPlanSave({ invokeRpc: async (name, args) => {
    calls.push({ name, args });
    return { data: { ok: true, durable: true, record: {
      id: planId, teacher_id: owner, title: 'Water cycle', subject_id: subjectId,
      subject: 'Science', grade_level: 'Grade 8', academic_year: '2026-2027',
      objectives: args.p_html, ai_generated: true, status: 'draft',
      file_url: null, file_name: null, file_path: null,
    } }, error: null };
  } });

  const result = await service.save('synthetic-token', {
    requestId: 'attempt-assigned', title: 'Water cycle', html: '<p>Draft</p>',
    subjectId, gradeLevel: 'Grade 8',
  }, owner);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'eduscribe_ai_html_save_with_assignment_v1');
  assert.deepEqual(calls[0].args, {
    p_request_id: 'attempt-assigned',
    p_title: 'Water cycle',
    p_html: '<p>Draft</p>',
    p_subject_id: subjectId,
    p_grade_level: 'Grade 8',
  });
  assert.equal(result.record.subject_id, subjectId);
  assert.equal(result.record.grade_level, 'Grade 8');
});

test('partial assignment metadata is rejected before the save RPC', async () => {
  let calls = 0;
  const service = createAiLessonPlanSave({ invokeRpc: async () => {
    calls++;
    return { data: null, error: null };
  } });

  const result = await service.save('synthetic-token', {
    requestId: 'attempt-partial', title: 'Water cycle', html: '<p>Draft</p>',
    subjectId,
  }, owner);

  assert.equal(result.code, 'invalid_document');
  assert.equal(calls, 0);
});
