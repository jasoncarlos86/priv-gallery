'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { DURATIONS, type ExpireAction } from '@/lib/durations';

type U = {
  id: number;
  username: string;
  status: 'active' | 'suspended';
  expiresAt: string | null;
  expireAction: ExpireAction;
  createdAt: string | null;
  lastLogin: string | null;
  restricted: boolean;
};

type Modal =
  | { kind: 'create' }
  | { kind: 'password'; user: U }
  | { kind: 'unsuspend'; user: U }
  | { kind: 'expiry'; user: U }
  | { kind: 'delete'; user: U }
  | { kind: 'shown'; username: string; password: string; title: string }
  | null;

async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Request failed');
  return data as T;
}

const genPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const b = new Uint32Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, x => chars[x % chars.length]).join('');
};

function left(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (!d && !h && !m) return '< 1m';
  return [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

/* ------------------------------------------------------------------ */

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="gm" onClick={onClose}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function ExpiryFields({
  duration, setDuration, action, setAction
}: {
  duration: string; setDuration: (v: string) => void;
  action: ExpireAction; setAction: (v: ExpireAction) => void;
}) {
  return (
    <>
      <div className="field">
        <label>Access lasts</label>
        <select value={duration} onChange={e => setDuration(e.target.value)}>
          {DURATIONS.map(d => <option key={d.key} value={d.key}>{d.label}</option>)}
        </select>
      </div>
      <div className="field">
        <label>When it runs out</label>
        <select value={action} onChange={e => setAction(e.target.value as ExpireAction)} disabled={duration === 'never'}>
          <option value="suspend">Suspend the user (can be restored)</option>
          <option value="delete">Delete the user permanently</option>
        </select>
      </div>
    </>
  );
}

function PasswordField({ value, setValue }: { value: string; setValue: (v: string) => void }) {
  return (
    <div className="field">
      <label>Password</label>
      <div className="field-row">
        <input value={value} onChange={e => setValue(e.target.value)} autoComplete="new-password" required minLength={6} />
        <button type="button" className="btn" onClick={() => setValue(genPassword())}>Generate</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function AdminPage() {
  const [users, setUsers] = useState<U[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ users: U[] }>('/api/admin/users');
      setUsers(d.users);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(t); }, []);
  useEffect(() => { const t = setInterval(() => void refresh(), 60000); return () => clearInterval(t); }, [refresh]);

  const close = useCallback(() => setModal(null), []);

  async function quickSuspend(u: U) {
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ op: 'suspend' }) });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  async function setViewOnly(u: U, value: boolean) {
    try {
      await api(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ op: 'restrict', restricted: value })
      });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <main className="wrap">
      <div className="top">
        <h1>Users</h1>
        <span className="muted">{users.length}</span>
        <Link href="/gallery" className="btn" style={{ marginLeft: 'auto' }}>← Gallery</Link>
        <button className="btn btn-primary" onClick={() => setModal({ kind: 'create' })}>+ New user</button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : users.length === 0 ? (
        <p className="muted">No users yet. Create one to give someone access.</p>
      ) : (
        <div className="ulist">
          {users.map(u => {
            const l = left(u.expiresAt, now);
            return (
              <div className="urow" key={u.id}>
                <div className="umain">
                  <div className="uname">
                    {u.username}
                    <span className={`pill pill-${u.status}`}>{u.status === 'active' ? 'Active' : 'Suspended'}</span>
                    {u.restricted && <span className="pill pill-vo">View-only</span>}
                  </div>
                  <div className="umeta">
                    {u.status === 'active'
                      ? l ? `${u.expireAction === 'delete' ? 'Deleted' : 'Suspended'} in ${l}` : 'No expiry'
                      : 'Cannot sign in'}
                    {' · '}
                    {u.lastLogin ? `last login ${when(u.lastLogin)}` : 'never signed in'}
                  </div>
                </div>
                <div className="uacts">
                  <button className="btn" onClick={() => setModal({ kind: 'password', user: u })}>Reset password</button>
                  {u.status === 'active' ? (
                    <>
                      <button className="btn" onClick={() => setModal({ kind: 'expiry', user: u })}>Expiry</button>
                      <button className="btn" onClick={() => void quickSuspend(u)}>Suspend</button>
                    </>
                  ) : (
                    <button className="btn btn-primary" onClick={() => setModal({ kind: 'unsuspend', user: u })}>Unsuspend</button>
                  )}
                  <button className="btn" onClick={() => void setViewOnly(u, !u.restricted)}>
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
        <SetExpiry
          user={modal.user}
          mode={modal.kind}
          onClose={close}
          onDone={async () => { await refresh(); close(); }}
        />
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

/* ------------------------------------------------------------------ */

function CreateUser({ onClose, onDone }: { onClose: () => void; onDone: (u: string, p: string) => Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState(genPassword);
  const [duration, setDuration] = useState('never');
  const [action, setAction] = useState<ExpireAction>('suspend');
  const [viewOnly, setViewOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, duration, action, restricted: viewOnly })
      });
      await onDone(username.trim().toLowerCase(), password);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title="New user" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label>Username</label>
          <input value={username} onChange={e => setUsername(e.target.value)} autoFocus required
                 autoComplete="off" placeholder="e.g. ali" />
        </div>
        <PasswordField value={password} setValue={setPassword} />
        <label className="check-row">
          <input type="checkbox" checked={viewOnly} onChange={e => setViewOnly(e.target.checked)} />
          <span>View-only — no copy link, no download, no right-click save, watermarked</span>
        </label>
        <ExpiryFields duration={duration} setDuration={setDuration} action={action} setAction={setAction} />
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </Sheet>
  );
}

function ResetPassword({ user, onClose, onDone }: { user: U; onClose: () => void; onDone: (p: string) => Promise<void> }) {
  const [password, setPassword] = useState(genPassword);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ op: 'password', password }) });
      await onDone(password);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title={`Reset password — ${user.username}`} onClose={onClose}>
      <form onSubmit={submit}>
        <PasswordField value={password} setValue={setPassword} />
        <p className="muted" style={{ margin: '0 0 4px' }}>They will be signed out everywhere.</p>
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </div>
      </form>
    </Sheet>
  );
}

