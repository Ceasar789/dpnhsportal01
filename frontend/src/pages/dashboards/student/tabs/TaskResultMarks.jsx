// Feature B: the marks drawn on the released paper (see taskResults.js). Each renders
// nothing without a mark, so with the flag off the paper is unchanged.
import { fmt, LOOK, marked } from './taskResults';

/** Round marker placed before the question number. */
export function ResultMarker({ mark }) {
  if (!mark) return null;
  const { tone, word, Icon } = LOOK[mark.kind];
  return (
    <span role="img" aria-label={word} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      width: 22, height: 22, borderRadius: 999, marginRight: 6, verticalAlign: '-5px',
      color: tone.color, backgroundColor: tone.background, border: `1px solid ${tone.border}` }}>
      <Icon size={14} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

/** "Correct · 1 / 1" on the right of the question line. */
export function ResultLabel({ mark }) {
  if (!mark) return null;
  const { tone, word } = LOOK[mark.kind];
  return (
    <span style={{ float: 'right', marginLeft: 8, fontSize: 12, fontWeight: 700, lineHeight: '20px', color: tone.color,
      fontFamily: 'system-ui, sans-serif' }}>
      {word} · {fmt(mark.earned)} / {fmt(mark.possible)}
    </span>
  );
}

/** "Your answer" tag after the chosen option. */
export function YourAnswer({ mark, chosen }) {
  if (!chosen || !marked(mark)) return null;
  return <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: LOOK[mark.kind].tone.color,
    fontFamily: 'system-ui, sans-serif' }}>Your answer</span>;
}
