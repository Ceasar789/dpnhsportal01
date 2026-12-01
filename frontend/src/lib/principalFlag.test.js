// PR-2: flag, username -> email, and the one generic message.
import { describe, expect, it } from 'vitest';
import { AUTHORIZED_LOGIN_MESSAGES, normalizeUsername, principalEnabled, usernameToEmail } from './principalFlag';

describe('principal flag', () => {
  it('is OFF unless exactly "1"', () => {
    expect(principalEnabled({})).toBe(false);
    expect(principalEnabled({ VITE_PRINCIPAL_ENABLED: '' })).toBe(false);
    expect(principalEnabled({ VITE_PRINCIPAL_ENABLED: 'true' })).toBe(false);
    expect(principalEnabled({ VITE_PRINCIPAL_ENABLED: '0' })).toBe(false);
    expect(principalEnabled(undefined)).toBe(false);
    expect(principalEnabled({ VITE_PRINCIPAL_ENABLED: '1' })).toBe(true);
  });
  it('is OFF in this test run (no env value set)', () => {
    expect(principalEnabled()).toBe(false);
  });
});

describe('username to Auth email', () => {
  it('lower-cases, trims and appends the staff domain', () => {
    expect(usernameToEmail('  J.Dela-Cruz_1 ')).toBe('j.dela-cruz_1@staff.eduscribeportaldpnhs.org');
  });
  it('refuses anything that is not a plain username', () => {
    for (const bad of ['', 'ab', 'a'.repeat(33), 'x@y.org', 'name space', 'semi;colon', "quote'", 'é']) {
      expect(normalizeUsername(bad)).toBe('');
      expect(usernameToEmail(bad)).toBe('');
    }
  });
});

describe('messages', () => {
  it('wrong username and wrong password share one message, and none names the role', () => {
    expect(AUTHORIZED_LOGIN_MESSAGES.wrong).toBe('Username or password is incorrect.');
    expect(AUTHORIZED_LOGIN_MESSAGES.normalLoginRefused).toBe("This account can't sign in here.");
    for (const m of Object.values(AUTHORIZED_LOGIN_MESSAGES)) expect(m).not.toMatch(/principal/i);
  });
});
