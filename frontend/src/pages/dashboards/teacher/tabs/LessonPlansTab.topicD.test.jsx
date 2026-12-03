// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LessonPlansTab from './LessonPlansTab';

const SCI = '33333333-3333-4333-8333-333333333333';
const db = vi.hoisted(() => ({ tables: [] }));
vi.mock('../../../../context/AuthContext', () => ({ useAuth: () => ({ userData: { uid: 'synthetic-teacher' } }) }));
vi.mock('../../../../lib/supabaseRetry', () => ({ withRetry: query => query() }));
vi.mock('../../../../config/supabase', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic-token' } } }) },
  from: table => {
    db.tables.push(table);
    const rows = table === 'teacher_subjects'
      ? [{ subject_id: SCI, grade_level: 'Grade 8', subjects: { id: SCI, name: 'Science' } }] : [];
    const query = { select: () => query, eq: () => query, neq: () => query, in: () => query, limit: () => query,
      order: () => query, range: () => query,
      single: async () => ({ data: { school_year: '2026-2027' }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject) };
    return query;
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
} }));
vi.mock('../hooks', () => ({ useTheme: () => ({ dark: false }), useToast: () => ({ toast: null, showToast: vi.fn() }) }));
vi.mock('../worksheets/useDialogSafety', () => ({ default: () => ({ routeBlocker: null, busyNotice: '' }) }));

let fetchMock;
beforeEach(() => {
  db.tables = [];
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const mountList = async () => {
  const view = render(<MemoryRouter><LessonPlansTab /></MemoryRouter>);
  await screen.findByText('0 of 0 plans');
  return view;
};
const topicCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/ai/lesson-plan-from-topic'));

it.each([[undefined], ['0'], ['true']])('flag %s: no card, no teaching-load read, no topic request', async (value) => {
  if (value !== undefined) vi.stubEnv('VITE_AI_TOPIC_LESSON_PLAN_ENABLED', value);
  await mountList();
  expect(screen.queryByText('Generate from a topic')).toBeNull();
  expect(document.querySelector('.tlp-topic')).toBeNull();
  expect(db.tables).not.toContain('teacher_subjects');
  expect(topicCalls()).toHaveLength(0);
});

it('flag off renders exactly the flag-on page minus the topic card', async () => {
  vi.stubEnv('VITE_AI_TOPIC_LESSON_PLAN_ENABLED', '0');
  const off = (await mountList()).container.innerHTML;
  cleanup();
  vi.stubEnv('VITE_AI_TOPIC_LESSON_PLAN_ENABLED', '1');
  const { container } = await mountList();
  const card = container.querySelector('.tlp-topic');
  expect(card).toBeTruthy();
  // Order: the PDF card, then this card, then the Manual card.
  expect(card.previousElementSibling.textContent).toContain('AI-Generated ILAW Lesson Plan');
  expect(card.nextElementSibling.textContent).toContain('Manual ILAW Lesson Plan');
  card.remove();
  expect(container.innerHTML).toBe(off);
});

it('flag on: a generated plan opens in the AI editor, sanitised and titled with the topic', async () => {
  vi.stubEnv('VITE_AI_TOPIC_LESSON_PLAN_ENABLED', '1');
  fetchMock.mockImplementation(async url => String(url).endsWith('/api/ai/lesson-plan-from-topic')
    ? { ok: true, json: async () => ({ truncated: false, quota: { used: 1, limit: 5 },
      html: '<div class="ilaw-lesson-plan"><p>Topic draft body</p><script>window.hacked=1</script><img src="x" onerror="window.hacked=1"></div>' }) }
    : { ok: true, json: async () => ({}) });
  await mountList();
  await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'The water cycle' } });
  fireEvent.click(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }));

  const editor = await screen.findByRole('textbox', { name: 'Lesson plan content' });
  await waitFor(() => expect(editor.innerHTML).toContain('Topic draft body'));
  expect(editor.innerHTML).not.toMatch(/<script|onerror|<img/);
  expect(window.hacked).toBeUndefined();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('The water cycle');
  expect(topicCalls()).toHaveLength(1);
  expect(JSON.parse(topicCalls()[0][1].body)).toEqual({ topic: 'The water cycle', subjectId: SCI,
    gradeLevel: 'Grade 8', durationMinutes: '', strategy: '', objectives: '' });
});
