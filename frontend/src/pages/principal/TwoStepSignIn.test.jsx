// @vitest-environment jsdom
// PR-2b: the second step: device 1 -> device 2 -> in; code-only once two devices exist.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../config/supabase', () => ({ supabase: {} }));
const { default: TwoStepSignIn } = await import('./TwoStepSignIn');
const { MFA_MESSAGES } = await import('../../lib/principalMfa');
const { MESSAGES } = await import('../../lib/friendlyError');

// A fake Auth MFA API: enroll adds an unverified factor, a code of 123456 verifies it.
function fakeClient(initial = [], { verifyError = null } = {}) {
  const factors = initial.map((id, i) => ({ id, status: 'verified', factor_type: 'totp', friendly_name: `Device ${i + 1}` }));
  let n = 0;
  const mfa = {
    listFactors: vi.fn(async () => ({ data: { all: factors.map(x => ({ ...x })) }, error: null })),
    unenroll: vi.fn(async ({ factorId }) => { factors.splice(factors.findIndex(x => x.id === factorId), 1); return {}; }),
    enroll: vi.fn(async ({ friendlyName }) => {
      const id = `new${++n}`;
      factors.push({ id, status: 'unverified', factor_type: 'totp', friendly_name: friendlyName });
      return { data: { id, totp: { qr_code: `data:image/svg+xml;utf-8,<svg id="${id}"/>`, secret: 'JBSWY3DPEHPK3PXP' } }, error: null };
    }),
    challengeAndVerify: vi.fn(async ({ factorId, code }) => {
      if (verifyError) return { data: null, error: verifyError };
      if (code !== '123456') return { data: null, error: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } };
      factors.find(x => x.id === factorId).status = 'verified';
      return { data: {}, error: null };
    }),
  };
  return { auth: { mfa } };
}

const enterCode = (code) => {
  fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
};

afterEach(cleanup);

describe('TwoStepSignIn', () => {
  it('first time: device 1, then device 2, then opens the dashboard', async () => {
    const c = fakeClient();
    const go = vi.fn();
    render(<TwoStepSignIn client={c} go={go} onSignOut={() => {}} />);

    expect(await screen.findByText('Device 1 of 2')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'QR code for setting up device 1' }).getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeTruthy();
    expect(c.auth.mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'Device 1' });

    enterCode('12 3');
    expect((await screen.findByRole('alert')).textContent).toBe(MFA_MESSAGES.codeFormat);
    expect(c.auth.mfa.challengeAndVerify).not.toHaveBeenCalled();

    enterCode('123456');
    expect(await screen.findByText('Device 2 of 2')).toBeTruthy();
    expect(c.auth.mfa.challengeAndVerify).toHaveBeenLastCalledWith({ factorId: 'new1', code: '123456' });
    expect(go).not.toHaveBeenCalled();

    enterCode('123456');
    await waitFor(() => expect(go).toHaveBeenCalledWith('/principal'));
    expect(c.auth.mfa.challengeAndVerify).toHaveBeenLastCalledWith({ factorId: 'new2', code: '123456' });
    expect(document.body.textContent).not.toMatch(/principal/i);
  });

  it('one device: asks for a code BEFORE setting up device 2 (no enrolment at aal1)', async () => {
    const c = fakeClient(['d1']);
    const go = vi.fn();
    render(<TwoStepSignIn client={c} go={go} onSignOut={() => {}} />);
    await screen.findByLabelText('6-digit code');
    expect(c.auth.mfa.enroll).not.toHaveBeenCalled();
    enterCode('123456');
    expect(await screen.findByText('Device 2 of 2')).toBeTruthy();
    expect(c.auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'd1', code: '123456' });
    expect(go).not.toHaveBeenCalled();
  });

  it('two devices: code only, from the chosen device; never enrolls', async () => {
    const c = fakeClient(['d1', 'd2']);
    const go = vi.fn();
    render(<TwoStepSignIn client={c} go={go} onSignOut={() => {}} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Device 2' }));
    enterCode('123456');
    await waitFor(() => expect(go).toHaveBeenCalledWith('/principal'));
    expect(c.auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'd2', code: '123456' });
    expect(c.auth.mfa.enroll).not.toHaveBeenCalled();
    expect(c.auth.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('wrong code: friendly message, no server text, stays out', async () => {
    const c = fakeClient(['d1', 'd2']);
    const go = vi.fn();
    render(<TwoStepSignIn client={c} go={go} onSignOut={() => {}} />);
    await screen.findByLabelText('6-digit code');
    enterCode('000000');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(MFA_MESSAGES.codeWrong);
    expect(document.body.textContent).not.toMatch(/TOTP|Invalid/);
    expect(go).not.toHaveBeenCalled();
  });

  it('too many tries: the rate-limit message', async () => {
    const c = fakeClient(['d1', 'd2'], { verifyError: { status: 429, code: 'over_request_rate_limit' } });
    render(<TwoStepSignIn client={c} go={vi.fn()} onSignOut={() => {}} />);
    await screen.findByLabelText('6-digit code');
    enterCode('123456');
    expect((await screen.findByRole('alert')).textContent).toBe(MESSAGES.rateLimit);
  });

  it('cannot start: one friendly message and Sign out still works', async () => {
    const onSignOut = vi.fn();
    const c = { auth: { mfa: { listFactors: async () => ({ data: null, error: { status: 500, message: 'boom' } }) } } };
    render(<TwoStepSignIn client={c} go={vi.fn()} onSignOut={onSignOut} />);
    expect((await screen.findByRole('alert')).textContent).toBe(MFA_MESSAGES.setupFailed);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalled();
  });

  it('the code field suits phones and one-time-code autofill', async () => {
    render(<TwoStepSignIn client={fakeClient(['d1', 'd2'])} go={vi.fn()} onSignOut={() => {}} />);
    const input = await screen.findByLabelText('6-digit code');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.queryByRole('button', { name: /skip|remove/i })).toBeNull();
  });
});
