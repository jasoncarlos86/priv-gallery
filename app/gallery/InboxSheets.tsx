'use client';

import { useEffect, useState } from 'react';
import { EyeOff, Inbox, Lock } from 'lucide-react';
import { isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { makePoster } from '@/lib/poster-client';
import { indexNew, type ToIndex } from '@/lib/autoindex-client';
import { GroupPicker } from './GroupSheets';
import type { Folder } from './types';

export type Moved = { id: string; was?: string; path: string; media: string; src: string };

/** A picture from a (CORS-enabled) address as a Blob, through a canvas. */
function imageBlob(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d')?.drawImage(img, 0, 0);
        c.toBlob(b => (b ? resolve(b) : reject(new Error('no picture'))), 'image/jpeg', 0.9);
      } catch (e) { reject(e as Error); }
    };
    img.onerror = () => reject(new Error('could not load the picture'));
    img.src = url;
  });
}

/** Thumbnails for videos, and everything ready for Similar, smart search and tags. What fails can be done later from Settings. */
export async function prepareMoved(moved: Moved[], say: (t: string) => void): Promise<void> {
  const toIndex: ToIndex[] = [];
  for (let i = 0; i < moved.length; i++) {
    const m = moved[i];
    say(`Preparing ${i + 1} of ${moved.length}…`);
    try {
      if (m.media === 'video') toIndex.push({ fileId: m.id, blob: await makePoster(m.src, m.path, undefined, m.id) });
      else if (m.media === 'image') toIndex.push({ fileId: m.id, blob: await imageBlob(m.src) });
    } catch { /* later */ }
  }
  if (toIndex.length) await indexNew(toIndex, say).catch(() => {});
}

/** Inbox → a folder (and groups): renamed camera-style, thumbnails made, prepared for Similar & tags. */
export function FileInboxSheet({ ids: picked, locks, duplicates, folders, onClose, onDone }: {
  ids: string[];
  /** Locked files, and whether they are hidden too. */
  locks: Map<string, boolean>;
  /** Which of all inbox files still wait for a decision as a duplicate. */
  duplicates: Set<string>;
  folders: Folder[];
  onClose: () => void;
  onDone: (n: number, folder: string, grouped: number, ids: string[]) => void;
}) {
  const twins = picked.filter(id => duplicates.has(id)).length;
  const [without, setWithout] = useState(twins > 0 && twins < picked.length);
  const ids = without ? picked.filter(id => !duplicates.has(id)) : picked;
  const hidden = ids.filter(id => locks.get(id) === true).length, locked = ids.filter(id => locks.get(id) === false).length;
  const writable = folders.filter(f => isValidFolderPath(f.path));
  const [target, setTarget] = useState(writable[0]?.path ?? '__new');
  const [newName, setNewName] = useState('');
  const [byPost, setByPost] = useState(true);
  const [group, setGroup] = useState('__main');
  const [groupName, setGroupName] = useState('');
  const [rename, setRename] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => { setGroup('__main'); setGroupName(''); }, [target]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  const creating = target === '__new';
  const safe = safeFolderName(newName);

  async function go() {
    if (creating && !safe) return setErr('Give the new board a name');
    if (!byPost && group === '__new' && !groupName.trim()) return setErr('Give the new group a name');
    setBusy(true); setErr(''); setMsg('Moving…');
    try {
      // a big set goes in parts, so no single request runs out of time
      const d: { moved: Moved[]; failed: { error: string }[]; folder: string; grouped: number } = { moved: [], failed: [], folder: '', grouped: 0 };
      for (let at = 0; at < ids.length; at += 100) {
        if (at) setMsg(`Moving… ${at} of ${ids.length}`);
        const r = await fetch('/api/admin/inbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'file', ids: ids.slice(at, at + 100), rename, byPost,
            to: d.folder || (creating ? '' : target), newFolder: creating && !d.folder ? safe : '',
            group: byPost ? '__main' : group, groupName: groupName.trim()
          })
        });
        const part = (await r.json().catch(() => ({}))) as { moved?: Moved[]; failed?: { error: string }[]; folder?: string; grouped?: number; error?: string };
        if (!r.ok) {
          if (!d.moved.length) throw new Error(part.error || 'Could not file them');
          d.failed.push({ error: part.error || 'Could not file them' });
          break;
        }
        d.moved.push(...(part.moved ?? [])); d.failed.push(...(part.failed ?? []));
        d.folder = part.folder || d.folder; d.grouped += part.grouped ?? 0;
      }
      const moved = d.moved ?? [];

      await prepareMoved(moved, setMsg);

      if (d.failed?.length && !moved.length) throw new Error(d.failed[0].error);
      onDone(moved.length, d.folder || '', d.grouped ?? 0, moved.map(m => m.was ?? m.id));
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
      setMsg('');
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 className="sheet-title"><Inbox size={18} /> File {ids.length} {ids.length === 1 ? 'file' : 'files'}</h3>

        {twins > 0 && (
          <label className="check-row dup-row">
            <input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} disabled={busy || twins === picked.length} />
            <span><b>Leave out {twins} {twins === 1 ? 'duplicate' : 'duplicates'}</b><br /><span className="muted">{twins === picked.length ? 'Everything you picked seems to be in the gallery already.' : 'They stay in the inbox until you decide about them.'}</span></span>
          </label>
        )}

        {locked + hidden > 0 && (
          <p className="lock-note">
            {locked > 0 && <span><Lock size={15} /> {locked} locked</span>}
            {hidden > 0 && <span><EyeOff size={15} /> {hidden} hidden</span>}
            <small className="muted">They stay that way on the board.</small>
          </p>
        )}

        <div className="field">
          <label>Into board</label>
          <select value={target} onChange={e => setTarget(e.target.value)} disabled={busy}>
            {writable.map(f => <option key={f.path} value={f.path}>{f.name}</option>)}
            <option value="__new">+ New board…</option>
          </select>
        </div>
        {creating && (
          <div className="field">
            <label>New board name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} disabled={busy} autoFocus placeholder="e.g. Grok December" />
            {newName && <span className="muted">Will be created as “{safe || '…'}”</span>}
          </div>
        )}

        <label className="check-row">
          <input type="checkbox" checked={byPost} onChange={e => setByPost(e.target.checked)} disabled={busy} />
          <span>
            <b>One group per Grok post</b>
            <br /><span className="muted">Named from the prompt, with the full prompt under the heading. Files without a post go to the main board.</span>
          </span>
        </label>

        {!byPost && (
          <GroupPicker
            folder={creating ? '' : target}
            value={group}
            onChange={setGroup}
            newName={groupName}
            onNewName={setGroupName}
            disabled={busy}
          />
        )}

        <label className="check-row">
          <input type="checkbox" checked={rename} onChange={e => setRename(e.target.checked)} disabled={busy} />
          <span><b>Camera-style names</b> <span className="muted">— IMG_20261220_143022.jpg · VID_…</span></span>
        </label>

        {msg && <p className="muted">{msg}</p>}
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void go()} disabled={busy}>{busy ? 'Working…' : 'File them'}</button>
        </div>
      </div>
    </div>
  );
}