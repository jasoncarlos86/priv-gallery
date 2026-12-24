'use client';

import { useEffect, useState } from 'react';
import { Lock, FolderPlus, FolderInput } from 'lucide-react';
import { isConnectedPath, isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import type { Folder } from './types';

async function post<T = Record<string, unknown>>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Request failed (${r.status})`);
  return d as T;
}

function useEscape(onClose: () => void, busy: boolean) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, busy]);
}

/* ---------- a locked folder asks for its code ---------- */
export function UnlockSheet({ folder, onClose, onUnlocked }: {
  folder: Folder;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEscape(onClose, busy);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true); setErr('');
    try {
      await post('/api/folders/unlock', { path: folder.path, code });
      onUnlocked();
    } catch (x) {
      setErr((x as Error).message);
      setCode('');
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Lock size={18} /> {folder.name} is locked</h3>
        <p className="muted" style={{ margin: '-4px 0 12px' }}>Enter the code to open it. You only need to do this once.</p>
        <form onSubmit={submit}>
          <div className="field">
            <label>Code</label>
            <input
              type="password"
              value={code}
              onChange={e => setCode(e.target.value.slice(0, 64))}
              autoFocus
              autoComplete="off"
              disabled={busy}
            />
          </div>
          {err && <p className="gm-err">{err}</p>}
          <div className="gm-acts">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Open'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- admin: a new empty folder ---------- */
export function NewFolderSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (path: string) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEscape(onClose, busy);
  const safe = safeFolderName(name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!safe) return;
    setBusy(true); setErr('');
    try {
      const d = await post<{ path: string }>('/api/admin/folders', { op: 'create', name: safe });
      onCreated(d.path);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><FolderPlus size={18} /> New folder</h3>
        <form onSubmit={submit}>
          <div className="field">
            <label>Name</label>
            <input value={name} onChange={e => setName(e.target.value)} autoFocus placeholder="e.g. 18 Dec 2026" disabled={busy} />
            {name && <span className="muted">Will be created as “{safe || '…'}”</span>}
          </div>
          {err && <p className="gm-err">{err}</p>}
          <div className="gm-acts">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !safe}>{busy ? 'Creating…' : 'Create'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- admin: move selected files to another folder ---------- */
export function MoveSheet({ ids, folders, current, onClose, onMoved }: {
  ids: string[];
  folders: Folder[];
  current: string | null;
  onClose: () => void;
  onMoved: (moved: string[], to: string) => void;
}) {
  const choices = folders.filter(f => f.path !== current);
  const firstOk = choices.find(f => isValidFolderPath(f.path))?.path ?? '__new';
  const [target, setTarget] = useState(firstOk);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEscape(onClose, busy);

  const creating = target === '__new';
  const safe = safeFolderName(newName);

  async function go() {
    setBusy(true); setErr('');
    try {
      let to = target;
      if (creating) {
        if (!safe) throw new Error('Give the new folder a name');
        to = (await post<{ path: string }>('/api/admin/folders', { op: 'create', name: safe })).path;
      }
      const d = await post<{ moved: string[]; failed: { id: string; error: string }[] }>('/api/admin/files/move', { ids, to });
      if (d.failed.length) {
        setErr(`${d.failed.length} could not be moved: ${d.failed[0].error}`);
        setBusy(false);
        if (d.moved.length) onMoved(d.moved, to);
        return;
      }
      onMoved(d.moved, to);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <FolderInput size={18} /> Move {ids.length} {ids.length === 1 ? 'file' : 'files'}
        </h3>
        <div className="field">
          <label>To folder</label>
          <select value={target} onChange={e => setTarget(e.target.value)} disabled={busy}>
            {choices.map(f => {
              const ok = isValidFolderPath(f.path);
              return (
                <option key={f.path} value={f.path} disabled={!ok}>
                  {f.locked ? '🔒 ' : ''}{f.name}{ok ? '' : isConnectedPath(f.path) ? ' (a friend’s own account)' : ' (rename first)'}
                </option>
              );
            })}
            <option value="__new">+ New folder…</option>
          </select>
        </div>
        {creating && (
          <div className="field">
            <label>New folder name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} autoFocus disabled={busy} />
            {newName && <span className="muted">Will be created as “{safe || '…'}”</span>}
          </div>
        )}
        <p className="muted" style={{ margin: 0 }}>Likes, comments and collections move with the files.</p>
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void go()} disabled={busy || (creating && !safe)}>
            {busy ? 'Moving…' : 'Move'}
          </button>
        </div>
      </div>
    </div>
  );
}