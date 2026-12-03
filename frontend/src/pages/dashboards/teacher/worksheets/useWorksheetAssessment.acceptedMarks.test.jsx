// @vitest-environment jsdom
// Early-score fix: the teacher's saved marks live in worksheet_provisional_marks
// (accepted = true, set by the database) until release, never in worksheet_answers.
// loadAnswers returns them as saved marks (prior), not as pending provisional ones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { useWorksheetAssessment } from './useWorksheetAssessment';

const db = vi.hoisted(() => ({ calls: [], answers: [], provisional: [], upsertResult: { data: null, error: null } }));
vi.mock('../../../../context/AuthContext', () => ({ useAuth: () => ({ userData: { uid: 'teacher-1' } }) }));
vi.mock('../../../../lib/supabaseRetry', () => ({ withRetry: query => query() }));
vi.mock('../../../../config/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: table => {
      const call = { table, op: 'select', columns: null };
      const query = {
        select: (columns) => { call.columns = columns; return query; },
        order: () => query, range: () => query, limit: () => query, neq: () => query, in: () => query, eq: () => query,
        upsert: (rows, options) => { call.op = 'upsert'; call.rows = rows; call.options = options; return query; },
        single: () => Promise.resolve({ data: table === 'school_settings' ? { school_year: '2030-2031' } : null, error: null }),
        then: (resolve, reject) => {
          db.calls.push(call);
          if (call.op === 'upsert') return Promise.resolve(db.upsertResult).then(resolve, reject);
          if (table === 'worksheet_provisional_marks') return Promise.resolve({ data: db.provisional, error: null }).then(resolve, reject);
          if (table === 'worksheet_answers') return Promise.resolve({ data: db.answers, error: null }).then(resolve, reject);
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  },
}));

let toast;
const mount = async () => {
  toast = vi.fn();
  const view = renderHook(() => useWorksheetAssessment(toast));
  await waitFor(() => expect(view.result.current.subjectLoading).toBe(false));
  db.calls = [];
  return view.result.current;
};

beforeEach(() => {
  Object.assign(db, { calls: [], answers: [], provisional: [], upsertResult: { data: null, error: null } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('saveMarks writes only where students cannot read', () => {
  it('never writes to worksheet_answers', async () => {
    const { saveMarks } = await mount();
    expect(await saveMarks('s1', [{ item_id: 'i1', pointsEarned: 1, isCorrect: true }])).toBe(true);
    expect(db.calls.filter(call => call.op === 'upsert').map(call => call.table)).toEqual(['worksheet_provisional_marks']);
    expect(db.calls.some(call => call.table === 'worksheet_answers')).toBe(false);
  });

  it('sends no accepted flag (the database sets it) and no updated_at (that table has none)', async () => {
    const { saveMarks } = await mount();
    await saveMarks('s1', [{ item_id: 'i1', pointsEarned: 1, isCorrect: true }]);
    expect(Object.keys(db.calls[0].rows[0]).sort()).toEqual(['is_correct', 'item_id', 'points', 'submission_id']);
  });

  it('a refused or failed save returns false with the friendly toast, never the raw error', async () => {
    db.upsertResult = { data: null, error: { message: 'marks_before_release', code: '42501' } };
    let { saveMarks } = await mount();
    expect(await saveMarks('s1', [{ item_id: 'i1', pointsEarned: 1, isCorrect: true }])).toBe(false);
    expect(toast).toHaveBeenCalledWith('Could not save the marks. Check your connection and try again.', 'error');
    expect(toast.mock.calls.flat().join(' ')).not.toMatch(/marks_before_release|42501/);
    db.upsertResult = Promise.reject(new TypeError('Failed to fetch'));
    db.upsertResult.catch(() => {});
    ({ saveMarks } = await mount());
    expect(await saveMarks('s1', [{ item_id: 'i1', pointsEarned: 1, isCorrect: true }])).toBe(false);
  });
});

describe('loadAnswers', () => {
  it('reads the accepted flag', async () => {
    const { loadAnswers } = await mount();
    await loadAnswers('s1');
    expect(db.calls.find(call => call.table === 'worksheet_provisional_marks').columns).toBe('item_id, points, is_correct, accepted');
  });

  it('accepted marks come back as saved marks; the scorer\'s unaccepted ones stay pending', async () => {
    db.answers = [{ item_id: 'i1', answer: 'A', points_earned: null, is_correct: null },
      { item_id: 'i2', answer: 'B', points_earned: null, is_correct: null }, { item_id: 'i3', answer: 'C', points_earned: null, is_correct: null }];
    db.provisional = [{ item_id: 'i1', points: '1.00', is_correct: true, accepted: true },
      { item_id: 'i2', points: 0, is_correct: false, accepted: true }, { item_id: 'i3', points: 3, is_correct: null, accepted: false }];
    const { loadAnswers } = await mount();
    expect(await loadAnswers('s1')).toEqual({
      answers: { i1: 'A', i2: 'B', i3: 'C' },
      prior: { i1: 1, i2: 0 },
      provisional: { i3: { points: 3, isCorrect: null } },
    });
  });

  it('a released mark wins over an older saved one for the same item', async () => {
    db.answers = [{ item_id: 'i1', answer: 'A', points_earned: 2, is_correct: true }];
    db.provisional = [{ item_id: 'i1', points: 1, is_correct: false, accepted: true }];
    const { loadAnswers } = await mount();
    expect((await loadAnswers('s1')).prior).toEqual({ i1: 2 });
  });
});
