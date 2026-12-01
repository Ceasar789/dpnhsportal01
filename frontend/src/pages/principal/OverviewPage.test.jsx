// @vitest-environment jsdom
// PR-4: Overview shows real counts only, a friendly error with retry, "Not tracked yet" for activity.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../config/supabase', () => ({ supabase: {} }));
const { default: OverviewPage } = await import('./OverviewPage');
const { normalizeOverview } = await import('../../lib/principalOverview');
const { MESSAGES } = await import('../../lib/friendlyError');

const RAW = {
  generated_at: '2026-12-01T06:00:00+00:00', school_year: '2025-2026',
  teachers: 42, students: 1250, sections: 3, sections_by_grade: { 'Grade 8': 1, 'Grade 7': 2 },
  tasks_distributed: 18, tasks_distributed_7d: 4,
  submissions_total: 3100, submissions_7d: 210, submissions_waiting: 35, submissions_checked: 175,
  activity_tracked: false,
};
const client = (...results) => {
  const rpc = vi.fn();
  for (const r of results) rpc.mockImplementationOnce(async () => (r instanceof Error ? Promise.reject(r) : r));
  return { rpc };
};
const card = label => screen.getByRole('region', { name: label });

afterEach(cleanup);

describe('normalizeOverview', () => {
  it('keeps counts, sorts grades, labels bare numbers', () => {
    const o = normalizeOverview({ ...RAW, sections_by_grade: { 10: 1, 'Grade 7': 2, 8: 3 } });
    expect(o.grades).toEqual([{ label: 'Grade 7', count: 2 }, { label: 'Grade 8', count: 3 }, { label: 'Grade 10', count: 1 }]);
    expect(o.teachers).toBe(42);
    expect(o.activityTracked).toBe(false);
  });
  it.each([
    ['null', null], ['a string', 'x'], ['a missing count', { ...RAW, students: undefined }],
    ['a negative count', { ...RAW, teachers: -1 }], ['a fraction', { ...RAW, sections: 1.5 }],
    ['a numeric string', { ...RAW, teachers: '42' }],
  ])('rejects %s (no made-up numbers)', (_l, raw) => {
    expect(normalizeOverview(raw)).toBeNull();
  });
});

describe('Overview page', () => {
  it('calls the overview function and shows the counts', async () => {
    const c = client({ data: RAW, error: null });
    render(<OverviewPage client={c} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
    await screen.findByRole('region', { name: 'Teachers' });
    expect(c.rpc).toHaveBeenCalledWith('eduscribe_principal_overview_v1');
    expect(within(card('Teachers')).getByText('42')).toBeTruthy();
    expect(within(card('Students')).getByText('1,250')).toBeTruthy();
    expect(within(card('Sections')).getByText('Grade 7: 2')).toBeTruthy();
    expect(card('Sections').textContent).toMatch(/Grade 7: 2.*Grade 8: 1/);
    expect(within(card('Tasks given')).getByText('4 given this week')).toBeTruthy();
    expect(within(card('Submissions this week')).getByText('210')).toBeTruthy();
    expect(within(card('Submissions this week')).getByText('Waiting for checking: 35')).toBeTruthy();
    expect(screen.getByText(/School year 2025-2026/)).toBeTruthy();
  });

  it('activity says Not tracked yet and shows no number', async () => {
    render(<OverviewPage client={client({ data: RAW, error: null })} />);
    const activity = await screen.findByRole('region', { name: 'Activity' });
    expect(within(activity).getByText('Not tracked yet')).toBeTruthy();
    expect(activity.textContent).not.toMatch(/\d/);
  });

  it('a refusal or a bad result shows a friendly message, never server text, and no numbers', async () => {
    render(<OverviewPage client={client({ data: null, error: { code: '42501', message: 'not_authorized' } })} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/not_authorized|42501/);
    expect(alert.textContent).not.toMatch(/\d/);
  });

  it('a malformed result is an error, not zeros', async () => {
    render(<OverviewPage client={client({ data: { ...RAW, teachers: null }, error: null })} />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('region', { name: 'Teachers' })).toBeNull();
  });

  it('Try again reloads after a network failure', async () => {
    const c = client(new TypeError('Failed to fetch'), { data: RAW, error: null });
    render(<OverviewPage client={c} />);
    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGES.network);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Teachers' })).toBeTruthy());
    expect(c.rpc).toHaveBeenCalledTimes(2);
  });

  it('while loading: skeletons, busy, no numbers', () => {
    const rpc = vi.fn(() => new Promise(() => {}));
    const { container } = render(<OverviewPage client={{ rpc }} />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\d/);
  });

  it('never names a student or shows an id', async () => {
    const { container } = render(<OverviewPage client={client({ data: RAW, error: null })} />);
    await screen.findByRole('region', { name: 'Teachers' });
    expect(container.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
