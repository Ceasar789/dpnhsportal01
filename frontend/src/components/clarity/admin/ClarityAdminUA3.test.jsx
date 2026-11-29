// @vitest-environment jsdom
// U-A-3 (A7): Schedules readable on phones. Under 768px (and on phones turned sideways) the 7-column table is a
// day-by-day list (time, subject, full teacher name, room, a 44px Delete); the
// table stays from 768px. The section picker has a visible "Section" label.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ ctx: {}, phone: false }));
vi.mock('../../../pages/dashboards/admin/AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../lib/useMediaQuery', () => ({ useMediaQuery: (q) => q === '(max-width: 767.98px), (max-width: 1023.98px) and (max-height: 500px)' && h.phone }));

import ClarityAdminSchedulesTab from './ClarityAdminSchedulesTab';

const SECTIONS = [{ id: 'a', name: '7-Rizal', grade_level: 'Grade 7', adviser_id: 't1' }];
const SUBJECTS = [
  { id: 'm', name: 'Mathematics', code: 'MATH', is_active: true },
  { id: 'e', name: 'Edukasyon sa Pagpapakatao', code: 'ESP', is_active: true },
];
const TEACHERS = [{ id: 't1', name: 'Ana Cruz' }, { id: 't2', name: 'Maria Concepcion Villanueva' }];
const SCHEDULES = [
  { id: 'p2', section_id: 'a', subject_id: 'e', teacher_id: 't2', day_of_week: 'Monday', start_time: '13:00:00', end_time: '14:00:00', room_number: null },
  { id: 'p1', section_id: 'a', subject_id: 'm', teacher_id: 't1', day_of_week: 'Monday', start_time: '08:00:00', end_time: '09:00:00', room_number: 'Room 201' },
  { id: 'p3', section_id: 'a', subject_id: 'm', teacher_id: 't1', day_of_week: 'Saturday', start_time: '07:00:00', end_time: '08:00:00', room_number: null },
];
const ctx = () => ({
  schoolYear: '2026-2027', settingsSchoolYear: '2026-2027', schoolYearSource: 'settings',
  teachers: TEACHERS, teachersError: null, teachersLoading: false, fetchTeachers: vi.fn(),
  subjects: SUBJECTS, subjectsError: null, subjectsLoading: false, fetchSubjects: vi.fn(),
  sections: SECTIONS, sectionsError: null, sectionsLoading: false, fetchSections: vi.fn(),
  teachingLoad: [], teachingLoadError: null, teachingLoadLoading: false, fetchTeachingLoad: vi.fn(),
  schedules: SCHEDULES, schedulesLoading: false, schedulesError: null, fetchSchedules: vi.fn(),
  scheduleOpenSectionId: 'a', setScheduleOpenSectionId: vi.fn(),
  scheduleModal: false, openCreateSchedule: vi.fn(), closeScheduleModal: vi.fn(), saveSchedule: vi.fn(), deleteSchedule: vi.fn(),
  schedTeacher: '', setSchedTeacher: vi.fn(), schedSubject: '', schedSection: '', schedDay: 'Monday', setSchedDay: vi.fn(),
  schedStart: '08:00', setSchedStart: vi.fn(), schedEnd: '09:00', setSchedEnd: vi.fn(), schedRoom: '', setSchedRoom: vi.fn(), schedSaving: false,
  scheduleConflicts: [], scheduleCheckError: '',
});
const show = (phone) => { h.phone = phone; h.ctx = ctx(); render(<ClarityAdminSchedulesTab />); };
const timetable = () => screen.getByRole('region', { name: 'Weekly timetable for 7-Rizal' });
afterEach(cleanup);

describe('U-A-3 Schedules on phones: a day-by-day list', () => {
  it('no table on phones; Monday to Friday plus Saturday (a period is on it), each a heading', () => {
    show(true);
    expect(within(timetable()).queryByRole('table')).toBeNull();
    expect(within(timetable()).getAllByRole('heading', { level: 2 }).map(x => x.textContent))
      .toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
  });

  it('a day lists its periods in time order: time, subject, FULL teacher name, room only when real', () => {
    show(true);
    const monday = within(timetable()).getByRole('heading', { name: 'Monday' }).parentElement;
    const items = within(monday).getAllByRole('listitem');
    expect(items.map(li => li.querySelector('.x-sch-info').textContent)).toEqual([
      '8:00 – 9:008:00 AM to 9:00 AMMathematicsAna CruzRoom 201',
      '1:00 – 2:001:00 PM to 2:00 PMEdukasyon sa PagpapakataoMaria Concepcion Villanueva',
    ]);
    expect(items[0].querySelector('.x-sch-itime [aria-hidden="true"]').textContent).toBe('8:00 – 9:00');
    expect(items[0].querySelector('.x-sch-itime .x-sr').textContent).toBe('8:00 AM to 9:00 AM');
    expect(items[0].className).toMatch(/^x-sch-block x-sch-item c[1-5]$/);
  });

  it('an empty day says so; no invented periods', () => {
    show(true);
    const tuesday = within(timetable()).getByRole('heading', { name: 'Tuesday' }).parentElement;
    expect(tuesday.textContent).toBe('TuesdayNo classes');
    expect(within(timetable()).getAllByRole('listitem')).toHaveLength(3);
  });

  it('Delete on a phone row uses the same handler and name as the table', () => {
    show(true);
    fireEvent.click(screen.getByRole('button', { name: "Delete Maria Concepcion Villanueva's Monday schedule" }));
    expect(h.ctx.deleteSchedule).toHaveBeenCalledWith('p2', expect.any(Function));
  });

  it('from 768px: the table as before, no day list', () => {
    show(false);
    expect(within(timetable()).getByRole('table')).toBeTruthy();
    expect(document.querySelector('.x-sch-days')).toBeNull();
  });

  it('the section picker has a visible "Section" label (not screen-reader only)', () => {
    show(false);
    const label = screen.getByText('Section', { selector: 'label' });
    expect(label.className).toBe('x-sch-label');
    expect(label.htmlFor).toBe('x-sch-section');
    expect(screen.getByLabelText('Section').tagName).toBe('SELECT');
  });

  it('styles: Schedules-only rules, whole words, a 44px Delete, outside any media block', () => {
    const SRC = ['src', 'frontend/src'].find(p => existsSync(join(p, 'styles', 'clarity-components.css')));
    const css = readFileSync(join(SRC, 'styles', 'clarity-components.css'), 'utf8').replace(/\r\n/g, '\n');
    const P = ['html', ['theme', 'clarity'].join('-')].join('.');
    for (const rule of [
      `${P} .x-sch-label { align-self: center; font-size: 13px; font-weight: 600; color: var(--cl-tx); }`,
      `${P} .x-sch-dayh { margin: 16px 0 8px; font-size: 14px; font-weight: 700; color: var(--cl-tx); }`,
      `${P} .x-sch-day:first-child .x-sch-dayh { margin-top: 0; }`,
      `${P} .x-sch-list { margin: 0; padding: 0; list-style: none; }`,
      `${P} .x-sch-block.x-sch-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 8px 10px 12px; overflow-wrap: break-word; }`,
      `${P} .x-sch-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }`,
      `${P} .x-sch-itime { font-weight: 600; }`,
      `${P} .x-sch-item .x-sch-del { position: static; width: 44px; height: 44px; }`,
      `${P} .x-sch-table .x-sch-block { overflow-wrap: normal; }`,
    ]) expect(css).toContain(`\n${rule}\n`);
  });
});
