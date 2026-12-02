// Feature B: per-question marks on the student's RELEASED test paper.
// OFF unless VITE_STUDENT_TASK_RESULTS_ENABLED is exactly '1' (needs the scratchpad
// SQL eduscribe_student_task_result_v1). OFF, or not released yet, means no request
// and every piece below renders nothing, so the paper is exactly as before.
// The function never returns the answer key, so the correct answer is never shown.
// The marks themselves are drawn by TaskResultMarks.jsx.
import { useEffect, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { supabase } from '../../../../config/supabase';

export const studentTaskResultsEnabled = (env = import.meta.env) => env?.VITE_STUDENT_TASK_RESULTS_ENABLED === '1';

const num = value => (value == null || value === '' ? NaN : Number(value));

/**
 * Marks for one released submission, keyed by item id:
 * { kind: 'correct' | 'wrong' | 'partial' | 'teacher', earned, possible }.
 * Items with no mark yet are left out. null on any failure (the paper then shows no marks).
 */
export async function fetchTaskResult(submissionId, client = supabase) {
  if (!submissionId || typeof client?.rpc !== 'function') return null;
  try {
    const { data, error } = await client.rpc('eduscribe_student_task_result_v1', { p_submission_id: submissionId });
    if (error || !Array.isArray(data)) return null;
    const marks = new Map();
    for (const row of data) {
      const earned = num(row?.points_earned);
      const possible = num(row?.points_possible);
      if (!row?.item_id || !Number.isFinite(earned) || !Number.isFinite(possible)) continue;
      const kind = row.needs_teacher === true ? 'teacher'
        : row.is_correct === true ? 'correct'
          : earned > 0 ? 'partial' : 'wrong';
      marks.set(row.item_id, { kind, earned, possible });
    }
    return marks;
  } catch {
    return null;
  }
}

/** The marks for `submission` once it is released and the flag is on; otherwise null. */
export function useTaskResultMarks(submission) {
  const id = studentTaskResultsEnabled() && submission?.released === true ? submission.id : null;
  const [loaded, setLoaded] = useState({ id: null, marks: null });
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    fetchTaskResult(id).then(marks => { if (live) setLoaded({ id, marks }); });
    return () => { live = false; };
  }, [id]);
  return id && loaded.id === id ? loaded.marks : null;
}

// The paper is always the cream sheet (inline colours, light in both themes), so
// these stay inline too. All pairs are at least 4.5:1 on their background.
const GREEN = { color: '#05603a', background: '#ecfdf3', border: '#75e0a7' };
const RED = { color: '#b42318', background: '#fef3f2', border: '#fda29b' };
const INK = { color: '#4b443d', background: '#f3eee6', border: '#c9c3b8' };
export const LOOK = {
  correct: { tone: GREEN, word: 'Correct', Icon: Check },
  wrong: { tone: RED, word: 'Wrong', Icon: X },
  partial: { tone: RED, word: 'Partly correct', Icon: X },
  teacher: { tone: INK, word: 'Graded by your teacher', Icon: Pencil },
};
export const marked = mark => Boolean(mark) && (mark.kind === 'correct' || mark.kind === 'wrong' || mark.kind === 'partial');
export const fmt = value => String(Math.round(value * 100) / 100);

/** Extra style for the student's chosen multiple-choice / true-or-false option. */
export const chosenStyle = (mark, chosen) => (chosen && marked(mark)
  ? { backgroundColor: LOOK[mark.kind].tone.background, borderRadius: 6, paddingLeft: 6, paddingRight: 6 } : {});

/** A wrong typed answer sits in a red box. */
export const wrongBoxStyle = mark => (mark && (mark.kind === 'wrong' || mark.kind === 'partial')
  ? { border: `1px solid ${RED.color}`, backgroundColor: RED.background } : {});
