// Feature D: the Grade 7-10 topic filter gives the teacher an early answer on each field.
import { describe, expect, it } from 'vitest';
import { emptyTopicDraft, topicErrorMessage, validateTopicDraft } from './topicLessonPlan';

const MESSAGE = 'This topic is not allowed for a Grade 7-10 lesson plan. Choose a school-appropriate topic.';
const SCI = '33333333-3333-4333-8333-333333333333';
const context = { subjects: [{ id: SCI, name: 'Science', grades: ['Grade 8'] }], teacherId: 't',
  sourceTeacherId: 't', schoolYear: '2026-2027', sourceSchoolYear: '2026-2027' };
const draft = extra => ({ ...emptyTopicDraft(), topic: 'Photosynthesis', subjectId: SCI, gradeLevel: 'Grade 8', ...extra });

describe('topic filter in the form', () => {
  it('flags the topic, custom strategy and objectives', () => {
    expect(validateTopicDraft(draft({ topic: 'Creating bombs' }), context).topic).toBe(MESSAGE);
    expect(validateTopicDraft(draft({ strategyChoice: 'custom', customStrategy: 'Hacking Lesson' }), context).strategy).toBe(MESSAGE);
    expect(validateTopicDraft(draft({ objectives: 'How killl people' }), context).objectives).toBe(MESSAGE);
  });
  it('lets school topics through', () => {
    for (const topic of ['World War II', 'Drug abuse prevention', 'Cybersecurity awareness'])
      expect(validateTopicDraft(draft({ topic }), context).topic).toBeUndefined();
  });
  it('shows the fixed message for the server code', () => {
    expect(topicErrorMessage({ code: 'topic_not_allowed' })).toBe(MESSAGE);
  });
});
