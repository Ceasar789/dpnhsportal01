// PR-2: the "Authorized log in" page (/principal-login/). Registered only when
// VITE_PRINCIPAL_ENABLED is '1'. Not linked anywhere, noindex, light only (public page).
// Visible text never names the role.
//
// Flow: username -> <username>@staff domain -> Supabase password sign-in (with the
// security-check token when a site key is set) -> eduscribe_has_principal_role().
// Wrong username, wrong password and "not allowed here" all show ONE message, and a
// signed-in account without the role is signed out again. The second step (TOTP,
// aal2) is PR-2b; until then a correct password stops at the second-step notice and
// the /principal/* guard still refuses (it needs aal2).
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../config/supabase';
import TurnstileWidget from '../../components/ui/form/TurnstileWidget';
import { CAPTCHA_MESSAGES, turnstileSiteKey } from '../../lib/turnstile';
import { friendlyError, MESSAGES } from '../../lib/friendlyError';
import { AUTHORIZED_LOGIN_MESSAGES as M, usernameToEmail } from '../../lib/principalFlag';
import './principal.css';

const ROBOTS = 'noindex, nofollow';

// Only these errors may say something other than the one generic message; none of
// them tells whether the username exists.
const signInMessage = (error) => {
  const code = error?.code || '';
  if (code === 'captcha_failed') return MESSAGES.captcha;
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || error?.status === 429) {
    return MESSAGES.rateLimit;
  }
  const friendly = friendlyError(error, { fallback: M.wrong });
  return friendly === MESSAGES.offline || friendly === MESSAGES.network || friendly === MESSAGES.timeout
    ? friendly
    : M.wrong;
};

export default function AuthorizedLogin() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secondStep, setSecondStep] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const errorRef = useRef(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Authorized log in';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = ROBOTS;
    document.head.appendChild(meta);
    return () => { document.title = previousTitle; meta.remove(); };
  }, []);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  const fail = async (message, { signOut = false } = {}) => {
    if (signOut) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    setCaptchaReset(n => n + 1);
    setPassword('');
    setError(message);
    setBusy(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) { setError(M.missing); return; }
    if (turnstileSiteKey() && !captchaToken) { setError(CAPTCHA_MESSAGES.needed); return; }
    const email = usernameToEmail(username);
    setBusy(true);
    setError('');
    // An invalid username still costs a round trip's worth of "no": same message.
    if (!email) { await fail(M.wrong); return; }

    let signedIn;
    try {
      signedIn = await supabase.auth.signInWithPassword({
        email, password, ...(captchaToken ? { options: { captchaToken } } : {}),
      });
    } catch (err) {
      await fail(signInMessage(err));
      return;
    }
    if (signedIn?.error || !signedIn?.data?.user) { await fail(signInMessage(signedIn?.error)); return; }

    const { data: allowed, error: roleError } = await supabase.rpc('eduscribe_has_principal_role');
    if (roleError || allowed !== true) { await fail(M.wrong, { signOut: true }); return; }

    setPassword('');
    setBusy(false);
    setSecondStep(true);
  };

  const signOutAgain = async () => {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    setSecondStep(false);
    setCaptchaReset(n => n + 1);
  };

  return (
    <main className="al-page">
      <div className="al-card">
        <img className="al-logo" src="/EduScribeLogoIcon.png" alt="EduScribe" width="72" height="72" />
        <h1 className="al-title">Authorized log in</h1>
        <p className="al-sub">EduScribe School Portal</p>

        {secondStep ? (
          <div className="al-step" role="status">
            <p className="al-step-title">Two-step verification</p>
            <p className="al-step-text">Your password is correct. Two-step verification is needed to continue, and it is not available yet.</p>
            <button type="button" className="al-btn al-btn-quiet" onClick={signOutAgain}>Sign out</button>
          </div>
        ) : (
          <form className="al-form" onSubmit={submit} noValidate>
            {error && (
              <p className="al-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>
            )}
            <label className="al-label" htmlFor="al-username">Username</label>
            <input id="al-username" className="al-input" name="username" autoComplete="username"
              autoCapitalize="none" spellCheck={false} value={username}
              onChange={e => setUsername(e.target.value)} />

            <label className="al-label" htmlFor="al-password">Password</label>
            <div className="al-pass">
              <input id="al-password" className="al-input" name="password" autoComplete="current-password"
                type={showPassword ? 'text' : 'password'} value={password}
                onChange={e => setPassword(e.target.value)} />
              <button type="button" className="al-show" aria-pressed={showPassword}
                aria-controls="al-password" onClick={() => setShowPassword(s => !s)}>
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            <TurnstileWidget onToken={setCaptchaToken} resetSignal={captchaReset} action="sign-in" />

            <button type="submit" className="al-btn" disabled={busy} aria-busy={busy}>
              {busy ? 'Logging in…' : 'Log in'}
            </button>
          </form>
        )}

        <p className="al-foot">Authorized personnel only. Sign-ins are recorded.</p>
      </div>
    </main>
  );
}
