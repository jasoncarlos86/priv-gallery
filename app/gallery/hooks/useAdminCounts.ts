'use client';

import { useEffect, useRef, useState } from 'react';

import { useVisiblePoll } from '@/lib/visible-poll';
import type { Online } from '@/lib/presence';
import type { UsageNews } from '@/app/components/UsageNotice';

type LockGroup = { id: string; name: string; n: number };

/** Admin only: open reports, people waiting for approval, the Grok inbox, and locked files. */
export function useAdminCounts(isAdmin: boolean, reloadTick: number) {
  const [openReports, setOpenReports] = useState(0);
  const [pendingSignups, setPendingSignups] = useState(0);
  const [usageNews, setUsageNews] = useState<UsageNews[]>([]);
  const [online, setOnline] = useState<Online[]>([]);
  const [inboxCount, setInboxCount] = useState(0);
  const [inboxReady,setInboxReady]=useState(false);
  const [lockedTotal, setLockedTotal] = useState(0);
  const [lockGroups, setLockGroups] = useState<LockGroup[]>([]);

  const inboxRevision=useRef<number|null>(null);
  useVisiblePoll(async signal=>{
    const r=await fetch('/api/admin/live',{cache:'no-store',signal});
    if(!r.ok)return;
    const d=await r.json() as {reports:number;signups:number;inbox:number;notices?:UsageNews[];online?:Online[]};
    if(signal.aborted)return;
    setOpenReports(d.reports);setPendingSignups(d.signups);setUsageNews(d.notices??[]);setOnline(d.online??[]);
    if(inboxRevision.current!==d.inbox){
      const c=await fetch('/api/admin/inbox?count=1',{cache:'no-store',signal});
      if(c.ok){const x=await c.json();if(!signal.aborted&&typeof x.total==='number'){setInboxCount(x.total);setInboxReady(true);inboxRevision.current=d.inbox;}}
    }
  },8000,isAdmin);

  useEffect(() => {
    if (!isAdmin) return;
    fetch('/api/admin/filelocks?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setLockedTotal(d.total); })
      .catch(() => {});
    fetch('/api/admin/filelocks?groups=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { groups?: LockGroup[] } | null) => { if (d?.groups) setLockGroups(d.groups); })
      .catch(() => {});
  }, [isAdmin, reloadTick]);

  // files arrive from outside while this page is open: look again now and then, and on coming back to the tab
  useEffect(() => {
    if (!isAdmin) return;
    const load = () => {
      if (document.hidden) return;
      fetch('/api/admin/inbox?count=1', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') {setInboxCount(d.total);setInboxReady(true);} })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 45000);
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); document.removeEventListener('visibilitychange', load); };
  }, [isAdmin, reloadTick]);

  return { online, usageNews, openReports, pendingSignups, inboxCount, inboxReady, setInboxCount, lockedTotal, lockGroups };
}