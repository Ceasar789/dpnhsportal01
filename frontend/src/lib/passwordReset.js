import { API_BASE } from './backendApi';

export async function requestPasswordReset(email, { captchaToken, fetchImpl = fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/api/auth/password-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: typeof email === 'string' ? email.trim() : '',
        ...(captchaToken ? { captchaToken } : {}),
      }),
    });
  } catch (cause) {
    throw Object.assign(new Error('password reset request failed'), { code: 'network_error', cause });
  }

  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error('password reset request failed'), {
      status: response.status,
      ...(typeof result?.code === 'string' ? { code: result.code } : {}),
    });
  }
  if (result?.ok !== true) throw new Error('password reset request failed');
  return result;
}
