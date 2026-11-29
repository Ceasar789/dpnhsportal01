// @vitest-environment jsdom
// U-A-2 (A3): Users on one-column layouts (< 1100px). The profile opens in a row
// right under the tapped user (not after the whole list), with Close; from
// 1100px the profile card stays beside the list.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ ctx: {}, narrow: false }));
vi.mock('../../../pages/dashboards/admin/AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../lib/useMediaQuery', () => ({ useMediaQuery: (q) => q === '(max-width: 1099.98px)' && h.narrow }));
vi.mock('../../../hooks/useSignedPhotoUrl', () => ({ useSignedPhotoUrl: () => null }));
vi.mock('../../../pages/dashboards/admin/shared/UserFormDialog', () => ({ default: () => null }));

import ClarityAdminUsersTab from './ClarityAdminUsersTab';

const USERS = [
  { id: 'u1', name: 'Ana Santos', email: 'ana@example.test', role: 'teacher', status: 'active', department: 'Science' },
  { id: 'u2', name: 'Ben Cruz', email: 'ben@example.test', role: 'student', status: 'active', lrn: '108123456789' },
  { id: 'u3', name: 'Carla Diaz', email: 'carla@example.test', role: 'teacher', status: 'active' },
];
const ctx = () => ({
  deleteUser: vi.fn(), restoreUser: vi.fn(), fetchUsers: vi.fn(), filteredUsers: USERS, openCreateUser: vi.fn(), openEditUser: vi.fn(),
  resendInvitation: vi.fn(), roleFilter: '', setRoleFilter: vi.fn(), setStatusFilter: vi.fn(), setShowArchived: vi.fn(), setUserSearch: vi.fn(),
  showArchived: false, statusFilter: '', userSearch: '', users: USERS, usersLoading: false, usersError: null,
});
const show = (narrow) => {
  h.narrow = narrow; h.ctx = ctx();
  Element.prototype.scrollIntoView = vi.fn();
  render(<ClarityAdminUsersTab />);
};
// The row's own name button (the profile's Edit/Archive buttons also carry the name).
const pickBtn = (name) => [...document.querySelectorAll('.x-usr-table .x-usr-pick')].find(b => b.querySelector('.x-usr-name').textContent === name);
const rowOf = (name) => pickBtn(name).closest('tr');
afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; });

describe('U-A-2 Users: the profile under the tapped row on one-column layouts', () => {
  it('nothing picked: no profile region and no "Select a user" card at the bottom', () => {
    show(true);
    expect(screen.queryByRole('region', { name: 'Selected user' })).toBeNull();
    expect(screen.queryByText('Select a user to see their profile.')).toBeNull();
  });

  it('tapping a user opens the profile in the very next row, full width, same content as the side card', () => {
    show(true);
    fireEvent.click(pickBtn('Ana Santos'));
    const next = rowOf('Ana Santos').nextElementSibling;
    expect(next.className).toBe('x-usr-inline');
    const cell = next.querySelector('td');
    expect(cell.colSpan).toBe(4);
    const region = within(cell).getByRole('region', { name: 'Selected user' });
    expect(within(region).getByRole('heading', { level: 2 }).textContent).toBe('Ana Santos');
    expect(within(region).getByText('Department').nextSibling.textContent).toBe('Science');
    expect(within(region).getByRole('button', { name: 'Edit Ana Santos' })).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'Archive Ana Santos' })).toBeTruthy();
    // Only one profile on the page, and the next user's row follows the profile.
    expect(screen.getAllByRole('region', { name: 'Selected user' })).toHaveLength(1);
    expect(next.nextElementSibling).toBe(rowOf('Ben Cruz'));
  });

  it('scrolls only as far as needed and puts focus on the name', () => {
    show(true);
    fireEvent.click(pickBtn('Ben Cruz'));
    const region = screen.getByRole('region', { name: 'Selected user' });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(Element.prototype.scrollIntoView.mock.contexts[0]).toBe(region);
    expect(document.activeElement).toBe(within(region).getByRole('heading', { level: 2, name: 'Ben Cruz' }));
  });

  it('tapping another user moves the profile under that row', () => {
    show(true);
    fireEvent.click(pickBtn('Ana Santos'));
    fireEvent.click(pickBtn('Carla Diaz'));
    expect(rowOf('Ana Santos').nextElementSibling).toBe(rowOf('Ben Cruz'));
    expect(rowOf('Carla Diaz').nextElementSibling.className).toBe('x-usr-inline');
    expect(screen.getAllByRole('region', { name: 'Selected user' })).toHaveLength(1);
  });

  it('Close shuts the profile and hands focus back to the user\'s row', () => {
    show(true);
    fireEvent.click(pickBtn('Ben Cruz'));
    fireEvent.click(screen.getByRole('button', { name: 'Close the profile of Ben Cruz' }));
    expect(screen.queryByRole('region', { name: 'Selected user' })).toBeNull();
    expect(rowOf('Ben Cruz').nextElementSibling).toBe(rowOf('Carla Diaz'));
    expect(document.activeElement).toBe(pickBtn('Ben Cruz'));
  });

  it('from 1100px: the side card as before, no inline row, no Close, nothing scrolls', () => {
    show(false);
    expect(screen.getByRole('region', { name: 'Selected user' }).textContent).toBe('Select a user to see their profile.');
    fireEvent.click(pickBtn('Ana Santos'));
    expect(document.querySelector('.x-usr-inline')).toBeNull();
    expect(screen.queryByRole('button', { name: /Close the profile/ })).toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Selected user' }).closest('.x-usr-layout')).toBeTruthy();
  });

  it('styles: Users-only rules for the inline row, a full-width 44px-tall Close', () => {
    const css = readFileSync(join(['src', 'frontend/src'].find(p => existsSync(join(p, 'styles', 'clarity-components.css'))), 'styles', 'clarity-components.css'), 'utf8').replace(/\r\n/g, '\n');
    const P = ['html', ['theme', 'clarity'].join('-')].join('.');
    expect(css).toContain(`${P} .x-usr-table tr.x-usr-inline > td { padding: 0 12px 12px; }`);
    expect(css).toContain(`${P} .x-usr-table tr.x-usr-inline:hover > td { background: transparent; }`);
    expect(css).toContain(`${P} .x-usr-inline .x-usr-detail { margin: 0; }`);
    expect(css).toContain(`${P} .x-usr-close { width: 100%; margin-top: 8px; }`);
    // The Role and Status pills keep whole words: a Users-only rule, after the Users table width, outside any media block.
    const pills = `${P} .x-table.x-usr-table .x-badge { overflow-wrap: normal; }`;
    expect(css.split(pills)).toHaveLength(2);
    expect(css.indexOf(pills)).toBeGreaterThan(css.indexOf(`${P} .x-table.x-usr-table { min-width: 600px; }`));
    expect(css).toContain(`\n${pills}\n`);
  });
});
