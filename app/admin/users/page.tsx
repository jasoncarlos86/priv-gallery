'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { api, left, when, ago, folderName, Avatar, type Folder } from '../_lib/ui';
import {
  CreateUser, ResetPassword, SetExpiry, EditFolders, DeleteUser, Shown, type U
} from '../_lib/user-modals';

type Stat = {
  username: string; views: number; files: number; likes: number;
  devices: number; cities: number; lastSeen: string | null;
};

type Modal =
  | { kind: 'create' }
  | { kind: 'password'; user: U }
  | { kind: 'unsuspend'; user: U }
  | { kind: 'expiry'; user: U }
  | { kind: 'folders'; user: U }
  | { kind: 'delete'; user: U }
  | { kind: 'shown'; username: string; password: string; title: string }
  | null;

export default function UsersPage() {
  const [users, setUsers] = useState<U[]>([]);
  const [stats, setStats] = useState<Map<string, Stat>>(new Map());
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [u, s] = await Promise.all([
        api<{ users: U[] }>('/api/admin/users'),
        api<{ users: Stat[] }>('/api/admin/insights?op=overview&days=30').catch(() => ({ users: [] as Stat[] }))
      ]);
      setUsers(u.users);
      setStats(new Map(s.users.map(x => [x.username, x])));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    fetch('/api/images?folders=1')
      .then(r => (r.ok ? r.json() : { folders: [] }))
      .then((d: { folders?: Folder[] }) => setFolders(d.folders || []))
      .catch(() => {});
  }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(t); }, []);

  const close = useCallback(() => setModal(null), []);

  async function patch(u: U, body: Record<string, unknown>) {
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  const folderLabel = (f: string[] | null) =>
    f === null ? 'all folders' : f.length === 0 ? 'no folders' : f.length <= 2 ? f.map(folderName).join(', ') : `${f.length} folders`;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? users.filter(u => u.username.includes(q)) : users;
  }, [users, query]);

  return (
    <main className="wrap">
      <div className="top">
        <h1>Users</h1>
        <span className="muted">{users.length}</span>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn btn-primary" onClick={() => setModal({ kind: 'create' })}>+ New user</button>
      </div>

      <div className="tools">
        <input className="search" placeholder="Search users…" value={query} onChange={e => setQuery(e.target.value)} />
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="muted">{users.length ? 'No match.' : 'No users yet. Create one to give someone access.'}</p>
      ) : (
        <div className="ulist">
          {shown.map(u => {
            const l = left(u.expiresAt, now);
            const s = stats.get(u.username);
            const risk = !!s && (s.devices >= 3 || s.cities >= 2);
            const profile = `/admin/users/${encodeURIComponent(u.username)}`;
            return (
              <div className="urow" key={u.id}>
                <Avatar name={u.username} />
                <div className="umain">
                  <div className="uname">
                    <Link href={profile} style={{ color: 'inherit', textDecoration: 'none' }}>{u.username}</Link>
                    <span className={`pill pill-${u.status}`}>{u.status === 'active' ? 'Active' : 'Suspended'}</span>
                    {u.restricted && <span className="pill pill-vo">View-only</span>}
                    {risk && <span className="pill" style={{ background: '#da363326', color: '#ff9b93' }}>possible sharing</span>}
                  </div>
                  <div className="umeta">
                    {u.status === 'active'
                      ? l ? `${u.expireAction === 'delete' ? 'Deleted' : 'Suspended'} in ${l}` : 'No expiry'
                      : 'Cannot sign in'}
                    {' · '}{folderLabel(u.folders)}
                    {' · '}{u.lastLogin ? `last login ${when(u.lastLogin)}` : 'never signed in'}
                  </div>
                  {s && (
                    <div className="umeta">
                      30 days: {s.views} views of {s.files} files · {s.likes} saved · {s.devices} device{s.devices === 1 ? '' : 's'}
                      {' · '}seen {ago(s.lastSeen)}
                    </div>
                  )}
                </div>
                <div className="uacts">
                  <Link href={profile} className="btn btn-ic">Profile <ChevronRight size={13} /></Link>
                  <button className="btn" onClick={() => setModal({ kind: 'password', user: u })}>Reset password</button>
                  <button className="btn" onClick={() => setModal({ kind: 'folders', user: u })}>Folders</button>
                  {u.status === 'active' ? (
                    <>
                      <button className="btn" onClick={() => setModal({ kind: 'expiry', user: u })}>Expiry</button>
                      <button className="btn" onClick={() => void patch(u, { op: 'suspend' })}>Suspend</button>
                    </>
                  ) : (
                    <button className="btn btn-primary" onClick={() => setModal({ kind: 'unsuspend', user: u })}>Unsuspend</button>
                  )}
                  <button className="btn" onClick={() => void patch(u, { op: 'restrict', restricted: !u.restricted })}>
                    {u.restricted ? 'Allow saving' : 'Make view-only'}
                  </button>
                  <button className="btn btn-danger" onClick={() => setModal({ kind: 'delete', user: u })}>Delete</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal?.kind === 'create' && (
        <CreateUser
          folders={folders}
          onClose={close}
          onDone={async (username, password) => {
            await refresh();
            setModal({ kind: 'shown', username, password, title: 'User created' });
          }}
        />
      )}
      {modal?.kind === 'password' && (
        <ResetPassword
          user={modal.user}
          onClose={close}
          onDone={async password => {
            await refresh();
            setModal({ kind: 'shown', username: modal.user.username, password, title: 'Password changed' });
          }}
        />
      )}
      {(modal?.kind === 'unsuspend' || modal?.kind === 'expiry') && (
        <SetExpiry user={modal.user} mode={modal.kind} onClose={close} onDone={async () => { await refresh(); close(); }} />
      )}
      {modal?.kind === 'folders' && (
        <EditFolders user={modal.user} all={folders} onClose={close} onDone={async () => { await refresh(); close(); }} />
      )}
      {modal?.kind === 'delete' && (
        <DeleteUser user={modal.user} onClose={close} onDone={async () => { await refresh(); close(); }} />
      )}
      {modal?.kind === 'shown' && (
        <Shown username={modal.username} password={modal.password} title={modal.title} onClose={close} />
      )}
    </main>
  );
}