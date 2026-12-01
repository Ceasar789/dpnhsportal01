// PR-2: lazy pages of the restricted area. Loaded only when a registered route renders,
// so with the flag OFF (routes not registered) these chunks are never requested.
import { lazy } from 'react';

export const AuthorizedLogin = lazy(() => import('../pages/principal/AuthorizedLogin'));
export const PrincipalShell = lazy(() => import('../pages/principal/PrincipalShell'));
