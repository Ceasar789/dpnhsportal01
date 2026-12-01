// PR-2: the /principal/* access check (used by routes/PrincipalRoute.jsx).
// True only with a session, aal2 (TOTP done) and eduscribe_is_principal() = true
// (role row + active guest profile + aal2, checked by the database). Any error = false.
// The role is never read from profiles.role or user metadata.
import { supabase } from '../config/supabase';

export const LOGIN_PATH = '/principal-login/';

export async function checkPrincipalAccess(client = supabase) {
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session) return false;
    const { data: aal, error: aalError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError || aal?.currentLevel !== 'aal2') return false;
    const { data, error } = await client.rpc('eduscribe_is_principal');
    return !error && data === true;
  } catch {
    return false;
  }
}
