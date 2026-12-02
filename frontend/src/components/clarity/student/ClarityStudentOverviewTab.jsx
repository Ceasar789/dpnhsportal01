// ============================================
// FILE: src/components/clarity/student/ClarityStudentOverviewTab.jsx
// The Student Overview in Clarity, final design (real data only). The same
// data as before, with no new read: the shared graph via useStudentData,
// overviewSummary (performance, attendance, pending, enrolment), the
// existing taskGroups helpers for the due-soon list (real due dates and
// states), and the existing scoresView helper for the per-subject averages
// the Scores tab already shows. Every link and action of the previous
// Clarity Overview is kept: Refresh, each due task's link, See scores by
// subject, and each subject's Tasks link (in "Tasks by subject").
// Feature A: one optional read, the section adviser's name, only when
// VITE_STUDENT_ADVISER_ENABLED is '1' (studentAdviser.js).
// ============================================

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, FileText, RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useStudentData } from '../../../pages/dashboards/student/StudentDataContext';
import { dueSoon, groupOf, rowsFromGraph } from '../../../pages/dashboards/student/taskGroups';
import { scoresBySubject } from '../../../pages/dashboards/student/scoresView';
import { formatManila, manilaInstant } from '../../../lib/taskFormatting';
import ProgressRing from '../charts/ProgressRing';
import RankedBars from '../charts/RankedBars';
import { Subjects } from './ClarityOverviewTab';
import { overviewSummary } from './overviewSummary';
import { Skeleton, SkeletonGroup } from '../../ui/Skeleton';
import GettingStartedCard from '../GettingStartedCard';
import { adviserInitials, fetchSectionAdviser, studentAdviserEnabled } from './studentAdviser';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// A ring can only draw 0-100; any other recorded value shows as the number only.
const drawable = p => (p !== null && p >= 0 && p <= 100 ? p : null);
const MANILA_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
const dayKey = date => MANILA_DAY.format(date);

// The same link as before: the task's view, plus its subject.
const linkFor = (row, now) => {
  const params = new URLSearchParams({ view: groupOf(row, now) });
  if (row.sheet.subject_id) params.set('subject', row.sheet.subject_id);
  return `/student-dashboard/tasks?${params}`;
};

// L2: a tile value still loading. The words stay for screen readers (the
// tile still reads "Loading…"); the bar holds the value's line.
const LOADING_VALUE = (
  <>
    <span className="x-sr">Loading…</span>
    <SkeletonGroup as="span" style={{ display: 'inline-block', verticalAlign: 'middle', width: '4ch' }}><Skeleton h="0.8em" /></SkeletonGroup>
  </>
);

// L2: while loading, the tile's caption and (for the two percentages) its ring.
const LOADING_SUB = <SkeletonGroup as="span"><Skeleton inline h="0.8em" w="70%" /></SkeletonGroup>;
const LOADING_RING = <SkeletonGroup as="span" className="x-sov-ring"><Skeleton w="100%" h="auto" r={9999} style={{ aspectRatio: '1' }} /></SkeletonGroup>;

const Kpi = ({ label, value, sub, ring, icon: Icon }) => (
  <div className="x-card x-kpi">
    <div className="x-ov-kpi">
      <div style={{ minWidth: 0 }}>
        <p className="x-kl">{label}</p>
        {value !== null && value !== undefined && <p className="x-kv">{value}</p>}
        <p className="x-kd">{sub}</p>
      </div>
      {ring || (Icon && <span className="x-ico" aria-hidden="true"><Icon size={16} /></span>)}
    </div>
  </div>
);

