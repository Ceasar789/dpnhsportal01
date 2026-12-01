// PR-2b: the second step of the Authorized log in page (shown after a correct password
// and the role check). Sets up device 1 and device 2 the first time, then asks for a
// 6-digit code on every sign-in. Visible text never names the role.
// No "remove device" and no "skip" here on purpose (see lib/principalMfa.js).
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../config/supabase';
import SegmentedChoice from '../../components/ui/form/SegmentedChoice';
import {
  codeMessage, firstStep, groupKey, isSixDigits, MFA_MESSAGES, needsAnotherDevice, readFactors, startEnrollment,
} from '../../lib/principalMfa';

const HOME = '/principal';

export default function TwoStepSignIn({ onSignOut, client = supabase, go = url => window.location.assign(url) }) {
  const [phase, setPhase] = useState('loading'); // loading | verify | enroll | error | done
  const [verified, setVerified] = useState([]);
  const [factorId, setFactorId] = useState('');
  const [setup, setSetup] = useState(null); // { factorId, qr, secret, device }
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const messageRef = useRef(null);

  const fail = () => { if (live.current) { setPhase('error'); setBusy(false); } };

  const beginSetup = async (device) => {
    try {
      const s = await startEnrollment(client, device);
      if (!live.current) return;
      setSetup({ ...s, device });
      setCode('');
      setMessage('');
      setPhase('enroll');
    } catch { fail(); }
  };

  // After a successful code: set up the next device, or go in once both exist.
  const afterVerify = async () => {
    try {
      const { verified: now } = await readFactors(client);
      if (!live.current) return;
      setVerified(now);
      if (needsAnotherDevice(now.length)) { await beginSetup(now.length + 1); setBusy(false); return; }
      setPhase('done');
      go(HOME);
    } catch { fail(); }
  };

  useEffect(() => {
    live.current = true;
    (async () => {
      try {
        const { verified: v } = await readFactors(client);
        if (!live.current) return;
        setVerified(v);
        if (firstStep(v.length) === 'enroll') { await beginSetup(1); return; }
        setFactorId(v[0].id);
        setPhase('verify');
      } catch { fail(); }
    })();
    return () => { live.current = false; };
    // Runs once per mount: the factor list is read fresh each time the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (message) messageRef.current?.focus(); }, [message]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const clean = code.replace(/\s/g, '');
    if (!isSixDigits(clean)) { setMessage(MFA_MESSAGES.codeFormat); return; }
    setBusy(true);
    setMessage('');
    const target = phase === 'enroll' ? setup?.factorId : factorId;
    let result;
    try {
      result = await client.auth.mfa.challengeAndVerify({ factorId: target, code: clean });
    } catch (err) {
      result = { error: err };
    }
    if (!live.current) return;
    if (result?.error) {
      setCode('');
      setMessage(codeMessage(result.error));
      setBusy(false);
      return;
    }
    setCode('');
    await afterVerify();
  };

  const codeField = (
    <form className="al-form" onSubmit={submit} noValidate>
      {message && <p className="al-error" role="alert" tabIndex={-1} ref={messageRef}>{message}</p>}
      <label className="al-label" htmlFor="al-code">6-digit code</label>
      <input id="al-code" className="al-input al-code" name="one-time-code" inputMode="numeric"
        autoComplete="one-time-code" maxLength={7} value={code} onChange={ev => setCode(ev.target.value)} />
      <button type="submit" className="al-btn" disabled={busy} aria-busy={busy}>
        {busy ? 'Checking…' : 'Continue'}
      </button>
    </form>
  );

  let body = null;
  if (phase === 'loading' || phase === 'done') {
    body = <p className="al-step-text" role="status">{phase === 'done' ? 'Opening…' : 'Loading…'}</p>;
  } else if (phase === 'error') {
    body = <p className="al-error" role="alert">{MFA_MESSAGES.setupFailed}</p>;
  } else if (phase === 'enroll' && setup) {
    body = (
      <>
        <p className="al-step-text">
          {setup.device === 1
            ? 'Set up your first device. Scan this code with an authenticator app, then enter the 6-digit code it shows.'
            : 'Now set up a second device (another phone or tablet), so you can still sign in if one is lost.'}
        </p>
        <p className="al-device-tag">Device {setup.device} of 2</p>
        <img className="al-qr" src={setup.qr} alt={`QR code for setting up device ${setup.device}`} width="184" height="184" />
        {setup.secret && (
          <p className="al-step-text">
            Can&apos;t scan? Enter this key in the app:
            <span className="al-key">{groupKey(setup.secret)}</span>
          </p>
        )}
        {codeField}
      </>
    );
  } else if (phase === 'verify') {
    body = (
      <>
        <p className="al-step-text">Enter the 6-digit code from your authenticator app.</p>
        {verified.length > 1 && (
          <div className="al-devices">
            <SegmentedChoice legend="Code from" id="al-device" value={factorId} onChange={setFactorId}
              options={verified.map((f, i) => ({ value: f.id, label: f.friendly_name || `Device ${i + 1}` }))} />
          </div>
        )}
        {codeField}
      </>
    );
  }

  return (
    <div className="al-step">
      <p className="al-step-title">Two-step verification</p>
      {body}
      <button type="button" className="al-btn al-btn-quiet" onClick={onSignOut}>Sign out</button>
    </div>
  );
}
