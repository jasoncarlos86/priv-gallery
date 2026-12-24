'use client';

import { useCallback, useEffect, useState } from 'react';
import { X, LogIn } from 'lucide-react';
import { api } from './ui';

type It = { fileId: string; name: string; thumb: string };

export default function SigninPanel() {
  const [items, setItems] = useState<It[]>([]);
  const [blur, setBlur] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ items: It[]; blur: boolean }>('/api/admin/showcase');
      setItems(d.items);
      setBlur(d.blur);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function remove(it: It) {
    setItems(list => list.filter(x => x.fileId !== it.fileId));
    try {
      await api('/api/admin/showcase', { method: 'POST', body: JSON.stringify({ op: 'set', fileId: it.fileId, on: false }) });
    } catch (e) {
      setErr((e as Error).message);
      await refresh();
    }
  }

  async function toggleBlur(on: boolean) {
    setBlur(on);
    try {
      await api('/api/admin/showcase', { method: 'POST', body: JSON.stringify({ op: 'blur', on }) });
    } catch (e) {
      setErr((e as Error).message);
      setBlur(!on);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;

  return (
    <>
      <p className="hint" style={{ background: 'var(--gold-soft)', color: 'var(--gold)' }}>
        The sign-in page is open to <b>anyone</b> with the link — only pick pictures you’re happy for strangers to see.
        Add one from the gallery: open a picture and press <LogIn size={13} style={{ verticalAlign: -2 }} /> at the top.
      </p>

      <label className="check-row" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={blur} onChange={e => void toggleBlur(e.target.checked)} />
        <span><b>Blur them</b> <span className="muted">— shapes and colours only, details hidden</span></span>
      </label>

      {err && <p className="gm-err">{err}</p>}

      {items.length === 0 ? (
        <p className="muted">No pictures chosen — the sign-in page stays plain.</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8 }}>
          {items.map(it => (
            <div key={it.fileId} style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', background: 'var(--muted)', aspectRatio: '3 / 4' }}>
              {it.thumb
                ? <img src={it.thumb} alt={it.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', filter: blur ? 'blur(6px)' : undefined }} />
                : <span className="muted" style={{ fontSize: 11, padding: 6, display: 'block' }}>{it.name}</span>}
              <button
                onClick={() => void remove(it)}
                aria-label={`Take ${it.name} off the sign-in page`}
                style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, display: 'grid', placeItems: 'center', border: 0, borderRadius: 6, background: 'rgb(0 0 0 / .72)', color: '#fff', cursor: 'pointer' }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}