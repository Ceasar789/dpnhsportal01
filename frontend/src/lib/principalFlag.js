// PR-2: the restricted sign-in area. OFF unless VITE_PRINCIPAL_ENABLED is exactly '1'.
// Read at call time so tests can switch it. OFF means its routes are not registered,
// its code is never loaded, and normal sign-in behaves exactly as before.
export const principalEnabled = (env = import.meta.env) => env?.VITE_PRINCIPAL_ENABLED === '1';

// Usernames become the Auth email in code (decision A3). No lookup function.
export const STAFF_EMAIL_DOMAIN = 'staff.eduscribeportaldpnhs.org';

const USERNAME = /^[a-z0-9._-]{3,32}$/;

/** Lower-cased, trimmed username, or '' when it is not a valid username. */
export const normalizeUsername = (value) => {
  const name = String(value ?? '').trim().toLowerCase();
  return USERNAME.test(name) ? name : '';
};

export const usernameToEmail = (value) => {
  const name = normalizeUsername(value);
  return name ? `${name}@${STAFF_EMAIL_DOMAIN}` : '';
};

// One message for a wrong username AND a wrong password (no account enumeration),
// and for an account that is not allowed here (no role leak).
export const AUTHORIZED_LOGIN_MESSAGES = Object.freeze({
  wrong: 'Username or password is incorrect.',
  missing: 'Enter your username and password.',
  normalLoginRefused: "This account can't sign in here.",
});
