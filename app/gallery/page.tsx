'use client';
import { useCallback, useEffect, useState } from 'react';

type Item = { id:string; name:string; type:string; thumb:string; full:string };

export default function Gallery() {
  const [items, setItems] = useState<Item[]>([]);
  const [skip, setSkip] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    if (skip === null || busy) return;
    setBusy(true);
    const res = await fetch(`/api/images?skip=${skip}`);
    setBusy(false);
    if (res.status === 401) { location.href = '/login'; return; }
    if (!res.ok) { setErr('Could not load images'); return; }
    const data = await res.json();
    setItems(prev => [...prev, ...data.items]);
    setSkip(data.nextSkip);
  }, [skip, busy]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main style={{ background:'#111', color:'#eee', minHeight:'100dvh',
                   padding:20, fontFamily:'system-ui' }}>
      <header style={{ display:'flex', alignItems:'center', marginBottom:16 }}>
        <h1 style={{ fontSize:16, margin:0 }}>Gallery</h1>
        <button
          onClick={() => fetch('/api/auth/logout', { method:'POST' }).then(() => location.href = '/login')}
          style={{ marginLeft:'auto', background:'#2f2f2f', color:'#eee', border:'1px solid #555',
                   borderRadius:6, padding:'4px 10px', cursor:'pointer' }}>
          Sign out
        </button>
      </header>

      <div style={{ display:'grid', gap:10,
                    gridTemplateColumns:'repeat(auto-fill, minmax(190px, 1fr))' }}>
        {items.map(it => (
          <a key={it.id} href={it.full} target="_blank" rel="noopener">
            {it.type === 'non-image'
              ? <video src={it.full} muted loop playsInline style={media} />
              : <img src={it.thumb} alt={it.name} loading="lazy" style={media} />}
          </a>
        ))}
      </div>

      {err && <p style={{ color:'#ff7b72' }}>{err}</p>}
      {skip !== null && (
        <button onClick={load} disabled={busy}
                style={{ margin:'20px auto', display:'block', background:'#2f2f2f', color:'#eee',
                         border:'1px solid #555', borderRadius:8, padding:'7px 16px', cursor:'pointer' }}>
          {busy ? 'Loading…' : 'Load more'}
        </button>
      )}
    </main>
  );
}

const media: React.CSSProperties = {
  width:'100%', aspectRatio:'1/1', objectFit:'cover', borderRadius:8, display:'block', background:'#1b1b1b'
};