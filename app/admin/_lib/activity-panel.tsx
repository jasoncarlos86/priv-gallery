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
  user_folders: 'changed board access for',
  user_mute: 'stopped from commenting:',
  user_unmute: 'allowed to comment again:',
  password_change_self: 'changed their own password',
  password_reset_self: 'reset their password with security questions',
  password_reset_failed: 'gave wrong security answers',
  security_questions_set: 'set their security questions',
  sessions_signout_others: 'signed out their other devices',
  welcome_reset: 'showed the welcome again to',
  welcome_nag_reset: 'brought back the security-questions reminder',
  signup: 'asked to join',
  signup_approve: 'approved',
  signup_reject: 'rejected',
  signups_config: 'changed sign-ups —',
  signin_showcase: 'changed the sign-in page —',
  share_create: 'shared a 10-minute link to',
  share_open: 'opened a shared link to',
  share_revoke: 'switched off the shared link to',
  flat: 'moved out of ImageKit folders:',
  r2_upload: 'stored in Cloudflare R2:',
  r2_move: 'moved to Cloudflare R2:',
  r2_mode: 'set where new files go:',
  r2_rescue: 'set moving everything to R2 by itself:',
  r2_pause: 'set Cloudflare R2 to:',
  folder_create: 'created board',
  folder_rename: 'renamed a board to',
  folder_lock: 'locked board',
  folder_code_change: 'changed the code of',
  folder_lock_remove: 'removed the lock from',
  folder_grants: 'changed who can open',
  folder_unlock: 'opened locked board',
  folder_unlock_failed: 'entered a wrong code for',
  folder_schedule: 'scheduled board',
  folder_schedule_remove: 'opened scheduled board now:',
  file_rename: 'renamed',
  file_move: 'moved',
  file_lock: 'locked',
  group_assign: 'put into a group:',
  group_delete: 'deleted the group',
  inbox_key: 'changed the Grok inbox key —',
  inbox_file: 'filed from the inbox:',
  inbox_discard: 'discarded from the inbox:',
  file_unlock: 'unlocked',
  file_unlock_code: 'opened locked files with the code:',
  file_unlock_failed: 'entered a wrong code for locked files:',
  lock_group_code: 'changed the code of',
  lock_group_delete: 'deleted the lock',
  file_trash: 'moved to trash',
  file_restore: 'restored from trash',
  file_purge: 'permanently deleted',
  file_upload: 'uploaded',
  file_version_link: 'linked as versions:',
  file_version_main: 'changed the main version to',
  file_version_unlink: 'unlinked a version:',
  tag_add: 'tagged with',
  tag_delete: 'deleted tag',
  comment_delete: 'deleted a comment by',
  trash_empty: 'emptied the trash —',
  archive_restore: 'restored from archive',
  archive_trash: 'trashed from archive',
  autoclean_trash: 'moved to trash',
  autoclean_archive: 'archived',
  autoclean_mode: 'set auto-clean to',
  backup_download: 'downloaded a backup —',
  report_create: 'reported',
  report_dismiss: 'dismissed reports on',
  report_trash: 'trashed reported',
  report_reopen: 'reopened reports on',
  unlock: 'cleared the lockout for'
};

const isLockAction = (a: string) =>
  a === 'folder_lock' || a === 'folder_code_change' || a === 'folder_lock_remove' ||
  a === 'folder_grants' || a === 'folder_unlock' || a === 'folder_unlock_failed' ||
  a === 'folder_schedule' || a === 'folder_schedule_remove';

const FILTERS: { key: string; label: string; match: (a: string) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'logins', label: 'Sign-ins', match: a => a === 'login' || a === 'logout' || a === 'login_failed' },
  { key: 'failed', label: 'Failed', match: a => a === 'login_failed' || a === 'folder_unlock_failed' },
  { key: 'users', label: 'Users', match: a => (a.startsWith('user_') && a !== 'user_mute' && a !== 'user_unmute') || a === 'unlock' },
  {
    key: 'files', label: 'Files',
    match: a => a.startsWith('file_') || a.startsWith('archive_') || a.startsWith('autoclean_') || a.startsWith('tag_') ||
      a === 'trash_empty' || a === 'folder_rename' || a === 'folder_create' || a === 'backup_download'
  },
  { key: 'locks', label: 'Locks & schedules', match: isLockAction },
  { key: 'comments', label: 'Comments', match: a => a === 'comment_delete' || a === 'user_mute' || a === 'user_unmute' },
  { key: 'reports', label: 'Reports', match: a => a.startsWith('report_') }
];

const isAdminAction = (a: string) =>
  a.startsWith('user_') || a.startsWith('file_') || a.startsWith('archive_') || a.startsWith('autoclean_') ||
  a.startsWith('tag_') || a === 'backup_download' ||
  a === 'trash_empty' || a === 'unlock' || a === 'report_dismiss' || a === 'report_trash' || a === 'report_reopen' ||
  a === 'folder_rename' || a === 'folder_create' || a === 'comment_delete' ||
  (isLockAction(a) && a !== 'folder_unlock' && a !== 'folder_unlock_failed');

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
    const update=()=>{if(!document.hidden)void refresh();};
    const t=setInterval(update,60000);
    window.addEventListener('admin:activity-changed',update);
    return()=>{clearInterval(t);window.removeEventListener('admin:activity-changed',update);};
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
            <div
              key={e.id}
              className={`arow${e.action === 'login_failed' || e.action === 'folder_unlock_failed' ? ' bad' : ''}${isAdminAction(e.action) ? ' admin' : ''}`}
            >
              <span className="t">{when(e.at)}</span>
              <span>
                {e.actor && e.actor !== 'auto-clean'
                  ? <Link href={`/admin/users/${encodeURIComponent(e.actor)}`} style={{ color: 'inherit' }}><b>{e.actor}</b></Link>
                  : <b>{e.actor ?? '—'}</b>}{' '}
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