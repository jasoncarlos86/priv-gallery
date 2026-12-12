'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ScanSearch, Wand2 } from 'lucide-react';
import { DURATIONS, type ExpireAction } from '@/lib/durations';
import { isValidFolderName } from '@/lib/folder-names';
import '../features.css';

type Tab = 'users' | 'folders' | 'reports' | 'activity' | 'trash' | 'usage';
type Media = 'image' | 'video' | 'audio' | 'other';
type Folder = { name: string; path: string };

type U = {
  id: number;
  username: string;
  status: 'active' | 'suspended';
  expiresAt: string | null;
  expireAction: ExpireAction;
  createdAt: string | null;
  lastLogin: string | null;
  restricted: boolean;
  folders: string[] | null;
};

type Ev = { id: number; at: string; actor: string | null; action: string; target: string | null; ip: string | null; detail: string | null };
type Lock = { username: string; ip: string; n: number; until: string };

type TItem = {
  id: string; name: string; from: string; media: Media; thumb: string; view: string;
  deletedAt: string; deletedBy: string | null; daysLeft: number; restorable: boolean;
};

type Rep = {
  fileId: string; name: string; path: string; media: Media; thumb: string; view: string;
  n: number; last: string;
  items: { by: string; reason: string; note: string | null; at: string }[];
};

type FRow = { name: string; path: string; valid: boolean; suggestion: string };

