import { describe, expect, it, vi } from 'vitest';
vi.mock('./backendApi', () => ({ API_BASE: '' }));
import { requestPasswordReset } from './passwordReset';

describe('password reset backend request', () => {
  it('posts the email and optional CAPTCHA token to the backend', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));

    await requestPasswordReset(' teacher@example.test ', {
      captchaToken: 'turnstile-token',
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledWith('/api/auth/password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'teacher@example.test', captchaToken: 'turnstile-token' }),
    });
  });

  it('exposes only the backend error code to the form, not raw server text', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({
        code: 'account_not_found',
        error: 'No account found with that email address.',
      }),
    }));

    await expect(requestPasswordReset('missing@example.test', { fetchImpl }))
      .rejects.toMatchObject({ status: 404, code: 'account_not_found', message: 'password reset request failed' });
  });
});
