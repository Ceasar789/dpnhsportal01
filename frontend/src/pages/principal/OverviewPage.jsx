// PR-4: Overview of the restricted area. Counts only (no names, no ids), from
// eduscribe_principal_overview_v1() (aal2 principal only, refused for everyone else).
// Activity is "Not tracked yet": no activity tracking exists, and none is faked.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../config/supabase';
import { Skeleton } from '../../components/ui/Skeleton';
import { friendlyError } from '../../lib/friendlyError';
import { formatCount, normalizeOverview } from '../../lib/principalOverview';

const LOADING = { status: 'loading', data: null, error: '' };

function Stat({ label, value, children }) {
  return (
    <section className="pr-stat" aria-label={label}>
      <p className="pr-stat-label">{label}</p>
      <p className="pr-stat-value">{formatCount(value)}</p>
      {children && <div className="pr-stat-note">{children}</div>}
    </section>
  );
}

export default function OverviewPage({ client = supabase }) {
  const [state, setState] = useState(LOADING);

  const fetchOverview = useCallback(async () => {
    try {
      const { data: raw, error } = await client.rpc('eduscribe_principal_overview_v1');
      if (error) return { status: 'error', data: null, error: friendlyError(error) };
      const data = normalizeOverview(raw);
      return data ? { status: 'ready', data, error: '' } : { status: 'error', data: null, error: friendlyError(null) };
    } catch (err) {
      return { status: 'error', data: null, error: friendlyError(err) };
    }
  }, [client]);

  useEffect(() => {
    let live = true;
    fetchOverview().then(next => { if (live) setState(next); });
    return () => { live = false; };
  }, [fetchOverview]);

  const retry = () => { setState(LOADING); fetchOverview().then(setState); };

  const { status, data, error } = state;

  return (
    <section className="pr-page" aria-labelledby="pr-page-title" aria-busy={status === 'loading'}>
      <h1 id="pr-page-title" className="pr-page-title">Overview</h1>

      {status === 'loading' && (
        <div className="pr-stats" aria-label="Loading">
          {[0, 1, 2, 3, 4, 5].map(i => (
            <div key={i} className="pr-stat"><Skeleton w="50%" h={14} /><Skeleton w="35%" h={28} /></div>
          ))}
        </div>
      )}

      {status === 'error' && (
        <div className="pr-empty" role="alert">
          <p className="pr-empty-title">Couldn&apos;t load the overview</p>
          <p className="pr-empty-text">{error}</p>
          <button type="button" className="pr-btn" onClick={retry}>Try again</button>
        </div>
      )}

      {status === 'ready' && (
        <>
          <p className="pr-page-sub">
            {data.schoolYear ? `School year ${data.schoolYear}. ` : ''}&quot;This week&quot; means the last 7 days.
          </p>
          <div className="pr-stats">
            <Stat label="Teachers" value={data.teachers}><p>Active accounts</p></Stat>
            <Stat label="Students" value={data.students}><p>Active accounts</p></Stat>
            <Stat label="Sections" value={data.sections}>
              {data.grades.length
                ? <ul className="pr-stat-list">{data.grades.map(g => <li key={g.label}>{g.label}: {formatCount(g.count)}</li>)}</ul>
                : <p>No sections this school year yet</p>}
            </Stat>
            <Stat label="Tasks given" value={data.tasks_distributed}>
              <p>{formatCount(data.tasks_distributed_7d)} given this week</p>
            </Stat>
            <Stat label="Submissions this week" value={data.submissions_7d}>
              <ul className="pr-stat-list">
                <li>Waiting for checking: {formatCount(data.submissions_waiting)}</li>
                <li>Checked: {formatCount(data.submissions_checked)}</li>
                <li>All time: {formatCount(data.submissions_total)}</li>
              </ul>
            </Stat>
            <section className="pr-stat pr-stat-muted" aria-label="Activity">
              <p className="pr-stat-label">Activity</p>
              <p className="pr-stat-value pr-stat-value-text">Not tracked yet</p>
              <div className="pr-stat-note"><p>Daily active users will show here once activity tracking is switched on.</p></div>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
