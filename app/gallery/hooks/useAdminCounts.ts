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
    fetch('/api/admin/inbox?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setInboxCount(d.total); })
      .catch(() => {});
    fetch('/api/admin/filelocks?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setLockedTotal(d.total); })
      .catch(() => {});
    fetch('/api/admin/filelocks?groups=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { groups?: LockGroup[] } | null) => { if (d?.groups) setLockGroups(d.groups); })
      .catch(() => {});
  }, [isAdmin, reloadTick]);

  return { openReports, pendingSignups, inboxCount, setInboxCount, lockedTotal, lockGroups };
}