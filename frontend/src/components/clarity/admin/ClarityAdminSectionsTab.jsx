// ============================================
// FILE: src/components/clarity/admin/ClarityAdminSectionsTab.jsx
// The Admin Sections tab in Clarity (final design): sections grouped into
// one column per grade level that really has sections. Data comes only from
// useAdminContext(). There is no per-section student count in the loaded
// data (section_students is read only for the open class list), so no
// progress bar and no "N / capacity" caption: the card shows the real
// capacity instead.
//
// TEMPORARY word-for-word copies from pages/dashboards/admin/tabs/SectionsTab.jsx
// (parity-tested in ClarityAdminSectionsTab.test.jsx); after the defense the
// classic tab and this one should share them:
//   - the local state and handlers, :37-126 (without the phone row-sheet
//     state, :40-41: the cards here show their actions at every width)
//   - the Class List dialog and the student profile sheet (the shared Modal,
//     unchanged, so the discard-changes guard and focus return are the same;
//     U-A-5: the profile replaces the list, one dialog at a time)
//   - U4: the Add/Edit Section dialog is now the shared SectionFormDialog
//     (pages/dashboards/admin/shared), rendered by this tab and the classic one
// ============================================

import { useEffect, useRef, useState } from 'react';
import { Pencil, Trash2, Plus, Users, UserRound, X } from 'lucide-react';
import StudentProfileSheet from '../../../pages/dashboards/admin/shared/StudentProfileSheet';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import { focusAfterRemoval } from '../../../lib/focusAfterRemoval';
import { useAdminContext } from '../../../pages/dashboards/admin/AdminContext';
import SectionFormDialog from '../../../pages/dashboards/admin/shared/SectionFormDialog';
import SchoolYearNotice from '../../../pages/dashboards/admin/shared/SchoolYearNotice';
import { coverageText, subjectCoverage } from '../../../pages/dashboards/admin/shared/classSetup';
import { formatEnrollmentDate, membershipStatusLabel, REMOVAL_REASONS } from '../../../pages/dashboards/admin/shared/sectionMembership';
import { GRADE_LEVELS, isRetiredGradeLevel, normalizeGradeLevel } from '../../../lib/academicRules';
import { validateSectionCapacity } from '../../../pages/dashboards/admin/shared/sectionsValidation';
import { Skeleton, SkeletonGroup, SkeletonTable } from '../../ui/Skeleton';

// Sections grouped by grade, in the school's grade order; a grade_level the
// list does not know keeps its own column after the known ones, except a
// retired grade (Grade 11/12), which is not listed.
const groupByGrade = (sections) => {
  const groups = new Map();
  for (const section of sections) {
    if (isRetiredGradeLevel(section.grade_level)) continue;
    const grade = normalizeGradeLevel(section.grade_level) || String(section.grade_level || '').trim() || 'No grade level';
    if (!groups.has(grade)) groups.set(grade, []);
    groups.get(grade).push(section);
  }
  const rank = grade => { const i = GRADE_LEVELS.indexOf(grade); return i === -1 ? GRADE_LEVELS.length : i; };
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
};