type UsageResp = {
  dbBytes: number | null;
  dbLimitBytes: number;
  counts: { users: number; trash: number; reports: number; activity: number } | null;
  imagekit: Record<string, number> | null;
  imagekitError: string | null;
  period: { start: string; end: string };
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

const USAGE_KEY = 'g.usageChecked';
const USAGE_EVERY_DAYS = 30;

async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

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
const folderName = (p: string) => (p === '/' || !p ? 'root' : p.split('/').filter(Boolean).pop() || p);

const fmtBytes = (b: number) => {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
};

function usageDue(): boolean {
  try {
    const t = Number(localStorage.getItem(USAGE_KEY) || 0);
    return !t || Date.now() - t > USAGE_EVERY_DAYS * 86_400_000;
  } catch { return false; }
}

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

/* ================================================================== */
/*  shared bits                                                        */
/* ================================================================== */

function Sheet({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="gm" onClick={onClose}>
      <div className={`gm-sheet${wide ? ' wide' : ''}`} onClick={e => e.stopPropagation()}>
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

function FolderPicker({ all, value, onChange }: {
  all: Folder[]; value: string[] | null; onChange: (v: string[] | null) => void;
}) {
  const everything = value === null;
  const chosen = value ?? [];
  return (
    <div className="field">
      <label>Folders this user can see</label>
      <div className="radios">
        <label className="check-row">
          <input type="radio" name="fscope" checked={everything} onChange={() => onChange(null)} />
          <span>All folders, including ones added later</span>
        </label>
        <label className="check-row">
          <input type="radio" name="fscope" checked={!everything} onChange={() => onChange(chosen)} />
          <span>Only the folders I pick</span>
        </label>
      </div>
      {!everything && (
        <div className="fpick">
          {all.length === 0 && <span className="muted">No folders found.</span>}
          {all.map(f => (
            <label key={f.path} className="fopt">
              <input
                type="checkbox"
                checked={chosen.includes(f.path)}
                onChange={e => onChange(e.target.checked ? [...chosen, f.path] : chosen.filter(p => p !== f.path))}
              />
              <span>{f.name}</span>
            </label>
          ))}
          <div className="fpick-acts">
            <button type="button" className="btn" onClick={() => onChange(all.map(f => f.path))}>Select all</button>
            <button type="button" className="btn" onClick={() => onChange([])}>None</button>
          </div>
          {chosen.length === 0 && (
            <span className="gm-err" style={{ gridColumn: '1 / -1' }}>With no folders, this user will see nothing.</span>
          )}
        </div>
      )}
    </div>
  );
}

function MiniThumb({ media, thumb, view }: { media: Media; thumb: string; view: string }) {
  const [failed, setFailed] = useState(false);
  if (media === 'audio' || media === 'other' || (!thumb && media !== 'video')) {
    return (
      <div className={`ph${media === 'audio' ? ' ph-audio' : ''}`}>
        <span className="ph-ico">{media === 'audio' ? '♪' : '📄'}</span>
      </div>
    );
  }
  if (media === 'video' && (failed || !thumb)) {
    return <video src={`${view}#t=0.5`} preload="metadata" muted playsInline />;
  }
  if (failed) return <div className="ph"><span className="ph-ico">⚠</span></div>;
  return <img src={thumb} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/* ================================================================== */
/*  page shell                                                         */
/* ================================================================== */

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('users');
  const [folders, setFolders] = useState<Folder[]>([]);
  const [openReports, setOpenReports] = useState(0);
  const [due, setDue] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'folders' || t === 'reports' || t === 'activity' || t === 'trash' || t === 'usage') setTab(t);
    setDue(usageDue());
  }, []);

  const loadFolders = useCallback(() => {
    fetch('/api/images?folders=1')
      .then(r => (r.ok ? r.json() : { folders: [] }))
      .then((d: { folders?: Folder[] }) => setFolders(d.folders || []))
      .catch(() => {});
  }, []);
  useEffect(() => { loadFolders(); }, [loadFolders]);

  const loadCount = useCallback(() => {
    fetch('/api/admin/reports?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { open?: number } | null) => { if (d && typeof d.open === 'number') setOpenReports(d.open); })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadCount();
    const t = setInterval(loadCount, 60000);
    return () => clearInterval(t);
  }, [loadCount]);

  const switchTab = (t: Tab) => {
    setTab(t);
    const u = new URL(window.location.href);
    if (t === 'users') u.searchParams.delete('tab'); else u.searchParams.set('tab', t);
    window.history.replaceState(null, '', u);
  };

  const TABS: { key: Tab; label: string }[] = [
    { key: 'users', label: 'Users' },
    { key: 'folders', label: 'Folders' },
    { key: 'reports', label: 'Reports' },
    { key: 'activity', label: 'Activity' },
    { key: 'trash', label: 'Trash' },
    { key: 'usage', label: 'Usage' }
  ];

  return (
    <main className="wrap">
      <div className="top">
        <h1>Settings</h1>
        <span style={{ marginLeft: 'auto' }} />
        <Link href="/admin/duplicates" className="btn btn-ic"><ScanSearch size={15} /> Duplicates</Link>
        <Link href="/gallery" className="btn btn-ic"><ArrowLeft size={15} /> Gallery</Link>
      </div>

      <div className="tabs" role="tablist">
        {TABS.map(t => (
          <button key={t.key} className="tab" role="tab" aria-selected={tab === t.key} onClick={() => switchTab(t.key)}>
            {t.label}
            {t.key === 'reports' && openReports > 0 && <span className="dot">{openReports}</span>}
            {t.key === 'usage' && due && <span className="dot">!</span>}
          </button>
        ))}
      </div>

      {tab === 'users' && <UsersPanel folders={folders} />}
      {tab === 'folders' && <FoldersPanel onChange={loadFolders} />}
      {tab === 'reports' && <ReportsPanel onChange={loadCount} />}
      {tab === 'activity' && <ActivityPanel />}
      {tab === 'trash' && <TrashPanel />}
      {tab === 'usage' && <UsagePanel onChecked={() => setDue(false)} />}
    </main>
  );
}

/* ================================================================== */
/*  USERS                                                              */
/* ================================================================== */

function UsersPanel({ folders }: { folders: Folder[] }) {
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
      await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ op: 'restrict', restricted: value }) });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  const folderLabel = (f: string[] | null) =>
    f === null ? 'all folders' : f.length === 0 ? 'no folders' : f.length <= 2 ? f.map(folderName).join(', ') : `${f.length} folders`;

  return (
    <>
      <div className="tools">
        <span className="muted">{users.length} user{users.length === 1 ? '' : 's'}</span>
        <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setModal({ kind: 'create' })}>
          + New user
        </button>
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
                    {' · '}{folderLabel(u.folders)}
                    {' · '}{u.lastLogin ? `last login ${when(u.lastLogin)}` : 'never signed in'}
                  </div>
                </div>
                <div className="uacts">
                  <button className="btn" onClick={() => setModal({ kind: 'password', user: u })}>Reset password</button>
                  <button className="btn" onClick={() => setModal({ kind: 'folders', user: u })}>Folders</button>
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
    </>
  );
}

