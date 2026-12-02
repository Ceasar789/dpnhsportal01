// @vitest-environment jsdom
// Feature A: the adviser pill on the Clarity Student Overview enrolment row.
// Flag off: no request and no pill. Flag on: the name, "Not assigned yet", or
// nothing at all while loading and on any failure.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ graph: null, loading: false, rpc: null }));
vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ userData: { uid: 'student-1', name: 'Sample Student' } }) }));
vi.mock('../../../pages/dashboards/student/StudentDataContext', () => ({
  useStudentData: () => ({ graph: state.graph, loading: state.loading, refresh: vi.fn() }),
}));
vi.mock('../../../config/supabase', () => ({ supabase: { rpc: (...args) => state.rpc(...args) } }));

import ClarityStudentOverviewTab from './ClarityStudentOverviewTab';

const LONG = 'Ms. Maria Concepcion Evangelista-Villanueva de los Santos Bartolome Macapagal';
const makeGraph = (extra = {}) => ({
  fatalError: null, scheduleError: null,
  enrolments: [{ section_id: 'sec-rizal', sections: { grade_level: 'Grade 8', name: 'Rizal', school_year: '2026-2027' } }],
  studentRecord: { lrn: '136482910027' },
  attendance: [], releasedScores: [], subjects: [], subjectsById: new Map(),
  submissionStates: [], assignees: [], sheetById: new Map(),
  ...extra,
});
const answer = (rows) => vi.fn(() => Promise.resolve({ data: rows, error: null }));
const row = () => document.querySelector('.x-sov-id');
const show = async () => {
  const view = render(<MemoryRouter><ClarityStudentOverviewTab /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
  return view;
};

beforeEach(() => {
  Object.assign(state, { graph: makeGraph(), loading: false, rpc: answer([{ adviser_name: 'Ms. Maria Santos' }]) });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('flag off (the default)', () => {
  it('makes no request and shows no pill; the row is exactly the enrolment and the LRN', async () => {
    vi.stubEnv('VITE_STUDENT_ADVISER_ENABLED', '');
    await show();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(document.querySelector('.x-sov-adv')).toBeNull();
    expect(row().outerHTML).toBe('<p class="x-sov-who x-sov-id"><b>Grade 8 · Rizal · School Year 2026-2027</b><span class="x-badge in">LRN 136482910027</span></p>');
  });

  it('any value other than 1 keeps it off', async () => {
    vi.stubEnv('VITE_STUDENT_ADVISER_ENABLED', 'true');
    await show();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(document.querySelector('.x-sov-adv')).toBeNull();
  });
});

describe('flag on', () => {
  beforeEach(() => { vi.stubEnv('VITE_STUDENT_ADVISER_ENABLED', '1'); });

  it('shows the initials, the label and the name on the enrolment row', async () => {
    await show();
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenCalledWith('eduscribe_student_section_adviser_v1', { p_section_id: 'sec-rizal' });
    const pill = row().querySelector('.x-sov-adv');
    expect(pill).not.toBeNull();
    expect(pill.classList.contains('x-sov-adv-none')).toBe(false);
    expect(pill.querySelector('.x-sov-adv-av').textContent).toBe('MS');
    expect(pill.querySelector('.x-sov-adv-av').getAttribute('aria-hidden')).toBe('true');
    expect(pill.querySelector('.x-sov-adv-l').textContent).toBe('Adviser');
    expect(pill.querySelector('.x-sov-adv-n').textContent).toBe('Ms. Maria Santos');
    // Same row, after the enrolment text and the LRN badge.
    expect([...row().children].map(el => el.className)).toEqual(['', 'x-badge in', 'x-sov-adv']);
  });

  it('no adviser set: a dashed "Adviser · Not assigned yet" pill', async () => {
    state.rpc = answer([]);
    await show();
    const pill = row().querySelector('.x-sov-adv.x-sov-adv-none');
    expect(pill).not.toBeNull();
    expect(pill.textContent).toBe('Adviser · Not assigned yet');
    expect(pill.querySelector('.x-sov-adv-av')).toBeNull();
  });

  it('a failed lookup renders nothing and no error text', async () => {
    state.rpc = vi.fn(() => Promise.resolve({ data: null, error: { message: 'permission denied for function eduscribe_student_section_adviser_v1', code: '42501' } }));
    await show();
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.x-sov-adv')).toBeNull();
    expect(document.body.textContent).not.toMatch(/permission|denied|eduscribe|Not assigned/i);
  });

  it('a network failure renders nothing', async () => {
    state.rpc = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    await show();
    expect(document.querySelector('.x-sov-adv')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Failed to fetch|Not assigned/);
  });

  it('while the lookup is pending, nothing is shown', async () => {
    state.rpc = vi.fn(() => new Promise(() => {}));
    await show();
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.x-sov-adv')).toBeNull();
  });

  it('a long name is shown whole, inside the pill', async () => {
    state.rpc = answer([{ adviser_name: LONG }]);
    await show();
    expect(row().querySelector('.x-sov-adv .x-sov-adv-n').textContent).toBe(LONG);
    expect(screen.getByText(LONG).closest('.x-sov-adv')).not.toBeNull();
  });

  it('not enrolled, loading, or a failed graph: no request and no pill', async () => {
    state.graph = makeGraph({ enrolments: [] });
    await show();
    cleanup();
    state.graph = null; state.loading = true;
    await show();
    cleanup();
    state.graph = makeGraph({ fatalError: new Error('x') }); state.loading = false;
    await show();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(document.querySelector('.x-sov-adv')).toBeNull();
  });
});

describe('the pill CSS', () => {
  const SRC = ['src', 'frontend/src'].find(p => existsSync(join(p, 'styles', 'clarity-components.css')));
  const css = readFileSync(join(SRC, 'styles', 'clarity-components.css'), 'utf8').replace(/\r\n/g, '\n');
  const tokens = readFileSync(join(SRC, 'styles', 'clarity.css'), 'utf8');
  const scope = ['html.theme', 'clarity'].join('-');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].includes('.x-sov-adv'));

  it('sits right after the enrolment row rules, scoped, motion-free and wrapping', () => {
    expect(rules.length).toBe(5);
    expect(css.indexOf('.x-sov-adv {')).toBeGreaterThan(css.indexOf('.x-sov-id .x-badge {'));
    for (const [, selectors, body] of rules) {
      for (const sel of selectors.split(',')) expect(sel.trim().startsWith(`${scope} .x-sov-adv`), sel).toBe(true);
      expect(body, selectors).not.toMatch(/!important|nowrap|transition|animation|color-mix|url\(/);
    }
    const pill = rules.find(m => m[1].trim() === `${scope} .x-sov-adv`)[2];
    expect(pill).toMatch(/overflow-wrap: anywhere/);
    expect(pill).toMatch(/max-width: 100%/);
    expect(rules.find(m => m[1].includes('.x-sov-adv-none'))[2]).toMatch(/border-style: dashed/);
  });

  it('uses only --cl- tokens that both the light and the dark block define', () => {
    const used = new Set(rules.flatMap(([, , body]) => [...body.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1])));
    expect(used.size).toBeGreaterThan(0);
    const blocks = [...tokens.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]);
    expect(blocks.length).toBe(2);
    for (const name of used) {
      expect(name.startsWith('--cl-'), name).toBe(true);
      for (const block of blocks) expect(block, name).toContain(`${name}:`);
    }
  });
});