const ClarityAdminSectionsTab = () => {
  const {
    // Defaults only for a context that has not provided these (the real one always does).
    schoolYear, settingsSchoolYear, schoolYearSource, teachers = [], sections = [], sectionsLoading, sectionsError, fetchSections,
    
    
    
    
    openCreateSection, openEditSection, deleteSection,
    activeSection, classList = [], classListLoading, classListError, unassignedStudents = [], previousMembers,
    openClassList, closeClassList, addStudentToSection, removeStudentFromSection,
    showToast,
    schedules, schedulesLoading, schedulesError, subjects, subjectsLoading, subjectsError,
    setPage, setScheduleOpenSectionId,
  } = useAdminContext();

  // ---- TEMPORARY copy (SectionsTab.jsx:37-126, without :40-41) ----
  // UX-052: adding a student is two round trips. Without this the press
  // produces no visible change at all until the roster reloads.
  const [profileStudent, setProfileStudent] = useState(null);
  const pageRootRef = useRef(null);
  const pageHeadingRef = useRef(null);
  const focusAfterDelete = () => {
    const nextDelete = pageRootRef.current?.querySelector('.archive-action');
    if (nextDelete) nextDelete.focus();
    else pageHeadingRef.current?.focus();
  };

  const [adding, setAdding] = useState(false);

  // U-A-5 (A6): several students at once. The ticked students are added one by
  // one, in list order, with the same addStudentToSection; the first failure
  // stops the run (its toast says why) and the line under the list says how
  // many were added.
  const [picked, setPicked] = useState([]);
  const [studentQuery, setStudentQuery] = useState('');
  const [addResult, setAddResult] = useState('');
  const togglePicked = (id) => setPicked(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]));
  const addPicked = async () => {
    const ids = unassignedStudents.filter(s => picked.includes(s.id)).map(s => s.id);
    if (ids.length === 0) return showToast('Choose a student to add', 'error');
    setAdding(true);
    setAddResult('');
    let added = 0;
    try {
      for (const id of ids) {
        if (!(await addStudentToSection(id))) break;
        added += 1;
      }
    } finally { setAdding(false); }
    setPicked(ids.slice(added));
    setAddResult(added === ids.length
      ? `${added} ${added === 1 ? 'student' : 'students'} added.`
      : `Added ${added} of ${ids.length}. The rest were not added.`);
  };
  const closeList = () => {
    setPicked([]);
    setStudentQuery('');
    setAddResult('');
    closeClassList();
  };

  // U-A-5 (A6): one dialog at a time. View profile replaces the class list;
  // Back (or Escape) brings the list back with focus on that student's View
  // profile button, and closing the list then returns focus to its opener.
  const backToRef = useRef(null);
  const listOpenerRef = useRef('');
  const backToList = () => {
    backToRef.current = profileStudent?.id ?? null;
    listOpenerRef.current = activeSection?.name ?? '';
    setProfileStudent(null);
  };
  useEffect(() => {
    const id = backToRef.current;
    if (profileStudent || !id) return;
    backToRef.current = null;
    const button = document.querySelector(`.modal [data-profile-of="${id}"]`);
    const shut = button?.closest('details');
    if (shut) shut.open = true;
    button?.focus();
  }, [profileStudent]);
  useEffect(() => {
    const name = listOpenerRef.current;
    if (activeSection || !name) return;
    listOpenerRef.current = '';
    if (document.activeElement && document.activeElement !== document.body) return;
    [...document.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === `Class list for ${name}`)?.focus();
  }, [activeSection]);
  const [removingStudentId, setRemovingStudentId] = useState(null);
  const removingStudentRef = useRef(false);

  // Removing a student asks why, inside the class list (no second overlay on
  // top of this dialog): Dropped and Transferred keep the row as history,
  // Added by mistake deletes it. No reason is preselected.
  const [removal, setRemoval] = useState(null);
  const [removalReason, setRemovalReason] = useState('');
  const removeTriggerRef = useRef(null);
  const removalLegendRef = useRef(null);
  useEffect(() => { if (removal) removalLegendRef.current?.focus(); }, [removal]);
  const cancelRemoval = () => {
    setRemoval(null);
    setRemovalReason('');
    removeTriggerRef.current?.focus();
  };
  const confirmRemoval = async () => {
    if (!removal || !removalReason || removingStudentRef.current) return;
    const trigger = removeTriggerRef.current;
    // Losing focus here drops the user on the body with a modal still open over it.
    const settle = trigger ? focusAfterRemoval(trigger, 'table', '.icon-action', '.modal-title') : () => {};
    removingStudentRef.current = true;
    setRemovingStudentId(removal.id);
    try {
      if (await removeStudentFromSection(removal.id, removalReason)) {
        setRemoval(null);
        setRemovalReason('');
        settle();
      }
    } finally {
      removingStudentRef.current = false;
      setRemovingStudentId(null);
    }
  };

  const beginCreate = () => openCreateSection();
  const beginEdit = (section) => {
    if (activeSection) closeList();
    openEditSection(section);
  };
  // Class setup line: the adviser and subject coverage, from the schedules and
  // subjects already loaded for the year. A failed read never reads as "0 of".
  const classSetupReady = Array.isArray(schedules) && Array.isArray(subjects);
  const activeSubjects = classSetupReady ? subjects.filter(subject => subject.is_active !== false) : [];
  const canOpenClassSetup = typeof setPage === 'function' && typeof setScheduleOpenSectionId === 'function';
  const openClassSetup = (section) => {
    if (activeSection) closeList();
    setScheduleOpenSectionId(section.id);
    setPage('schedules');
  };
  // ---- end of the copy ----

  // The card's lines. The adviser as the design shows it; the coverage is the
  // second half of the classic "class setup" line, with the same wording.
  const adviserLine = (section) => {
    if (!section.adviser_id) return 'No adviser yet';
    const found = teachers.find(t => t.id === section.adviser_id);
    return found?.name ? found.name : 'Adviser not found';
  };
  const coverageLine = (section) => (!classSetupReady ? ''
    : schedulesError || subjectsError ? 'class setup unavailable'
      : schedulesLoading || subjectsLoading ? 'loading class setup…'
        : coverageText(subjectCoverage(section.id, schedules, activeSubjects)));

  return (
    <>
      <div ref={pageRootRef} className="x-sec">
        <div className="x-head x-ov-head">
          <div style={{ minWidth: 0 }}>
            <h1 className="x-h1" ref={pageHeadingRef} tabIndex={-1}>Sections</h1>
            <p className="x-sub">Grouped by grade level.</p>
          </div>
          <div className="x-act">
            <button type="button" className="x-btn pri" onClick={beginCreate}>
              <Plus size={16} aria-hidden="true" /> Add section
            </button>
          </div>
        </div>
        <SchoolYearNotice schoolYear={schoolYear} settingsSchoolYear={settingsSchoolYear} schoolYearSource={schoolYearSource} />

        {sectionsLoading ? (
          <>
            <p className="x-sr" role="status">Loading sections…</p>
            <SkeletonGroup className="x-sec-board">
              {[0, 1].map(g => (
                <div key={g} className="x-sec-col">
                  <div className="x-sec-colhead"><h2><Skeleton inline h="0.8em" w={70} /></h2><span><Skeleton inline h="0.8em" w={12} /></span></div>
                  {[0, 1, 2].map(i => (
                    <div key={i} className="x-card x-sec-card">
                      <h3 className="x-sec-name"><Skeleton inline h="0.8em" w="55%" /></h3>
                      <p className="x-sec-meta"><Skeleton inline h="0.8em" w="80%" /></p>
                      <p className="x-sec-meta"><Skeleton inline h="0.8em" w="65%" /></p>
                      <div className="x-sec-act">
                        {[0, 1, 2].map(b => <span key={b} className="x-iconbtn"><Skeleton w="100%" h="100%" /></span>)}
                        <span className="x-btn gh x-sec-setup"><Skeleton inline h="0.8em" w={110} /></span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </SkeletonGroup>
          </>
        ) : sectionsError ? (
          <div className="x-card x-empty">
            <p>Could not load sections. Check your connection and try again.</p>
            <button type="button" className="x-btn" style={{ marginTop: 12 }} onClick={() => fetchSections()}>Retry</button>
          </div>
        ) : sections.length === 0 ? (
          <div className="x-card x-empty">
            <p>No sections for {schoolYear} yet.</p>
            <p className="x-cs">Sections are the class groups, such as 7-Rizal.</p>
            <button type="button" className="x-btn pri" style={{ marginTop: 12 }} onClick={beginCreate}>Create the first section</button>
          </div>
        ) : (
          <div className="x-sec-board">
            {groupByGrade(sections).map(([grade, list]) => (
              <section key={grade} className="x-sec-col" aria-labelledby={`x-sec-${grade.replace(/\W+/g, '-')}`}>
                <div className="x-sec-colhead">
                  <h2 id={`x-sec-${grade.replace(/\W+/g, '-')}`}>{grade}</h2>
                  <span>{list.length}<span className="x-sr"> {list.length === 1 ? 'section' : 'sections'}</span></span>
                </div>
                {list.map(s => (
                  <article key={s.id} className="x-card x-sec-card" aria-labelledby={`x-sec-card-${s.id}`}>
                    <h3 id={`x-sec-card-${s.id}`} className="x-sec-name">{s.name}</h3>
                    <p className="x-sec-meta">{adviserLine(s)}</p>
                    {coverageLine(s) && <p className="x-sec-meta">{coverageLine(s)}</p>}
                    {s.capacity !== null && s.capacity !== undefined && s.capacity !== '' && (
                      <p className="x-sec-cap">Capacity {s.capacity}</p>
                    )}
                    <div className="x-sec-act">
                      <button type="button" className="x-iconbtn" aria-label={`Class list for ${s.name}`} title="Class list" onClick={() => openClassList(s)}><Users size={15} aria-hidden="true" /></button>
                      <button type="button" className="x-iconbtn" aria-label={`Edit ${s.name}`} title="Edit" onClick={() => beginEdit(s)}><Pencil size={15} aria-hidden="true" /></button>
                      <button type="button" className="x-iconbtn archive-action" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => deleteSection(s.id, focusAfterDelete)}><Trash2 size={15} aria-hidden="true" /></button>
                      {canOpenClassSetup && (
                        <button type="button" className="x-btn gh x-sec-setup" aria-label={`Open class setup for ${s.name}`} onClick={() => openClassSetup(s)}>
                          Open class setup
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </section>
            ))}
          </div>
        )}
      </div>

      {/* ---- TEMPORARY copy (SectionsTab.jsx:218-452) ---- */}
      <SectionFormDialog />

      {activeSection && !profileStudent && (
        <Modal
          open
          title={`${activeSection.name} — Class List`}
          onClose={closeList}
          isDirty={() => false}
          footer={(requestClose) => (
            <button className="btn btn-ghost" onClick={requestClose}>Close</button>
          )}
        >

            {!classListLoading && !classListError && (() => {
              const capacity = validateSectionCapacity(activeSection.capacity);
              if (!capacity.valid) return <div className="field-error" role="alert">This section has an invalid capacity. Correct it before adding students.</div>;
              const full = classList.length >= capacity.value;
              return (
                <div role="status" aria-live="polite" className={full ? 'field-error' : 'form-hint'}>
                  Enrollment: {classList.length} of {capacity.value}.
                  {full ? ` This section is ${classList.length > capacity.value ? 'over capacity' : 'full'}; additional enrollment is blocked.` : ''}
                </div>
              );
            })()}

            {(() => {
              const capacity = validateSectionCapacity(activeSection.capacity);
              const seatsLeft = capacity.valid ? Math.max(0, capacity.value - classList.length) : 0;
              const q = studentQuery.trim().toLowerCase();
              const shown = q
                ? unassignedStudents.filter(s => `${s.name || ''} ${s.email || ''}`.toLowerCase().includes(q))
                : unassignedStudents;
              const chosen = unassignedStudents.filter(s => picked.includes(s.id)).length;
              return (
                <fieldset style={{ border: 0, padding: 0, margin: '0 0 var(--space-12)', minWidth: 0 }}>
                  <legend style={{ fontWeight: 600, color: 'var(--text)', padding: 0, marginBottom: 'var(--space-8)' }}>Add students</legend>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-8)' }}>
                    <label className="sr-only" htmlFor="sections-add-search">Search students to add</label>
                    <input id="sections-add-search" className="form-input" type="search" value={studentQuery}
                      autoComplete="off" placeholder="Search students…" style={{ flex: '1 1 12rem', minWidth: 0, minHeight: 44 }}
                      onChange={e => setStudentQuery(e.target.value)} />
                    {/* Selects the students shown, only up to the seats left. */}
                    <button type="button" className="btn btn-ghost" style={{ minHeight: 44 }}
                      onClick={() => setPicked(shown.slice(0, seatsLeft).map(s => s.id))}>Select all</button>
                  </div>
                  {unassignedStudents.length === 0 ? (
                    <p className="form-hint">No students left to add.</p>
                  ) : shown.length === 0 ? (
                    <p className="form-hint">No student matches “{studentQuery.trim()}”.</p>
                  ) : (
                    <ul aria-label="Students to add" style={{ listStyle: 'none', margin: 'var(--space-8) 0', padding: 0, maxHeight: 240, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                      {shown.map(s => (
                        <li key={s.id}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-8)', minHeight: 44, padding: '0 var(--space-12)', cursor: 'pointer', color: 'var(--text)', overflowWrap: 'break-word', minWidth: 0 }}>
                            <input type="checkbox" checked={picked.includes(s.id)} onChange={() => togglePicked(s.id)} />
                            <span style={{ minWidth: 0 }}>{s.name || s.email}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-8)' }}>
                    <p aria-live="polite" className={chosen > seatsLeft ? 'field-error' : 'form-hint'} style={{ margin: 0 }}>
                      {chosen} of {unassignedStudents.length} selected, {seatsLeft} {seatsLeft === 1 ? 'seat' : 'seats'} left.
                    </p>
                    {/* Rule B1: not disabled on an empty choice. A disabled button
                        leaves the tab order and cannot say why it is unavailable,
                        so the check runs on press and answers in words. */}
                    <Button busy={adding} busyLabel="Adding…" onClick={addPicked}>Add</Button>
                  </div>
                  {addResult && <p aria-live="polite" className="form-hint" style={{ margin: 'var(--space-8) 0 0' }}>{addResult}</p>}
                </fieldset>
              );
            })()}

            {removal && (
              <fieldset aria-describedby="sections-remove-reason-help"
                style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: 'var(--space-12)', margin: '0 0 var(--space-12)' }}>
                <legend ref={removalLegendRef} tabIndex={-1} style={{ fontWeight: 600, color: 'var(--text)', padding: '0 var(--space-4)' }}>
                  Why is {removal.name} being removed from {activeSection.name}?
                </legend>
                <p id="sections-remove-reason-help" className="form-hint" style={{ marginTop: 0 }}>
                  Dropped and Transferred keep the record under Previously in this section. Added by mistake deletes it.
                </p>
                {REMOVAL_REASONS.map(reason => (
                  <label key={reason.value} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-8)', minHeight: 44, cursor: 'pointer', color: 'var(--text)' }}>
                    <input type="radio" name="sections-remove-reason" value={reason.value}
                      checked={removalReason === reason.value} onChange={() => setRemovalReason(reason.value)} />
                    {reason.label}
                  </label>
                ))}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-8)', justifyContent: 'flex-end', marginTop: 'var(--space-8)' }}>
                  <button type="button" className="btn btn-ghost" style={{ minHeight: 44 }} onClick={cancelRemoval}>Cancel</button>
                  <button type="button" className="btn btn-primary btn-danger-solid" style={{ minHeight: 44 }}
                    disabled={!removalReason || removingStudentId === removal.id}
                    aria-busy={removingStudentId === removal.id || undefined}
                    onClick={confirmRemoval}>
                    {removingStudentId === removal.id ? 'Removing…' : 'Remove from section'}
                  </button>
                </div>
              </fieldset>
            )}

            <div className="table-card"><table>
              <thead><tr><th>#</th><th>Student</th><th>Email</th><th style={{ width: 60 }}></th></tr></thead>
              <tbody>
                {classListLoading ? (
                  <>
                    <tr><td colSpan={4} className="x-sr">Loading class list…</td></tr>
                    <SkeletonTable rows={5} cols={4} widths={['24px', '70%', '80%', '24px']} />
                  </>
                ) : classListError ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
                    Could not load. Check your connection and try again.
                    <div style={{ marginTop: 'var(--space-12)' }}>
                      <button className="btn btn-ghost" onClick={() => openClassList(activeSection)}>Retry</button>
                    </div>
                  </td></tr>
                ) : classList.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 'var(--space-16)' }}>No students in this section yet.</td></tr>
                ) : classList.map((c, i) => (
                  /* No row sheet here, deliberately: this table is already
                     inside a dialog, so the actions stay on the row. Two
                     lines, actions inline. View profile is the one
                     exception: the profile dialog may open over this class
                     list dialog, and only the top dialog handles Escape
                     and Tab (Modal's stack). */
                  <tr key={c.id}>
                    <td data-cell="detail">{i + 1}</td>
                    <td data-cell="identity">{c.name}</td>
                    <td data-cell="value">{c.email}</td>
                    <td data-cell="actions-inline"><button
                      type="button"
                      className="icon-action"
                      aria-label={`View profile of ${c.name}`}
                      title="View profile"
                      data-profile-of={c.student_id}
                      onClick={() => setProfileStudent({ id: c.student_id, name: c.name, email: c.email })}
                    ><UserRound size={15} aria-hidden="true" /></button><button
                      className="icon-action"
                      aria-label={`Remove ${c.name} from this section`}
                      title="Remove"
                      disabled={removingStudentId === c.id}
                      aria-busy={removingStudentId === c.id || undefined}
                      onClick={(e) => {
                        if (removingStudentRef.current) return;
                        removeTriggerRef.current = e.currentTarget;
                        setRemovalReason('');
                        setRemoval(c);
                      }}
                    ><X size={15} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table></div>

            {!classListLoading && !classListError && previousMembers?.length > 0 && (
              <details className="table-card" style={{ marginTop: 'var(--space-12)', padding: '0 var(--space-12) var(--space-8)' }}>
                <summary style={{ minHeight: 44, paddingTop: 'var(--space-12)', cursor: 'pointer', fontWeight: 600, color: 'var(--text)' }}>
                  Previously in this section ({previousMembers.length})
                </summary>
                <table aria-label="Previously in this section">
                  <thead><tr><th>Student</th><th>Status</th><th>Enrolled</th><th><span className="sr-only">Profile</span></th></tr></thead>
                  <tbody>
                    {previousMembers.map(member => (
                      <tr key={member.id}>
                        <td data-cell="identity">{member.name}</td>
                        <td data-cell="value">{membershipStatusLabel(member.status)}</td>
                        <td data-cell="detail">{formatEnrollmentDate(member.enrollment_date)}</td>
                        <td data-cell="actions-inline"><button
                          type="button"
                          className="icon-action"
                          aria-label={`View profile of ${member.name}`}
                          title="View profile"
                          data-profile-of={member.student_id}
                          onClick={() => setProfileStudent({ id: member.student_id, name: member.name })}
                        ><UserRound size={15} aria-hidden="true" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}

        </Modal>
      )}

      {activeSection && profileStudent && (
        <StudentProfileSheet student={profileStudent} onClose={backToList} closeLabel="Back" />
      )}
      {/* ---- end of the copy ---- */}
    </>
  );
};

export default ClarityAdminSectionsTab;
