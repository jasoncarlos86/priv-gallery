'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Item = {
  id: string;
  name: string;
  type: string;
  thumb: string;
  full: string;
};

const mediaStyle: React.CSSProperties = {
  width: '100%',
  aspectRatio: '1 / 1',
  objectFit: 'cover',
  borderRadius: 8,
  display: 'block',
  background: '#1b1b1b'
};

const btnStyle: React.CSSProperties = {
  background: '#2f2f2f',
  color: '#eee',
  border: '1px solid #555',
  borderRadius: 8,
  padding: '6px 14px',
  cursor: 'pointer',
  font: '13px system-ui'
};

export default function GalleryPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [skip, setSkip] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const started = useRef(false);

  const load = useCallback(async () => {
    setSkip(current => {
      if (current === null) return current;
      void fetchPage(current);
      return current;
    });

    async function fetchPage(from: number) {
      setBusy(true);
      setErr('');
      try {
        const res = await fetch(`/api/images?skip=${from}`);
        if (res.status === 401) {
          window.location.href = '/login';
          return;
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({} as { error?: string }));
          setErr(data.error || 'Could not load images');
          return;
        }
        const data: { items: Item[]; nextSkip: number | null } = await res.json();
        setItems(prev => {
          const seen = new Set(prev.map(p => p.id));
          return [...prev, ...data.items.filter(i => !seen.has(i.id))];
        });
        setSkip(data.nextSkip);
      } catch {
        setErr('Network error');
      } finally {
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  return (
    <main style={{ background: '#111', color: '#eee', minHeight: '100dvh', padding: 20, fontFamily: 'system-ui' }}>
      <header style={{ display: 'flex', alignItems: 'center', marginBottom: 16 }}>
        <h1 style={{ fontSize: 16, margin: 0 }}>Gallery</h1>
        <span style={{ marginLeft: 12, opacity: 0.5, fontSize: 12 }}>{items.length} items</span>
        <button onClick={signOut} style={{ ...btnStyle, marginLeft: 'auto' }}>
          Sign out
        </button>
      </header>

      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
        {items.map(it => (
          <a key={it.id} href={it.full} target="_blank" rel="noopener noreferrer" title={it.name}>
            {it.type === 'non-image' ? (
              <video src={it.full} muted loop playsInline style={mediaStyle} />
            ) : (
              <img src={it.thumb} alt={it.name} loading="lazy" style={mediaStyle} />
            )}
          </a>
        ))}
      </div>

      {!busy && !items.length && !err && (
        <p style={{ opacity: 0.6, marginTop: 24 }}>No files found in this folder.</p>
      )}
      {err && <p style={{ color: '#ff7b72', marginTop: 20 }}>{err}</p>}

      {skip !== null && (
        <button onClick={() => void load()} disabled={busy} style={{ ...btnStyle, margin: '22px auto', display: 'block' }}>
          {busy ? 'Loading…' : 'Load more'}
        </button>
      )}
    </main>
  );
}