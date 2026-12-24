'use client';

import { useEffect, useState } from 'react';

type LockGroup = { id: string; name: string; n: number };

/** Admin only: open reports, people waiting for approval, the Grok inbox, and locked files. */
export function useAdminCounts(isAdmin: boolean, reloadTick: number) {
  const [openReports, setOpenReports] = useState(0);
  const [pendingSignups, setPendingSignups] = useState(0);
  const [inboxCount, setInboxCount] = useState(0);
  const [lockedTotal, setLockedTotal] = useState(0);
  const [lockGroups, setLockGroups] = useState<LockGroup[]>([]);

  useEffect(() => {
    if (!isAdmin) return;
    const load = () => {
      fetch('/api/admin/reports?count=1')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { open?: number } | null) => { if (d && typeof d.open === 'number') setOpenReports(d.open); })
        .catch(() => {});
      fetch('/api/admin/signups?count=1')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { pending?: number } | null) => { if (d && typeof d.pending === 'number') setPendingSignups(d.pending); })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [isAdmin]);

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
        .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setInboxCount(d.total); })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 45000);
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); document.removeEventListener('visibilitychange', load); };
  }, [isAdmin, reloadTick]);

  return { openReports, pendingSignups, inboxCount, setInboxCount, lockedTotal, lockGroups };
}