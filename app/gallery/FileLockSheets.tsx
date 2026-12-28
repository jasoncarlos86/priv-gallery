'use client';

import { useEffect, useState } from 'react';
import { EyeOff, Lock, LockOpen } from 'lucide-react';
import type { Item } from './types';

type Group = { id: string; name: string; hides: boolean; admitted: string[]; isDefault: boolean; hasCode: boolean; files: number };

const randomCode = () => Math.random().toString(36).slice(2, 8);

/** Admin: lock the selected files — default code, an existing code, or a new one — and pick who's let in. */
export function LockFilesSheet({ ids, fileGroup, inbox, onClose, onDone }: {
  ids: string[];
  /** Lock a whole folder group instead of single files. */
  fileGroup?: { id: string; name: string };
  /** They wait in the inbox: the lock goes with them to whatever board they're filed into. */
  inbox?: boolean;
  onClose: () => void;
  onDone: (hidden: boolean) => void;
}) {
  const [hide, setHide] = useState(false);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [users, setUsers] = useState<string[]>([]);
  const [mode, setMode] = useState<'default' | 'existing' | 'new'>('default');
  const [existing, setExisting] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    fetch('/api/admin/filelocks', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Could not load'))))
      .then((d: { groups: Group[]; users: string[] }) => {
        setGroups(d.groups);
        setUsers(d.users);
        const others = d.groups.filter(g => !g.isDefault && !g.hides);
        if (others[0]) setExisting(others[0].id);
      })
      .catch(e => setErr((e as Error).message));
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  const def = groups?.find(g => g.isDefault && g.hasCode);
  const others = groups?.filter(g => !g.isDefault && !g.hides) ?? [];
  const needsCode = !hide && ((mode === 'default' && !def) || mode === 'new');

  // everyone on the list of hidden files is shown ticked, because this list replaces the old one
  function choose(h: boolean) {
    setHide(h); setErr('');
    setPicked(new Set(h ? groups?.find(g => g.hides)?.admitted ?? [] : []));
  }

  async function go() {
    if (needsCode && code.trim().length < 4) return setErr('Use a code of 4 or more characters');
    setBusy(true); setErr('');
    try {
      // a very big set goes in parts; the later parts use the lock the first one made
      let made = '';
      for (let at = 0; at === 0 || at < ids.length; at += 500) {
        const r = await fetch('/api/admin/filelocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'lock', ids: ids.slice(at, at + 500), fileGroupId: fileGroup?.id,
            group: hide ? 'hide' : made || (mode === 'existing' ? existing : mode),
            code: needsCode && !made ? code.trim() : undefined,
            name: !hide && mode === 'new' ? name : undefined,
            users: [...picked]
          })
        });
        const d = (await r.json().catch(() => ({}))) as { error?: string; groupId?: string };
        if (!r.ok) throw new Error(d.error || 'Could not lock');
        made = d.groupId || '';
      }
      onDone(hide);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet wide" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Lock size={18} /> {fileGroup ? `Lock the group “${fileGroup.name}”` : `Lock ${ids.length} ${ids.length === 1 ? 'file' : 'files'}`}
        </h3>
        <div className="lockkind" role="radiogroup" aria-label="How">
          <button type="button" role="radio" aria-checked={!hide} disabled={busy} onClick={() => choose(false)}><Lock size={20} /><b>Lock</b><small>Others see a blurred picture and need a code</small></button>
          <button type="button" role="radio" aria-checked={hide} disabled={busy} onClick={() => choose(true)}><EyeOff size={20} /><b>Lock and hide</b><small>Others can’t tell that it is there</small></button>
        </div>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          {hide ? inbox ? 'Nobody but you sees the inbox. On the board you file them into, others won’t see them at all, and no notice is sent about them.' : 'No blur, no lock and no code: it is left out of boards, search, tags and counts. You still see it, marked “Hidden”.' : fileGroup
            ? 'Every file in this group — and any you add to it later — is locked. They stay where they are; others see one blurred row and need the code.'
            : inbox ? 'Nobody but you sees the inbox. The lock goes with them: on the board you file them into, others see a blurred picture and need the code.'
            : 'They stay where they are. Everyone else sees them heavily blurred with a lock, and needs the code to open them.'}
        </p>

        {!groups ? <p className="muted">Loading…</p> : (
          <>
            {!hide && <div className="radios" style={{ marginBottom: 10 }}>
              <label className="check-row">
                <input type="radio" name="lockmode" checked={mode === 'default'} onChange={() => setMode('default')} disabled={busy} />
                <span>
                  <b>The default code</b>
                  <br /><span className="muted">{def ? `Set in Settings → Folders → Locked files (${def.files} files use it).` : 'Not set yet — choose it below; it’s saved as the default.'}</span>
                </span>
              </label>
              {others.length > 0 && (
                <label className="check-row">
                  <input type="radio" name="lockmode" checked={mode === 'existing'} onChange={() => setMode('existing')} disabled={busy} />
                  <span>
                    <b>The same code as</b>{' '}
                    <select value={existing} onChange={e => { setExisting(e.target.value); setMode('existing'); }} disabled={busy}>
                      {others.map(g => <option key={g.id} value={g.id}>{g.name} ({g.files})</option>)}
                    </select>
                  </span>
                </label>
              )}
              <label className="check-row">
                <input type="radio" name="lockmode" checked={mode === 'new'} onChange={() => setMode('new')} disabled={busy} />
                <span><b>A new code</b> <span className="muted">— just for these and any you add to it later</span></span>
              </label>
            </div>}

            {!hide && mode === 'new' && (
              <div className="field">
                <label>Name (only you see it)</label>
                <input value={name} onChange={e => setName(e.target.value.slice(0, 60))} placeholder="e.g. Private set" disabled={busy} />
              </div>
            )}
            {needsCode && (
              <div className="field">
                <label>{mode === 'default' ? 'Default code' : 'Code'}</label>
                <div className="field-row">
                  <input value={code} onChange={e => setCode(e.target.value.slice(0, 64))} autoComplete="off" placeholder="4 or more characters" disabled={busy} />
                  <button type="button" className="btn" onClick={() => setCode(randomCode())} disabled={busy}>Generate</button>
                </div>
                <span className="muted">Note it down — it isn’t shown again.</span>
              </div>
            )}

            <div className="field">
              <label>{hide ? 'People who can still see hidden files (all of them)' : 'Can see them without a code — no blur, no notice'}</label>
              {users.length === 0 ? <span className="muted">No users yet.</span> : (
                <div className="fpick">
                  {users.map(u => (
                    <label key={u} className="fopt">
                      <input
                        type="checkbox"
                        checked={picked.has(u)}
                        disabled={busy}
                        onChange={e => setPicked(prev => { const n = new Set(prev); if (e.target.checked) n.add(u); else n.delete(u); return n; })}
                      />
                      <span>{u}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void go()} disabled={busy || !groups}>{busy ? 'Saving…' : hide ? 'Lock and hide' : 'Lock'}</button>
        </div>
      </div>
    </div>
  );
}

/** A person taps a locked file: one code opens every file that uses it. */
export function UnlockFileSheet({ item, onClose, onUnlocked }: {
  item: Item;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/filelocks/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: item.lockGroup, code })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not check the code');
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
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><LockOpen size={18} /> Unlock</h3>
        <p className="muted" style={{ margin: '-4px 0 12px' }}>
          Enter the code. It opens this file and every other one locked with the same code — you only need to do this once.
        </p>
        <form onSubmit={submit}>
          <div className="field">
            <label>Code</label>
            <input type="password" value={code} onChange={e => setCode(e.target.value.slice(0, 64))} autoFocus autoComplete="off" disabled={busy} />
          </div>
          {err && <p className="gm-err">{err}</p>}
          <div className="gm-acts">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Unlock'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}