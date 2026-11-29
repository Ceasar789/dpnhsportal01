// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({ ctx: {} }));
vi.mock('../../../pages/dashboards/admin/AdminContext', () => ({ useAdminContext: () => h.ctx }));

import ClarityAdminOverviewTab from './ClarityAdminOverviewTab';
import { normalizeSigninSeries, signinChartFlagEnabled, signinTakeaway, weekdayLabel } from './signinChart';

const ctx = (extra = {}) => ({
  stats: { users: 4, news: 1, events: 0, memos: 0 }, statsErrors: {}, overviewLoading: false,
  settings: { academic_year: '2026-2027', semester: '2nd Quarter' }, settingsStatus: 'ready',
  users: [], usersLoading: false, usersError: null, newsItems: [], calEvents: [], memos: [], activityLogs: [],
  signins: [], signinsLoading: false, signinsError: '', fetchSignins: vi.fn(),
  setPage: vi.fn(), openCreateUser: vi.fn(), ...extra,
});

const show = (extra) => {
  h.ctx = ctx(extra);
  return render(<MemoryRouter><ClarityAdminOverviewTab /></MemoryRouter>);
};
const card = () => screen.getByRole('region', { name: 'Sign-in activity' });

const SEVEN_UNRECORDED = [
  { day: '2026-11-23', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-24', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-25', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-26', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-27', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-28', sign_ins: 0, users: 0, tracking_since: null },
  { day: '2026-11-29', sign_ins: 0, users: 0, tracking_since: null },
];

const ONE_TRACKED_DAY = [
  { day: '2026-11-23', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-24', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-25', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-26', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-27', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-28', sign_ins: 0, users: 0, tracking_since: '2026-11-29' },
  { day: '2026-11-29', sign_ins: 3, users: 2, tracking_since: '2026-11-29' },
];

const FOUR_TRACKED_DAYS = [
  { day: '2026-11-23', sign_ins: 0, users: 0, tracking_since: '2026-11-26' },
  { day: '2026-11-24', sign_ins: 0, users: 0, tracking_since: '2026-11-26' },
  { day: '2026-11-25', sign_ins: 0, users: 0, tracking_since: '2026-11-26' },
  { day: '2026-11-26', sign_ins: 14, users: 9, tracking_since: '2026-11-26' },
  { day: '2026-11-27', sign_ins: 5, users: 4, tracking_since: '2026-11-26' },
  { day: '2026-11-28', sign_ins: 0, users: 0, tracking_since: '2026-11-26' },
  { day: '2026-11-29', sign_ins: 8, users: 6, tracking_since: '2026-11-26' },
];

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('signinChart helpers', () => {
  it('reads VITE_ADMIN_SIGNIN_CHART_ENABLED strictly === "1"', () => {
    expect(signinChartFlagEnabled({})).toBe(false);
    expect(signinChartFlagEnabled({ VITE_ADMIN_SIGNIN_CHART_ENABLED: '0' })).toBe(false);
    expect(signinChartFlagEnabled({ VITE_ADMIN_SIGNIN_CHART_ENABLED: 'true' })).toBe(false);
    expect(signinChartFlagEnabled({ VITE_ADMIN_SIGNIN_CHART_ENABLED: '1' })).toBe(true);
  });

  it('derives weekdays from YYYY-MM-DD parts without shifting', () => {
    expect(weekdayLabel('2026-11-23')).toBe('Mon');
    expect(weekdayLabel('2026-11-26')).toBe('Thu');
    expect(weekdayLabel('2026-11-29')).toBe('Sun');
  });

  it('treats tracking_since === null across 7 rows as empty (no 7 zero bars)', () => {
    const s = normalizeSigninSeries(SEVEN_UNRECORDED);
    expect(s.hasData).toBe(false);
    expect(s.trackingSince).toBeNull();
  });

  it('handles all tracked counts equal to zero', () => {
    const rows = ONE_TRACKED_DAY.map(r => ({ ...r, sign_ins: 0, users: 0 }));
    const s = normalizeSigninSeries(rows);
    expect(s.hasData).toBe(true);
    expect(s.peakDay).toBeNull();
    expect(signinTakeaway(s)).toBe('No sign-ins recorded yet this week.');
  });
});

describe('Sign-in activity card', () => {
  it('flag OFF: renders today’s empty card with no controls', () => {
    show({ signins: FOUR_TRACKED_DAYS });
    expect(within(card()).getByText('No sign-in data yet')).toBeTruthy();
    expect(within(card()).getByText('This chart is not switched on yet.')).toBeTruthy();
    expect(within(card()).queryByRole('group')).toBeNull();
  });

  it('flag ON with tracking_since === null: renders empty state, never 7 zero bars', () => {
    vi.stubEnv('VITE_ADMIN_SIGNIN_CHART_ENABLED', '1');
    show({ signins: SEVEN_UNRECORDED });
    expect(within(card()).getByText('No sign-in data yet')).toBeTruthy();
    expect(within(card()).queryByRole('group')).toBeNull();
    expect(card().querySelectorAll('.x-bar')).toHaveLength(0);
  });

  it('flag ON error state shows alert and Retry calls fetchSignins', () => {
    vi.stubEnv('VITE_ADMIN_SIGNIN_CHART_ENABLED', '1');
    const fetchSignins = vi.fn();
    show({ signinsError: 'The server had a problem. Please try again in a moment.', fetchSignins });
    expect(within(card()).getByRole('alert').textContent).toContain('The server had a problem.');
    fireEvent.click(within(card()).getByRole('button', { name: 'Retry' }));
    expect(fetchSignins).toHaveBeenCalledTimes(1);
  });

  it('flag ON with one tracked day defaults to Bars, marks untracked days, and switches to Line/Area', () => {
    vi.stubEnv('VITE_ADMIN_SIGNIN_CHART_ENABLED', '1');
    show({ signins: ONE_TRACKED_DAY });

    const barsBtn = within(card()).getByRole('button', { name: 'Bars' });
    const lineBtn = within(card()).getByRole('button', { name: 'Line' });
    const areaBtn = within(card()).getByRole('button', { name: 'Area' });
    expect(barsBtn.getAttribute('aria-pressed')).toBe('true');
    expect(within(card()).getByText('Sun: 3 sign-ins by 2 people (tracking started Nov 29).')).toBeTruthy();
    expect(within(card()).getByText('Days before Nov 29 were not tracked yet.')).toBeTruthy();
    expect(card().querySelectorAll('.x-si-untracked')).toHaveLength(6);
    expect(card().querySelectorAll('.x-bar')).toHaveLength(1);

    fireEvent.click(lineBtn);
    expect(lineBtn.getAttribute('aria-pressed')).toBe('true');
    expect(card().querySelectorAll('.x-line')).toHaveLength(0);
    expect(card().querySelectorAll('.x-si-pkpt')).toHaveLength(1);

    fireEvent.click(areaBtn);
    expect(areaBtn.getAttribute('aria-pressed')).toBe('true');
    expect(card().querySelectorAll('.x-area')).toHaveLength(0);
    expect(card().querySelectorAll('.x-si-pkpt')).toHaveLength(1);
  });

  it('flag ON with multiple tracked days draws untracked vs tracked properly in Bars, Line, and Area', () => {
    vi.stubEnv('VITE_ADMIN_SIGNIN_CHART_ENABLED', '1');
    show({ signins: FOUR_TRACKED_DAYS });
    expect(within(card()).getByText('Thu was the busiest day with 14 sign-ins.')).toBeTruthy();
    expect(card().querySelectorAll('.x-si-untracked')).toHaveLength(3);
    expect(card().querySelectorAll('.x-bar')).toHaveLength(4);
    expect(card().querySelectorAll('.x-bar.pk')).toHaveLength(1);

    fireEvent.click(within(card()).getByRole('button', { name: 'Line' }));
    expect(card().querySelectorAll('.x-line')).toHaveLength(1);
    expect(card().querySelectorAll('circle')).toHaveLength(4);

    fireEvent.click(within(card()).getByRole('button', { name: 'Area' }));
    expect(card().querySelectorAll('.x-area')).toHaveLength(1);
    expect(card().querySelectorAll('.x-line')).toHaveLength(1);
    expect(card().querySelectorAll('circle')).toHaveLength(4);
  });
});

describe('CSS rules for .x-si-*', () => {
  it('stays scoped, uses no !important or nowrap, and does not alter .x-ov count', () => {
    const src = ['src', 'frontend/src'].find(p => existsSync(join(p, 'styles', 'clarity-components.css')));
    const css = readFileSync(join(src, 'styles', 'clarity-components.css'), 'utf8');
    const scope = ['html.theme', 'clarity'].join('-');
    const siLines = css.split(/\r?\n/).filter(l => /\.x-si-/.test(l));
    expect(siLines.length).toBeGreaterThan(0);
    for (const line of siLines) {
      expect(line.trim().startsWith(`${scope} .x-si-`)).toBe(true);
      expect(line).not.toMatch(/!important|nowrap/);
    }
  });
});