const ClarityStudentOverviewTab = () => {
  const { userData } = useAuth();
  const navigate = useNavigate();
  const { graph, loading, refresh } = useStudentData();
  const loadError = !!graph && !!(graph.fatalError || graph.scheduleError);
  const { info, performance, attendance, subjects, tasksBySubject, pendingCount } = useMemo(
    () => overviewSummary(graph, userData?.name), [graph, userData?.name]);
  const [now] = useState(() => new Date());
  const [view, setView] = useState('ranked');
  const settled = !loading && !loadError;
  const rows = useMemo(() => (graph && !loadError ? rowsFromGraph(graph) : []), [graph, loadError]);
  const soon = settled ? dueSoon(rows, now) : null;
  const averages = useMemo(() => (settled ? scoresBySubject(graph) : []), [graph, settled]);
  const withScores = averages.filter(s => s.percent !== null);
  const today = dayKey(now);

  // Loading, failed, or the real value.
  const shown = (value) => (loading ? LOADING_VALUE : loadError ? 'Could not load' : value);
  // U-S2 (design p8): "Grade 8 · Rizal · School Year 2026-2027", and the LRN
  // as its own chip only when the student record has one.
  const enrolment = settled
    ? [info.gradeLevel && info.section ? `${info.gradeLevel} · ${info.section}` : 'Not yet enrolled in a section',
      info.schoolYear && `School Year ${info.schoolYear}`].filter(Boolean).join(' · ')
    : null;
  const lrn = settled ? String(graph?.studentRecord?.lrn ?? '').trim() || null : null;

  // Feature A: the adviser of the section the enrolment line names. Loading or
  // a failed lookup shows nothing (never "not assigned" on a failure).
  const adviserOn = studentAdviserEnabled();
  const sectionId = adviserOn && settled ? graph?.enrolments?.[0]?.section_id || null : null;
  const [adviserState, setAdviserState] = useState(null);
  useEffect(() => {
    if (!sectionId) return undefined;
    let live = true;
    fetchSectionAdviser(sectionId).then(found => { if (live) setAdviserState(found ? { sectionId, name: found.name } : null); });
    return () => { live = false; };
  }, [sectionId]);
  const adviser = sectionId && adviserState?.sectionId === sectionId ? adviserState : null;

  // V2a: the first-time steps, from a task to its score.
  const toTasks = () => navigate('/student-dashboard/tasks');
  const firstSteps = [
    { id: 'tasks', title: 'See your tasks', text: 'Your teachers\' tasks are listed by due date.', action: 'Open Tasks', go: toTasks },
    { id: 'open', title: 'Open a task', text: 'Tap a task to read what to do.', action: 'Open Tasks', go: toTasks },
    { id: 'turn-in', title: 'Turn in your work', text: 'Add your file or link, then press Turn in.', action: 'Open Tasks', go: toTasks },
    { id: 'score', title: 'See your score', text: 'Scores show here after your teacher returns your work.', action: 'Open Scores', go: () => navigate('/student-dashboard/scores') },
  ];

  return (
    <div className="x-sov">
      <div className="x-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="x-h1">Overview</h1>
          <p className="x-sub">Your subjects, tasks and attendance at a glance.</p>
          {enrolment && (
            <p className="x-sov-who x-sov-id">
              <b>{enrolment}</b>
              {lrn && <span className="x-badge in">LRN {lrn}</span>}
              {adviser && (adviser.name ? (
                <span className="x-sov-adv">
                  <span className="x-sov-adv-av" aria-hidden="true">{adviserInitials(adviser.name)}</span>
                  <span className="x-sov-adv-l">Adviser</span>{' '}
                  <span className="x-sov-adv-n">{adviser.name}</span>
                </span>
              ) : (
                <span className="x-sov-adv x-sov-adv-none"><span className="x-sov-adv-l">Adviser</span>{' · Not assigned yet'}</span>
              ))}
            </p>
          )}
          {loading && <SkeletonGroup as="p" className="x-cs x-sov-who"><Skeleton inline h="0.8em" w={260} /></SkeletonGroup>}
          {loadError && <p className="x-cs x-sov-who">Could not load your enrolment</p>}
        </div>
        {refresh && (
          <div className="x-act">
            <button type="button" className="x-iconbtn" onClick={refresh} aria-label="Refresh overview">
              <RefreshCw size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <GettingStartedCard role="student" uid={userData?.uid} steps={firstSteps} />

      {/* U-PDF-S (design p8): Pending tasks, then the two rings; the percent
          sits inside each ring, the caption under the label. */}
      <section aria-label="Your progress" className="x-kpis">
        <Kpi label="Pending tasks" icon={ClipboardList}
          value={shown(String(pendingCount))}
          sub={settled ? (pendingCount === 0 ? 'Nothing due' : `${soon.weekCount} due this week`) : loading ? LOADING_SUB : ''} />
        <Kpi label="Worksheet performance"
          value={settled && performance && drawable(performance.percent) !== null ? null : shown(performance ? `${performance.percent}%` : 'No released scores')}
          sub={settled ? (performance ? `average of ${plural(performance.count, 'released score')}` : 'No scores yet') : loading ? LOADING_SUB : ''}
          ring={loading ? LOADING_RING : settled && performance && drawable(performance.percent) !== null ? (
            <span className="x-sov-ring"><ProgressRing value={performance.percent} label="Worksheet performance" detail={`average of ${plural(performance.count, 'released score')}`} /></span>
          ) : null} />
        <Kpi label="Attendance"
          value={settled && attendance && drawable(attendance.percent) !== null ? null : shown(attendance ? `${attendance.percent}%` : graph?.attendanceError ? 'Unavailable' : 'No data yet')}
          sub={settled ? (attendance ? `${attendance.present} of ${attendance.total} recorded days present` : graph?.attendanceError ? 'Could not load attendance right now.' : 'Not yet recorded') : loading ? LOADING_SUB : ''}
          ring={loading ? LOADING_RING : settled && attendance && drawable(attendance.percent) !== null ? (
            <span className="x-sov-ring x-sov-ring-ok"><ProgressRing value={attendance.percent} label="Attendance" detail={`${attendance.present} of ${attendance.total} recorded days present`} /></span>
          ) : null} />
      </section>

      <div className="x-cols">
        <section className="x-card x-pad" aria-labelledby="x-sov-due">
          <h2 className="x-ct" id="x-sov-due">Due today and this week</h2>
          <p className="x-cs">
            {loading ? 'Loading your tasks…' : loadError ? 'Could not load your tasks.'
              : `${plural(pendingCount, 'task')} pending`}
          </p>
          {loading && (
            <SkeletonGroup as="ul" className="x-rows x-sov-due">
              {[0, 1].map(i => (
                <li key={i}>
                  <span className="x-sov-task">
                    <Skeleton w={32} h={32} r={9} style={{ flex: 'none' }} />
                    <span className="x-sov-tcopy"><b><Skeleton inline h="0.8em" w="60%" /></b><span className="x-cs"><Skeleton inline h="0.8em" w="80%" /></span></span>
                    <Skeleton inline h={22} w={72} r={9999} />
                  </span>
                </li>
              ))}
            </SkeletonGroup>
          )}
          {settled && (soon.items.length === 0 ? (
            <p className="x-empty">Nothing due this week. Nice work!</p>
          ) : (
            <ul className="x-rows x-sov-due">
              {soon.items.map(row => {
                const due = manilaInstant(row.assignee.due_at);
                const isToday = due && dayKey(due) === today;
                return (
                  <li key={row.assignee.task_id}>
                    <Link to={linkFor(row, now)} className="x-sov-task">
                      <span className="x-ico" aria-hidden="true"><FileText size={16} /></span>
                      <span className="x-sov-tcopy">
                        <b>{row.sheet.title}</b>
                        <span className="x-cs">{[row.subjectName || row.sheet.subject, `Due ${formatManila(row.assignee.due_at)}`].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className={`x-badge${isToday ? ' wa' : ''}`}>{isToday ? 'Due today' : formatManila(row.assignee.due_at, { time: false })}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ))}
        </section>

        <section className="x-card x-pad" aria-labelledby="x-sov-subjects">
          <div className="x-krow">
            <div style={{ minWidth: 0 }}>
              <h2 className="x-ct" id="x-sov-subjects">Your subjects</h2>
              <p className="x-cs">Average of released scores</p>
            </div>
            {withScores.length > 1 && (
              <div className="x-seg" role="group" aria-label="Order subjects">
                <button type="button" className={view === 'ranked' ? 'on' : undefined} aria-pressed={view === 'ranked'} onClick={() => setView('ranked')}>Ranked</button>
                <button type="button" className={view === 'bars' ? 'on' : undefined} aria-pressed={view === 'bars'} onClick={() => setView('bars')}>Bars</button>
              </div>
            )}
          </div>
          {loading ? (
            <>
              <p className="x-sr" role="status">Loading your scores…</p>
              <SkeletonGroup className="x-sov-bars">
                <div className="x-rank">
                  {[0, 1, 2, 3].map(i => (
                    <div className="r" key={i}>
                      <span><Skeleton inline h="0.8em" w={90} /></span>
                      <div className="tr" />
                      <span className="v"><Skeleton inline h="0.8em" w={32} /></span>
                    </div>
                  ))}
                </div>
              </SkeletonGroup>
            </>
          )
            : loadError ? <p className="x-empty">Could not load your scores.</p>
              : withScores.length === 0 ? (
                <div className="x-empty">
                  <p>No released scores yet.</p>
                  <p className="x-cs">Scores show here after your teacher returns your work.</p>
                </div>
              ) : (
                <div className="x-sov-bars">
                  <RankedBars label="Average of released scores by subject" sorted={view === 'ranked'}
                    rows={withScores.map(s => ({ label: s.name, value: s.percent }))} />
                </div>
              )}
          <p className="x-sov-more"><Link to="/student-dashboard/scores" className="x-link">See scores by subject →</Link></p>
        </section>
      </div>

      <section className="x-card x-pad" aria-labelledby="x-sov-tasks">
        <h2 id="x-sov-tasks" className="x-ct" style={{ marginBottom: 16 }}>Tasks by subject</h2>
        <Subjects subjects={subjects} tasksBySubject={tasksBySubject} loading={loading} loadError={loadError} onRetry={refresh} />
      </section>
    </div>
  );
};

export default ClarityStudentOverviewTab;
