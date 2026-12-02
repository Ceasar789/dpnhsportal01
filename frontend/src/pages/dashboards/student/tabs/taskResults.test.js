// Feature B: the task result helper. The flag is on only for exactly '1'; the read
// returns a Map of marks or null (unknown) and never throws.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../config/supabase', () => ({ supabase: { rpc: vi.fn() } }));

import { chosenStyle, fetchTaskResult, studentTaskResultsEnabled, wrongBoxStyle } from './taskResults';

const client = (result) => ({ rpc: vi.fn(() => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result))) });
const row = (extra) => ({ item_id: 'i1', is_correct: true, points_earned: 1, points_possible: 1, needs_teacher: false, ...extra });

describe('studentTaskResultsEnabled', () => {
  it('is on only when the value is exactly the string 1', () => {
    expect(studentTaskResultsEnabled({ VITE_STUDENT_TASK_RESULTS_ENABLED: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', ' 1', '1 ', 1, true]) {
      expect(studentTaskResultsEnabled({ VITE_STUDENT_TASK_RESULTS_ENABLED: value })).toBe(false);
    }
    expect(studentTaskResultsEnabled({})).toBe(false);
    expect(studentTaskResultsEnabled(undefined)).toBe(false);
  });
});

describe('fetchTaskResult', () => {
  it('calls the one function with the submission id and maps each row', async () => {
    const c = client({ data: [row(), row({ item_id: 'i2', is_correct: false, points_earned: '0.00', points_possible: '2.00' }),
      row({ item_id: 'i3', is_correct: false, points_earned: 1, points_possible: 2 }),
      row({ item_id: 'i4', is_correct: false, points_earned: 4, points_possible: 5, needs_teacher: true })], error: null });
    const marks = await fetchTaskResult('sub-1', c);
    expect(c.rpc).toHaveBeenCalledWith('eduscribe_student_task_result_v1', { p_submission_id: 'sub-1' });
    expect(Object.fromEntries(marks)).toEqual({
      i1: { kind: 'correct', earned: 1, possible: 1 },
      i2: { kind: 'wrong', earned: 0, possible: 2 },
      i3: { kind: 'partial', earned: 1, possible: 2 },
      i4: { kind: 'teacher', earned: 4, possible: 5 },
    });
  });

  it('an item with no mark yet is left out', async () => {
    const marks = await fetchTaskResult('sub-1', client({ data: [row({ points_earned: null, is_correct: null })], error: null }));
    expect(marks.size).toBe(0);
  });

  it('any failure is null, and no submission means no request', async () => {
    await expect(fetchTaskResult('sub-1', client({ data: null, error: { message: 'x' } }))).resolves.toBeNull();
    await expect(fetchTaskResult('sub-1', client({ data: {}, error: null }))).resolves.toBeNull();
    await expect(fetchTaskResult('sub-1', client(new TypeError('Failed to fetch')))).resolves.toBeNull();
    await expect(fetchTaskResult('sub-1', {})).resolves.toBeNull();
    const c = client({ data: [], error: null });
    await expect(fetchTaskResult(null, c)).resolves.toBeNull();
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe('styles', () => {
  it('add nothing without a mark, so the paper is unchanged', () => {
    expect(chosenStyle(undefined, true)).toEqual({});
    expect(chosenStyle({ kind: 'correct' }, false)).toEqual({});
    expect(chosenStyle({ kind: 'teacher' }, true)).toEqual({});
    expect(wrongBoxStyle(undefined)).toEqual({});
    expect(wrongBoxStyle({ kind: 'correct' })).toEqual({});
    expect(wrongBoxStyle({ kind: 'wrong' }).backgroundColor).toBe('#fef3f2');
  });
});
