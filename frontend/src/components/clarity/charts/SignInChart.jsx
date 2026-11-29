// ============================================
// FILE: src/components/clarity/charts/SignInChart.jsx
// Weekly sign-in activity chart (Bars, Line, Area) using SVG and the Clarity
// chart CSS classes. Untracked days before tracking_since are never drawn as
// zero: lines and areas start at the first tracked day, and bars show a dashed
// placeholder labeled "not tracked yet".
// ============================================

const W = 360;
const H = 170;
const PAD_L = 32;
const PAD_R = 16;
const PAD_T = 22;
const PAD_B = 26;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;
const BASE_Y = PAD_T + PLOT_H;

const SignInChart = ({ series, view = 'Bars' }) => {
  const days = series?.days || [];
  if (days.length === 0) return null;

  const maxVal = Math.max(1, ...series.trackedDays.map(d => d.signIns));
  const step = PLOT_W / days.length;
  const barW = Math.min(28, Math.max(12, step * 0.52));

  const points = days.map((d, i) => {
    const cx = PAD_L + step * i + step / 2;
    const cy = d.tracked ? BASE_Y - (d.signIns / maxVal) * PLOT_H : null;
    return { ...d, cx, cy, isPeak: Boolean(series.peakDay && d.day === series.peakDay.day) };
  });

  const trackedPts = points.filter(p => p.tracked);
  const linePath = trackedPts.length >= 2
    ? trackedPts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(' ')
    : '';
  const areaPoints = trackedPts.length >= 2
    ? [
      `${trackedPts[0].cx.toFixed(1)},${BASE_Y}`,
      ...trackedPts.map(p => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`),
      `${trackedPts[trackedPts.length - 1].cx.toFixed(1)},${BASE_Y}`,
    ].join(' ')
    : '';

  const summary = points.map(p => (
    p.tracked ? `${p.weekday} ${p.signIns} ${p.signIns === 1 ? 'sign-in' : 'sign-ins'}` : `${p.weekday} not tracked yet`
  )).join(', ');

  return (
    <div className="x-si-wrap">
      <svg className="x-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Sign-in activity (${view}): ${summary}`}>
        <line className="x-gl" x1={PAD_L} y1={PAD_T} x2={W - PAD_R} y2={PAD_T} />
        <line className="x-gl" x1={PAD_L} y1={PAD_T + PLOT_H / 2} x2={W - PAD_R} y2={PAD_T + PLOT_H / 2} />
        <line className="x-gl" x1={PAD_L} y1={BASE_Y} x2={W - PAD_R} y2={BASE_Y} />
        <text className="x-ax" x={PAD_L - 6} y={PAD_T + 4} textAnchor="end">{maxVal}</text>
        <text className="x-ax" x={PAD_L - 6} y={BASE_Y + 4} textAnchor="end">0</text>

        {view === 'Bars' && (
          <g className="x-bars">
            {points.map((p) => {
              const x = p.cx - barW / 2;
              if (!p.tracked) {
                return (
                  <g key={p.day}>
                    <rect className="x-si-untracked" x={x} y={BASE_Y - 12} width={barW} height={12} rx={3}>
                      <title>{`${p.weekday} (${p.dateLabel}): not tracked yet`}</title>
                    </rect>
                  </g>
                );
              }
              const h = p.signIns === 0 ? 2 : Math.max(4, BASE_Y - p.cy);
              const y = BASE_Y - h;
              return (
                <g key={p.day}>
                  <rect className={`x-bar${p.isPeak ? ' pk' : ''}`} x={x} y={y} width={barW} height={h} rx={4}>
                    <title>{`${p.weekday} (${p.dateLabel}): ${p.signIns} ${p.signIns === 1 ? 'sign-in' : 'sign-ins'}`}</title>
                  </rect>
                  <text className="x-si-val" x={p.cx} y={y - 6}>{p.signIns}</text>
                </g>
              );
            })}
          </g>
        )}

        {view === 'Area' && (
          <g>
            {areaPoints && <polygon className="x-area" points={areaPoints} />}
            {linePath && <path className="x-line" d={linePath} pathLength={1} />}
            {trackedPts.length === 1 && (
              <line className="x-guide" x1={trackedPts[0].cx} y1={trackedPts[0].cy} x2={trackedPts[0].cx} y2={BASE_Y} />
            )}
            {trackedPts.map((p) => (
              <g key={p.day}>
                <circle className={p.isPeak ? 'x-si-pkpt' : 'x-pt'} cx={p.cx} cy={p.cy} r={p.isPeak ? 5 : 3.5}>
                  <title>{`${p.weekday} (${p.dateLabel}): ${p.signIns} ${p.signIns === 1 ? 'sign-in' : 'sign-ins'}`}</title>
                </circle>
                <text className="x-si-val" x={p.cx} y={p.cy - 9}>{p.signIns}</text>
              </g>
            ))}
          </g>
        )}

        {view === 'Line' && (
          <g>
            {linePath && <path className="x-line" d={linePath} pathLength={1} />}
            {trackedPts.map((p) => (
              <g key={p.day}>
                <circle className={p.isPeak ? 'x-si-pkpt' : 'x-pt'} cx={p.cx} cy={p.cy} r={p.isPeak ? 5 : 3.5}>
                  <title>{`${p.weekday} (${p.dateLabel}): ${p.signIns} ${p.signIns === 1 ? 'sign-in' : 'sign-ins'}`}</title>
                </circle>
                <text className="x-si-val" x={p.cx} y={p.cy - 9}>{p.signIns}</text>
              </g>
            ))}
          </g>
        )}

        {points.map((p) => (
          <text key={p.day} className="x-ax" x={p.cx} y={H - 6} textAnchor="middle">{p.weekday}</text>
        ))}
      </svg>
    </div>
  );
};

export default SignInChart;
