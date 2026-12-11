// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TopicLessonPlanCard from './TopicLessonPlanCard';

const h = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('../../../../config/supabase', () => ({
  supabase: {
    auth: { getSession: h.getSession },
    from: () => {
      const query = { select: () => query, eq: () => query,
        single: async () => ({ data: { school_year: '2026-2027' }, error: null }) };
      return query;
    },
  },
}));
vi.mock('../../../../lib/supabaseRetry', () => ({ withRetry: query => query() }));
vi.mock('../hooks', () => ({ useTheme: () => ({ dark: false }) }));
vi.mock('./useQuickCreateAssignments', () => ({
  default: () => ({
    assignmentRows: [{
      subject_id: '33333333-3333-4333-8333-333333333333',
      grade_level: 'Grade 8',
      subjects: { id: '33333333-3333-4333-8333-333333333333', name: 'Science' },
    }],
    loadState: 'ready',
    sourceTeacherId: 'teacher-1',
    sourceSchoolYear: '2026-2027',
    retry: vi.fn(),
  }),
}));

beforeEach(() => {
  h.getSession.mockResolvedValue({ data: { session: { access_token: 'teacher-token' } } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('topic lesson plan assignment handoff', () => {
  it('passes the selected assignment separately while preserving the generated result callback', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ html: '<p>Plan</p>', truncated: false, quota: null }),
    }));
    const onGenerated = vi.fn();
    const onGeneratedAssignment = vi.fn();
    render(<TopicLessonPlanCard teacherId="teacher-1" apiBase="" fetchImpl={fetchImpl}
      onGenerated={onGenerated} onGeneratedAssignment={onGeneratedAssignment} />);

    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value)
      .toBe('33333333-3333-4333-8333-333333333333'));
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'The water cycle' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }));

    await waitFor(() => expect(onGeneratedAssignment).toHaveBeenCalledWith({
      subjectId: '33333333-3333-4333-8333-333333333333',
      gradeLevel: 'Grade 8',
    }));
    expect(onGenerated).toHaveBeenCalledWith({
      html: '<p>Plan</p>', truncated: false, quota: null, topic: 'The water cycle',
    });
  });
});
