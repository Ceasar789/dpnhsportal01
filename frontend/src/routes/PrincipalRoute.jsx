// PR-2: guard for /principal/*. Renders the page only when the flag is ON and
// checkPrincipalAccess() says yes (session + aal2 + eduscribe_is_principal()) and
// hasTwoDevices() says yes (PR-2b, page-level gate).
// Anything else, including any error, goes to /principal-login/. AuthContext is not
// used: this account has no app role there (guest), so isAuthenticated is false for it.
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { principalEnabled } from '../lib/principalFlag';
import { checkPrincipalAccess, hasTwoDevices, LOGIN_PATH } from '../lib/principalAccess';
import { Skeleton } from '../components/ui/Skeleton';

export default function PrincipalRoute({ children }) {
  const enabled = principalEnabled();
  const [state, setState] = useState(enabled ? 'checking' : 'denied');

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    checkPrincipalAccess()
      .then(ok => ok && hasTwoDevices())
      .then(ok => { if (live) setState(ok ? 'allowed' : 'denied'); });
    return () => { live = false; };
  }, [enabled]);

  if (state === 'denied') return <Navigate to={LOGIN_PATH} replace />;
  if (state === 'checking') {
    return (
      <div aria-busy="true" aria-label="Loading" style={{ padding: 24 }}>
        <Skeleton w="40%" h={20} />
      </div>
    );
  }
  return children;
}
