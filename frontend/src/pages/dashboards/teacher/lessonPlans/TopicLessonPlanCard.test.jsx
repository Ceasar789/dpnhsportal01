// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TopicLessonPlanCard from './TopicLessonPlanCard';

const SCI = '33333333-3333-4333-8333-333333333333';
const MATH = '44444444-4444-4444-8444-444444444444';
const db = vi.hoisted(() => ({ year: '2026-2027', rows: [], loadError: null, tables: [] }));
vi.mock('../../../../lib/supabaseRetry', () => ({ withRetry: query => query() }));
vi.mock('../hooks', () => ({ useTheme: () => ({ dark: false }) }));
vi.mock('../../../../config/supabase', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { access_token: 'teacher-token' } } }) },
  from: table => {
    db.tables.push(table);
    const query = { select: () => query, eq: () => query,
      single: async () => ({ data: { school_year: db.year }, error: null }),
      then: (resolve, reject) => Promise.resolve(db.loadError ? { data: null, error: db.loadError }
        : { data: db.rows, error: null }).then(resolve, reject) };
    return query;
  },
} }));

const row = (id, name, grade) => ({ subject_id: id, grade_level: grade, subjects: { id, name } });
const ok = html => vi.fn(async () => ({ ok: true, json: async () => ({ html, truncated: false, quota: { used: 2, limit: 5 } }) }));
const mount = (props = {}) => render(<TopicLessonPlanCard teacherId="teacher-1" apiBase="" onGenerated={vi.fn()} {...props} />);
const topic = value => fireEvent.change(screen.getByLabelText('Topic'), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }));

beforeEach(() => {
  Object.assign(db, { year: '2026-2027', rows: [row(SCI, 'Science', 'Grade 8')], loadError: null, tables: [] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('card states', () => {
  it('shows the heading, AI-Generated badge, the privacy note and the fields', async () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Generate from a topic' })).toBeTruthy();
    expect(screen.getByText('AI-Generated')).toBeTruthy();
    expect(screen.getByText(/Only the topic and lesson details are sent to the AI, never student information/)).toBeTruthy();
    for (const label of ['Topic', 'Assigned Subject', 'Assigned Grade Level', /Class Duration/, /Teaching Strategy/, /Learning Objectives/])
      expect(screen.getByLabelText(label)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
    expect(screen.getByLabelText('Assigned Grade Level').value).toBe('Grade 8');
  });

  it('loading, then a load failure with Retry, then ready', async () => {
    db.loadError = { message: 'boom' };
    mount();
    expect(screen.getByText('Loading your teaching load…')).toBeTruthy();
    await screen.findByText('Your teaching load could not be loaded.');
    expect(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }).disabled).toBe(true);
    db.loadError = null;
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading teaching load' }));
    await screen.findByText('From your teaching load for S.Y. 2026-2027.');
    expect(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }).disabled).toBe(false);
  });

  it('no teaching load: a friendly note and a disabled button', async () => {
    db.rows = [];
    mount();
    await screen.findByText('No teaching load for this school year yet. Ask the admin to assign one.');
    expect(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }).disabled).toBe(true);
  });

  it('a custom strategy shows its own field', async () => {
    mount();
    fireEvent.change(screen.getByLabelText(/Teaching Strategy/), { target: { value: 'custom' } });
    expect(screen.getByLabelText(/Custom Teaching Strategy/)).toBeTruthy();
  });
});

