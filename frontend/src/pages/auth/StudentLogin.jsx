import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../config/supabase';
import { Eye, EyeOff, Mail, Lock, AlertTriangle } from 'lucide-react';
import FlippingLogo from '../../components/FlippingLogo';
import ConsentCheckbox from '../../components/auth/ConsentCheckbox';
import { loginErrorMessage } from '../../lib/loginAttemptLimit';
import TurnstileWidget from '../../components/ui/form/TurnstileWidget';
import { CAPTCHA_MESSAGES, turnstileSiteKey } from '../../lib/turnstile';
import { roleLabel } from '../dashboards/admin/shared/helpers';

const normalizeRole = (role) => {
  if (!role) return 'student';
  const normalized = role.toString().trim().toLowerCase().replace(/ /g, '_');
  if (normalized === 'admin' || normalized === 'main_admin' || normalized === 'main admin') {
    return 'main_admin';
  }
  return normalized;
};

const StudentLogin = () => {
  const navigate = useNavigate();
  const { login, logout, user, userData } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [loginAttempted, setLoginAttempted] = useState(false);

  const timeoutRef = useRef(null);
  // Consent is asked at every sign-in and never stored.
  const [agreed, setAgreed] = useState(false);
  const [consentError, setConsentError] = useState(false);
  // P2: optional security check; absent key = no widget, no token, as before.
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const consentRef = useRef(null);

  useEffect(() => {
    if (!loginAttempted) return;
    if (!user) return;
    if (!userData) return;

    const validateAndRedirect = async () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      const normalizedUserRole = normalizeRole(userData?.role);

      if (normalizedUserRole !== 'student') {
        console.warn(`🚫 Security: Blocked non-student (${userData.role}) from accessing student portal`);
        await logout();
        setErrorMessage({
          title: "Can't sign in here",
          body: `This portal is for students only. Your account is registered as ${roleLabel(userData.role)}.`,
          hint: 'Use the Faculty/Admin login instead.',
        });
        setLoginAttempted(false);
        setIsLoading(false);
        return;
      }

      console.log('✅ Student verified - redirecting to dashboard');
      navigate('/student-dashboard', { replace: true });
    };

    validateAndRedirect();
  }, [user, userData, loginAttempted, navigate, logout]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) { setErrorMessage('Please fill in all fields'); return; }
    // After the existing checks: no consent, no sign-in attempt.
    if (!agreed) { setErrorMessage(''); setConsentError(true); consentRef.current?.focus(); return; }
    if (turnstileSiteKey() && !captchaToken) { setErrorMessage(CAPTCHA_MESSAGES.needed); return; }

    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setIsLoading(true);
    setErrorMessage('');
    setLoginAttempted(true);

    timeoutRef.current = setTimeout(() => {
      setErrorMessage('Login is taking longer than expected. Please try again.');
      setLoginAttempted(false);
      setIsLoading(false);
      timeoutRef.current = null;
    }, 10000);

    try {
      await (captchaToken ? login(email, password, null, { captchaToken }) : login(email, password));
    } catch (error) {
      setCaptchaReset((n) => n + 1);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
      console.error('Login error:', error);
      setErrorMessage(loginErrorMessage(error));
      setLoginAttempted(false);
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center relative" style={{ backgroundImage: 'url(/capstonebackground.jpg)', backgroundSize: 'cover', backgroundPosition: 'center' }}>
      <div className="absolute inset-0 bg-black/60" />
      <div className="relative z-10 w-full max-w-md mx-4">
        <div className="bg-white rounded-lg p-10">
          <div className="flex flex-col items-center mb-8">
            <FlippingLogo size={60} />
            <h2 className="text-2xl font-bold mt-4" style={{ color: '#1a2b4a' }}>Student Login</h2>
            <div className="w-10 h-1 mt-2" style={{ backgroundColor: '#d4a843' }} />
            <p className="text-sm mt-2" style={{ color: '#6B7280' }}>Access your student portal</p>
          </div>

          {errorMessage && (typeof errorMessage === 'string' ? (
            <div role="alert" className="flex items-start gap-2 p-3 rounded-md mb-4" style={{ backgroundColor: '#fee2e2' }}>
              <AlertTriangle size={18} className="shrink-0 mt-0.5" style={{ color: '#b91c1c' }} aria-hidden="true" />
              <p className="text-sm flex-1 whitespace-pre-line" style={{ color: '#b91c1c' }}>{errorMessage}</p>
            </div>
          ) : (
            <div role="alert" className="flex items-start gap-2 p-3 rounded-md mb-4" style={{ backgroundColor: '#fee2e2', border: '1px solid var(--badge-red-border, #fecaca)' }}>
              <AlertTriangle size={18} className="shrink-0 mt-0.5" style={{ color: '#b91c1c' }} aria-hidden="true" />
              <div className="min-w-0 flex-1 break-words">
                <p className="text-sm font-bold break-words" style={{ color: '#b91c1c' }}>{errorMessage.title}</p>
                {errorMessage.body && <p className="text-sm break-words" style={{ color: '#1a2b4a' }}>{errorMessage.body}</p>}
                {errorMessage.hint && <p className="text-xs break-words" style={{ color: '#6B7280' }}>{errorMessage.hint}</p>}
              </div>
            </div>
          ))}

          <form onSubmit={handleLogin} className="flex flex-col gap-5">
            <div>
              <label htmlFor="student-email" className="block text-xs font-semibold tracking-widest mb-2" style={{ color: '#6B7280' }}>EMAIL ADDRESS</label>
              <div className="relative">
                <Mail size={20} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: '#64748b' }} aria-hidden="true" />
                <input id="student-email" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="JuanDelacruz@gmail.com" className="w-full h-12 pl-12 pr-4 rounded-md text-base outline-none focus:ring-2 placeholder:text-[#64748b]" style={{ backgroundColor: '#F8F9FA', border: '1px solid #E5E7EB' }} />
              </div>
            </div>

            <div>
              <label htmlFor="student-password" className="block text-xs font-semibold tracking-widest mb-2" style={{ color: '#6B7280' }}>PASSWORD</label>
              <div className="relative">
                <Lock size={20} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: '#64748b' }} aria-hidden="true" />
                <input id="student-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className="w-full h-12 pl-12 pr-12 rounded-md text-base outline-none focus:ring-2 placeholder:text-[#64748b]" style={{ backgroundColor: '#F8F9FA', border: '1px solid #E5E7EB' }} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-w-11 min-h-11 rounded">
                  {showPassword ? <EyeOff size={20} style={{ color: '#64748b' }} aria-hidden="true" /> : <Eye size={20} style={{ color: '#64748b' }} aria-hidden="true" />}
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button type="button" onClick={() => navigate('/forgot-password')} className="inline-flex items-center min-h-11 text-sm font-semibold px-1 -mr-1 rounded" style={{ color: '#7E5700' }}>Forgot password?</button>
            </div>

            <ConsentCheckbox id="student-consent" inputRef={consentRef} checked={agreed} error={consentError}
              onChange={(e) => { setAgreed(e.target.checked); if (e.target.checked) setConsentError(false); }} />

            <TurnstileWidget onToken={setCaptchaToken} resetSignal={captchaReset} action="sign-in" />

            <button type="submit" disabled={isLoading} aria-busy={isLoading} className="w-full h-12 rounded-md text-white font-semibold text-base hover:opacity-90 transition-opacity disabled:opacity-50" style={{ backgroundColor: '#0062cc' }}>
              {isLoading ? <div className="flex items-center justify-center"><div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true" /><span className="sr-only">Signing in</span></div> : 'Sign In as Student'}
            </button>
          </form>

          <div className="flex justify-center mt-5">
            <button type="button" onClick={() => navigate('/login')} className="inline-flex items-center min-h-11 text-sm px-2 rounded" style={{ color: '#6c757d' }}>← Back to role selection</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudentLogin;
