// @vitest-environment jsdom
// U-A-5 (A6): Sections class list, classic and Clarity alike (the Clarity tab is a
// TEMPORARY copy). Add students: search, Select all (only up to the seats left), a
// checkbox list, "x of N selected, y seats left", one Add that calls the existing
// addStudentToSection once per ticked student in list order and stops on the first
// failure. One dialog at a time: View profile replaces the class list, Back returns.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ ctx: {} }));
vi.mock('../../../pages/dashboards/admin/AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../lib/useMediaQuery', () => ({ useIsNarrow: () => false, useMediaQuery: () => false }));
vi.mock('../../../pages/dashboards/admin/shared/StudentProfileSheet', () => ({
  default: ({ student, onClose, closeLabel }) => (
    <div role="dialog" aria-label={`Profile of ${student.name}`}><button type="button" onClick={onClose}>{closeLabel}</button></div>
  ),
}));

import SectionsTab from '../../../pages/dashboards/admin/tabs/SectionsTab';
import ClarityAdminSectionsTab from './ClarityAdminSectionsTab';

const SECTION = { id: 'a', name: '7-Rizal', grade_level: 'Grade 7', adviser_id: null, capacity: 3, school_year: '2026-2027' };
const ctx = (over = {}) => ({
  schoolYear: '2026-2027', settingsSchoolYear: '2026-2027', schoolYearSource: 'settings',
  teachers: [], sections: [SECTION], sectionsLoading: false, sectionsError: null, fetchSections: vi.fn(),
  sectionModal: false, editingSection: null,
  secName: '', setSecName: vi.fn(), secGrade: '', setSecGrade: vi.fn(), secAdviser: '', setSecAdviser: vi.fn(),
  secCapacity: '', setSecCapacity: vi.fn(), secCapacityError: '', setSecCapacityError: vi.fn(),
  secAdviserError: '', setSecAdviserError: vi.fn(), secSaving: false,
  openCreateSection: vi.fn(), openEditSection: vi.fn(), closeSectionModal: vi.fn(), saveSection: vi.fn(), deleteSection: vi.fn(),
  activeSection: SECTION,
  classList: [{ id: 'r1', student_id: 'u1', name: 'Juan Dela Cruz', email: 'juan@x.test' }],
  classListLoading: false, classListError: null,
  unassignedStudents: [
    { id: 'u2', name: 'Maria Lopez', email: 'maria@x.test' },
    { id: 'u3', name: 'Pedro Santos', email: 'pedro@x.test' },
    { id: 'u4', name: 'Lito Reyes', email: 'lito@x.test' },
  ],
  previousMembers: [{ id: 'r0', student_id: 'u0', name: 'Old Student', status: 'transferred', enrollment_date: '2026-06-10' }],
  openClassList: vi.fn(), closeClassList: vi.fn(), addStudentToSection: vi.fn(async () => true), removeStudentFromSection: vi.fn(async () => true),
  showToast: vi.fn(),
  schedules: [], schedulesLoading: false, schedulesError: null,
  subjects: [], subjectsLoading: false, subjectsError: null,
  setPage: vi.fn(), setScheduleOpenSectionId: vi.fn(),
  ...over,
});
const TABS = [['classic', SectionsTab], ['Clarity', ClarityAdminSectionsTab]];
const list = () => screen.getByRole('dialog', { name: '7-Rizal — Class List' });
const boxes = () => within(list()).getAllByRole('checkbox');
const countLine = () => within(list()).getByText(/selected, \d+ seats? left\./);
afterEach(cleanup);