describe('validation messages (no request is sent)', () => {
  it('topic required, subject and grade required, duration rules', async () => {
    db.rows = [row(SCI, 'Science', 'Grade 8'), row(MATH, 'Math', 'Grade 7'), row(MATH, 'Math', 'Grade 9')];
    const fetchImpl = ok('<p>x</p>');
    mount({ fetchImpl });
    await screen.findByText('From your teaching load for S.Y. 2026-2027.');
    submit();
    expect(await screen.findByText('Enter a topic.')).toBeTruthy();
    expect(screen.getByText('Choose an assigned subject.')).toBeTruthy();
    expect(screen.getByText('Choose a grade assigned for this subject.')).toBeTruthy();
    topic('Fractions');
    fireEvent.change(screen.getByLabelText('Assigned Subject'), { target: { value: MATH } });
    fireEvent.change(screen.getByLabelText(/Class Duration/), { target: { value: '0' } });
    submit();
    expect(await screen.findByText('Enter a whole number of minutes greater than zero.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Assigned Grade Level'), { target: { value: 'Grade 9' } });
    fireEvent.change(screen.getByLabelText(/Class Duration/), { target: { value: '601' } });
    submit();
    expect(await screen.findByText('Enter 600 minutes or fewer.')).toBeTruthy();
    expect(screen.getByLabelText(/Class Duration/).getAttribute('aria-invalid')).toBe('true');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('generation', () => {
  it('sends only lesson details, shows the busy state, then hands the result over', async () => {
    let release;
    const fetchImpl = vi.fn((_url, init) => new Promise(resolve => { release = () => resolve({ ok: true,
      json: async () => ({ html: '<p>Plan</p>', truncated: false, quota: { used: 2, limit: 5 } }) }); fetchImpl.init = init; }));
    const onGenerated = vi.fn();
    mount({ fetchImpl, onGenerated });
    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
    topic('  The water cycle ');
    fireEvent.change(screen.getByLabelText(/Class Duration/), { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText(/Teaching Strategy/), { target: { value: 'Demonstration' } });
    submit();
    expect(await screen.findByText('Writing your ILAW lesson plan…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/ai/lesson-plan-from-topic');
    expect(fetchImpl.init.headers.Authorization).toBe('Bearer teacher-token');
    expect(JSON.parse(fetchImpl.init.body)).toEqual({ topic: 'The water cycle', subjectId: SCI,
      gradeLevel: 'Grade 8', durationMinutes: '45', strategy: 'Demonstration', objectives: '' });
    release();
    await waitFor(() => expect(onGenerated).toHaveBeenCalledWith({ html: '<p>Plan</p>', truncated: false,
      quota: { used: 2, limit: 5 }, topic: 'The water cycle' }));
  });

  it('Cancel returns to the form with no error and the entries kept', async () => {
    const fetchImpl = vi.fn((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort',
      () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
    const onGenerated = vi.fn();
    mount({ fetchImpl, onGenerated });
    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
    topic('Volcanoes');
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Topic').value).toBe('Volcanoes');
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onGenerated).not.toHaveBeenCalled();
  });

  it.each([
    [429, { code: 'quota_exceeded', error: 'RAW 429' }, "You have reached today's limit of 5 lesson plans from a topic. You can generate more tomorrow."],
    [504, { code: 'generation_timeout', error: 'RAW 504' }, 'The AI took too long to answer. Try again.'],
    [502, { code: 'generation_failed', error: 'Gemini request failed: API key AIza' }, 'The AI could not write this lesson plan. Try again in a moment.'],
    [404, { code: 'topic_plan_disabled', error: 'RAW 404' }, 'Generating a lesson plan from a topic is not available.'],
    [403, { code: 'not_assigned', error: 'RAW 403' }, 'Choose a subject and grade from your teaching load.'],
    [401, { error: 'Invalid or expired session.' }, 'Your session has ended. Please sign in again.'],
    [500, { code: 'something_new', error: 'stack trace' }, 'The server had a problem. Please try again in a moment.'],
  ])('a %s answer shows a sentence written by the app, never the server text', async (status, body, message) => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status, json: async () => body }));
    mount({ fetchImpl });
    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
    topic('Volcanoes');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(document.body.textContent).not.toContain(body.error);
    expect(screen.getByLabelText('Topic').value).toBe('Volcanoes');
  });

  it('a network failure is friendly and the button is usable again', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch https://x'); });
    mount({ fetchImpl });
    await waitFor(() => expect(screen.getByLabelText('Assigned Subject').value).toBe(SCI));
    topic('Volcanoes');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't reach EduScribe. Check your connection, then try again.");
    expect(screen.getByRole('button', { name: /Generate ILAW lesson plan/ }).disabled).toBe(false);
  });
});