function SetExpiry({ user, mode, onClose, onDone }: {
  user: U; mode: 'unsuspend' | 'expiry'; onClose: () => void; onDone: () => Promise<void>;
}) {
  const [duration, setDuration] = useState(mode === 'unsuspend' ? '24h' : 'never');
  const [action, setAction] = useState<ExpireAction>(user.expireAction);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ op: mode, duration, action })
      });
      await onDone();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title={mode === 'unsuspend' ? `Unsuspend ${user.username} — for how long?` : `Expiry — ${user.username}`} onClose={onClose}>
      <form onSubmit={submit}>
        <ExpiryFields duration={duration} setDuration={setDuration} action={action} setAction={setAction} />
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : mode === 'unsuspend' ? 'Unsuspend' : 'Save'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function DeleteUser({ user, onClose, onDone }: { user: U; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function go() {
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
      await onDone();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title={`Delete ${user.username}?`} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>This removes the account permanently. It cannot be undone.</p>
      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" onClick={() => void go()} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
      </div>
    </Sheet>
  );
}

function Shown({ username, password, title, onClose }: { username: string; password: string; title: string; onClose: () => void }) {
  const [done, setDone] = useState(false);
  const text = `Username: ${username}\nPassword: ${password}`;
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted" style={{ margin: '0 0 10px' }}>Send these to the person. The password is not shown again.</p>
      <div className="cred">Username: {username}<br />Password: {password}</div>
      <div className="gm-acts">
        <button className="btn" onClick={async () => { await copy(text); setDone(true); }}>{done ? '✓ Copied' : 'Copy both'}</button>
        <button className="btn btn-primary" onClick={onClose}>Done</button>
      </div>
    </Sheet>
  );
}