function CreateUser({ folders, onClose, onDone }: {
  folders: Folder[]; onClose: () => void; onDone: (u: string, p: string) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState(genPassword);
  const [duration, setDuration] = useState('never');
  const [action, setAction] = useState<ExpireAction>('suspend');
  const [viewOnly, setViewOnly] = useState(false);
  const [access, setAccess] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, duration, action, restricted: viewOnly, folders: access })
      });
      await onDone(username.trim().toLowerCase(), password);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title="New user" onClose={onClose} wide>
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
        <FolderPicker all={folders} value={access} onChange={setAccess} />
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

function EditFolders({ user, all, onClose, onDone }: {
  user: U; all: Folder[]; onClose: () => void; onDone: () => Promise<void>;
}) {
  const [value, setValue] = useState<string[] | null>(user.folders);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function save() {
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ op: 'folders', folders: value }) });
      await onDone();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  const stale = (user.folders || []).filter(p => !all.some(f => f.path === p));

  return (
    <Sheet title={`Folders — ${user.username}`} onClose={onClose} wide>
      {stale.length > 0 && (
        <p className="hint">
          This user still has access to {stale.length === 1 ? 'a folder' : 'folders'} that no longer exist
          ({stale.map(folderName).join(', ')}) — probably renamed in ImageKit. Tick the new name below.
        </p>
      )}
      <FolderPicker all={all} value={value} onChange={v => setValue(v === null ? null : v.filter(p => all.some(f => f.path === p)))} />
      <p className="muted" style={{ margin: 0 }}>Takes effect on their next page load or folder switch.</p>
      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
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
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ op: mode, duration, action }) });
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
      <p className="muted" style={{ margin: 0 }}>
        This removes the account and their collections permanently. It cannot be undone.
      </p>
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

/* ================================================================== */
/*  FOLDERS                                                            */
/* ================================================================== */

