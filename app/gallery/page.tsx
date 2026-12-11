'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';

type Media = 'image' | 'video' | 'audio' | 'other';
type Item = {
  id: string;
  name: string;
  media: Media;
  size: number | null;
  created: string | null;
  thumb: string;
  view: string;
  original: string;
};
type Folder = { name: string; path: string };
type Kind = 'all' | 'image' | 'video' | 'audio';
type Sort = 'newest' | 'oldest' | 'name_az' | 'name_za' | 'largest' | 'smallest';
type Me = { username: string; role: 'admin' | 'user' };

const PAGE = 40;
const AHEAD = 1200;

const KINDS: { key: Kind; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Videos' },
  { key: 'audio', label: 'Audio' }
];

const SORT_LABELS: Record<Sort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name_az: 'Name A → Z',
  name_za: 'Name Z → A',
  largest: 'Largest first',
  smallest: 'Smallest first'
};

const NOUN: Record<Kind, string> = { all: 'items', image: 'images', video: 'videos', audio: 'audio files' };

const fmtSize = (b: number | null) =>
  b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

const remember = <T extends string>(key: string, fallback: T, allowed: readonly T[]): T => {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch { return fallback; }
};

/* ---------- one grid tile, with a fallback when ImageKit has no thumbnail ---------- */
function Thumb({ it }: { it: Item }) {
  const [failed, setFailed] = useState(false);

  if (it.media === 'audio') {
    return (
      <div className="ph ph-audio">
        <span className="ph-ico">♪</span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (it.media === 'other') {
    return (
      <div className="ph">
        <span className="ph-ico">📄</span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (it.media === 'video' && (failed || !it.thumb)) {
    // browser grabs the first frame itself; preload=metadata keeps it light
    return <video src={`${it.view}#t=0.5`} preload="metadata" muted playsInline disablePictureInPicture />;
  }
  if (failed) {
    return (
      <div className="ph">
        <span className="ph-ico">⚠</span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  return <img src={it.thumb} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export default function GalleryPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ ids: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');

  const isAdmin = me?.role === 'admin';

  const skipRef = useRef<number | null>(0);
  const busyRef = useRef(false);
  const queryRef = useRef<{ folder: string | null; kind: Kind; sort: Sort }>({ folder: null, kind: 'all', sort: 'newest' });
  const keyRef = useRef('');
  const idsRef = useRef<Set<string>>(new Set());
  const sentinel = useRef<HTMLDivElement | null>(null);
  const loadRef = useRef<() => Promise<void>>(async () => {});

  const nearBottom = () => {
    const el = sentinel.current;
    return !!el && el.getBoundingClientRect().top < window.innerHeight + AHEAD;
  };

  /* ---------------- who am I ---------------- */
  useEffect(() => {
    fetch('/api/me')
      .then(r => {
        if (r.status === 401) { window.location.href = '/login'; return null; }
        return r.ok ? r.json() : null;
      })
      .then((d: Me | null) => { if (d) setMe(d); })
      .catch(() => {});
  }, []);

  /* ---------------- saved filter/sort ---------------- */
  useEffect(() => {
    setKind(remember<Kind>('g.kind', 'all', ['all', 'image', 'video', 'audio']));
    setSort(remember<Sort>('g.sort', 'newest', Object.keys(SORT_LABELS) as Sort[]));
  }, []);
  useEffect(() => { try { localStorage.setItem('g.kind', kind); } catch {} }, [kind]);
  useEffect(() => { try { localStorage.setItem('g.sort', sort); } catch {} }, [sort]);

  /* ---------------- folders ---------------- */
  useEffect(() => {
    fetch('/api/images?folders=1')
      .then(r => {
        if (r.status === 401) { window.location.href = '/login'; return { folders: [] }; }
        return r.ok ? r.json() : { folders: [] };
      })
      .then((d: { folders?: Folder[] }) => {
        const list = d.folders || [];
        setFolders(list);
        setFolder(list.length ? list[0].path : '');
      })
      .catch(() => setFolder(''));
  }, []);

  /* ---------------- paging ---------------- */
  const loadMore = useCallback(async () => {
    const q = queryRef.current;
    if (busyRef.current || skipRef.current === null || q.folder === null) return;
    busyRef.current = true;
    setBusy(true);

    const key = keyRef.current;
    const from = skipRef.current;

    try {
      const qs = new URLSearchParams({ skip: String(from), limit: String(PAGE), kind: q.kind, sort: q.sort });
      if (q.folder) qs.set('folder', q.folder);
      const res = await fetch(`/api/images?${qs}`);

      if (res.status === 401) { window.location.href = '/login'; return; }
      if (keyRef.current !== key) return;

      if (!res.ok) {
        const d = await res.json().catch(() => ({} as { error?: string }));
        setErr(d.error || 'Could not load images');
        skipRef.current = null;
        return;
      }

      const data: { items: Item[]; nextSkip: number | null } = await res.json();
      if (keyRef.current !== key) return;

      const fresh = data.items.filter(i => !idsRef.current.has(i.id));
      fresh.forEach(i => idsRef.current.add(i.id));
      if (fresh.length) setItems(prev => [...prev, ...fresh]);

      skipRef.current = data.nextSkip !== null && data.nextSkip > from ? data.nextSkip : null;
      if (skipRef.current === null) setDone(true);
    } catch {
      setErr('Network error');
    } finally {
      busyRef.current = false;
      setBusy(false);
      if (skipRef.current !== null && keyRef.current === key) {
        requestAnimationFrame(() => { if (nearBottom()) void loadRef.current(); });
      }
    }
  }, []);

  loadRef.current = loadMore;

  /* ---------------- reset on folder / kind / sort ---------------- */
  useEffect(() => {
    if (folder === null) return;
    queryRef.current = { folder, kind, sort };
    const key = `${folder}|${kind}|${sort}`;
    keyRef.current = key;

    skipRef.current = 0;
    busyRef.current = false;
    idsRef.current = new Set();
    setItems([]);
    setErr('');
    setDone(false);
    setOpen(null);
    setSelected(new Set());
    window.scrollTo({ top: 0 });

    setTotal(null);
    const qs = new URLSearchParams({ count: '1', kind });
    if (folder) qs.set('folder', folder);
    fetch(`/api/images?${qs}`)
      .then(r => (r.ok ? r.json() : { total: null }))
      .then((d: { total: number | null }) => { if (keyRef.current === key) setTotal(d.total); })
      .catch(() => {});

    void loadMore();
  }, [folder, kind, sort, loadMore]);

  /* ---------------- infinite scroll ---------------- */
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting) void loadRef.current(); },
      { rootMargin: `${AHEAD}px` }
    );
    io.observe(el);

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { ticking = false; if (nearBottom()) void loadRef.current(); });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  /* ---------------- delete (admin) ---------------- */
  const toggle = (id: string) =>
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  const exitSelect = () => { setSelecting(false); setSelected(new Set()); };

  async function doDelete(ids: string[]) {
    setDeleting(true);
    setDelErr('');
    const byId = new Map(items.map(i => [i.id, i]));
    const files = ids.map(id => {
      const it = byId.get(id);
      return { id, urls: it ? [it.original, it.thumb, it.view].filter(Boolean) : [] };
    });

    try {
      const res = await fetch('/api/admin/files/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files })
      });
      const d = (await res.json().catch(() => ({}))) as {
        error?: string; deleted?: string[]; failed?: { id: string }[];
      };
      if (res.status === 401) { window.location.href = '/login'; return; }
      if (!res.ok) throw new Error(d.error || 'Delete failed');

      const gone = new Set(d.deleted || []);
      if (gone.size) {
        gone.forEach(id => idsRef.current.delete(id));
        if (skipRef.current !== null) skipRef.current = Math.max(0, skipRef.current - gone.size);

        const remaining = items.filter(i => !gone.has(i.id));
        setItems(remaining);
        setTotal(t => (t === null ? t : Math.max(0, t - gone.size)));
        setSelected(prev => {
          const n = new Set(prev);
          gone.forEach(id => n.delete(id));
          return n;
        });
        if (open !== null) {
          if (!remaining.length) setOpen(null);
          else setOpen(Math.min(open, remaining.length - 1));
        }
      }

      if (d.failed?.length) setDelErr(`${d.failed.length} of ${ids.length} could not be deleted`);
      else setConfirm(null);
    } catch (e) {
      setDelErr((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  /* ---------------- lightbox ---------------- */
  const close = useCallback(() => setOpen(null), []);
  const step = useCallback((d: number) => {
    setOpen(cur => {
      if (cur === null) return cur;
      const next = cur + d;
      if (next < 0 || next >= items.length) return cur;
      if (next > items.length - 5) void loadRef.current();
      return next;
    });
  }, [items.length]);

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirm) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'Delete' && isAdmin && items[open]) {
        setDelErr('');
        setConfirm({ ids: [items[open].id] });
      }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close, step, confirm, isAdmin, items]);

  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) setConfirm(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, deleting]);

  // swipe, but never while touching a player's controls
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('video, audio, button, a, input, select')) { touch.current = null; return; }
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  };

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  const current = open !== null ? items[open] : null;
  const noun = NOUN[kind];
  const countLabel = total !== null ? `${items.length} / ${total} ${noun}` : `${items.length} loaded`;
  const position = `${(open ?? 0) + 1} / ${total ?? items.length}`;
  const confirmItems = confirm
    ? (confirm.ids.map(id => items.find(i => i.id === id)).filter(Boolean) as Item[])
    : [];

  return (
    <main className={`wrap${selecting ? ' selecting' : ''}`}>
      <div className="top">
        <h1>Gallery</h1>
        <span className="muted">{countLabel}</span>
        <span style={{ marginLeft: 'auto' }} />
        {me && <span className="muted who">{me.username}</span>}
        {isAdmin && <Link href="/admin" className="btn">⚙ Settings</Link>}
        <button className="btn" onClick={signOut}>Sign out</button>
      </div>

      {folders.length > 0 && (
        <>
          <div className="folders">
            {folders.map(f => (
              <button key={f.path} className="chip" aria-pressed={folder === f.path} onClick={() => setFolder(f.path)}>
                {f.name}
              </button>
            ))}
          </div>
          <label className="folder-pick">
            <span className="muted">Folder</span>
            <select value={folder ?? ''} onChange={e => setFolder(e.target.value)}>
              {folders.map(f => <option key={f.path} value={f.path}>{f.name}</option>)}
            </select>
          </label>
        </>
      )}

      <div className="tools">
        <div className="seg" role="group" aria-label="Show">
          {KINDS.map(k => (
            <button key={k.key} aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.label}</button>
          ))}
        </div>
        <select className="sort" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort">
          {(Object.keys(SORT_LABELS) as Sort[]).map(s => (
            <option key={s} value={s}>{SORT_LABELS[s]}</option>
          ))}
        </select>
        {isAdmin && !selecting && (
          <button className="btn" onClick={() => setSelecting(true)} disabled={!items.length}>Select</button>
        )}
      </div>

      <div className="grid">
        {items.map((it, i) => {
          const sel = selected.has(it.id);
          return (
            <button
              key={it.id}
              className={`cell${sel ? ' sel' : ''}`}
              onClick={() => (selecting ? toggle(it.id) : setOpen(i))}
              title={it.name}
              aria-label={it.name}
              aria-pressed={selecting ? sel : undefined}
            >
              <Thumb it={it} />
              {it.media === 'video' && <span className="badge">▶</span>}
              {it.media === 'audio' && <span className="badge">♪</span>}
              {selecting && <span className="check">{sel ? '✓' : ''}</span>}
            </button>
          );
        })}
      </div>

      {err && <p style={{ color: '#ff7b72', marginTop: 18 }}>{err}</p>}
      {!busy && done && !items.length && !err && (
        <p className="muted" style={{ marginTop: 24 }}>No {noun} in this folder.</p>
      )}
      {busy && <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>Loading…</p>}
      {done && items.length > 0 && !busy && (
        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>All {items.length} {noun} loaded</p>
      )}

      <div ref={sentinel} className="sentinel" />

      {/* ---------- selection bar ---------- */}
      {selecting && (
        <div className="selbar">
          <span>{selected.size} selected</span>
          <span className="grow" />
          <button className="btn" onClick={() => setSelected(new Set(items.map(i => i.id)))}>All {items.length}</button>
          <button className="btn" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
          <button
            className="btn btn-danger"
            disabled={!selected.size}
            onClick={() => { setDelErr(''); setConfirm({ ids: [...selected] }); }}
          >
            Delete {selected.size || ''}
          </button>
          <button className="btn" onClick={exitSelect}>Done</button>
        </div>
      )}

      {/* ---------- lightbox ---------- */}
      {current && (
        <div className="lb" onClick={close} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="lb-bar" onClick={e => e.stopPropagation()}>
            <span className="lb-count">
              {position}
              {current.size != null && <span className="meta"> · {fmtSize(current.size)}</span>}
            </span>
            <span className="lb-spacer" />
            <button
              className="lb-icon"
              onClick={() => void copyLink(current.original)}
              title="Copy link"
              style={{ padding: '0 12px', fontSize: 13 }}
            >
              {copied ? '✓ Copied' : 'Copy link'}
            </button>
            {isAdmin && (
              <button
                className="lb-icon lb-del"
                onClick={() => { setDelErr(''); setConfirm({ ids: [current.id] }); }}
                title="Delete (Del)"
              >
                🗑
              </button>
            )}
            <button className="lb-icon" onClick={close} title="Close (Esc)">✕</button>
          </div>

          <div className="lb-media" onClick={e => e.stopPropagation()}>
            {current.media === 'video' ? (
              <video key={current.id} src={current.view} poster={current.thumb || undefined}
                     controls autoPlay playsInline />
            ) : current.media === 'audio' ? (
              <div className="lb-audio">
                <div className="lb-audio-ico">♪</div>
                <div className="lb-audio-name">{current.name}</div>
                <audio key={current.id} src={current.view} controls autoPlay />
              </div>
            ) : current.media === 'other' ? (
              <div className="lb-audio">
                <div className="lb-audio-ico">📄</div>
                <div className="lb-audio-name">{current.name}</div>
                <a className="btn" href={current.original} target="_blank" rel="noopener noreferrer">Open file</a>
              </div>
            ) : (
              <img key={current.id} src={current.view} alt={current.name} />
            )}
          </div>

          {/* desktop */}
          {open !== null && open > 0 && (
            <button className="lb-nav lb-prev" onClick={e => { e.stopPropagation(); step(-1); }} title="Previous (←)">‹</button>
          )}
          {open !== null && open < items.length - 1 && (
            <button className="lb-nav lb-next" onClick={e => { e.stopPropagation(); step(1); }} title="Next (→)">›</button>
          )}

          {/* mobile */}
          <div className="lb-foot" onClick={e => e.stopPropagation()}>
            <button className="lb-fbtn" disabled={!open} onClick={() => step(-1)}>‹ Prev</button>
            <span className="lb-count">{position}</span>
            <button className="lb-fbtn" disabled={open === null || open >= items.length - 1} onClick={() => step(1)}>Next ›</button>
          </div>
        </div>
      )}

      {/* ---------- delete confirm ---------- */}
      {confirm && (
        <div className="gm" onClick={() => { if (!deleting) setConfirm(null); }}>
          <div className="gm-sheet" onClick={e => e.stopPropagation()}>
            <h3>Delete {confirm.ids.length} {confirm.ids.length === 1 ? 'file' : 'files'}?</h3>
            <p className="muted" style={{ margin: 0 }}>
              They are removed from ImageKit permanently. This cannot be undone.
            </p>
            <div className="thumbs-preview">
              {confirmItems.slice(0, 8).map(it =>
                it.thumb
                  ? <img key={it.id} src={it.thumb} alt="" />
                  : <span key={it.id} className="tp">{it.media === 'audio' ? '♪' : '📄'}</span>
              )}
              {confirmItems.length > 8 && (
                <span className="muted" style={{ alignSelf: 'center' }}>+{confirmItems.length - 8} more</span>
              )}
            </div>
            {delErr && <p className="gm-err">{delErr}</p>}
            <div className="gm-acts">
              <button className="btn" onClick={() => setConfirm(null)} disabled={deleting}>Cancel</button>
              <button className="btn btn-danger" onClick={() => void doDelete(confirm.ids)} disabled={deleting}>
                {deleting ? 'Deleting…' : `Delete ${confirm.ids.length}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}