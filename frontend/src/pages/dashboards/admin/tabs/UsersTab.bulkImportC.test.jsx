// @vitest-environment jsdom
// Feature C: the "Import users" button in both shells. Flag off: both Users
// tabs render exactly what they render without the feature.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ ctx: {} }));
vi.mock('../AdminContext', () => ({ useAdminContext: () => h.ctx }));
vi.mock('../../../../lib/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('../../../../hooks/useSignedPhotoUrl', () => ({ useSignedPhotoUrl: () => null }));

import UsersTab from './UsersTab';
import ClarityAdminUsersTab from '../../../../components/clarity/admin/ClarityAdminUsersTab';

const USERS = [{ id: 'u1', name: 'Ana Santos', email: 'ana@school.test', role: 'teacher', status: 'active' }];
const baseCtx = () => ({
  closeModal: vi.fn(), deleteUser: vi.fn(), restoreUser: vi.fn(), editUser: null, fetchUsers: vi.fn(), filteredUsers: USERS, modal: null,
  openCreateUser: vi.fn(), openEditUser: vi.fn(), resendInvitation: vi.fn(), roleFilter: '', saveUser: vi.fn(), setRoleFilter: vi.fn(),
  setStatusFilter: vi.fn(), setShowArchived: vi.fn(), setUserSearch: vi.fn(), showArchived: false, statusFilter: '', userSearch: '',
  users: USERS, usersLoading: false, usersError: null, onlineUsers: new Set(), logActivity: vi.fn(),
});
const norm = html => html.replace(/:r[0-9a-z]+:/g, ':id:');
let fetchMock;

beforeEach(() => { h.ctx = baseCtx(); fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe.each([['classic', UsersTab, 'btn'], ['Clarity', ClarityAdminUsersTab, 'x-btn']])('%s Users tab', (_shell, Tab, cls) => {
  it.each([[undefined], ['0'], ['true'], ['']])('flag %j: no button, no request', value => {
    if (value !== undefined) vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', value);
    render(<Tab />);
    expect(screen.queryByRole('button', { name: 'Import users' })).toBeNull();
    expect(document.querySelector('.bui-open')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('flag on renders exactly the flag-off page plus one button next to Create user', () => {
    vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', '0');
    const off = norm(render(<Tab />).container.innerHTML);
    cleanup();
    vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', '1');
    const { container } = render(<Tab />);
    const button = screen.getByRole('button', { name: 'Import users' });
    expect(button.className).toBe(`${cls} bui-open`);
    expect(button.previousElementSibling.textContent).toMatch(/Create user/i);
    button.remove();
    expect(norm(container.innerHTML)).toBe(off);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('flag on: the button opens the shared import dialog', () => {
    vi.stubEnv('VITE_BULK_USER_IMPORT_ENABLED', '1');
    render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: 'Import users' }));
    expect(screen.getByRole('dialog', { name: 'Import users' })).toBeTruthy();
    expect(screen.getByLabelText('CSV file')).toBeTruthy();
  });
});