function FoldersPanel({ onChange }: { onChange: () => void }) {
  const [rows, setRows] = useState<FRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [renaming, setRenaming] = useState<FRow | null>(null);
  const [fixing, setFixing] = useState<FRow | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ folders: FRow[] }>('/api/admin/folders');
      setRows(d.folders);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const bad = rows.filter(r => !r.valid).length;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {rows.length} folder{rows.length === 1 ? '' : 's'}
          {bad > 0 && ` · ${bad} need${bad === 1 ? 's' : ''} renaming before uploads or restores work`}
        </span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        <b>Fix file names</b> (on each folder below) cleans names with spaces or % signs,
        or renames every file camera-style — IMG_20261212_143022.jpg, VID_…mp4. It shows a preview first.
      </p>

      {bad > 0 && (
        <p className="hint">
          ImageKit only accepts letters, numbers, <code>-</code> and <code>_</code> in folder names it writes to.
          Folders with spaces or commas still show in the gallery, but nothing can be uploaded or restored into them
          until they're renamed. Renaming here moves every file across and keeps users' access and collections.
        </p>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="ulist">
          {rows.map(r => (
            <div className="urow" key={r.path}>
              <div className="umain">
                <div className="uname">
                  {r.name}
                  {r.valid
                    ? <span className="pill pill-active">OK</span>
                    : <span className="pill pill-suspended">⚠ unsupported name</span>}
                </div>
                <div className="umeta">{r.path}</div>
              </div>
              <div className="uacts">
                <button className="btn btn-ic" onClick={() => setFixing(r)}><Wand2 size={13} /> Fix file names</button>
                <button className={`btn${r.valid ? '' : ' btn-primary'}`} onClick={() => setRenaming(r)}>Rename folder</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {renaming && (
        <RenameFolder
          row={renaming}
          onClose={() => setRenaming(null)}
          onDone={async () => { setRenaming(null); await refresh(); onChange(); }}
        />
      )}
      {fixing && <FixNames row={fixing} onClose={() => setFixing(null)} />}
    </>
  );
}

function RenameFolder({ row, onClose, onDone }: { row: FRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(row.valid ? row.name : row.suggestion);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [moved, setMoved] = useState(0);
  const [total, setTotal] = useState<number | null>(null);

  const ok = isValidFolderName(name) && name !== row.name;

  async function go() {
    setBusy(true); setErr(''); setMoved(0);
    try {
      fetch(`/api/images?count=1&folder=${encodeURIComponent(row.path)}`)
        .then(r => (r.ok ? r.json() : null))
        .then((d: { total?: number | null } | null) => { if (d && typeof d.total === 'number') setTotal(d.total); })
        .catch(() => {});

      const body = (op: string) => JSON.stringify({ op, from: row.path, to: name });
      await api('/api/admin/folders', { method: 'POST', body: body('start') });

      let count = 0;
      let stalls = 0;
      let lastError = '';
      for (let i = 0; i < 2000; i++) {
        const d = await api<{ moved: number; failed: { name: string; error: string }[]; more: boolean }>(
          '/api/admin/folders', { method: 'POST', body: body('step') }
        );
        count += d.moved;
        setMoved(count);
        if (d.failed.length) lastError = `${d.failed[0].name}: ${d.failed[0].error}`;

        if (!d.more && !d.failed.length) break;
        if (d.moved === 0) {
          if (++stalls >= 2) throw new Error(lastError || 'Some files could not be moved');
        } else {
          stalls = 0;
        }
        await sleep(250);
      }

      await api('/api/admin/folders', { method: 'POST', body: body('finish') });
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const pct = total ? Math.min(100, Math.round((moved / total) * 100)) : null;

  return (
    <Sheet title={`Rename “${row.name}”`} onClose={() => { if (!busy) onClose(); }}>
      <div className="field">
        <label>New name</label>
        <input value={name} onChange={e => setName(e.target.value.trim())} disabled={busy} autoFocus />
        {!isValidFolderName(name) && name && (
          <span className="gm-err">Only letters, numbers, “-” and “_” — no spaces or commas.</span>
        )}
      </div>

      {busy && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${pct ?? 5}%` }} /></div>
          <span className="muted">Moved {moved}{total ? ` of ${total}` : ''} files — keep this open</span>
        </div>
      )}

      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={() => void go()} disabled={busy || !ok}>
          {busy ? 'Renaming…' : 'Rename'}
        </button>
      </div>
    </Sheet>
  );
}

function FixNames({ row, onClose }: { row: FRow; onClose: () => void }) {
  const [mode, setMode] = useState<'fix' | 'camera'>('fix');
  const [examples, setExamples] = useState<{ from: string; to: string }[] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [renamed, setRenamed] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [fails, setFails] = useState<{ name: string; error: string }[]>([]);
  const [finished, setFinished] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { setExamples(null); setFinished(false); }, [mode]);

  async function preview() {
    setPreviewing(true); setErr('');
    try {
      const d = await api<{ examples: { from: string; to: string }[] }>('/api/admin/files/rename', {
        method: 'POST',
        body: JSON.stringify({ folder: row.path, mode, skip: 0, dry: true })
      });
      setExamples(d.examples);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPreviewing(false);
    }
  }

  async function run() {
    setBusy(true); setErr(''); setProcessed(0); setRenamed(0); setFails([]); setFinished(false);
    fetch(`/api/images?count=1&folder=${encodeURIComponent(row.path)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number | null } | null) => { if (d && typeof d.total === 'number') setTotal(d.total); })
      .catch(() => {});

    let skip: number | null = 0;
    let done = 0;
    let seen = 0;
    const failed: { name: string; error: string }[] = [];
    try {
      while (skip !== null) {
        const d: { renamed: number; failed: { name: string; error: string }[]; scanned: number; nextSkip: number | null } =
          await api('/api/admin/files/rename', {
            method: 'POST',
            body: JSON.stringify({ folder: row.path, mode, skip })
          });
        done += d.renamed;
        seen += d.scanned;
        failed.push(...d.failed);
        setRenamed(done);
        setProcessed(seen);
        setFails([...failed]);
        skip = d.nextSkip;
      }
      await api('/api/admin/files/rename', {
        method: 'POST',
        body: JSON.stringify({ op: 'done', folder: row.path, mode, renamed: done })
      });
      setFinished(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pct = total ? Math.min(100, Math.round((processed / total) * 100)) : null;

  return (
    <Sheet title={`Fix file names — ${row.name}`} onClose={() => { if (!busy) onClose(); }} wide>
      <div className="radios" style={{ marginBottom: 10 }}>
        <label className="check-row">
          <input type="radio" name="fixmode" checked={mode === 'fix'} onChange={() => setMode('fix')} disabled={busy} />
          <span>
            <b>Clean up broken names</b> — only files with spaces, %, or other symbols.
            <br /><span className="muted">“my photo 1%.jpg” → “my_photo_1.jpg”</span>
          </span>
        </label>
        <label className="check-row">
          <input type="radio" name="fixmode" checked={mode === 'camera'} onChange={() => setMode('camera')} disabled={busy} />
          <span>
            <b>Camera-style names</b> — every file, from the time it was added.
            <br /><span className="muted">IMG_20261212_143022.jpg · VID_20261212_143510.mp4 · AUD_….mp3</span>
          </span>
        </label>
      </div>

      {examples !== null && !busy && !finished && (
        examples.length === 0 ? (
          <p className="muted">Nothing to change here in this mode.</p>
        ) : (
          <div className="renames">
            {examples.map((e, i) => (
              <div className="rn" key={i}>
                <span className="from" title={e.from}>{e.from}</span>
                <span className="arrow">→</span>
                <span className="to">{e.to}</span>
              </div>
            ))}
          </div>
        )
      )}

      {(busy || finished) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${finished ? 100 : pct ?? 5}%` }} /></div>
          <span className="muted">
            {finished ? 'Done — ' : ''}checked {processed}{total ? ` of ${total}` : ''} · renamed {renamed}
            {fails.length ? ` · ${fails.length} failed` : ''}{busy ? ' — keep this open' : ''}
          </span>
        </div>
      )}

      {fails.length > 0 && (
        <p className="gm-err">{fails[0].name}: {fails[0].error}{fails.length > 1 ? ` (+${fails.length - 1} more)` : ''}</p>
      )}
      {err && <p className="gm-err">{err}</p>}

      <p className="muted" style={{ margin: '8px 0 0' }}>
        Links that were copied before will stop working after a rename. Collections and reports follow the new names.
      </p>

      <div className="gm-acts">
        <button className="btn" onClick={onClose} disabled={busy}>{finished ? 'Close' : 'Cancel'}</button>
        {!finished && (
          <>
            <button className="btn" onClick={() => void preview()} disabled={busy || previewing}>
              {previewing ? 'Checking…' : 'Preview'}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void run()}
              disabled={busy || examples === null || examples.length === 0}
              title={examples === null ? 'Preview first' : ''}
            >
              {busy ? 'Renaming…' : 'Rename files'}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/* ================================================================== */
/*  REPORTS                                                            */
/* ================================================================== */

const REASON_LABEL: Record<string, string> = {
  broken: "Won't load / broken",
  duplicate: 'Duplicate',
  wrong_folder: 'Wrong folder',
  remove: 'Please remove this',
  other: 'Other'
};

function ReportsPanel({ onChange }: { onChange: () => void }) {
  const [reports, setReports] = useState<Rep[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<Rep | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ reports: Rep[] }>('/api/admin/reports');
      setReports(d.reports);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(op: 'dismiss' | 'trash', r: Rep) {
    setBusy(r.fileId);
    try {
      await api('/api/admin/reports', { method: 'POST', body: JSON.stringify({ op, fileId: r.fileId }) });
      await refresh();
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <>
      <div className="tools">
        <span className="muted">{reports.length} file{reports.length === 1 ? '' : 's'} reported</span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="muted" style={{ margin: '-4px 0 12px' }}>
        Users report from the flag button in the viewer. As admin you don't see that button — you have the trash button instead.
      </p>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="muted">No open reports. 🎉</p>
      ) : (
        <div className="rlist">
          {reports.map(r => (
            <div className="rcard" key={r.fileId}>
              <div className="rmedia"><MiniThumb media={r.media} thumb={r.thumb} view={r.view} /></div>
              <div className="rbody">
                <span className="rname">
                  {r.name} {r.n > 1 && <span className="dot">{r.n}</span>}
                </span>
                <span className="muted">in {folderName(r.path.slice(0, r.path.lastIndexOf('/')) || '/')}</span>
                <div className="reasons">
                  {r.items.map((i, k) => (
                    <div className="r" key={k}>
                      <b>{REASON_LABEL[i.reason] || i.reason}</b> — {i.by}
                      <span className="muted"> · {when(i.at)}</span>
                      {i.note && <div style={{ marginTop: 3, opacity: .85 }}>“{i.note}”</div>}
                    </div>
                  ))}
                </div>
                <div className="racts">
                  {r.view && <a className="btn" href={r.view} target="_blank" rel="noopener noreferrer">Open</a>}
                  <button className="btn" disabled={busy === r.fileId} onClick={() => void act('dismiss', r)}>Dismiss</button>
                  <button className="btn btn-danger" disabled={busy === r.fileId} onClick={() => setConfirm(r)}>Move to Trash</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirm && (
        <Sheet title="Move this file to Trash?" onClose={() => { if (!busy) setConfirm(null); }}>
          <p className="muted" style={{ margin: 0 }}>
            “{confirm.name}” leaves the gallery. You can restore it from the Trash tab for 30 days.
          </p>
          <div className="gm-acts">
            <button className="btn" onClick={() => setConfirm(null)} disabled={!!busy}>Cancel</button>
            <button className="btn btn-danger" disabled={!!busy} onClick={() => void act('trash', confirm)}>
              {busy ? 'Moving…' : 'Move to Trash'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ================================================================== */
/*  ACTIVITY                                                           */
/* ================================================================== */

const LABEL: Record<string, string> = {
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
  folder_rename: 'renamed a folder to',
  file_rename: 'renamed',
  file_trash: 'moved to trash',
  file_restore: 'restored from trash',
  file_purge: 'permanently deleted',
  file_upload: 'uploaded',
  file_version_link: 'linked as versions:',
  file_version_main: 'changed the main version to',
  file_version_unlink: 'unlinked a version:',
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
  { key: 'users', label: 'Users', match: a => a.startsWith('user_') || a === 'unlock' },
  { key: 'files', label: 'Files', match: a => a.startsWith('file_') || a === 'trash_empty' || a === 'folder_rename' },
  { key: 'reports', label: 'Reports', match: a => a.startsWith('report_') }
];

const isAdminAction = (a: string) =>
  a.startsWith('user_') || a.startsWith('file_') || a === 'trash_empty' || a === 'unlock' ||
  a === 'report_dismiss' || a === 'report_trash' || a === 'folder_rename';

function ActivityPanel() {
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
                <b>{l.username}</b> from <code>{l.ip}</code> · {l.n} wrong tries · until{' '}
                {new Date(l.until).toLocaleTimeString()}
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
                <b>{e.actor || '—'}</b>{' '}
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

/* ================================================================== */
/*  TRASH                                                              */
/* ================================================================== */

function TrashPanel() {
  const [items, setItems] = useState<TItem[]>([]);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<{ op: 'purge' | 'empty'; ids: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ items: TItem[]; retentionDays: number }>('/api/admin/trash');
      setItems(d.items);
      setDays(d.retentionDays);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(op: 'restore' | 'purge' | 'empty', ids: string[]) {
    setBusy(true);
    try {
      const d = await api<{ done: string[]; failed: { id: string; error: string }[] }>('/api/admin/trash', {
        method: 'POST',
        body: JSON.stringify({ op, ids })
      });
      if (d.failed?.length) {
        setErr(`${d.failed.length} could not be ${op === 'restore' ? 'restored' : 'deleted'}: ${d.failed[0].error}`);
      } else {
        setErr('');
      }
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const restorable = items.filter(i => i.restorable);

  return (
    <>
      <div className="tools">
        <span className="muted">{items.length} in trash · removed for good after {days} days</span>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn" disabled={!restorable.length || busy} onClick={() => void act('restore', restorable.map(i => i.id))}>
          Restore all
        </button>
        <button className="btn btn-danger" disabled={!items.length || busy} onClick={() => setConfirm({ op: 'empty', ids: [] })}>
          Empty trash
        </button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="muted">Trash is empty.</p>
      ) : (
        <div className="tgrid">
          {items.map(t => (
            <div className="titem" key={t.id}>
              <div className="tmedia"><MiniThumb media={t.media} thumb={t.thumb} view={t.view} /></div>
              <div className="tbody">
                <span className="tname" title={t.name}>{t.name}</span>
                <span className="muted">from {folderName(t.from)}</span>
                <span className="muted">
                  {t.daysLeft} day{t.daysLeft === 1 ? '' : 's'} left{t.deletedBy ? ` · by ${t.deletedBy}` : ''}
                </span>
                {!t.restorable && (
                  <span className="warn-text">“{folderName(t.from)}” no longer has a valid name — see Folders tab</span>
                )}
              </div>
              <div className="tacts">
                <button className="btn" disabled={busy || !t.restorable} onClick={() => void act('restore', [t.id])}>Restore</button>
                <button className="btn btn-danger" disabled={busy} onClick={() => setConfirm({ op: 'purge', ids: [t.id] })}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirm && (
        <Sheet
          title={confirm.op === 'empty' ? `Empty the trash (${items.length})?` : 'Delete this file forever?'}
          onClose={() => { if (!busy) setConfirm(null); }}
        >
          <p className="muted" style={{ margin: 0 }}>
            This removes the files from ImageKit for good, and from everyone's collections. It cannot be undone.
          </p>
          <div className="gm-acts">
            <button className="btn" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => void act(confirm.op, confirm.ids)}>
              {busy ? 'Deleting…' : 'Delete forever'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ================================================================== */
/*  USAGE                                                              */
/* ================================================================== */

const IK_LABEL: Record<string, string> = {
  bandwidthBytes: 'Bandwidth used',
  mediaLibraryStorageBytes: 'Media library storage',
  originalCacheStorageBytes: 'Original cache storage',
  videoProcessingUnitsCount: 'Video processing units',
  extensionUnitsCount: 'Extension units'
};

function UsagePanel({ onChecked }: { onChecked: () => void }) {
  const [data, setData] = useState<UsageResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [lastChecked, setLastChecked] = useState<number>(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<UsageResp>('/api/admin/usage'));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    try { setLastChecked(Number(localStorage.getItem(USAGE_KEY) || 0)); } catch {}
  }, [refresh]);

  function markChecked() {
    const t = Date.now();
    try { localStorage.setItem(USAGE_KEY, String(t)); } catch {}
    setLastChecked(t);
    onChecked();
  }

  const dbPct = data?.dbBytes ? Math.min(100, (data.dbBytes / data.dbLimitBytes) * 100) : 0;
  const daysAgo = lastChecked ? Math.floor((Date.now() - lastChecked) / 86_400_000) : null;
  const overdue = daysAgo === null || daysAgo > USAGE_EVERY_DAYS;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {daysAgo === null ? 'Dashboards never reviewed here' : `Dashboards last reviewed ${daysAgo === 0 ? 'today' : `${daysAgo} day${daysAgo === 1 ? '' : 's'} ago`}`}
        </span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      {overdue && (
        <p className="hint">
          All three services are on free plans. Once a month, open each dashboard below and check nothing is close to
          its limit — ImageKit bandwidth usually fills first if videos get watched a lot.
        </p>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <div className="ucards">
          <div className="ucard">
            <div className="uc-title">Database (Neon)</div>
            {data.dbBytes !== null ? (
              <>
                <div className="uc-big">{fmtBytes(data.dbBytes)}</div>
                <div className="progress-bar"><i style={{ width: `${Math.max(2, dbPct)}%` }} /></div>
                <div className="muted">{dbPct.toFixed(1)}% of the 1 GB free storage</div>
              </>
            ) : (
              <div className="muted">Not available</div>
            )}
            {data.counts && (
              <div className="uc-list">
                <span>{data.counts.users} users</span>
                <span>{data.counts.activity} log entries</span>
                <span>{data.counts.trash} in trash</span>
                <span>{data.counts.reports} open reports</span>
              </div>
            )}
          </div>

          <div className="ucard">
            <div className="uc-title">ImageKit · {data.period.start} → {data.period.end}</div>
            {data.imagekit && Object.keys(data.imagekit).length > 0 ? (
              <div className="uc-rows">
                {Object.entries(data.imagekit).map(([k, v]) => (
                  <div className="uc-row" key={k}>
                    <span>{IK_LABEL[k] || k}</span>
                    <b>{k.endsWith('Bytes') ? fmtBytes(v) : v.toLocaleString()}</b>
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted">
                Couldn't read usage from ImageKit{data.imagekitError ? ` (${data.imagekitError})` : ''}. Check the dashboard instead.
              </div>
            )}
            <div className="muted" style={{ marginTop: 6 }}>Compare these with your plan's limits in the ImageKit dashboard.</div>
          </div>
        </div>
      )}

      <div className="ucard" style={{ marginTop: 10 }}>
        <div className="uc-title">Dashboards</div>
        <div className="uc-links">
          <a className="btn" href="https://imagekit.io/dashboard" target="_blank" rel="noopener noreferrer">ImageKit ↗</a>
          <a className="btn" href="https://console.neon.tech" target="_blank" rel="noopener noreferrer">Neon ↗</a>
          <a className="btn" href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer">Vercel ↗</a>
          <button className="btn btn-primary" onClick={markChecked} style={{ marginLeft: 'auto' }}>✓ I checked them</button>
        </div>
      </div>
    </>
  );
}