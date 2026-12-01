// @vitest-environment jsdom
// PR-2: flag OFF -> the restricted paths are not registered (normal 404). Flag ON ->
// the login page renders, and /principal/* without an aal2 principal session goes to it.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }) },
    },
    rpc: async () => ({ data: false, error: null }),
  },
}));

const { default: principalRoutes } = await import('./principalRoutes');

const app = (path, enabled) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/" element={<p>home</p>} />
      {principalRoutes(enabled)}
      <Route path="*" element={<p>404 page</p>} />
    </Routes>
  </MemoryRouter>,
);

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('flag OFF', () => {
  it('registers nothing (default env)', () => {
    expect(principalRoutes()).toBeNull();
    expect(principalRoutes(false)).toBeNull();
  });
  for (const path of ['/principal-login', '/principal-login/', '/principal', '/principal/approvals']) {
    it(`${path} is the normal 404`, () => {
      app(path, false);
      expect(screen.getByText('404 page')).toBeTruthy();
      expect(screen.queryByText('Authorized log in')).toBeNull();
    });
  }
});

describe('flag ON', () => {
  it('reads the env flag', () => {
    vi.stubEnv('VITE_PRINCIPAL_ENABLED', '1');
    expect(principalRoutes()).not.toBeNull();
  });
  it('/principal-login/ shows the Authorized log in page', async () => {
    app('/principal-login/', true);
    expect(await screen.findByRole('heading', { name: 'Authorized log in' })).toBeTruthy();
  });
  it('/principal without an aal2 principal session lands on the login page', async () => {
    vi.stubEnv('VITE_PRINCIPAL_ENABLED', '1');
    app('/principal/approvals', true);
    expect(await screen.findByRole('heading', { name: 'Authorized log in' })).toBeTruthy();
  });
});
