import { Link, Outlet } from 'react-router-dom';
import { useState } from 'react';
import { Menu as MenuIcon, X } from 'lucide-react';
import { Logo, Button } from '../components/ui';
import { useAuth } from '../context/Auth';

export function PublicNav() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const links = [['Features', '/#features'], ['How it works', '/#how-it-works'], ['Benefits', '/#benefits']];
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-[72px] max-w-[1200px] items-center justify-between px-5">
        <Logo />
        <nav className="hidden items-center gap-8 md:flex" aria-label="Primary">
          {links.map(([l, h]) => <a key={l} href={h} className="text-[13px] font-medium text-muted hover:text-ink">{l}</a>)}
        </nav>
        <div className="hidden items-center gap-3 md:flex">
          {user ? <Button as={Link} to="/dashboard">Open Dashboard</Button> : (<>
            <Link to="/login" className="px-2 text-[13px] font-medium text-muted hover:text-ink">Login</Link>
            <Button as={Link} to="/register">Get Started</Button>
          </>)}
        </div>
        <button className="icon-btn md:hidden" onClick={() => setOpen(!open)} aria-label="Toggle menu">{open ? <X className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}</button>
      </div>
      {open && (
        <div className="space-y-1 border-t border-line bg-white px-5 py-3 md:hidden">
          {links.map(([l, h]) => <a key={l} href={h} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 text-sm font-medium text-muted hover:bg-soft">{l}</a>)}
          <div className="flex gap-2 pt-2">
            {user ? <Button as={Link} to="/dashboard" className="flex-1">Open Dashboard</Button> : (<><Button as={Link} to="/login" variant="secondary" className="flex-1">Login</Button><Button as={Link} to="/register" className="flex-1">Get Started</Button></>)}
          </div>
        </div>
      )}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-5 py-10 md:flex-row md:items-center md:justify-between">
        <Logo />
        <nav className="flex flex-wrap gap-6 text-[13px] text-muted" aria-label="Footer">
          <a href="/#how-it-works" className="hover:text-ink">Product</a>
          <a href="/#features" className="hover:text-ink">Features</a>
          <a href="/#privacy" className="hover:text-ink">Privacy</a>
          <a href="/#privacy" className="hover:text-ink">Terms</a>
        </nav>
        <p className="text-xs text-faint">© {new Date().getFullYear()} BriefReady. All rights reserved.</p>
      </div>
    </footer>
  );
}

export default function PublicLayout() {
  return (<><PublicNav /><Outlet /><Footer /></>);
}
