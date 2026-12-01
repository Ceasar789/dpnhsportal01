// @vitest-environment jsdom
// PR-2: Authorized log in page: one generic message, no role leak, noindex, no "Principal".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(), rpc: vi.fn() }));
vi.mock('../../config/supabase', () => ({
  supabase: {
    auth: { signInWithPassword: (...a) => h.signIn(...a), signOut: (...a) => h.signOut(...a) },
    rpc: (...a) => h.rpc(...a),
  },
}));
const { default: AuthorizedLogin } = await import('./AuthorizedLogin');

const fill = (user, pass) => {
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: user } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: pass } });
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
};
const WRONG = 'Username or password is incorrect.';

beforeEach(() => {
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: 'u' } }, error: null });
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.rpc.mockReset().mockResolvedValue({ data: true, error: null });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('Authorized log in', () => {
  it('shows the approved text and never the word Principal', () => {
    render(<AuthorizedLogin />);
    expect(screen.getByRole('heading', { name: 'Authorized log in' })).toBeTruthy();
    expect(screen.getByText('EduScribe School Portal')).toBeTruthy();
    expect(screen.getByText('Authorized personnel only. Sign-ins are recorded.')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'EduScribe' }).getAttribute('width')).toBe('72');
    expect(document.body.textContent).not.toMatch(/principal/i);
    expect(document.title).toBe('Authorized log in');
    expect(document.title).not.toMatch(/principal/i);
  });

  it('adds noindex, nofollow while shown and removes it after', () => {
    const { unmount } = render(<AuthorizedLogin />);
    expect(document.head.querySelector('meta[name="robots"]').content).toBe('noindex, nofollow');
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('Show/Hide toggles the password field', () => {
    render(<AuthorizedLogin />);
    const show = screen.getByRole('button', { name: 'Show' });
    fireEvent.click(show);
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('sends <username>@staff domain to Supabase', async () => {
    render(<AuthorizedLogin />);
    fill(' Head.Teacher ', 'pw');
    await waitFor(() => expect(h.signIn).toHaveBeenCalledWith({
      email: 'head.teacher@staff.eduscribeportaldpnhs.org', password: 'pw' }));
  });

  it('wrong password and an invalid username give the same message', async () => {
    h.signIn.mockResolvedValue({ data: {}, error: Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials', status: 400 }) });
    render(<AuthorizedLogin />);
    fill('someone', 'bad');
    expect((await screen.findByRole('alert')).textContent).toBe(WRONG);
    cleanup();
    render(<AuthorizedLogin />);
    fill('not a username!', 'bad');
    expect((await screen.findByRole('alert')).textContent).toBe(WRONG);
    expect(h.signIn).toHaveBeenCalledTimes(1); // the invalid username never reaches Supabase
  });

  it('a correct password without the role: signed out again, same message', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null });
    render(<AuthorizedLogin />);
    fill('teacher1', 'right');
    expect((await screen.findByRole('alert')).textContent).toBe(WRONG);
    expect(h.rpc).toHaveBeenCalledWith('eduscribe_has_principal_role');
    expect(h.signOut).toHaveBeenCalled();
  });

  it('a role-check error is treated as no', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    render(<AuthorizedLogin />);
    fill('teacher1', 'right');
    expect((await screen.findByRole('alert')).textContent).toBe(WRONG);
    expect(h.signOut).toHaveBeenCalled();
  });

  it('with the role: stops at the second step (no dashboard without aal2)', async () => {
    render(<AuthorizedLogin />);
    fill('head', 'right');
    expect(await screen.findByText('Two-step verification')).toBeTruthy();
    expect(h.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(h.signOut).toHaveBeenCalled());
  });

  it('empty fields: asks for both, calls nothing', () => {
    render(<AuthorizedLogin />);
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByRole('alert').textContent).toBe('Enter your username and password.');
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('with a site key, the security check is required first', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
    render(<AuthorizedLogin />);
    fill('head', 'pw');
    expect(screen.getAllByRole('alert').some(a => a.textContent === 'Complete the security check first.')).toBe(true);
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('rate limit says so (no account detail)', async () => {
    h.signIn.mockResolvedValue({ data: {}, error: Object.assign(new Error('Too many'), { code: 'over_request_rate_limit', status: 429 }) });
    render(<AuthorizedLogin />);
    fill('head', 'pw');
    expect((await screen.findByRole('alert')).textContent).toBe('Too many attempts. Please wait a moment and try again.');
  });
});
