// PR-2b: two-step sign-in (TOTP) for the Authorized log in page.
// Order (see the PR-2b analysis): 0 verified devices -> set up device 1 (aal1, then
// verify -> aal2) -> set up device 2 -> enter. 1 verified -> code, then device 2.
// 2+ verified -> code only. "Two devices" is a page-level gate (decision 1 = UI only);
// the database still requires aal2 through eduscribe_is_principal().
// There is no remove-device path in the app: devices are removed only by the project
// owner in the Supabase dashboard.
import { friendlyError, MESSAGES } from './friendlyError';

export const REQUIRED_DEVICES = 2;

export const MFA_MESSAGES = {
  codeFormat: 'Enter the 6-digit code from your authenticator app.',
  codeWrong: "That code didn't work. Try the newest code from the same device.",
  setupFailed: "Two-step verification couldn't start. Sign out and try again.",
};

// Verified and leftover (unverified) TOTP factors. `all` carries both statuses.
export async function readFactors(client) {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) throw error;
  const totp = (data?.all || []).filter(f => f.factor_type === 'totp');
  return {
    verified: totp.filter(f => f.status === 'verified'),
    unverified: totp.filter(f => f.status === 'unverified'),
  };
}

// 'enroll' = set up a new device now (no code yet); 'verify' = ask for a code first.
export const firstStep = verifiedCount => (verifiedCount === 0 ? 'enroll' : 'verify');
export const needsAnotherDevice = verifiedCount => verifiedCount < REQUIRED_DEVICES;

// Removes half-finished setups (an abandoned QR), then starts a new one.
export async function startEnrollment(client, deviceNumber) {
  const { unverified } = await readFactors(client);
  for (const f of unverified) {
    await client.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
  }
  const { data, error } = await client.auth.mfa.enroll({
    factorType: 'totp', friendlyName: `Device ${deviceNumber}`,
  });
  if (error || !data?.id || !data?.totp?.qr_code) throw error || new Error('enroll');
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret || '' };
}

export const isSixDigits = code => /^\d{6}$/.test(code);

// Only rate limit and connection problems get their own message; everything else is
// "that code didn't work" (no server text reaches the screen).
export function codeMessage(error) {
  if (error?.status === 429 || /rate_limit/.test(error?.code || '')) return MESSAGES.rateLimit;
  const friendly = friendlyError(error, { fallback: MFA_MESSAGES.codeWrong });
  return [MESSAGES.offline, MESSAGES.network, MESSAGES.timeout].includes(friendly)
    ? friendly
    : MFA_MESSAGES.codeWrong;
}

// "ABCD EFGH ..." is easier to type into an app than one long string.
export const groupKey = secret => (secret.match(/.{1,4}/g) || []).join(' ');
