import { createClient } from '@supabase/supabase-js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { adminClient } from '../middleware/requireAuth.js';
import { verifyTurnstile } from '../lib/turnstile.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;
const REQUEST_FAILED = 'Unable to send a password reset email. Please try again later.';
const rateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { code: 'rate_limited', error: 'Too many reset requests. Try again later.' },
});

export async function findPasswordResetAccount(email, client = adminClient()) {
  const { data: profile, error: profileError } = await client.from('profiles')
    .select('id, email').eq('email', email).maybeSingle();
  if (profileError) throw profileError;
  if (!profile?.id || profile.email?.trim().toLowerCase() !== email) return null;

  const { data, error } = await client.auth.admin.getUserById(profile.id);
  if (error?.code === 'user_not_found') return null;
  if (error) throw error;
  const user = data?.user;
  if (!user?.id || user.email?.trim().toLowerCase() !== email) return null;
  return { id: user.id, email };
}

async function sendResetEmail(email, redirectTo, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)
    throw new Error('Password reset provider is unavailable.');
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

const errorCode = error => typeof error?.code === 'string' &&
  /^[a-z0-9_]{1,48}$/i.test(error.code) ? error.code : 'unknown';

export async function passwordResetPostHandler(req, res, {
  env = process.env,
  lookupAccount = email => findPasswordResetAccount(email),
  sendReset = (email, redirectTo) => sendResetEmail(email, redirectTo, env),
  verifyCaptcha = token => verifyTurnstile(token, { secret: env.TURNSTILE_SECRET_KEY }),
  logger = console,
} = {}) {
  res.set('Cache-Control', 'no-store');
  const rawEmail = req.body?.email;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email))
    return res.status(400).json({ code: 'invalid_email', error: 'Enter a valid email address.' });

  let origin;
  try {
    const rawOrigin = req.get('origin');
    const parsed = new URL(rawOrigin);
    const allowList = (env.CORS_ORIGINS || 'http://localhost:5173')
      .split(',').map(value => value.trim()).filter(Boolean);
    const allowed = allowList.includes(parsed.origin) ||
      (env.NODE_ENV !== 'production' && PRIVATE_HOST.test(parsed.hostname));
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== rawOrigin ||
        parsed.username || parsed.password || !allowed) throw new Error('invalid origin');
    origin = parsed.origin;
  } catch {
    return res.status(400).json({ code: 'invalid_request', error: 'The reset link destination is invalid.' });
  }

  let captchaValid;
  try {
    captchaValid = await verifyCaptcha(req.body?.captchaToken);
  } catch {
    captchaValid = false;
  }
  if (!captchaValid)
    return res.status(400).json({ code: 'captcha_failed', error: 'Complete the security check and try again.' });

  try {
    const account = await lookupAccount(email);
    if (!account)
      return res.status(404).json({
        code: 'account_not_found',
        error: 'No account found with that email address.',
      });

    await sendReset(account.email, `${origin}/reset-password`);
    return res.json({ ok: true });
  } catch (error) {
    logger.warn('[password-reset] request failed', { code: errorCode(error) });
    return res.status(503).json({ code: 'password_reset_unavailable', error: REQUEST_FAILED });
  }
}

export function createPasswordResetRouter({ env = process.env } = {}) {
  const router = Router();
  router.post('/', rateLimiter, (req, res) => passwordResetPostHandler(req, res, { env }));
  return router;
}
