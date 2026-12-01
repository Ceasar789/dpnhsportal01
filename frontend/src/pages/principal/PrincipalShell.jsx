// PR-2: the shell for /principal/*: white 258 px sidebar (logo, Overview, Analytics,
// REVIEW: Reviews, Approvals, user card with Settings and Sign out), 64 px top bar
// (bell, dark-mode button), bottom nav on phones. Overview has real counts (PR-4);
// the other pages stay empty until PR-3/5 wire real data (no fake data).
import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useNavigate, Navigate } from 'react-router-dom';
import { BarChart3, Bell, CheckSquare, ClipboardList, LayoutDashboard, LogOut, Moon, Settings, Sun } from 'lucide-react';
import { supabase } from '../../config/supabase';
import { LOGIN_PATH } from '../../lib/principalAccess';
import OverviewPage from './OverviewPage';
import './principal.css';

const THEME_KEY = 'eduscribe.pr.theme';

const PAGES = [
  { path: '', label: 'Overview', icon: LayoutDashboard, Page: OverviewPage },
  { path: 'analytics', label: 'Analytics', icon: BarChart3, empty: 'Charts and trends will appear here.' },
  { path: 'reviews', label: 'Reviews', icon: ClipboardList, section: 'Review', empty: 'Activity reports to review will appear here.' },
  { path: 'approvals', label: 'Approvals', icon: CheckSquare, empty: 'Requests waiting for you will appear here.' },
];
const SETTINGS = { path: 'settings', label: 'Settings', empty: 'Account settings will appear here.' };

const to = path => (path ? `/principal/${path}` : '/principal');

function EmptyPage({ page }) {
  return (
    <section className="pr-page" aria-labelledby="pr-page-title">
      <h1 id="pr-page-title" className="pr-page-title">{page.label}</h1>
      <div className="pr-empty">
        <p className="pr-empty-title">Nothing here yet</p>
        <p className="pr-empty-text">{page.empty}</p>
      </div>
    </section>
  );
}

export default function PrincipalShell() {
  const navigate = useNavigate();
  const [dark, setDark] = useState(() => {
    try { return window.localStorage.getItem(THEME_KEY) === 'dark'; } catch { return false; }
  });
  const [bellOpen, setBellOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    try { window.localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch { /* private mode */ }
  }, [dark]);

  useEffect(() => {
    let live = true;
    supabase.auth.getUser().then(({ data }) => {
      if (live) setName(data?.user?.user_metadata?.name || data?.user?.email?.split('@')[0] || '');
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!bellOpen) return undefined;
    const onKey = e => { if (e.key === 'Escape') setBellOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [bellOpen]);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await supabase.auth.signOut().catch(() => {});
    navigate(LOGIN_PATH, { replace: true });
  };

  const link = ({ isActive }) => `pr-nav-link${isActive ? ' is-active' : ''}`;

  return (
    <div className={`pr-shell${dark ? ' pr-dark' : ''}`}>
      <a className="pr-skip" href="#pr-main">Skip to content</a>
      <aside className="pr-side" aria-label="Main navigation">
        <div className="pr-brand">
          <img src="/EduScribeLogoIcon.png" alt="" width="36" height="36" />
          <span>EduScribe</span>
        </div>
        <nav className="pr-nav">
          {PAGES.map(p => (
            <div key={p.label}>
              {p.section && <p className="pr-nav-section">{p.section.toUpperCase()}</p>}
              <NavLink end={!p.path} to={to(p.path)} className={link}>
                <p.icon size={18} aria-hidden="true" /><span>{p.label}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="pr-user">
          <p className="pr-user-name">{name || 'Signed in'}</p>
          <div className="pr-user-actions">
            <NavLink to={to(SETTINGS.path)} className="pr-icon-btn" aria-label="Settings" title="Settings">
              <Settings size={18} aria-hidden="true" />
            </NavLink>
            <button type="button" className="pr-icon-btn" onClick={signOut} disabled={signingOut}
              aria-label="Sign out" title="Sign out">
              <LogOut size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      <div className="pr-main-col">
        <header className="pr-top">
          <div className="pr-top-actions">
            <div className="pr-bell">
              <button type="button" className="pr-icon-btn" aria-label="Notifications"
                aria-expanded={bellOpen} aria-controls="pr-bell-panel" onClick={() => setBellOpen(o => !o)}>
                <Bell size={18} aria-hidden="true" />
              </button>
              {bellOpen && (
                <div id="pr-bell-panel" className="pr-bell-panel" role="status">No notifications yet.</div>
              )}
            </div>
            <button type="button" className="pr-icon-btn" aria-pressed={dark}
              aria-label={dark ? 'Use light mode' : 'Use dark mode'} onClick={() => setDark(d => !d)}>
              {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </button>
            {/* Phones have no sidebar: the user card actions move up here. */}
            <NavLink to={to(SETTINGS.path)} className="pr-icon-btn pr-phone-only" aria-label="Settings" title="Settings">
              <Settings size={18} aria-hidden="true" />
            </NavLink>
            <button type="button" className="pr-icon-btn pr-phone-only" onClick={signOut} disabled={signingOut}
              aria-label="Sign out" title="Sign out">
              <LogOut size={18} aria-hidden="true" />
            </button>
          </div>
        </header>
        <main id="pr-main" className="pr-content" tabIndex={-1}>
          <Routes>
            {PAGES.map(p => (
              <Route key={p.label} index={!p.path} path={p.path || undefined} element={p.Page ? <p.Page /> : <EmptyPage page={p} />} />
            ))}
            <Route path={SETTINGS.path} element={<EmptyPage page={SETTINGS} />} />
            <Route path="*" element={<Navigate to="/principal" replace />} />
          </Routes>
        </main>
      </div>

      <nav className="pr-bottom" aria-label="Main navigation (phone)">
        {PAGES.map(p => (
          <NavLink key={p.label} end={!p.path} to={to(p.path)} className={link}>
            <p.icon size={20} aria-hidden="true" /><span>{p.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
