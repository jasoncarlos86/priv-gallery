'use client';

import { useState } from 'react';
import { DURATIONS, type ExpireAction } from '@/lib/durations';
import { api, genPassword, copyText, folderName, Sheet, type Folder } from './ui';

export type U = {
  id: number;
  username: string;
  status: 'active' | 'suspended' | 'pending';
  expiresAt: string | null;
  expireAction: ExpireAction;
  createdAt: string | null;
  lastLogin: string | null;
  restricted: boolean;
  folders: string[] | null;
};

function ExpiryFields({ duration, setDuration, action, setAction }: {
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
        <input value={value} onChange={e => setValue(e.target.value)} autoComplete="new-password" required minLength={8} maxLength={200} />
        <button type="button" className="btn" onClick={() => setValue(genPassword())}>Generate</button>
      </div>
    </div>
  );
}

export function FolderPicker({ all, value, onChange }: {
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

export function CreateUser({ folders, onClose, onDone }: {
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

export function EditFolders({ user, all, onClose, onDone }: {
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

export function ResetPassword({ user, onClose, onDone }: { user: U; onClose: () => void; onDone: (p: string) => Promise<void> }) {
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

export function SetExpiry({ user, mode, onClose, onDone }: {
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

export function DeleteUser({ user, onClose, onDone }: { user: U; onClose: () => void; onDone: () => Promise<void> }) {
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
        This removes the account and their collections permanently. The username stays reserved for security. It cannot be undone.
      </p>
      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" onClick={() => void go()} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
      </div>
    </Sheet>
  );
}

export function Shown({ username, password, title, onClose }: {
  username: string; password: string; title: string; onClose: () => void;
}) {
  const [done, setDone] = useState(false);
  const text = `Username: ${username}\nPassword: ${password}`;
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted" style={{ margin: '0 0 10px' }}>Send these to the person. The password is not shown again.</p>
      <div className="cred">Username: {username}<br />Password: {password}</div>
      <div className="gm-acts">
        <button className="btn" onClick={async () => { await copyText(text); setDone(true); }}>{done ? '✓ Copied' : 'Copy both'}</button>
        <button className="btn btn-primary" onClick={onClose}>Done</button>
      </div>
    </Sheet>
  );
}