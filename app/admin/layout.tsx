'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, Users, Activity, Flag, Settings, ArrowLeft, Route, ScanSearch, ChartNoAxesCombined, FolderHeart, Menu, X, type LucideIcon } from 'lucide-react';
import Mark from '../components/Mark';
import ThemeSwitch from '../components/ThemeSwitch';
import Tour from '../components/Tour';
import { adminTour } from './tourSteps';
import './admin.css';

type NavItem = { href: string; label: string; icon: LucideIcon; exact?: boolean; also?: string[] };

const NAV: NavItem[] = [
  { href: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { href: '/admin/users', label: 'Users', icon: Users },
  { href: '/admin/boards', label: 'Boards', icon: FolderHeart },
  { href: '/admin/duplicates', label: 'Duplicates', icon: ScanSearch },
  { href: '/admin/insights', label: 'Insights', icon: ChartNoAxesCombined },
  { href: '/admin/activity', label: 'Activity', icon: Activity },
  { href: '/admin/reports', label: 'Reports', icon: Flag },
  { href: '/admin/settings', label: 'Settings', icon: Settings }
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const path = usePathname() || '/admin';
  const [reports, setReports] = useState(0);
  const [mobileOpen,setMobileOpen]=useState(false);
  useEffect(()=>setMobileOpen(false),[path]);

  const load = useCallback(() => {
    fetch('/api/admin/reports?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { open?: number } | null) => { if (d && typeof d.open === 'number') setReports(d.open); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    window.addEventListener('admin:reports', load);
    return () => {
      clearInterval(t);
      window.removeEventListener('admin:reports', load);
    };
  }, [load]);

  const isOn = (n: NavItem) =>
    n.exact
      ? path === n.href
      : path === n.href || path.startsWith(n.href + '/') || (n.also || []).some(a => path.startsWith(a));

  return (
    <div className="adm">
      <header className="adm-mobile-bar"><strong><Mark size={28}/> Admin</strong><ThemeSwitch/><button className="btn" aria-controls="admin-navigation" aria-expanded={mobileOpen} onClick={()=>setMobileOpen(x=>!x)}>{mobileOpen?<X size={20}/>:<Menu size={20}/>} {mobileOpen?'Close':'Menu'}</button></header>
      <nav id="admin-navigation" className={'adm-nav'+(mobileOpen?' mobile-open':'')} aria-label="Admin" data-tour="admin-nav">
        <div className="adm-brand"><Mark size={36} /><span>Admin</span><ThemeSwitch /></div>
        {NAV.map((n,i) => {
          const Icon = n.icon;
          return (
            <div key={n.href}>{(i===0||i===4||i===6)&&<div className="adm-section-label">{i===0?'Look after':i===4?'Understand':'Keep in order'}</div>}<Link href={n.href} aria-current={isOn(n) ? 'page' : undefined} className={`adm-link${isOn(n) ? ' on' : ''}`}>
              <Icon size={18} />
              <span>{n.label}</span>
              {n.href === '/admin/reports' && reports > 0 && <span className="dot">{reports}</span>}
            </Link></div>
          );
        })}
        <div className="adm-spacer" />
        {path === '/admin' && <button type="button" className="adm-link" onClick={() => { setMobileOpen(false); window.dispatchEvent(new Event('gallery:tour')); }}><Route size={19} /><span>Show me around</span></button>}
        <Link href="/gallery" className="adm-link"><ArrowLeft size={19} /><span>Back to the gallery</span></Link>
      </nav>
      <div className="adm-main">{children}</div>
      {path === '/admin' && <Tour name="admin" steps={adminTour} />}
    </div>
  );
}