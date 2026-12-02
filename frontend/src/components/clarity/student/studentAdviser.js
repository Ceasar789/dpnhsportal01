// Feature A: the section adviser on the Clarity Student Overview.
// OFF unless VITE_STUDENT_ADVISER_ENABLED is exactly '1' (needs the scratchpad SQL
// eduscribe_student_section_adviser_v1: students cannot read teacher profiles).
// Read at call time so tests can switch it. OFF means no request is made.
import { supabase } from '../../../config/supabase';

export const studentAdviserEnabled = (env = import.meta.env) => env?.VITE_STUDENT_ADVISER_ENABLED === '1';

/**
 * The adviser of one section the student is enrolled in.
 * @returns {Promise<{ name: string|null } | null>} `{ name }` when one is set,
 *   `{ name: null }` when none is, and null when the answer is unknown (no
 *   section, missing function, no access, network): the caller then shows nothing.
 */
export async function fetchSectionAdviser(sectionId, client = supabase) {
  if (!sectionId || typeof client?.rpc !== 'function') return null;
  try {
    const { data, error } = await client.rpc('eduscribe_student_section_adviser_v1', { p_section_id: sectionId });
    if (error || !Array.isArray(data)) return null;
    const name = String(data[0]?.adviser_name ?? '').trim();
    return { name: name || null };
  } catch {
    return null;
  }
}

// "Ms. Maria Santos" -> "MS": the first and last words' first letters, after
// dropping a short title ending in a dot (Mr., Ms., Mrs., Dr.).
export function adviserInitials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  const named = words.length > 1 && /^\p{L}{1,4}\.$/u.test(words[0]) ? words.slice(1) : words;
  const first = w => (w?.match(/\p{L}/u)?.[0] ?? '');
  const initials = named.length > 1 ? first(named[0]) + first(named[named.length - 1]) : first(named[0]);
  return initials.toUpperCase();
}
