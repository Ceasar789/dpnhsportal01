// PR-4: shapes the eduscribe_principal_overview_v1() result for the Overview page.
// Counts only. Anything that is not a whole number >= 0 makes the whole result invalid
// (the page then shows its friendly error, never a made-up number).
const COUNT_KEYS = [
  'teachers', 'students', 'sections', 'tasks_distributed', 'tasks_distributed_7d',
  'submissions_total', 'submissions_7d', 'submissions_waiting', 'submissions_checked',
];
const isCount = n => Number.isInteger(n) && n >= 0;

// "7" -> "Grade 7"; "Grade 7" stays; sorted by the first number in the label.
const gradeLabel = key => (/^\d+$/.test(key) ? `Grade ${key}` : key);
const gradeOrder = key => Number((key.match(/\d+/) || [Infinity])[0]);

export function normalizeOverview(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!COUNT_KEYS.every(k => isCount(raw[k]))) return null;
  const byGrade = raw.sections_by_grade && typeof raw.sections_by_grade === 'object' ? raw.sections_by_grade : {};
  const grades = Object.entries(byGrade)
    .filter(([, n]) => isCount(n))
    .sort(([a], [b]) => gradeOrder(a) - gradeOrder(b) || a.localeCompare(b))
    .map(([key, n]) => ({ label: gradeLabel(key), count: n }));
  const out = { grades, schoolYear: typeof raw.school_year === 'string' ? raw.school_year : '' };
  for (const k of COUNT_KEYS) out[k] = raw[k];
  out.activityTracked = raw.activity_tracked === true;
  out.generatedAt = typeof raw.generated_at === 'string' ? raw.generated_at : '';
  return out;
}

export const formatCount = n => n.toLocaleString('en-US');
