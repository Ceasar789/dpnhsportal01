// @vitest-environment jsdom
// PR-2: the /principal/* guard needs session + aal2 + eduscribe_is_principal() = true.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase', () => ({ supabase: {} }));
const { default: PrincipalRoute } = await import('./PrincipalRoute');
const { checkPrincipalAccess } = await import('../lib/principalAccess');

const client = ({ session = true, aal = 'aal2', aalError = null, rpc = { data: true, error: null }, throws = false } = {}) => ({
  auth: {
    getSession: async () => { if (throws) throw new Error('net'); return { data: { session: session ? { user: { id: 'u' } } : null } }; },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: aal }, error: aalError }) },
  },
  rpc: vi.fn(async () => rpc),
});

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('checkPrincipalAccess', () => {
  it('allows only session + aal2 + database yes', async () => {
    const c = client();
    expect(await checkPrincipalAccess(c)).toBe(true);
    expect(c.rpc).toHaveBeenCalledWith('eduscribe_is_principal');
  });
  it.each([
    ['no session', { session: false }],
    ['aal1 (password only)', { aal: 'aal1' }],
    ['aal lookup error', { aalError: new Error('x') }],
    ['database says no', { rpc: { data: false, error: null } }],
    ['database error', { rpc: { data: null, error: { code: '42501' } } }],
    ['database returns a non-boolean', { rpc: { data: 'true', error: null } }],
    ['network throws', { throws: true }],
  ])('refuses: %s', async (_label, opts) => {
    expect(await checkPrincipalAccess(client(opts))).toBe(false);
  });
  it('never asks the database before aal2', async () => {
    const c = client({ aal: 'aal1' });
    await checkPrincipalAccess(c);
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe('PrincipalRoute', () => {
  it('flag OFF: redirects without any check', () => {
    render(
      <MemoryRouter initialEntries={['/principal']}>
        <Routes>
          <Route path="/principal" element={<PrincipalRoute><p>inside</p></PrincipalRoute>} />
          <Route path="/principal-login" element={<p>login</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('login')).toBeTruthy();
    expect(screen.queryByText('inside')).toBeNull();
  });
});
