'use client';

import { useEffect, useState } from 'react';
import { FolderTree, Pencil, ArrowUp, ArrowDown, Trash2, Lock, LockOpen } from 'lucide-react';
import './groups.css';

type G = { id: string; name: string; n: number };

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not save');
  return d as { groupId?: string };
}

export async function loadGroups(folder: string): Promise<G[]> {
  if (!folder) return [];
  const r = await fetch(`/api/admin/groups?folder=${encodeURIComponent(folder)}`, { cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  return (d as { groups?: G[] }).groups ?? [];
}

/** Put files in a group: an existing one, a new one, or the main folder (no group). */
export async function assignGroup(folder: string, ids: string[], choice: string, newName: string): Promise<void> {
  if (!ids.length || !choice) return;
  if (choice === '__main') { await post({ op: 'ungroup', ids }); return; }
  if (choice === '__new') { await post({ op: 'assign', folder, ids, name: newName }); return; }
  await post({ op: 'assign', folder, ids, groupId: choice });
}

/** A group picker — used in the upload window, the inbox and the Group… sheet. */
export function GroupPicker({ folder, value, onChange, newName, onNewName, disabled, mainLabel = 'Main folder (no group)' }: {
  folder: string;
  value: string;
  onChange: (v: string) => void;
  newName: string;
  onNewName: (v: string) => void;
  disabled?: boolean;
  mainLabel?: string;
}) {
  const [groups, setGroups] = useState<G[]>([]);

  useEffect(() => {
    let alive = true;
    void loadGroups(folder).then(g => { if (alive) setGroups(g); });
    return () => { alive = false; };
  }, [folder]);

  return (
    <div className="field">
      <label>Group</label>
      <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
        <option value="__main">{mainLabel}</option>
        {groups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.n})</option>)}
        <option value="__new">+ New group…</option>
      </select>
      {value === '__new' && (
        <input
          value={newName}
          onChange={e => onNewName(e.target.value.slice(0, 60))}
          placeholder="e.g. Beach day"
          disabled={disabled}
          autoFocus
        />
      )}
    </div>
  );
}

/** Select → Group…: move the picked files into a group of this folder. */
export function GroupSheet({ folder, ids, onClose, onDone }: {
  folder: string;
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [choice, setChoice] = useState('__new');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function go() {
    if (choice === '__new' && !name.trim()) return setErr('Give the new group a name');
    setBusy(true); setErr('');
    try {
      await assignGroup(folder, ids, choice, name.trim());
      onDone();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 className="sheet-title"><FolderTree size={18} /> Group {ids.length} {ids.length === 1 ? 'file' : 'files'}</h3>
        <GroupPicker
          folder={folder}
          value={choice}
          onChange={setChoice}
          newName={name}
          onNewName={setName}
          disabled={busy}
          mainLabel="Main folder — take them out of any group"
        />
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void go()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

/** Admin tools on a group heading: lock, rename, move up/down, delete. */
export function GroupTools({ id, name, first, last, locked, onLock, onChanged, onError }: {
  id: string;
  name: string;
  first: boolean;
  last: boolean;
  locked: boolean;
  onLock: () => void;
  onChanged: () => void;
  onError: (msg: string) => void;
}) {
  const run = async (body: Record<string, unknown>) => {
    try { await post(body); onChanged(); } catch (e) { onError((e as Error).message); }
  };

  const unlock = async () => {
    if (!window.confirm(`Unlock the group “${name}”? Everyone will see its files normally.`)) return;
    const r = await fetch('/api/admin/filelocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'unlock_file_group', fileGroupId: id })
    });
    if (r.ok) onChanged(); else onError('Could not unlock the group');
  };

  return (
    <span className="gtools">
      {locked ? (
        <button className="locked" title="Locked — tap to unlock the group" aria-label={`Unlock ${name}`} onClick={() => void unlock()}>
          <Lock size={13} />
        </button>
      ) : (
        <button title="Lock the whole group" aria-label={`Lock ${name}`} onClick={onLock}>
          <LockOpen size={13} />
        </button>
      )}
      <button
        title="Rename"
        aria-label={`Rename ${name}`}
        onClick={() => {
          const n = window.prompt('Group name', name);
          if (n && n.trim() && n.trim() !== name) void run({ op: 'rename', groupId: id, name: n });
        }}
      >
        <Pencil size={13} />
      </button>
      <button title="Move up" aria-label="Move up" disabled={first} onClick={() => void run({ op: 'move', groupId: id, dir: -1 })}>
        <ArrowUp size={13} />
      </button>
      <button title="Move down" aria-label="Move down" disabled={last} onClick={() => void run({ op: 'move', groupId: id, dir: 1 })}>
        <ArrowDown size={13} />
      </button>
      <button
        className="danger"
        title="Delete the group (the files stay in the folder)"
        aria-label={`Delete ${name}`}
        onClick={() => {
          if (window.confirm(`Delete the group “${name}”? Its files stay in the folder.`)) void run({ op: 'delete', groupId: id });
        }}
      >
        <Trash2 size={13} />
      </button>
    </span>
  );
}