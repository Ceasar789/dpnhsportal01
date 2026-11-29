// ============================================
// FILE: src/components/clarity/admin/signinChart.js
// Flag and pure series/date helpers for the Admin Overview Sign-in activity
// chart. Plain YYYY-MM-DD dates are parsed with Date.UTC so weekday labels
// never shift across browser time zones.
// ============================================

import { signinChartFlagEnabled } from '../../../lib/signinChartFlag';
export { signinChartFlagEnabled };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const parseYmdParts = (value) => {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    ymd: `${m[1]}-${m[2]}-${m[3]}`,
  };
};

export const weekdayLabel = (ymd) => {
  const parts = parseYmdParts(ymd);
  if (!parts) return String(ymd || '');
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return WEEKDAYS[dt.getUTCDay()];
};

export const shortMonthDay = (ymd) => {
  const parts = parseYmdParts(ymd);
  if (!parts) return String(ymd || '');
  return `${MONTHS[parts.month - 1]} ${parts.day}`;
};

export const normalizeSigninSeries = (rows) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { hasData: false, trackingSince: null, days: [], trackedDays: [], peakDay: null, totalSignins: 0 };
  }

  let trackingSince = null;
  for (const row of rows) {
    const parsed = parseYmdParts(row?.tracking_since);
    if (parsed) {
      trackingSince = parsed.ymd;
      break;
    }
  }

  // Empty is decided by tracking_since === null, not by an empty array.
  if (!trackingSince) {
    return { hasData: false, trackingSince: null, days: [], trackedDays: [], peakDay: null, totalSignins: 0 };
  }

  const days = rows.map((row) => {
    const parsed = parseYmdParts(row?.day);
    const ymd = parsed ? parsed.ymd : String(row?.day || '');
    const tracked = Boolean(parsed) && ymd >= trackingSince;
    return {
      day: ymd,
      weekday: weekdayLabel(ymd),
      dateLabel: shortMonthDay(ymd),
      tracked,
      signIns: tracked ? Math.max(0, Number(row?.sign_ins) || 0) : null,
      users: tracked ? Math.max(0, Number(row?.users) || 0) : null,
    };
  });

  const trackedDays = days.filter(d => d.tracked);
  if (trackedDays.length === 0) {
    return { hasData: false, trackingSince, days, trackedDays: [], peakDay: null, totalSignins: 0 };
  }

  const totalSignins = trackedDays.reduce((sum, d) => sum + d.signIns, 0);
  let peakDay = null;
  if (totalSignins > 0) {
    for (const d of trackedDays) {
      if (!peakDay || d.signIns >= peakDay.signIns) peakDay = d;
    }
  }

  return { hasData: true, trackingSince, days, trackedDays, peakDay, totalSignins };
};

export const signinTakeaway = (series) => {
  if (!series?.hasData) return '';
  if (series.totalSignins === 0) return 'No sign-ins recorded yet this week.';
  if (series.trackedDays.length === 1) {
    const d = series.trackedDays[0];
    const signWord = d.signIns === 1 ? 'sign-in' : 'sign-ins';
    const userWord = d.users === 1 ? 'person' : 'people';
    return `${d.weekday}: ${d.signIns} ${signWord} by ${d.users} ${userWord} (tracking started ${d.dateLabel}).`;
  }
  const p = series.peakDay;
  const signWord = p.signIns === 1 ? 'sign-in' : 'sign-ins';
  return `${p.weekday} was the busiest day with ${p.signIns} ${signWord}.`;
};
