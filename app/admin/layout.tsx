'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, Users, Activity, Flag, Settings, ArrowLeft, Route, ScanSearch, ChartNoAxesCombined, FolderHeart, Menu, X, Bell, type LucideIcon } from 'lucide-react';
import Mark from '../components/Mark';
import ThemeSwitch from '../components/ThemeSwitch';
import Tour from '../components/Tour';
import OnlineNow from '../components/OnlineNow';
import type { Online } from '@/lib/presence';
import UsageNotice, { type UsageNews } from '../components/UsageNotice';
import { adminTour } from './tourSteps';
import { useVisiblePoll } from '@/lib/visible-poll';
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

  type Live={reports:number;inbox:number;signups:number;indexed:number;revision:string;notices?:UsageNews[];online?:Online[];events:{id:string;actor:string|null;action:string;target:string|null}[]};
  const previous=useRef<Live|null>(null);
  const [live,setLive]=useState<Live|null>(null);
  const [updates,setUpdates]=useState<string[]>([]);
  const [unread,setUnread]=useState(0);
  const [open,setOpen]=useState(false);
  const [toast,setToast]=useState('');
  const [connected,setConnected]=useState(false);
  useVisiblePoll(async signal=>{
    try {
    const r=await fetch('/api/admin/live',{cache:'no-store',signal});
    if(!r.ok){setConnected(false);return;}
    const next:Live=await r.json();
    if(signal.aborted)return;
    const old=previous.current;previous.current=next;
    setConnected(true);setReports(next.reports);setLive(next);
    if(!old)return;
    const messages:string[]=[];
    if(next.inbox>old.inbox)messages.push((next.inbox-old.inbox)+' new inbox file(s)');
    if(next.reports>old.reports)messages.push((next.reports-old.reports)+' new open report(s)');
    if(next.signups>old.signups)messages.push((next.signups-old.signups)+' new access request(s)');
    if(next.indexed>old.indexed)messages.push((next.indexed-old.indexed)+' newly indexed file(s)');
    const last=old.events[0]?.id || '0';
    const events=next.events.filter(e=>BigInt(e.id)>BigInt(last));
    for(const e of events)messages.push([e.actor||'System',e.action.replaceAll('_',' '),e.target].filter(Boolean).join(' · '));
    if(messages.length){setUpdates(items=>[...messages,...items].slice(0,30));setUnread(n=>Math.min(99,n+messages.length));setToast(messages[0]+(messages.length>1?' · '+(messages.length-1)+' more updates':''));}
    if(next.revision!==old.revision)window.dispatchEvent(new Event('admin:dupes-changed'));
    if(events.length)window.dispatchEvent(new Event('admin:activity-changed'));
    if(next.reports!==old.reports||events.some(e=>e.action.startsWith('report_')))window.dispatchEvent(new Event('admin:reports-changed'));
    if(next.inbox!==old.inbox)window.dispatchEvent(new Event('admin:inbox-changed'));
    } catch {if(!signal.aborted)setConnected(false);}
  },8000,true,'admin:live-refresh');
  useEffect(()=>{const refresh=()=>window.dispatchEvent(new Event('admin:live-refresh'));window.addEventListener('admin:reports',refresh);return()=>window.removeEventListener('admin:reports',refresh);},[]);
  useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),5500);return()=>clearTimeout(t);},[toast]);
  function toggleUpdates(){setOpen(x=>!x);setUnread(0);}
  const notificationButton=<button className="btn admin-live-button" type="button" aria-label={unread?'Live updates, '+unread+' unread':'Live updates'} aria-expanded={open} onClick={toggleUpdates}><Bell size={17}/>{unread>0&&<span className="dot">{unread}</span>}<span>Updates</span></button>;

  const isOn = (n: NavItem) =>
    n.exact
      ? path === n.href
      : path === n.href || path.startsWith(n.href + '/') || (n.also || []).some(a => path.startsWith(a));

  return (
    <div className="adm">
      <header className="adm-mobile-bar"><strong><Mark size={28}/> Admin</strong><ThemeSwitch/><OnlineNow look="nav" list={live?.online??[]}/>{notificationButton}<button className="btn" aria-controls="admin-navigation" aria-expanded={mobileOpen} onClick={()=>setMobileOpen(x=>!x)}>{mobileOpen?<X size={20}/>:<Menu size={20}/>} <span>{mobileOpen?'Close':'Menu'}</span></button></header>
      <nav id="admin-navigation" className={'adm-nav'+(mobileOpen?' mobile-open':'')} aria-label="Admin" data-tour="admin-nav">
        <div className="adm-brand"><Mark size={36} /><span>Admin</span><ThemeSwitch /></div>
        <div className="admin-live-nav"><OnlineNow look="nav" list={live?.online??[]}/>{notificationButton}<small className="muted">{connected?'Live · checks every 8s':'Connecting / reconnecting'}</small></div>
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
      {open&&<section className="admin-live-panel" aria-label="Live updates">
        <div className="admin-live-head"><b>Live updates</b><button type="button" className="btn" onClick={()=>setOpen(false)} aria-label="Close updates"><X size={16}/></button></div>
        {live&&<div className="admin-live-counts"><Link onClick={()=>setOpen(false)} href="/gallery?f=inbox"><b>{live.inbox}</b> inbox records</Link><Link onClick={()=>setOpen(false)} href="/admin/reports"><b>{live.reports}</b> reports</Link><Link onClick={()=>setOpen(false)} href="/admin/settings?tab=access&sub=signups"><b>{live.signups}</b> requests</Link></div>}
        {live?.notices?.map(n=><Link key={n.key} className={'usage-line l'+n.level} onClick={()=>setOpen(false)} href="/admin/settings?tab=system&sub=usage">{n.text}</Link>)}
        {updates.length?<ul>{updates.map((m,i)=><li key={i}>{m}</li>)}</ul>:<p className="muted">New updates appear here while this page is open.</p>}
        <Link onClick={()=>setOpen(false)} href="/admin/activity">View activity history</Link>
      </section>}
      {!open&&<UsageNotice news={live?.notices??[]} />}
      {toast&&!open&&!live?.notices?.some(n=>!n.seen)&&<div className="admin-live-toast" role="status"><Bell size={17}/><span>{toast}</span><button className="btn" type="button" onClick={()=>{setToast('');setOpen(true);setUnread(0);}}>View</button><button className="btn" type="button" onClick={()=>setToast('')} aria-label="Dismiss update"><X size={14}/></button></div>}
      {path === '/admin' && <Tour name="admin" steps={adminTour} />}
    </div>
  );
}