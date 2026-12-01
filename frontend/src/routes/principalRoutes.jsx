// PR-2: the restricted-area routes, registered ONLY when VITE_PRINCIPAL_ENABLED is '1'.
// Flag OFF: this returns null, so /principal-login/ and /principal/* fall through to the
// normal 404 page, and the lazy chunks are never requested.
import { Suspense } from 'react';
import { Route } from 'react-router-dom';
import { principalEnabled } from '../lib/principalFlag';
import PrincipalRoute from './PrincipalRoute';
import { AuthorizedLogin, PrincipalShell } from './principalPages';

const wait = node => <Suspense fallback={null}>{node}</Suspense>;

export default function principalRoutes(enabled = principalEnabled()) {
  if (!enabled) return null;
  return (
    <>
      <Route path="/principal-login" element={wait(<AuthorizedLogin />)} />
      <Route path="/principal/*" element={<PrincipalRoute>{wait(<PrincipalShell />)}</PrincipalRoute>} />
    </>
  );
}
