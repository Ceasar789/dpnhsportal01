// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  sendPasswordReset: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  from: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ sendPasswordReset: h.sendPasswordReset }),
}));
vi.mock('../../config/supabase', () => ({
  supabase: {
    auth: {
      getSession: h.getSession,
      getUser: h.getUser,
      onAuthStateChange: h.onAuthStateChange,
      updateUser: h.updateUser,
    },
    from: h.from,
  },
}));
vi.mock('../../components/FlippingLogo', () => ({ default: () => <div aria-hidden="true" /> }));
vi.mock('../../components/ui/form/TurnstileWidget', () => ({ default: () => null }));

const ForgotPassword = (await import('./ForgotPassword')).default;
const ResetPassword = (await import('./ResetPassword')).default;
const recoveryEntry = state => ({
  pathname: '/reset-password',
  ...(state ? { state } : {}),
});

beforeEach(() => {
  h.sendPasswordReset.mockReset();
  h.getSession.mockReset().mockResolvedValue({
    data: { session: { access_token: 'session-token', user: { id: 'auth-user-id' } } },
  });
  h.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'auth-user-id' } }, error: null });
  h.onAuthStateChange.mockReset().mockReturnValue({
    data: { subscription: { unsubscribe: vi.fn() } },
  });
  h.from.mockReset().mockReturnValue({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { id: 'auth-user-id' }, error: null }) }),
    }),
  });
  h.updateUser.mockReset().mockResolvedValue({ data: { user: { id: 'auth-user-id' } }, error: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('password recovery validation', () => {
  it('shows the specific backend response when the email has no account', async () => {
    h.sendPasswordReset.mockRejectedValue({
      status: 404,
      code: 'account_not_found',
      message: 'password reset request failed',
    });
    render(<MemoryRouter><ForgotPassword /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('EMAIL ADDRESS'), {
      target: { value: 'missing@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('No account found with that email address.');
  });

  it('does not accept an ordinary signed-in session as a recovery session', async () => {
    render(<MemoryRouter initialEntries={[recoveryEntry(null)]}><ResetPassword /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Link Expired or Invalid' }))
      .toBeTruthy();
    expect(screen.queryByLabelText('NEW PASSWORD')).toBeNull();
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it('rejects a recovery session when its profile no longer exists', async () => {
    h.from.mockReturnValue({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
    });
    render(<MemoryRouter initialEntries={[recoveryEntry({ passwordRecovery: true })]}>
      <ResetPassword />
    </MemoryRouter>);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Link Expired or Invalid' }))
      .toBeTruthy());
    expect(screen.queryByLabelText('NEW PASSWORD')).toBeNull();
    expect(h.updateUser).not.toHaveBeenCalled();
  });
});
