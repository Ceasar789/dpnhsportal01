// Feature A: the adviser helper. The flag is on only for exactly '1'; the read
// returns a name, "none set", or null (unknown) and never throws.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../config/supabase', () => ({ supabase: { rpc: vi.fn() } }));

import { adviserInitials, fetchSectionAdviser, studentAdviserEnabled } from './studentAdviser';

const client = (result) => ({ rpc: vi.fn(() => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result))) });

describe('studentAdviserEnabled', () => {
  it('is on only when the value is exactly the string 1', () => {
    expect(studentAdviserEnabled({ VITE_STUDENT_ADVISER_ENABLED: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', ' 1', '1 ', 1, true]) {
      expect(studentAdviserEnabled({ VITE_STUDENT_ADVISER_ENABLED: value })).toBe(false);
    }
    expect(studentAdviserEnabled({})).toBe(false);
    expect(studentAdviserEnabled(undefined)).toBe(false);
  });
});

describe('fetchSectionAdviser', () => {
  it('calls the one function with the section id and returns the trimmed name', async () => {
    const c = client({ data: [{ adviser_name: '  Ms. Maria Santos ' }], error: null });
    await expect(fetchSectionAdviser('sec-1', c)).resolves.toEqual({ name: 'Ms. Maria Santos' });
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith('eduscribe_student_section_adviser_v1', { p_section_id: 'sec-1' });
  });

  it('no row or a blank name means none is set', async () => {
    await expect(fetchSectionAdviser('sec-1', client({ data: [], error: null }))).resolves.toEqual({ name: null });
    await expect(fetchSectionAdviser('sec-1', client({ data: [{ adviser_name: '   ' }], error: null }))).resolves.toEqual({ name: null });
    await expect(fetchSectionAdviser('sec-1', client({ data: [{ adviser_name: null }], error: null }))).resolves.toEqual({ name: null });
  });

  it('any failure is unknown (null), never "none set"', async () => {
    await expect(fetchSectionAdviser('sec-1', client({ data: null, error: { message: 'function does not exist', code: '42883' } }))).resolves.toBeNull();
    await expect(fetchSectionAdviser('sec-1', client({ data: { adviser_name: 'x' }, error: null }))).resolves.toBeNull();
    await expect(fetchSectionAdviser('sec-1', client(new TypeError('Failed to fetch')))).resolves.toBeNull();
    await expect(fetchSectionAdviser('sec-1', {})).resolves.toBeNull();
  });

  it('no section: no request at all', async () => {
    const c = client({ data: [{ adviser_name: 'A' }], error: null });
    await expect(fetchSectionAdviser(null, c)).resolves.toBeNull();
    await expect(fetchSectionAdviser('', c)).resolves.toBeNull();
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe('adviserInitials', () => {
  it('first and last name letters, a short dotted title dropped', () => {
    expect(adviserInitials('Ms. Maria Santos')).toBe('MS');
    expect(adviserInitials('Mr. Juan Dela Cruz')).toBe('JC');
    expect(adviserInitials('maria santos')).toBe('MS');
    expect(adviserInitials('Ñora Ibáñez')).toBe('ÑI');
    expect(adviserInitials('Santos')).toBe('S');
    expect(adviserInitials('Dr.')).toBe('D');
    expect(adviserInitials('')).toBe('');
    expect(adviserInitials(null)).toBe('');
  });
});
