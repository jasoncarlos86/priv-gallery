'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, when } from './ui';

type Ev = { id: number; at: string; actor: string | null; action: string; target: string | null; ip: string | null; detail: string | null };
type Lock = { username: string; ip: string; n: number; until: string };

export const LABEL: Record<string, string> = {
  login: 'signed in',
  login_failed: 'failed to sign in',
  logout: 'signed out',
  user_create: 'created user',
  user_delete: 'deleted user',
  user_password: 'reset the password of',
  user_suspend: 'suspended',
  user_unsuspend: 'unsuspended',
  user_expiry: 'changed the expiry of',
  user_restrict: 'changed view-only for',
  user_folders: 'changed folder access for',
  user_mute: 'stopped from commenting:',
  user_unmute: 'allowed to comment again:',
  folder_rename: 'renamed a folder to',
  file_rename: 'renamed',
  file_trash: 'moved to trash',
  file_restore: 'restored from trash',
  file_purge: 'permanently deleted',
  file_upload: 'uploaded',
  file_version_link: 'linked as versions:',
  file_version_main: 'changed the main version to',
  file_version_unlink: 'unlinked a version:',
  comment_delete: 'deleted a comment by',
  trash_empty: 'emptied the trash —',
  report_create: 'reported',
  report_dismiss: 'dismissed reports on',
  report_trash: 'trashed reported file',
  unlock: 'cleared the lockout for'
};

const FILTERS: { key: string; label: string; match: (a: string) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'logins', label: 'Sign-ins', match: a => a === 'login' || a === 'logout' || a === 'login_failed' },
  { key: 'failed', label: 'Failed', match: a => a === 'login_failed' },
  { key: 'users', label: 'Users', match: a => (a.startsWith('user_') && a !== 'user_mute' && a !== 'user_unmute') || a === 'unlock' },
  { key: 'files', label: 'Files', match: a => a.startsWith('file_') || a === 'trash_empty' || a === 'folder_rename' },
  { key: 'comments', label: 'Comments', match: a => a === 'comment_delete' || a === 'user_mute' || a === 'user_unmute' },
  { key: 'reports', label: 'Reports', match: a => a.startsWith('report_') }
];

const isAdminAction = (a: string) =>
  a.startsWith('user_') || a.startsWith('file_') || a === 'trash_empty' || a === 'unlock' ||
  a === 'report_dismiss' || a === 'report_trash' || a === 'folder_rename' || a === 'comment_delete';

export default function ActivityPanel() {
  const [events, setEvents] = useState<Ev[]>([]);
  const [locks, setLocks] = useState<Lock[]>([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ events: Ev[]; locks: Lock[] }>('/api/admin/activity');
      setEvents(d.events);
      setLocks(d.locks);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 30000);
    return () => clearInterval(t);
  }, [refresh]);

  async function unlock(l: Lock) {
    try {
      await api('/api/admin/activity', { method: 'POST', body: JSON.stringify({ op: 'unlock', username: l.username, ip: l.ip }) });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  const shown = useMemo(() => {
    const f = FILTERS.find(x => x.key === filter) ?? FILTERS[0];
    return events.filter(e => f.match(e.action));
  }, [events, filter]);

  return (
    <>
      {locks.length > 0 && (
        <div className="lockbox">
          <b>Locked out right now</b>
          {locks.map(l => (
            <div className="row" key={l.username + l.ip}>
              <span>
                <b>{l.username}</b> from <code>{l.ip}</code> · {l.n} wrong tries · until {new Date(l.until).toLocaleTimeString()}
              </span>
              <button className="btn" onClick={() => void unlock(l)}>Unlock</button>
            </div>
          ))}
        </div>
      )}

      <div className="tools">
        <div className="seg" role="group" aria-label="Filter">
          {FILTERS.map(f => (
            <button key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
          ))}
        </div>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="muted">Nothing here yet.</p>
      ) : (
        <div className="alist">
          {shown.map(e => (
            <div key={e.id} className={`arow${e.action === 'login_failed' ? ' bad' : ''}${isAdminAction(e.action) ? ' admin' : ''}`}>
              <span className="t">{when(e.at)}</span>
              <span>
                {e.actor
                  ? <Link href={`/admin/users/${encodeURIComponent(e.actor)}`} style={{ color: 'inherit' }}><b>{e.actor}</b></Link>
                  : <b>—</b>}{' '}
                <span className="what">{LABEL[e.action] || e.action}</span>
                {e.target ? <> <b>{e.target}</b></> : null}
                {e.detail ? <span className="muted"> · {e.detail}</span> : null}
              </span>
              <span className="ip">{e.ip}</span>
            </div>
          ))}
        </div>
      )}
      <p className="muted" style={{ marginTop: 14 }}>Showing the latest 300 events. Older than 90 days are removed.</p>
    </>
  );
}