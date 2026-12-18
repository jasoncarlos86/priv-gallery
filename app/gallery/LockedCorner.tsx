'use client';

import { useEffect, useState } from 'react';
import { Lock, LockOpen, ChevronRight } from 'lucide-react';

export type Corner = { path: string; count: number; more: boolean; open: boolean; previews: string[] };

export const isCornerPath = (p: string | null): p is string => !!p && p.endsWith('/_locked');
export const parentOfCorner = (p: string) => p.slice(0, -'/_locked'.length);

/** The tile at the top of a folder: how many locked items, and the way in. */
export function CornerTile({ corner, onOpen }: { corner: Corner; onOpen: () => void }) {
  const n = `${corner.count}${corner.more ? '+' : ''}`;
  return (
    <button
      onClick={onOpen}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: 10, marginBottom: 12,
        borderRadius: 14, border: `1px ${corner.open ? 'solid' : 'dashed'} #ffffff2a`, background: '#161616',
        color: '#eee', cursor: 'pointer', textAlign: 'left', font: 'inherit'
      }}
    >
      <span style={{ display: 'flex', flex: '0 0 auto' }}>
        {(corner.previews.length ? corner.previews : ['', '']).map((src, i) => (
          <span
            key={i}
            style={{
              width: 52, height: 52, marginLeft: i ? -18 : 0, borderRadius: 10, overflow: 'hidden',
              border: '2px solid #161616', background: '#262626', display: 'grid', placeItems: 'center'
            }}
          >
            {src
              ? <img src={src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : <Lock size={16} style={{ opacity: 0.5 }} />}
          </span>
        ))}
      </span>
      <span style={{ display: 'grid', gap: 2, minWidth: 0 }}>
        <b style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
          {corner.open ? <LockOpen size={15} /> : <Lock size={15} />} {n} locked item{n === '1' ? '' : 's'}
        </b>
        <span style={{ fontSize: 12, opacity: 0.6 }}>{corner.open ? 'Open' : 'Tap to enter the code'}</span>
      </span>
      <ChevronRight size={18} style={{ marginLeft: 'auto', opacity: 0.5 }} />
    </button>
  );
}

/** Admin: move the selected files into their folder's locked corner (asks for a code the first time). */
export function LockFilesSheet({ ids, onClose, onDone }: {
  ids: string[];
  onClose: () => void;
  onDone: (moved: string[]) => void;
}) {
  const [needCode, setNeedCode] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function go() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/admin/files/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, code: needCode ? code : undefined })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not lock');
      if ((d as { needCode?: boolean }).needCode) {
        setNeedCode((d as { folders?: string[] }).folders ?? []);
        setBusy(false);
        return;
      }
      const res = d as { moved: string[]; failed: { error: string }[] };
      if (res.failed?.length && !res.moved?.length) throw new Error(res.failed[0].error);
      onDone(res.moved);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Lock size={18} /> Lock {ids.length} {ids.length === 1 ? 'file' : 'files'}
        </h3>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          They move into their folder’s <b>locked items</b>. Everyone sees a small tile with blurred previews;
          only people with the code can open them — nowhere else in the gallery shows them.
        </p>

        {needCode && (
          <div className="field">
            <label>Choose a code for the locked items in {needCode.join(', ') || 'this folder'}</label>
            <div className="field-row">
              <input value={code} onChange={e => setCode(e.target.value.slice(0, 64))} autoFocus autoComplete="off" placeholder="4 or more characters" disabled={busy} />
              <button type="button" className="btn" onClick={() => setCode(Math.random().toString(36).slice(2, 8))} disabled={busy}>Generate</button>
            </div>
            <span className="muted">Note it down — it isn’t shown again. Later files in this folder use the same code.</span>
          </div>
        )}

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void go()} disabled={busy || (!!needCode && code.trim().length < 4)}>
            {busy ? 'Locking…' : 'Lock'}
          </button>
        </div>
      </div>
    </div>
  );
}