describe.each(TABS)('U-A-5 add students (%s)', (_, Tab) => {
  it('a checkbox list of the students to add, with the count line; no select', () => {
    h.ctx = ctx(); render(<Tab />);
    expect(within(list()).queryByRole('combobox')).toBeNull();
    expect(boxes().map(b => b.closest('label').textContent)).toEqual(['Maria Lopez', 'Pedro Santos', 'Lito Reyes']);
    expect(countLine().textContent).toBe('0 of 3 selected, 2 seats left.');
    expect(within(list()).getByRole('group', { name: 'Add students' })).toBeTruthy();
  });

  it('search narrows the list by name or email, and says when nothing matches', () => {
    h.ctx = ctx(); render(<Tab />);
    const search = within(list()).getByLabelText('Search students to add');
    fireEvent.change(search, { target: { value: 'PEDRO' } });
    expect(boxes().map(b => b.closest('label').textContent)).toEqual(['Pedro Santos']);
    fireEvent.change(search, { target: { value: 'lito@' } });
    expect(boxes().map(b => b.closest('label').textContent)).toEqual(['Lito Reyes']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(list()).getByText('No student matches “zzz”.')).toBeTruthy();
  });

  it('Select all ticks only up to the seats left', () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(within(list()).getByRole('button', { name: 'Select all' }));
    expect(boxes().map(b => b.checked)).toEqual([true, true, false]);
    expect(countLine().textContent).toBe('2 of 3 selected, 2 seats left.');
  });

  it('Add calls addStudentToSection once per ticked student, in list order', async () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(boxes()[2]); fireEvent.click(boxes()[0]);
    await act(async () => { fireEvent.click(within(list()).getByRole('button', { name: 'Add' })); });
    expect(h.ctx.addStudentToSection.mock.calls).toEqual([['u2'], ['u4']]);
    expect(within(list()).getByText('2 students added.')).toBeTruthy();
  });

  it('the first failure stops the run and the line says how many were added; the rest stay ticked', async () => {
    h.ctx = ctx({ addStudentToSection: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) });
    render(<Tab />);
    boxes().forEach(b => fireEvent.click(b));
    await act(async () => { fireEvent.click(within(list()).getByRole('button', { name: 'Add' })); });
    expect(h.ctx.addStudentToSection.mock.calls).toEqual([['u2'], ['u3']]);
    expect(within(list()).getByText('Added 1 of 3. The rest were not added.')).toBeTruthy();
    expect(boxes().map(b => b.checked)).toEqual([false, true, true]);
  });

  it('Add with nothing ticked gives the same toast as before and adds no one', () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(within(list()).getByRole('button', { name: 'Add' }));
    expect(h.ctx.showToast).toHaveBeenCalledWith('Choose a student to add', 'error');
    expect(h.ctx.addStudentToSection).not.toHaveBeenCalled();
  });
});

describe.each(TABS)('U-A-5 one dialog at a time (%s)', (_, Tab) => {
  it('View profile replaces the class list; Back brings it back with focus on that View profile', () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: 'View profile of Juan Dela Cruz' }));
    expect(screen.getAllByRole('dialog', { hidden: true }).map(d => d.getAttribute('aria-label') || d.textContent.slice(0, 20)))
      .toEqual(['Profile of Juan Dela Cruz']);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog', { name: /Profile of/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'View profile of Juan Dela Cruz' }));
    expect(h.ctx.closeClassList).not.toHaveBeenCalled();
  });

  it('from "Previously in this section": Back reopens that list part and focuses the same button', () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: 'View profile of Old Student', hidden: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const button = screen.getByRole('button', { name: 'View profile of Old Student' });
    expect(button.closest('details').open).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('closing the list after a profile visit returns focus to its opener', () => {
    h.ctx = ctx(); const { rerender } = render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: 'View profile of Juan Dela Cruz' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    h.ctx = { ...h.ctx, activeSection: null };
    rerender(<Tab />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Class list for 7-Rizal' }));
  });

  it('Edit and Class setup close the list first', () => {
    h.ctx = ctx(); render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit 7-Rizal', hidden: true }));
    expect(h.ctx.closeClassList.mock.invocationCallOrder[0]).toBeLessThan(h.ctx.openEditSection.mock.invocationCallOrder[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Open class setup for 7-Rizal', hidden: true }));
    expect(h.ctx.closeClassList).toHaveBeenCalledTimes(2);
    expect(h.ctx.closeClassList.mock.invocationCallOrder[1]).toBeLessThan(h.ctx.setScheduleOpenSectionId.mock.invocationCallOrder[0]);
  });
});
