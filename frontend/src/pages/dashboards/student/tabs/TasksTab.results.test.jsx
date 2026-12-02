// @vitest-environment jsdom
// Feature B: marks on the released test paper. Flag off or not released: no request
// and no marks. Flag on and released: a marker, a label, the chosen option tinted,
// a wrong typed answer boxed in red, essays "Graded by your teacher". Never the key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ graph: null, items: [], saved: [], rpc: null, sub: null }));
vi.mock('../../../../context/AuthContext', () => ({ useAuth: () => ({ userData: { uid: 'student-1', name: 'Sample Student' } }) }));
vi.mock('../StudentDataContext', () => ({ useStudentData: () => ({ graph: state.graph, loading: false, refresh: vi.fn() }) }));
vi.mock('../../../../lib/supabaseRetry', () => ({ withRetry: fn => fn() }));
vi.mock('../../../../config/supabase', () => ({
  supabase: {
    rpc: (...args) => state.rpc(...args),
    from(table) {
      const query = {
        select() { return query; }, eq() { return query; }, order() { return query; }, single() { return query; },
        then(resolve, reject) {
          let result = { data: null, error: null };
          if (table === 'worksheet_items') result = { data: state.items, error: null };
          if (table === 'worksheet_answers') result = { data: state.saved, error: null };
          if (table === 'worksheet_submissions') result = { data: { score: 5, total_points: 8 }, error: null };
          if (table === 'worksheets') result = { data: { id: 'w1', instructions: null, sections: null }, error: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return query;
    },
  },
}));

import StudentTasksTab from './TasksTab';

const ITEMS = [
  { id: 'mc-1', position: 1, question: 'Pick one', item_type: 'multiple_choice', options: ['One', 'Two'], points: 1 },
  { id: 'tf-1', position: 2, question: 'Is it so', item_type: 'true_false', options: null, points: 1 },
  { id: 'id-1', position: 3, question: 'Name it', item_type: 'identification', options: [], points: 1 },
  { id: 'es-1', position: 4, question: 'Explain', item_type: 'essay', options: [], points: 5 },
];
const SAVED = [{ item_id: 'mc-1', answer: 'One' }, { item_id: 'tf-1', answer: 'False' }, { item_id: 'id-1', answer: 'Bonifacio' }, { item_id: 'es-1', answer: 'Because.' }];
const RESULT = [
  { item_id: 'mc-1', is_correct: true, points_earned: 1, points_possible: 1, needs_teacher: false },
  { item_id: 'tf-1', is_correct: false, points_earned: 0, points_possible: 1, needs_teacher: false },
  { item_id: 'id-1', is_correct: false, points_earned: '0.00', points_possible: '1.00', needs_teacher: false },
  { item_id: 'es-1', is_correct: false, points_earned: 4, points_possible: 5, needs_teacher: true },
];
const sheet = { id: 'w1', title: 'Unit quiz', subject: 'English', subject_id: null, task_type: 'quiz', items: 4 };
const setGraph = (submission) => {
  state.graph = { fatalError: null, assignees: [{ task_id: 'w1', section_id: 's1', assigned_at: null, due_at: '2099-01-15T23:59:00' }],
    sheetById: new Map([['w1', sheet]]), submissionStates: [{ worksheet_id: 'w1', ...submission }],
    releasedScores: [], subjectsById: new Map(), enrolments: [] };
};
const RELEASED = { id: 'sub-1', status: 'checked', released: true, score: 5, total_points: 8 };

const openPaper = async () => {
  render(<MemoryRouter initialEntries={['/?view=all']}><StudentTasksTab /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
  const paper = await screen.findByRole('article', { name: 'Worksheet test paper' });
  await act(async () => { await Promise.resolve(); });
  return paper;
};
const question = (paper, text) => within(paper).getByText(new RegExp(text)).closest('div');

beforeEach(() => {
  Object.assign(state, { items: ITEMS, saved: SAVED, rpc: vi.fn(() => Promise.resolve({ data: RESULT, error: null })) });
  setGraph(RELEASED);
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const noMarks = (paper) => {
  expect(paper.querySelector('[role="img"]')).toBeNull();
  expect(paper.textContent).not.toMatch(/Correct|Wrong|Your answer|Graded by your teacher/);
};

describe('flag off (the default)', () => {
  it('a released paper makes no request and shows no marks', async () => {
    vi.stubEnv('VITE_STUDENT_TASK_RESULTS_ENABLED', '');
    const paper = await openPaper();
    expect(state.rpc).not.toHaveBeenCalled();
    noMarks(paper);
    expect(screen.getByRole('textbox', { name: /Name it/ }).getAttribute('style')).toBe(
      'background-color: rgb(255, 255, 255); border: 1px solid rgb(155, 148, 138); color: rgb(31, 31, 31); user-select: text; -webkit-user-select: text;');
  });

  it('any value other than 1 keeps it off', async () => {
    vi.stubEnv('VITE_STUDENT_TASK_RESULTS_ENABLED', 'true');
    await openPaper();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe('flag on', () => {
  beforeEach(() => { vi.stubEnv('VITE_STUDENT_TASK_RESULTS_ENABLED', '1'); });

  it('an unreleased paper makes no request and looks as before', async () => {
    setGraph({ id: 'sub-1', status: 'submitted', released: false });
    const paper = await openPaper();
    expect(state.rpc).not.toHaveBeenCalled();
    noMarks(paper);
  });

  it('a released paper asks once, for this submission only', async () => {
    await openPaper();
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenCalledWith('eduscribe_student_task_result_v1', { p_submission_id: 'sub-1' });
  });

  it('each question gets a marker and a label', async () => {
    const paper = await openPaper();
    expect(within(question(paper, 'Pick one')).getByRole('img', { name: 'Correct' })).toBeTruthy();
    expect(question(paper, 'Pick one').textContent).toContain('Correct · 1 / 1');
    expect(within(question(paper, 'Is it so')).getByRole('img', { name: 'Wrong' })).toBeTruthy();
    expect(question(paper, 'Is it so').textContent).toContain('Wrong · 0 / 1');
    expect(question(paper, 'Name it').textContent).toContain('Wrong · 0 / 1');
    expect(within(question(paper, 'Explain')).getByRole('img', { name: 'Graded by your teacher' })).toBeTruthy();
    expect(question(paper, 'Explain').textContent).toContain('Graded by your teacher · 4 / 5');
  });

  it('the chosen option is tinted and tagged; the other option is not', async () => {
    const paper = await openPaper();
    const chosen = screen.getByRole('radio', { name: /^One/ }).closest('label');
    const other = screen.getByRole('radio', { name: /^Two/ }).closest('label');
    expect(chosen.textContent).toBe('OneYour answer');
    expect(chosen.style.backgroundColor).toBe('rgb(236, 253, 243)');
    expect(other.textContent).toBe('Two');
    expect(other.style.backgroundColor).toBe('');
    const wrongPick = screen.getByRole('radio', { name: /^False/ }).closest('label');
    expect(wrongPick.style.backgroundColor).toBe('rgb(254, 243, 242)');
    expect(within(paper).getAllByText('Your answer')).toHaveLength(2);
  });

  it('a wrong identification answer sits in a red box; the correct answer is never shown', async () => {
    const paper = await openPaper();
    const box = screen.getByRole('textbox', { name: /Name it/ });
    expect(box.value).toBe('Bonifacio');
    expect(box.style.backgroundColor).toBe('rgb(254, 243, 242)');
    expect(box.style.border).toBe('1px solid rgb(180, 35, 24)');
    expect(paper.textContent).not.toMatch(/Rizal|Correct answer/);
  });

  it('a failed lookup shows no marks and no error text', async () => {
    state.rpc = vi.fn(() => Promise.resolve({ data: null, error: { message: 'permission denied for function eduscribe_student_task_result_v1' } }));
    const paper = await openPaper();
    noMarks(paper);
    expect(document.body.textContent).not.toMatch(/permission|denied|eduscribe/);
  });
});
