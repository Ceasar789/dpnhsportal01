// PR-2b: two-step helpers and the two-device page gate.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));
const { codeMessage, firstStep, groupKey, isSixDigits, MFA_MESSAGES, needsAnotherDevice, readFactors, startEnrollment } =
  await import('./principalMfa');
const { hasTwoDevices } = await import('./principalAccess');
const { MESSAGES } = await import('./friendlyError');

const f = (id, status, factor_type = 'totp') => ({ id, status, factor_type, friendly_name: id });
const client = (all, extra = {}) => ({
  auth: { mfa: { listFactors: async () => ({ data: { all }, error: null }), ...extra } },
});

describe('principalMfa', () => {
  it('splits verified and leftover TOTP factors, ignoring other types', async () => {
    const r = await readFactors(client([f('a', 'verified'), f('b', 'unverified'), f('p', 'verified', 'phone')]));
    expect(r.verified.map(x => x.id)).toEqual(['a']);
    expect(r.unverified.map(x => x.id)).toEqual(['b']);
  });

  it('order: no device -> set up first; otherwise code first; two devices needed', () => {
    expect(firstStep(0)).toBe('enroll');
    expect(firstStep(1)).toBe('verify');
    expect(firstStep(2)).toBe('verify');
    expect([0, 1, 2, 3].map(needsAnotherDevice)).toEqual([true, true, false, false]);
  });

  it('startEnrollment removes leftovers first, then enrolls a named TOTP device', async () => {
    const calls = [];
    const c = client([f('old', 'unverified'), f('ok', 'verified')], {
      unenroll: async ({ factorId }) => { calls.push(['unenroll', factorId]); return {}; },
      enroll: async (p) => { calls.push(['enroll', p]); return { data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;x', secret: 'ABCDEFGH' } }, error: null }; },
    });
    expect(await startEnrollment(c, 2)).toEqual({ factorId: 'new', qr: 'data:image/svg+xml;x', secret: 'ABCDEFGH' });
    expect(calls).toEqual([['unenroll', 'old'], ['enroll', { factorType: 'totp', friendlyName: 'Device 2' }]]);
  });

  it('startEnrollment throws when the server refuses', async () => {
    const c = client([], { enroll: async () => ({ data: null, error: { status: 403 } }) });
    await expect(startEnrollment(c, 1)).rejects.toBeTruthy();
  });

  it('code checks and messages never show server text', () => {
    expect(isSixDigits('123456')).toBe(true);
    expect(['12345', '1234567', '12a456', ''].some(isSixDigits)).toBe(false);
    expect(codeMessage({ code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' })).toBe(MFA_MESSAGES.codeWrong);
    expect(codeMessage({ status: 429 })).toBe(MESSAGES.rateLimit);
    expect(codeMessage({ code: 'over_request_rate_limit' })).toBe(MESSAGES.rateLimit);
    expect(groupKey('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
  });
});

describe('hasTwoDevices (page gate for /principal/*)', () => {
  it('true only with two or more verified TOTP devices', async () => {
    expect(await hasTwoDevices(client([f('a', 'verified'), f('b', 'verified')]))).toBe(true);
    expect(await hasTwoDevices(client([f('a', 'verified'), f('b', 'unverified')]))).toBe(false);
    expect(await hasTwoDevices(client([]))).toBe(false);
  });
  it('any error = false', async () => {
    expect(await hasTwoDevices({ auth: { mfa: { listFactors: async () => ({ data: null, error: { status: 500 } }) } } })).toBe(false);
    expect(await hasTwoDevices({ auth: {} })).toBe(false);
  });
});
