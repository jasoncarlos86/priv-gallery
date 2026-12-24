'use client';

import { useEffect, useState } from 'react';
import { Layers, Music, FileText } from 'lucide-react';
import { bestOf, type Item } from './types';

export default function LinkSheet({ picked, onClose, onLinked }: {
  picked: Item[];
  onClose: () => void;
  onLinked: (ids: string[], main: string, total: number) => void;
}) {
  const [main, setMain] = useState(() => bestOf(picked).id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function link() {
    setBusy(true); setErr('');
    try {
      const ids = picked.map(p => p.id);
      const r = await fetch('/api/admin/dupes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'link', ids, primary: main })
      });
      const d = (await r.json().catch(() => ({}))) as { linked?: number; error?: string };
      if (!r.ok) throw new Error(d.error || `Could not link (${r.status})`);
      onLinked(ids, main, d.linked ?? ids.length);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet wide" onClick={e => e.stopPropagation()}>
        <h3>Link {picked.length} as versions</h3>
        <p className="muted" style={{ margin: '-6px 0 12px' }}>
          Tap the one to show in the grid. The others open from its side strip.
        </p>
        <div className="bp-grid" style={{ maxHeight: '50dvh', overflow: 'auto' }}>
          {picked.map(p => (
            <button
              key={p.id}
              className="bp-tile"
              onClick={() => setMain(p.id)}
              disabled={busy}
              title={p.width && p.height ? `${p.name} · ${p.width}×${p.height}` : p.name}
              style={main === p.id ? { outline: '3px solid var(--ok)', outlineOffset: -3 } : { opacity: .75 }}
            >
              {p.thumb
                ? <img src={p.thumb} alt="" draggable={false} />
                : p.media === 'audio' ? <Music size={20} /> : <FileText size={20} />}
              {main === p.id && (
                <span style={{
                  position: 'absolute', top: 4, left: 4, background: 'var(--ok)', color: 'var(--background)',
                  borderRadius: 4, padding: '1px 5px', font: '700 9px system-ui'
                }}>MAIN</span>
              )}
            </button>
          ))}
        </div>
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary btn-ic" onClick={() => void link()} disabled={busy}>
            <Layers size={14} /> {busy ? 'Linking…' : 'Link'}
          </button>
        </div>
      </div>
    </div>
  );
}