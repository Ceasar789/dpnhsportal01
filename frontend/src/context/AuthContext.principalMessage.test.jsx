// @vitest-environment jsdom
// PR-2: the only AuthContext change. A restricted-area account (guest profile) using the
// normal login: flag OFF -> exactly the old message and NO extra database call;
// flag ON -> "This account can't sign in here." when the database confirms the role.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(), rpc: vi.fn(), role: 'guest' }));
vi.mock('../config/supabase', () => {
  const chain = () => {
    const c = { select: () => c, eq: () => c,
      single: () => Promise.resolve({ data: { id: 'u-1', role: h.role, status: 'active', email: 'x@example.test' }, error: null }) };
    return c;
  };
  const channel = { on: () => channel, subscribe: () => channel, presenceState: () => ({}), track: async () => ({}) };
  return {
    supabase: {
      from: chain,
      rpc: (...a) => h.rpc(...a),
      channel: () => channel,
      removeChannel: () => {},
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        getSession: async () => ({ data: { session: null } }),
        signInWithPassword: (...a) => h.signIn(...a),
        signOut: (...a) => h.signOut(...a),
      },
    },
  };
});
const { AuthProvider, useAuth } = await import('./AuthContext');

let auth;
const Grab = () => { auth = useAuth(); return null; };
const OLD = 'This account has no valid role. Please contact the administrator.';
const NEW = "This account can't sign in here.";
const attempt = async () => {
  let message;
  await act(async () => { await auth.login('x@example.test', 'pw').catch(e => { message = e.userMessage; }); });
  return message;
};

beforeEach(() => {
  h.role = 'guest';
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: 'u-1', email: 'x@example.test' } }, error: null });
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  render(<AuthProvider><Grab /></AuthProvider>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('flag OFF (default): nothing changes', () => {
  it('guest account: old message, signed out, no database role call', async () => {
    expect(await attempt()).toBe(OLD);
    expect(h.signOut).toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('a normal teacher still signs in, no extra call', async () => {
    h.role = 'teacher';
    let user;
    await act(async () => { user = await auth.login('x@example.test', 'pw'); });
    expect(user?.id).toBe('u-1');
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe('flag ON', () => {
  beforeEach(() => { vi.stubEnv('VITE_PRINCIPAL_ENABLED', '1'); });
  it('restricted-area account: "can\'t sign in here", checked before sign-out, then signed out', async () => {
    const order = [];
    h.rpc.mockImplementation(async () => { order.push('rpc'); return { data: true, error: null }; });
    h.signOut.mockImplementation(async () => { order.push('signOut'); return { error: null }; });
    expect(await attempt()).toBe(NEW);
    expect(h.rpc).toHaveBeenCalledWith('eduscribe_has_principal_role');
    // login() clears any leftover session first (existing behaviour); the role check
    // must run while signed in, i.e. right before the final sign-out.
    expect(order.slice(-2)).toEqual(['rpc', 'signOut']);
  });
  it('other guest accounts keep the old message', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null });
    expect(await attempt()).toBe(OLD);
  });
  it('a role-check error keeps the old message', async () => {
    h.rpc.mockRejectedValue(new Error('offline'));
    expect(await attempt()).toBe(OLD);
  });
  it('a teacher is unaffected and never triggers the check', async () => {
    h.role = 'teacher';
    await act(async () => { await auth.login('x@example.test', 'pw'); });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
