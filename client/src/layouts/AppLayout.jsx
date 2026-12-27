import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, FilePlus2, HelpCircle, History, LayoutDashboard, LogOut, Menu as MenuIcon, Settings, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../context/Auth';
import { Logo, Menu, Modal, Button } from '../components/ui';
import { cx, initials } from '../lib/utils';

const NAV = [
  { group: 'Main', items: [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/workspace/new', label: 'New Brief', icon: FilePlus2 },
    { to: '/history', label: 'History', icon: History },
  ] },
  { group: 'Preferences', items: [{ to: '/settings', label: 'Settings', icon: Settings }] },
  { group: 'Administration', admin: true, items: [{ to: '/admin', label: 'Admin Console', icon: ShieldCheck }] },
];

function Avatar({ name, size = 'h-8 w-8' }) {
  return <span className={cx('flex shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand', size)}>{initials(name)}</span>;
}

function Sidebar({ onNavigate, compactOnTablet = true }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const out = async () => { await logout(); nav('/'); };
  const label = compactOnTablet ? 'hidden lg:inline' : '';
  return (
    <div className="flex h-full flex-col bg-white">
      <div className={cx('flex h-16 items-center border-b border-line', compactOnTablet ? 'justify-center px-2 lg:justify-start lg:px-5' : 'px-5')}>
        <span className={compactOnTablet ? 'lg:hidden' : 'hidden'}><Link to="/dashboard" aria-label="Dashboard" className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-white"><span className="text-sm font-bold">B</span></Link></span>
        <span className={compactOnTablet ? 'hidden lg:inline' : ''}><Logo to="/dashboard" /></span>
      </div>
      <nav className={cx('flex-1 overflow-y-auto py-4', compactOnTablet ? 'px-2 lg:px-3' : 'px-3')} aria-label="Main">
        {NAV.filter((g) => !g.admin || user?.role === 'admin').map((g) => (
          <div key={g.group} className="mb-5">
            <p className={cx('mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-faint', compactOnTablet && 'hidden lg:block')}>{g.group}</p>
            <ul className="space-y-1">
              {g.items.map((it) => (
                <li key={it.to}>
                  <NavLink to={it.to} onClick={onNavigate} title={it.label} end={it.to === '/dashboard'}
                    className={({ isActive }) => cx('flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors duration-150',
                      compactOnTablet && 'justify-center lg:justify-start',
                      isActive ? 'bg-brand-tint font-semibold text-brand' : 'font-medium text-muted hover:bg-page hover:text-ink')}>
                    <it.icon className="h-[18px] w-[18px] shrink-0" />
                    <span className={label}>{it.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className={cx('border-t border-line p-3', compactOnTablet && 'p-2 lg:p-3')}>
        <Menu align="left" label="Account menu"
          trigger={
            <button className={cx('flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-page', compactOnTablet && 'justify-center lg:justify-start')}>
              <Avatar name={user?.name} />
              <span className={cx('min-w-0 flex-1', label)}>
                <span className="block truncate text-[13px] font-semibold">{user?.name}</span>
                <span className="block truncate text-xs text-muted">{user?.email}</span>
              </span>
              <ChevronDown className={cx('h-4 w-4 text-faint', label)} />
            </button>
          }
          items={[{ label: 'Settings', icon: Settings, onClick: () => nav('/settings') }, { label: 'Log out', icon: LogOut, onClick: out }]} />
      </div>
    </div>
  );
}

const CRUMBS = { '/dashboard': ['Dashboard'], '/history': ['Dashboard', 'History'], '/settings': ['Dashboard', 'Settings'], '/admin': ['Dashboard', 'Admin Console'] };

export default function AppLayout() {
  const { user, logout, expired, setExpired } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => setDrawer(false), [loc.pathname]);
  const crumbs = CRUMBS[loc.pathname] || (loc.pathname.startsWith('/workspace') ? ['Dashboard', 'Brief Workspace'] : ['Dashboard']);

  return (
    <div className="min-h-screen bg-page">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-16 border-r border-line md:block lg:w-[248px]"><Sidebar /></aside>
      {drawer && (
        <div className="no-print fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-[280px] animate-fadeUp border-r border-line shadow-pop">
            <button onClick={() => setDrawer(false)} className="icon-btn absolute right-2 top-3" aria-label="Close menu"><X className="h-4 w-4" /></button>
            <Sidebar compactOnTablet={false} onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}
      <div className="print-main md:pl-16 lg:pl-[248px]">
        <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between border-b border-line bg-white px-4 md:px-5 lg:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button className="icon-btn md:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><MenuIcon className="h-5 w-5" /></button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
              {crumbs.map((c, i) => (
                <span key={c} className="flex items-center gap-1.5">
                  {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-faint" />}
                  {i < crumbs.length - 1 ? <Link to="/dashboard" className="text-muted hover:text-ink">{c}</Link> : <span className="truncate font-semibold">{c}</span>}
                </span>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-1">
            <Link to="/#how-it-works" className="icon-btn" aria-label="Help: how BriefReady works" title="How it works"><HelpCircle className="h-[18px] w-[18px]" /></Link>
            <Menu label="User menu" trigger={<button className="ml-1 rounded-full" aria-label="User menu"><Avatar name={user?.name} size="h-9 w-9" /></button>}
              items={[{ label: 'Settings', icon: Settings, onClick: () => nav('/settings') }, { label: 'Log out', icon: LogOut, onClick: async () => { await logout(); nav('/'); } }]} />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 md:px-5 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>
      <Modal open={expired} onClose={() => {}} dismissible={false} title="Session expired" description="Please log in again to continue. Your unsaved edits on this page are kept until you reload."
        footer={<Button onClick={() => { setExpired(false); logout().finally(() => nav('/login', { state: { from: loc.pathname } })); }}>Log in</Button>} />
    </div>
  );
}
