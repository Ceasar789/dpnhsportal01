// @vitest-environment jsdom
// U-A-4 (A5): Teaching Load. Phones (< 768px): the teacher's subjects open right
// under the tapped teacher, with Close; from 768px the detail stays beside the
// list. The search box takes no browser autofill. One focus ring on its search.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ ctx: {}, phone: false }));
vi.mock('../../../pages/dashboards/admin/AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../lib/useMediaQuery', () => ({ useMediaQuery: (q) => q === '(max-width: 767.98px)' && h.phone }));
vi.mock('../../../pages/dashboards/admin/shared/TeacherProfileSheet', () => ({ default: () => null }));

import ClarityAdminTeachingLoadTab from './ClarityAdminTeachingLoadTab';

const MATH = { id: 'sub-math', name: 'Mathematics', code: 'MATH' };
const ANA = { id: 't-ana', name: 'Ana Cruz', email: 'ana@example.com', department: '', status: 'active' };
const RAMON = { id: 't-ramon', name: 'Ramon Delgado', email: 'ramon@example.com', department: 'Mathematics', status: 'active' };
const LIZA = { id: 't-liza', name: 'Liza Uy', email: 'liza@example.com', department: 'Arts', status: '' };
const ctx = () => ({
  schoolYear: '2026-2027', setSchoolYear: vi.fn(), settingsSchoolYear: '', schoolYearSource: 'settings',
  teachers: [ANA, RAMON, LIZA], teachersError: false, teachersLoading: false,
  subjects: [MATH], subjectsError: false, fetchSubjects: vi.fn(),
  teachingLoad: [{ id: 'l1', teacher_id: 't-ramon', subject_id: 'sub-math', grade_level: 'Grade 7', school_year: '2026-2027' }],
  teachingLoadLoading: false, teachingLoadError: false, fetchTeachingLoad: vi.fn(), fetchTeachers: vi.fn(),
  addLoadEntries: vi.fn().mockResolvedValue(1), removeLoad: vi.fn().mockResolvedValue(true), copyLoadFromYear: vi.fn(), showToast: vi.fn(),
});
const show = (phone) => {
  h.phone = phone; h.ctx = ctx();
  Element.prototype.scrollIntoView = vi.fn();
  window.requestAnimationFrame = (cb) => { cb(0); return 0; };
  render(<ClarityAdminTeachingLoadTab />);
};
const teacherBtn = (name) => [...document.querySelectorAll('.x-tld-list .x-tld-teacher')].find(b => b.querySelector('b').textContent === name);
const detail = () => document.querySelector('.x-tld-detail');
afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; });

describe('U-A-4 Teaching Load on phones: the subjects under the tapped teacher', () => {
  it('nothing picked: no detail card under the list (no "Select a teacher" at the bottom)', () => {
    show(true);
    expect(detail()).toBeNull();
    expect(screen.queryByText('Select a teacher to begin assigning subjects.')).toBeNull();
  });

  it('tapping a teacher opens the detail right after that teacher, inside the list, once', () => {
    show(true);
    fireEvent.click(teacherBtn('Ramon Delgado'));
    expect(teacherBtn('Ramon Delgado').nextElementSibling).toBe(detail());
    expect(detail().parentElement.className).toBe('x-tld-list');
    expect(document.querySelectorAll('.x-tld-detail')).toHaveLength(1);
    expect(within(detail()).getByRole('heading', { level: 2 }).textContent).toBe('Ramon Delgado');
    expect(within(detail()).getByText('Assigned subjects (1)')).toBeTruthy();
    expect(detail().nextElementSibling).toBe(teacherBtn('Liza Uy'));
  });

  it('scrolls only as far as needed and focuses the name', () => {
    show(true);
    fireEvent.click(teacherBtn('Liza Uy'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(Element.prototype.scrollIntoView.mock.contexts[0]).toBe(detail());
    expect(document.activeElement).toBe(within(detail()).getByRole('heading', { level: 2, name: 'Liza Uy' }));
  });

  it('another teacher moves the detail; Close shuts it and returns focus to the teacher', () => {
    show(true);
    fireEvent.click(teacherBtn('Ana Cruz'));
    fireEvent.click(teacherBtn('Ramon Delgado'));
    expect(teacherBtn('Ana Cruz').nextElementSibling).toBe(teacherBtn('Ramon Delgado'));
    fireEvent.click(screen.getByRole('button', { name: 'Close the subjects of Ramon Delgado' }));
    expect(detail()).toBeNull();
    expect(document.activeElement).toBe(teacherBtn('Ramon Delgado'));
  });

  it('from 768px: the detail beside the list as before, no Close, nothing scrolls', () => {
    show(false);
    expect(within(detail()).getByRole('heading', { level: 2 }).textContent).toBe('Select a teacher');
    fireEvent.click(teacherBtn('Ramon Delgado'));
    expect(detail().parentElement.className).toBe('x-tld-layout');
    expect(screen.queryByRole('button', { name: /Close the subjects/ })).toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('the search box takes no browser autofill (the Users search attributes)', () => {
    show(false);
    const input = screen.getByRole('searchbox', { name: 'Search teachers' });
    expect(input.id).toBe('teacher-search');
    expect(input.getAttribute('name')).toBe('portal-teacher-search');
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
  });

  it('styles: one 2px focus ring on the Teaching Load search only; inline detail spacing and a full-width Close', () => {
    const SRC = ['src', 'frontend/src'].find(p => existsSync(join(p, 'styles', 'clarity-components.css')));
    const css = readFileSync(join(SRC, 'styles', 'clarity-components.css'), 'utf8').replace(/\r\n/g, '\n');
    const P = ['html', ['theme', 'clarity'].join('-')].join('.');
    for (const rule of [
      `${P} .x-tld-search.x-search:focus-within { box-shadow: none; outline: 2px solid var(--cl-ac); outline-offset: 2px; }`,
      `${P} .x-tld-search.x-search input:focus-visible { outline: none; }`,
      `${P} .x-tld-list > .x-tld-detail { min-width: 0; margin: 4px 0 8px; }`,
      `${P} .x-table.x-tld-table .x-tld-remove { overflow-wrap: normal; }`,
      `${P} .x-tld-scroll { position: relative; }`,
      `${P} .x-tld-close { width: 100%; margin-top: 12px; }`,
    ]) expect(css).toContain(`\n${rule}\n`);
    // Phones (inside the 767px block): 12px between the detail's text, buttons and rows.
    const phone = css.slice(css.indexOf(`  ${P} .x-tld-headact { width: 100%; justify-items: stretch; }`));
    const block = phone.slice(0, phone.indexOf('\n}\n'));
    expect(css.lastIndexOf('@media (max-width: 767px) {', css.indexOf(block))).toBeGreaterThan(-1);
    for (const rule of [
      `  ${P} .x-tld-note, ${P} .x-tld-add > .x-cs { margin-top: 12px; }`,
      `  ${P} .x-tld-addrow, ${P} .x-tld-saveact { gap: 12px; }`,
      `  ${P} .x-tld-list { gap: 8px; }`,
    ]) expect(block).toContain(rule);
    // The shared search box rules are unchanged (other pages keep theirs).
    expect(css).toContain(`${P} .x-search:focus-within { border-color: var(--cl-ac); box-shadow: 0 0 0 3px var(--cl-focus-ring); }`);
  });
});
