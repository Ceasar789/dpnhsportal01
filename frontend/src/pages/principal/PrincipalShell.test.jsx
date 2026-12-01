// @vitest-environment jsdom
// PR-2: shell nav, empty pages (no numbers, no fake data), dark toggle, sign out.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock('../../config/supabase', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { email: 'head@staff.example.test', user_metadata: {} } } }),
      signOut: (...a) => h.signOut(...a),
    },
  },
}));
const { default: PrincipalShell } = await import('./PrincipalShell');

const shell = (path = '/principal') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/principal/*" element={<PrincipalShell />} />
      <Route path="/principal-login" element={<p>login page</p>} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { h.signOut.mockReset().mockResolvedValue({ error: null }); window.localStorage.clear(); });
afterEach(cleanup);

describe('restricted-area shell', () => {
  it('sidebar has Overview, Analytics, REVIEW: Reviews, Approvals', () => {
    shell();
    const side = screen.getByRole('complementary', { name: 'Main navigation' });
    expect(side.textContent).toMatch(/Overview.*Analytics.*REVIEW.*Reviews.*Approvals/);
  });
  it.each([
    ['/principal', 'Overview'], ['/principal/analytics', 'Analytics'],
    ['/principal/reviews', 'Reviews'], ['/principal/approvals', 'Approvals'], ['/principal/settings', 'Settings'],
  ])('%s is an empty page titled %s with no numbers', (path, title) => {
    shell(path);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText('Nothing here yet')).toBeTruthy();
    expect(screen.getByRole('main').textContent).not.toMatch(/\d/);
  });
  it('unknown sub-path goes to Overview', () => {
    shell('/principal/nope');
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
  });
  it('dark-mode button toggles and is remembered', () => {
    const { container } = shell();
    fireEvent.click(screen.getByRole('button', { name: 'Use dark mode' }));
    expect(container.querySelector('.pr-shell').classList.contains('pr-dark')).toBe(true);
    expect(window.localStorage.getItem('eduscribe.pr.theme')).toBe('dark');
  });
  it('bell opens a calm empty panel and Escape closes it', () => {
    shell();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText('No notifications yet.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('No notifications yet.')).toBeNull();
  });
  it('sign out ends the session and returns to the login page', async () => {
    shell();
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]);
    await waitFor(() => expect(screen.getByText('login page')).toBeTruthy());
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
});
