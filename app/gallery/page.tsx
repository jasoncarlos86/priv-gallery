'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Item = {
  id: string;
  name: string;
  isVideo: boolean;
  thumb: string;
  view: string;
  original: string;
};
type Folder = { name: string; path: string };

export default function GalleryPage() {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState('');          // '' = everything
  const [items, setItems] = useState<Item[]>([]);
  const [skip, setSkip] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const skipRef = useRef<number | null>(0);
  const busyRef = useRef(false);
  const sentinel = useRef<HTMLDivElement | null>(null);

  /* ---------------- folders ---------------- */
  useEffect(() => {
    fetch('/api/images?folders=1')
      .then(r => (r.ok ? r.json() : { folders: [] }))
      .then((d: { folders?: Folder[] }) => setFolders(d.folders || []))
      .catch(() => {});
  }, []);

  /* ---------------- paging ---------------- */
  const loadMore = useCallback(async () => {
    if (busyRef.current || skipRef.current === null) return;
    busyRef.current = true;
    setBusy(true);
    setErr('');

    const from = skipRef.current;
    try {
      const qs = new URLSearchParams({ skip: String(from), limit: '40' });
      if (folder) qs.set('folder', folder);
      const res = await fetch(`/api/images?${qs}`);

      if (res.status === 401) { window.location.href = '/login'; return; }
      if (!res.ok) {
        const d = await res.json().catch(() => ({} as { error?: string }));
        setErr(d.error || 'Could not load images');
        skipRef.current = null; setSkip(null);
        return;
      }

      const data: { items: Item[]; nextSkip: number | null } = await res.json();
      setItems(prev => {
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...data.items.filter(i => !seen.has(i.id))];
      });
      skipRef.current = data.nextSkip;
      setSkip(data.nextSkip);
    } catch {
      setErr('Network error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [folder]);

  // reset and reload whenever the folder changes
  useEffect(() => {
    setItems([]);
    skipRef.current = 0;
    setSkip(0);
    void loadMore();
  }, [folder]); // eslint-disable-line react-hooks/exhaustive-deps

  // infinite scroll
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting) void loadMore(); },
      { rootMargin: '600px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  /* ---------------- lightbox ---------------- */
  const show = (i: number) => setOpen(i);
  const close = useCallback(() => setOpen(null), []);
  const step = useCallback((d: number) => {
    setOpen(cur => {
      if (cur === null) return cur;
      const next = cur + d;
      if (next < 0 || next >= items.length) return cur;
      if (next > items.length - 4) void loadMore();   // top up near the end
      return next;
    });
  }, [items.length, loadMore]);

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close, step]);

  // swipe
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const current = open !== null ? items[open] : null;

  return (
    <main className="wrap">
      <div className="top">
        <h1>Gallery</h1>
        <span className="muted">{items.length} loaded</span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={signOut}>Sign out</button>
      </div>

      {folders.length > 0 && (
        <div className="folders">
          <button className="chip" aria-pressed={folder === ''} onClick={() => setFolder('')}>
            All
          </button>
          {folders.map(f => (
            <button
              key={f.path}
              className="chip"
              aria-pressed={folder === f.path}
              onClick={() => setFolder(f.path)}
            >
              {f.name}
            </button>
          ))}
        </div>
      )}

      <div className="grid">
        {items.map((it, i) => (
          <button key={it.id} className="cell" onClick={() => show(i)} title={it.name}>
            <img src={it.thumb} alt={it.name} loading="lazy" decoding="async" />
            {it.isVideo && <span className="badge">▶</span>}
          </button>
        ))}
      </div>

      {err && <p style={{ color: '#ff7b72', marginTop: 18 }}>{err}</p>}
      {!busy && !items.length && !err && (
        <p className="muted" style={{ marginTop: 24 }}>Nothing in this folder.</p>
      )}
      {busy && <p className="muted" style={{ marginTop: 18 }}>Loading…</p>}

      <div ref={sentinel} className="sentinel" />

      {current && (
        <div className="lb" onClick={close} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="lb-bar" onClick={e => e.stopPropagation()}>
            <span className="lb-count">{(open ?? 0) + 1} / {items.length}</span>
            <span className="lb-spacer" />
              <button
                className="lb-icon"
                onClick={() => void copyLink(current.original)}
                title="Copy link"
                style={{ width: 'auto', padding: '0 12px', fontSize: 13 }}
              >
                {copied ? '✓ Copied' : 'Copy link'}
              </button>
            <button className="lb-icon" onClick={close} title="Close (Esc)">✕</button>
          </div>

          <div className="lb-media" onClick={e => e.stopPropagation()}>
            {current.isVideo ? (
              <video
                key={current.id}
                src={current.view}
                poster={current.thumb}
                controls
                autoPlay
                playsInline
              />
            ) : (
              <img key={current.id} src={current.view} alt={current.name} />
            )}
          </div>

          {open !== null && open > 0 && (
            <button
              className="lb-nav lb-prev"
              onClick={e => { e.stopPropagation(); step(-1); }}
              title="Previous (←)"
            >
              ‹
            </button>
          )}
          {open !== null && open < items.length - 1 && (
            <button
              className="lb-nav lb-next"
              onClick={e => { e.stopPropagation(); step(1); }}
              title="Next (→)"
            >
              ›
            </button>
          )}
        </div>
      )}
    </main>
  );
}