'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Heart, BookmarkPlus, Bookmark, Flag, Trash2, X, ChevronLeft, ChevronRight, Copy, Check,
  LayoutGrid, LayoutDashboard, Upload, Settings, LogOut, Layers, Play, Music, FileText,
  Sparkles, Bell, ScanSearch, Pencil, Activity
} from 'lucide-react';
import { isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import '../features.css';

type Media = 'image' | 'video' | 'audio' | 'other';
type Item = {
  id: string;
  name: string;
  media: Media;
  size: number | null;
  created: string | null;
  width: number | null;
  height: number | null;
  versions?: number | null;
  thumb: string;
  view: string;
  original: string;
};
type VItem = Item & { primary: boolean };
type Folder = { name: string; path: string };
type Collection = { id: string; name: string; n: number; thumb: string; isDefault?: boolean };
type Kind = 'all' | 'image' | 'video' | 'audio';
type Sort = 'newest' | 'oldest' | 'name_az' | 'name_za' | 'largest' | 'smallest';
type View = 'masonry' | 'grid';
type Me = { username: string; role: 'admin' | 'user'; expiresAt?: string | null; restricted?: boolean };
type Restore = { initial: boolean; key: string; y: number; n: number; openId: string | null };
type Auth = { token: string; expire: number; signature: string };
type BellState = { loading: boolean; err: string; items: Item[]; count: number; capped: boolean };
type NewResp = { count?: number; capped?: boolean; since?: string; seenIds?: string[]; items?: Item[]; error?: string };

const NEW = 'new';
const PAGE = 40;
const AHEAD = 1200;
const RESTORE_CAP = 3000;
const HEARTBEAT = 30_000;
const MIN_CHECK_GAP = 10_000;
const UPLOAD_CONCURRENCY = 3;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_OTHER_BYTES = 25 * 1024 * 1024;
const STALE_MS = 50 * 60_000;

const KINDS: { key: Kind; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Videos' },
  { key: 'audio', label: 'Audio' }
];
const KIND_KEYS = KINDS.map(k => k.key);

const SORT_LABELS: Record<Sort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name_az: 'Name A → Z',
  name_za: 'Name Z → A',
  largest: 'Largest first',
  smallest: 'Smallest first'
};
const SORT_KEYS = Object.keys(SORT_LABELS) as Sort[];

const NOUN: Record<Kind, string> = { all: 'items', image: 'images', video: 'videos', audio: 'audio files' };

const REASONS: { key: string; label: string }[] = [
  { key: 'broken', label: "Won't load or play" },
  { key: 'duplicate', label: 'Duplicate' },
  { key: 'wrong_folder', label: 'In the wrong folder' },
  { key: 'remove', label: 'Please remove this' },
  { key: 'other', label: 'Something else' }
];

const isKind = (v: string | null): v is Kind => !!v && (KIND_KEYS as string[]).includes(v);
const isSort = (v: string | null): v is Sort => !!v && (SORT_KEYS as string[]).includes(v);
const favIdOf = (f: string | null): string | null => (f && f.startsWith('fav:') ? f.slice(4) : null);
const bareUrl = (u: string) => u.split('?')[0];

const fmtSize = (b: number | null) =>
  b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

const remember = <T extends string>(key: string, fallback: T, allowed: readonly T[]): T => {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch { return fallback; }
};

function writeUrl(patch: Record<string, string | null>, push = false) {
  const u = new URL(window.location.href);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  if (u.href === window.location.href) return;
  if (push) window.history.pushState(null, '', u);
  else window.history.replaceState(null, '', u);
}

function watermark(text: string): string {
  const safe = text.replace(/[<>&"']/g, '');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='280' height='170'>` +
    `<text x='14' y='95' transform='rotate(-24 140 85)' fill='white' fill-opacity='0.14' ` +
    `font-family='system-ui,sans-serif' font-size='15' font-weight='600'>${safe}</text></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

const LOCKED_MEDIA = {
  controlsList: 'nodownload noplaybackrate noremoteplayback',
  disablePictureInPicture: true,
  disableRemotePlayback: true
} as unknown as React.VideoHTMLAttributes<HTMLVideoElement>;

function tileRatio(it: Item): number {
  if (it.media === 'audio' || it.media === 'other') return 1;
  if (it.width && it.height) return Math.min(2.2, Math.max(0.45, it.height / it.width));
  return 1.25;
}

function bestOf(list: Item[]): Item {
  return [...list].sort((a, b) =>
    ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)) ||
    (b.size || 0) - (a.size || 0)
  )[0];
}

/* ---------- one grid tile ---------- */
function Thumb({ it }: { it: Item }) {
  const [failed, setFailed] = useState(false);

  if (it.media === 'audio') {
    return (
      <div className="ph ph-audio">
        <span className="ph-ico"><Music size={30} /></span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (it.media === 'other') {
    return (
      <div className="ph">
        <span className="ph-ico"><FileText size={30} /></span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (it.media === 'video' && (failed || !it.thumb)) {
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
  return <img src={it.thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}

/* ================================================================== */
/*  masonry                                                            */
/* ================================================================== */

function columnsFor(width: number): number {
  if (width < 420) return 2;
  if (width < 700) return 3;
  return Math.max(3, Math.min(7, Math.round(width / 240)));
}

function Masonry({ items, render }: { items: Item[]; render: (it: Item, i: number, ratio: number) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState(() =>
    typeof window === 'undefined' ? 3 : columnsFor(window.innerWidth - 32)
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width || 0;
      if (w) setCols(c => {
        const n = columnsFor(w);
        return n === c ? c : n;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const columns = useMemo(() => {
    const heights = new Array<number>(cols).fill(0);
    const out: { it: Item; i: number; r: number }[][] = Array.from({ length: cols }, () => []);
    const GAP = 0.04;
    items.forEach((it, i) => {
      const r = tileRatio(it);
      let c = 0;
      for (let k = 1; k < cols; k++) if (heights[k] < heights[c] - 1e-6) c = k;
      out[c].push({ it, i, r });
      heights[c] += r + GAP;
    });
    return out;
  }, [items, cols]);

  return (
    <div ref={ref} className="masonry">
      {columns.map((col, c) => (
        <div key={c} className="mcol">
          {col.map(({ it, i, r }) => render(it, i, r))}
        </div>
      ))}
    </div>
  );
}

/* ================================================================== */
/*  upload (admin)                                                     */
/* ================================================================== */

type Up = {
  key: string;
  file: File;
  progress: number;
  state: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
  blocked?: boolean;
};

function uploadOne(file: File, folder: string, auth: Auth, publicKey: string, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('fileName', file.name);
    fd.append('publicKey', publicKey);
    fd.append('signature', auth.signature);
    fd.append('expire', String(auth.expire));
    fd.append('token', auth.token);
    fd.append('folder', folder || '/');
    fd.append('useUniqueFileName', 'true');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://upload.imagekit.io/api/v1/files/upload');
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `Upload failed (${xhr.status})`;
      try { msg = JSON.parse(xhr.responseText).message || msg; } catch {}
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('Network error'));
    xhr.send(fd);
  });
}

function UploadSheet({ folders, current, onClose, onUploaded }: {
  folders: Folder[];
  current: string | null;
  onClose: () => void;
  onUploaded: (folder: string, isNew: boolean) => void;
}) {
  const writable = folders.filter(f => isValidFolderPath(f.path));
  const hasUnwritable = writable.length < folders.length;
  const initial = current && isValidFolderPath(current) && folders.some(f => f.path === current)
    ? current
    : writable[0]?.path ?? '__new';

  const [target, setTarget] = useState<string>(initial);
  const [newName, setNewName] = useState('');
  const [list, setList] = useState<Up[]>([]);
  const [running, setRunning] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<Up[]>([]);
  useEffect(() => { listRef.current = list; }, [list]);

  const creatingNew = target === '__new';
  const newSafe = safeFolderName(newName);
  const folderPath = creatingNew ? (newSafe ? `/${newSafe}` : '') : target;

  const add = (files: FileList | File[]) => {
    const arr: Up[] = Array.from(files).map(f => {
      const isVideo = f.type.startsWith('video/');
      const limit = isVideo ? MAX_VIDEO_BYTES : MAX_OTHER_BYTES;
      const tooBig = f.size > limit;
      return {
        key: `${f.name}-${f.size}-${f.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
        file: f,
        progress: 0,
        state: tooBig ? 'error' : 'queued',
        error: tooBig ? `Too big — the free plan allows ${isVideo ? '100' : '25'} MB` : undefined,
        blocked: tooBig
      };
    });
    setList(prev => [...prev, ...arr]);
  };

  const patch = (key: string, p: Partial<Up>) =>
    setList(prev => prev.map(u => (u.key === key ? { ...u, ...p } : u)));

  async function start() {
    if (creatingNew && !folderPath) return;
    const queue = listRef.current.filter(u => !u.blocked && (u.state === 'queued' || u.state === 'error'));
    if (!queue.length) return;
    setRunning(true);
    queue.forEach(u => patch(u.key, { state: 'queued', progress: 0, error: undefined }));

    let ok = 0;
    let bad = 0;
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const u = queue[i++];
        patch(u.key, { state: 'uploading', progress: 0 });
        try {
          const a = await fetch('/api/admin/upload?n=1');
          const d = await a.json().catch(() => ({}));
          if (!a.ok) throw new Error((d as { error?: string }).error || 'Could not authorize upload');
          const { auth, publicKey } = d as { auth: Auth[]; publicKey: string };
          await uploadOne(u.file, folderPath || '/', auth[0], publicKey, p => patch(u.key, { progress: p }));
          patch(u.key, { state: 'done', progress: 1 });
          ok++;
        } catch (e) {
          patch(u.key, { state: 'error', error: (e as Error).message });
          bad++;
        }
      }
    };
    await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
    setRunning(false);

    fetch('/api/admin/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: folderPath || '/', count: ok, failed: bad })
    }).catch(() => {});

    if (ok) onUploaded(folderPath, creatingNew);
  }

  const pending = list.filter(u => !u.blocked && (u.state === 'queued' || u.state === 'error')).length;
  const doneCount = list.filter(u => u.state === 'done').length;
  const failedCount = list.filter(u => !u.blocked && u.state === 'error').length;
  const blockedCount = list.filter(u => u.blocked).length;

  return (
    <div className="gm" onClick={() => { if (!running) onClose(); }}>
      <div className="gm-sheet wide" onClick={e => e.stopPropagation()}>
        <h3>Upload</h3>

        <div className="field">
          <label>Into folder</label>
          <select value={target} onChange={e => setTarget(e.target.value)} disabled={running}>
            {folders.map(f => {
              const ok = isValidFolderPath(f.path);
              return (
                <option key={f.path} value={f.path} disabled={!ok}>
                  {f.name}{ok ? '' : ' — rename to upload'}
                </option>
              );
            })}
            <option value="__new">+ New folder…</option>
          </select>
          {hasUnwritable && (
            <span className="muted">Folders with spaces or commas can't receive uploads — rename them in Settings → Folders.</span>
          )}
        </div>

        {creatingNew && (
          <div className="field">
            <label>New folder name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. 13 Dec 2026" disabled={running} />
            {newName && <span className="muted">Will be created as “{newSafe || '…'}”</span>}
          </div>
        )}

        <div
          className={`drop${drag ? ' on' : ''}`}
          onClick={() => !running && inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); if (!running && e.dataTransfer.files.length) add(e.dataTransfer.files); }}
        >
          Drop images, videos or audio here — or tap to choose
          <br /><span className="muted">Up to 25 MB per image or audio file, 100 MB per video</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            style={{ display: 'none' }}
            onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ''; }}
          />
        </div>

        {list.length > 0 && (
          <div className="uplist">
            {list.map(u => (
              <div className={`upitem${u.state === 'done' ? ' done' : ''}`} key={u.key}>
                <span className="nm" title={u.file.name}>{u.file.name}</span>
                <span className={`st${u.state === 'done' ? ' ok' : u.state === 'error' ? ' bad' : ''}`}>
                  {u.state === 'done' ? '✓' : u.state === 'error' ? (u.blocked ? 'too big' : 'failed')
                    : u.state === 'uploading' ? `${Math.round(u.progress * 100)}%` : fmtSize(u.file.size)}
                </span>
                <span className="bar"><i style={{ width: `${Math.round(u.progress * 100)}%` }} /></span>
                {u.error && <span className="err">{u.error}</span>}
              </div>
            ))}
          </div>
        )}

        {list.length > 0 && (
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {doneCount} uploaded
            {failedCount ? ` · ${failedCount} failed` : ''}
            {blockedCount ? ` · ${blockedCount} too big` : ''}
            {pending - failedCount > 0 ? ` · ${pending - failedCount} waiting` : ''}
            {running && ' — keep this window open'}
          </p>
        )}

        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={running}>{doneCount && !pending ? 'Done' : 'Close'}</button>
          <button
            className="btn btn-primary"
            disabled={running || !pending || (creatingNew && !folderPath)}
            onClick={() => void start()}
          >
            {running ? 'Uploading…' : failedCount && pending === failedCount ? `Retry ${failedCount}` : `Upload ${pending || ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/*  link selected as versions (admin)                                  */
/* ================================================================== */

function LinkSheet({ picked, onClose, onLinked }: {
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
              style={main === p.id ? { outline: '3px solid #2ea043', outlineOffset: -3 } : { opacity: .75 }}
            >
              {p.thumb
                ? <img src={p.thumb} alt="" draggable={false} />
                : p.media === 'audio' ? <Music size={20} /> : <FileText size={20} />}
              {main === p.id && (
                <span style={{
                  position: 'absolute', top: 4, left: 4, background: '#2ea043', color: '#fff',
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

/* ================================================================== */
/*  report (users)                                                     */
/* ================================================================== */

function ReportSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const [reason, setReason] = useState('broken');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function submit() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: item.id, reason, note })
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; already?: boolean };
      if (!r.ok) throw new Error(d.error || 'Could not send report');
      setMsg(d.already ? 'You already reported this one — the admin has it.' : 'Thanks — the admin will take a look.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>Report this {item.media === 'video' ? 'video' : item.media === 'audio' ? 'audio' : 'file'}</h3>
        {msg ? (
          <>
            <p className="okmsg">{msg}</p>
            <div className="gm-acts"><button className="btn btn-primary" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <>
            <div className="ropts">
              {REASONS.map(r => (
                <label key={r.key} className={`ropt${reason === r.key ? ' on' : ''}`}>
                  <input type="radio" name="reason" checked={reason === r.key} onChange={() => setReason(r.key)} />
                  <span>{r.label}</span>
                </label>
              ))}
            </div>
            <div className="field">
              <label>Anything to add? (optional)</label>
              <textarea value={note} onChange={e => setNote(e.target.value.slice(0, 300))} maxLength={300} />
            </div>
            {err && <p className="gm-err">{err}</p>}
            <div className="gm-acts">
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ================================================================== */
/*  other collections (lightbox only)                                  */
/* ================================================================== */

type SaveResult = { itemId: string; removedFrom: string[] };

function SaveSheet({ item, onClose }: { item: Item; onClose: (r: SaveResult) => void }) {
  const [lists, setLists] = useState<{ id: string; name: string; n: number; has: boolean; isDefault?: boolean }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const removed = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/favorites?fileId=${encodeURIComponent(item.id)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not load collections');
      setLists((d as { lists?: { id: string; name: string; n: number; has: boolean; isDefault?: boolean }[] }).lists || []);
    } catch (e) {
      setErr((e as Error).message);
      setLists([]);
    }
  }, [item.id]);

  useEffect(() => { void load(); }, [load]);

  const finish = useCallback(() => {
    onClose({ itemId: item.id, removedFrom: [...removed.current] });
  }, [item.id, onClose]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) finish(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, finish]);

  async function post(body: Record<string, unknown>) {
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d as { error?: string }).error || 'Request failed');
    return d as Record<string, unknown>;
  }

  async function toggle(l: { id: string; has: boolean }) {
    setBusy(l.id); setErr('');
    try {
      await post({ op: l.has ? 'remove' : 'add', listId: l.id, fileId: item.id });
      if (l.has) removed.current.add(l.id); else removed.current.delete(l.id);
      setLists(prev => prev?.map(x => (x.id === l.id ? { ...x, has: !x.has, n: x.n + (x.has ? -1 : 1) } : x)) ?? prev);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    const nm = name.trim();
    if (!nm) return;
    setBusy('new'); setErr('');
    try {
      const d = await post({ op: 'create', name: nm });
      const list = d.list as { id: string; name: string };
      await post({ op: 'add', listId: list.id, fileId: item.id });
      setLists(prev => [...(prev || []), { id: list.id, name: list.name, n: 1, has: true }]);
      setName('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) finish(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>Add to collections</h3>
        <p className="muted" style={{ margin: '-6px 0 12px' }}>Private to you. The heart button adds to Favourites in one tap.</p>

        {lists === null ? (
          <p className="muted">Loading…</p>
        ) : lists.length === 0 ? (
          <p className="muted">No collections yet — create one below.</p>
        ) : (
          <div className="savelist">
            {lists.map(l => (
              <label key={l.id} className={`saverow${l.has ? ' on' : ''}`}>
                <input type="checkbox" checked={l.has} disabled={busy !== null} onChange={() => void toggle(l)} />
                <span className="sv-name">
                  {l.isDefault ? <Heart size={13} fill="currentColor" /> : <Bookmark size={13} />} {l.name}
                </span>
                <span className="muted">{l.n}</span>
              </label>
            ))}
          </div>
        )}

        <div className="field" style={{ marginTop: 12 }}>
          <label>New collection</label>
          <div className="field-row">
            <input
              value={name}
              onChange={e => setName(e.target.value.slice(0, 60))}
              placeholder="e.g. Best of 2026"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }}
            />
            <button className="btn btn-primary" onClick={() => void create()} disabled={!name.trim() || busy !== null}>
              {busy === 'new' ? '…' : 'Create & add'}
            </button>
          </div>
        </div>

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={finish} disabled={busy !== null}>Done</button>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/*  page                                                               */
/* ================================================================== */

export default function GalleryPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [favIds, setFavIds] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [view, setView] = useState<View>('masonry');
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [pageTick, setPageTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [ended, setEnded] = useState(false);
  const [shield, setShield] = useState(false);
  const [toast, setToast] = useState('');

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ ids: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');
  const [linkFor, setLinkFor] = useState<Item[] | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [reportFor, setReportFor] = useState<Item | null>(null);
  const [saveFor, setSaveFor] = useState<Item | null>(null);
  const [openReports, setOpenReports] = useState(0);

  const [newCount, setNewCount] = useState(0);
  const [newSince, setNewSince] = useState<string | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [bellOpen, setBellOpen] = useState(false);
  const [bell, setBell] = useState<BellState>({ loading: false, err: '', items: [], count: 0, capped: false });
  const pendingSeen = useRef<Set<string>>(new Set());

  // which files were opened, for the admin's Insights page
  const pendingViews = useRef<Set<string>>(new Set());
  const viewedThisSession = useRef<Set<string>>(new Set());

  const [vItems, setVItems] = useState<VItem[]>([]);
  const [alt, setAlt] = useState<Item | null>(null);
  const [versionsTick, setVersionsTick] = useState(0);

  const isAdmin = me?.role === 'admin';
  const restricted = !!me && me.role !== 'admin' && me.restricted === true;
  const favId = favIdOf(folder);
  const isNewView = folder === NEW;
  const currentCol = favId ? collections.find(c => c.id === favId) || null : null;
  const currentId = open !== null ? items[open]?.id : undefined;
  const currentVersions = open !== null ? items[open]?.versions ?? null : null;
  const shownItem: Item | null = alt ?? (open !== null ? items[open] ?? null : null);
  const newSinceMs = newSince ? Date.parse(newSince) : 0;

  const isNewItem = useCallback((it: Item) => {
    if (seenIds.has(it.id)) return false;
    if (isNewView) return true;
    return !!newSinceMs && !!it.created && Date.parse(it.created) > newSinceMs;
  }, [seenIds, isNewView, newSinceMs]);

  const skipRef = useRef<number | null>(0);
  const busyRef = useRef(false);
  const queryRef = useRef<{ folder: string | null; kind: Kind; sort: Sort }>({ folder: null, kind: 'all', sort: 'newest' });
  const keyRef = useRef('');
  const idsRef = useRef<Set<string>>(new Set());
  const sentinel = useRef<HTMLDivElement | null>(null);
  const loadRef = useRef<() => Promise<void>>(async () => {});
  const lenRef = useRef(0);
  const restoreRef = useRef<Restore | null>(null);
  const restoringRef = useRef(false);
  const lbPushedRef = useRef(false);
  const endedRef = useRef(false);
  const lastCheckRef = useRef(0);
  const loadedAtRef = useRef(Date.now());

  useEffect(() => { lenRef.current = items.length; }, [items.length]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const nearBottom = () => {
    const el = sentinel.current;
    return !!el && el.getBoundingClientRect().top < window.innerHeight + AHEAD;
  };

  const pauseAll = () => {
    document.querySelectorAll('video, audio').forEach(el => {
      try { (el as HTMLMediaElement).pause(); } catch {}
    });
  };

  /* ================= access control ================= */

  const kick = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;

    document.querySelectorAll('video, audio').forEach(el => {
      const m = el as HTMLMediaElement;
      try { m.pause(); m.removeAttribute('src'); m.load(); } catch {}
    });

    skipRef.current = null;
    restoreRef.current = null;
    restoringRef.current = false;
    setOpen(null);
    setConfirm(null);
    setReportFor(null);
    setSaveFor(null);
    setLinkFor(null);
    setBellOpen(false);
    setUploadOpen(false);
    setItems([]);
    setEnded(true);

    try { sessionStorage.removeItem('g.scroll'); } catch {}
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setTimeout(() => window.location.replace('/login?ended=1'), 2500);
  }, []);

  const checkAccess = useCallback(async (force = false) => {
    if (endedRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < MIN_CHECK_GAP) return;
    lastCheckRef.current = now;
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { kick(); return; }
      if (r.ok) {
        const d: Me = await r.json();
        setMe(prev =>
          prev &&
          prev.username === d.username &&
          prev.role === d.role &&
          prev.expiresAt === d.expiresAt &&
          prev.restricted === d.restricted
            ? prev
            : d
        );
      }
    } catch {
      // a network blip is not a reason to sign anyone out
    }
  }, [kick]);

  useEffect(() => { void checkAccess(true); }, [checkAccess]);

  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void checkAccess(); }, HEARTBEAT);
    const onBack = () => { if (!document.hidden) void checkAccess(true); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [checkAccess]);

  useEffect(() => {
    if (!me?.expiresAt) return;
    const ms = new Date(me.expiresAt).getTime() - Date.now() + 1500;
    if (ms > 2_000_000_000) return;
    const t = setTimeout(() => void checkAccess(true), Math.max(0, ms));
    return () => clearTimeout(t);
  }, [me?.expiresAt, checkAccess]);

  /* ================= device facts, once per page load ================= */
  useEffect(() => {
    if (!me) return;
    try {
      const info = {
        screen: `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        lang: navigator.language,
        touch: (navigator.maxTouchPoints || 0) > 0,
        app: window.matchMedia('(display-mode: standalone)').matches
      };
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'device', info })
      }).catch(() => {});
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.username]);

  /* ================= admin: open report count ================= */
  useEffect(() => {
    if (!isAdmin) return;
    const load = () =>
      fetch('/api/admin/reports?count=1')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { open?: number } | null) => { if (d && typeof d.open === 'number') setOpenReports(d.open); })
        .catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [isAdmin]);

  /* ================= hearts ================= */
  const loadFavIds = useCallback(() => {
    fetch('/api/favorites?ids=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { ids?: string[] } | null) => { if (d?.ids) setFavIds(new Set(d.ids)); })
      .catch(() => {});
  }, []);
  useEffect(() => { loadFavIds(); }, [loadFavIds]);

  /* ================= what's new ================= */
  const applyNew = useCallback((d: NewResp) => {
    setNewCount(d.count ?? 0);
    if (d.since) setNewSince(d.since);
    if (d.seenIds) setSeenIds(new Set(d.seenIds));
  }, []);

  const loadNew = useCallback(() => {
    fetch('/api/whatsnew')
      .then(r => (r.ok ? r.json() : null))
      .then((d: NewResp | null) => { if (d) applyNew(d); })
      .catch(() => {});
  }, [applyNew]);

  useEffect(() => {
    loadNew();
    const t = setInterval(() => { if (!document.hidden) loadNew(); }, 5 * 60_000);
    return () => clearInterval(t);
  }, [loadNew]);

  /* ================= send seen / viewed ids in small batches ================= */
  const flushAll = useCallback(() => {
    const seen = [...pendingSeen.current];
    if (seen.length) {
      pendingSeen.current.clear();
      fetch('/api/whatsnew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'seen_items', ids: seen }),
        keepalive: true
      }).catch(() => {});
    }
    const viewed = [...pendingViews.current];
    if (viewed.length) {
      pendingViews.current.clear();
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'views', ids: viewed }),
        keepalive: true
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const t = setInterval(flushAll, 2000);
    window.addEventListener('pagehide', flushAll);
    return () => {
      clearInterval(t);
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [flushAll]);

  // opening something: it's no longer new, and (for non-admins) it counts as a view
  useEffect(() => {
    if (!shownItem) return;
    const id = shownItem.id;

    if (me && me.role !== 'admin' && !viewedThisSession.current.has(id)) {
      viewedThisSession.current.add(id);
      pendingViews.current.add(id);
    }

    if (!isNewItem(shownItem)) return;
    pendingSeen.current.add(id);
    setSeenIds(prev => { const n = new Set(prev); n.add(id); return n; });
    setNewCount(c => Math.max(0, c - 1));
    setBell(b => ({ ...b, items: b.items.filter(i => i.id !== id), count: Math.max(0, b.count - 1) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownItem?.id]);

  /* ================= view-only protections ================= */

  useEffect(() => {
    document.body.classList.toggle('vo', restricted);
    return () => document.body.classList.remove('vo');
  }, [restricted]);

  useEffect(() => {
    if (!restricted) return;
    const block = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('textarea, input')) return;
      e.preventDefault();
    };
    const keys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'p')) e.preventDefault();
    };
    const prtsc = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen') navigator.clipboard?.writeText(' ').catch(() => {});
    };
    document.addEventListener('contextmenu', block, true);
    document.addEventListener('dragstart', block, true);
    document.addEventListener('copy', block, true);
    document.addEventListener('keydown', keys, true);
    document.addEventListener('keyup', prtsc, true);
    return () => {
      document.removeEventListener('contextmenu', block, true);
      document.removeEventListener('dragstart', block, true);
      document.removeEventListener('copy', block, true);
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('keyup', prtsc, true);
    };
  }, [restricted]);

  useEffect(() => {
    if (!restricted) { setShield(false); return; }
    const on = () => { setShield(true); pauseAll(); };
    const off = () => { if (!document.hidden) setShield(false); };
    const vis = () => (document.hidden ? on() : off());
    window.addEventListener('blur', on);
    window.addEventListener('focus', off);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('blur', on);
      window.removeEventListener('focus', off);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [restricted]);

  const wmUrl = useMemo(
    () => (restricted && me ? watermark(`${me.username} · ${new Date().toLocaleDateString()}`) : ''),
    [restricted, me]
  );

  /* ================= scroll memory ================= */

  const saveScroll = useCallback(() => {
    if (restoringRef.current || endedRef.current || !keyRef.current) return;
    try {
      sessionStorage.setItem('g.scroll', JSON.stringify({
        key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current
      }));
    } catch {}
  }, []);

  useEffect(() => {
    try { window.history.scrollRestoration = 'manual'; } catch {}

    const p = new URLSearchParams(window.location.search);
    const k = p.get('k');
    const s = p.get('s');
    setKind(isKind(k) ? k : remember<Kind>('g.kind', 'all', KIND_KEYS));
    setSort(isSort(s) ? s : remember<Sort>('g.sort', 'newest', SORT_KEYS));
    setView(remember<View>('g.view', 'masonry', ['masonry', 'grid']));

    let saved: { key?: string; y?: number; n?: number } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem('g.scroll') || 'null'); } catch {}
    const openId = p.get('v');

    if ((saved && saved.n) || openId) {
      restoreRef.current = { initial: true, key: saved?.key || '', y: saved?.y || 0, n: saved?.n || 0, openId };
      restoringRef.current = true;
      setRestoring(true);
    }
  }, []);

  useEffect(() => { try { localStorage.setItem('g.kind', kind); } catch {} }, [kind]);
  useEffect(() => { try { localStorage.setItem('g.sort', sort); } catch {} }, [sort]);
  useEffect(() => { try { localStorage.setItem('g.view', view); } catch {} }, [view]);

  /* ---------------- folders + collections ---------------- */
  const reloadLists = useCallback(async (): Promise<Collection[]> => {
    try {
      const r = await fetch('/api/favorites');
      if (!r.ok) return [];
      const d = (await r.json()) as { lists?: Collection[] };
      const ls = d.lists || [];
      setCollections(ls);
      return ls;
    } catch {
      return [];
    }
  }, []);
  const reloadListsRef = useRef(reloadLists);
  reloadListsRef.current = reloadLists;

  /* ================= signed links age: refresh them quietly ================= */
  useEffect(() => {
    const check = () => {
      if (document.hidden || endedRef.current || open !== null || restoringRef.current) return;
      if (Date.now() - loadedAtRef.current < STALE_MS) return;
      restoreRef.current = {
        initial: true, key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current, openId: null
      };
      restoringRef.current = true;
      setRestoring(true);
      setReloadTick(t => t + 1);
      loadFavIds();
      void reloadListsRef.current();
    };
    const t = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [open, loadFavIds]);

  const reloadFolders = useCallback(async (prefer?: string) => {
    try {
      const [r, cols] = await Promise.all([fetch('/api/images?folders=1'), reloadLists()]);
      if (r.status === 401) { kick(); return; }
      const d: { folders?: Folder[] } = r.ok ? await r.json() : { folders: [] };
      const list = d.folders || [];
      setFolders(list);
      const valid = new Set([NEW, ...list.map(f => f.path), ...cols.map(c => `fav:${c.id}`)]);
      setFolder(cur => {
        const want = prefer ?? cur;
        if (want !== null && valid.has(want)) return want;
        return list.length ? list[0].path : cols.length ? `fav:${cols[0].id}` : '';
      });
    } catch {}
  }, [kick, reloadLists]);

  useEffect(() => {
    Promise.all([
      fetch('/api/images?folders=1').then(r => {
        if (r.status === 401) { kick(); return { folders: [] }; }
        return r.ok ? r.json() : { folders: [] };
      }),
      fetch('/api/favorites').then(r => (r.ok ? r.json() : { lists: [] })).catch(() => ({ lists: [] }))
    ])
      .then(([d, f]: [{ folders?: Folder[] }, { lists?: Collection[] }]) => {
        if (endedRef.current) return;
        const list = d.folders || [];
        const cols = f.lists || [];
        setFolders(list);
        setCollections(cols);
        let want = new URLSearchParams(window.location.search).get('f');
        if (want === null) {
          try { want = localStorage.getItem('g.folder'); } catch {}
        }
        const valid = new Set([NEW, ...list.map(x => x.path), ...cols.map(c => `fav:${c.id}`)]);
        setFolder(
          want !== null && valid.has(want)
            ? want
            : list.length ? list[0].path : cols.length ? `fav:${cols[0].id}` : ''
        );
      })
      .catch(() => setFolder(''));
  }, [kick]);

  /* ---------------- paging ---------------- */
  const loadMore = useCallback(async () => {
    const q = queryRef.current;
    if (endedRef.current || busyRef.current || skipRef.current === null || q.folder === null) return;
    busyRef.current = true;
    setBusy(true);

    const key = keyRef.current;
    const from = skipRef.current;
    const fid = favIdOf(q.folder);

    try {
      const qs = new URLSearchParams({ skip: String(from), limit: String(PAGE), kind: q.kind, sort: q.sort });
      let url: string;
      if (q.folder === NEW) url = `/api/whatsnew?items=1&${qs}`;
      else if (fid) { qs.set('list', fid); url = `/api/favorites/items?${qs}`; }
      else { if (q.folder) qs.set('folder', q.folder); url = `/api/images?${qs}`; }

      const res = await fetch(url);

      if (res.status === 401) { kick(); return; }
      if (res.status === 403 || res.status === 404) {
        skipRef.current = null;
        void reloadFolders();
        return;
      }
      if (keyRef.current !== key) return;

      if (!res.ok) {
        const d = await res.json().catch(() => ({} as { error?: string }));
        setErr(d.error || `Could not load (${res.status})`);
        skipRef.current = null;
        return;
      }

      const data: { items: Item[]; nextSkip: number | null } = await res.json();
      if (keyRef.current !== key || endedRef.current) return;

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
      setPageTick(t => t + 1);
      if (!restoringRef.current && !endedRef.current && skipRef.current !== null && keyRef.current === key) {
        requestAnimationFrame(() => { if (nearBottom()) void loadRef.current(); });
      }
    }
  }, [kick, reloadFolders]);

  loadRef.current = loadMore;

  /* ---------------- reset on folder / kind / sort / reload ---------------- */
  useEffect(() => {
    if (folder === null || endedRef.current) return;
    queryRef.current = { folder, kind, sort };
    const key = `${folder}|${kind}|${sort}`;
    keyRef.current = key;
    loadedAtRef.current = Date.now();

    const r = restoreRef.current;
    if (r?.initial) {
      r.initial = false;
      if (r.key !== key) { r.y = 0; r.n = 0; }
      r.key = key;
      if (!r.n && !r.openId) {
        restoreRef.current = null;
        restoringRef.current = false;
        setRestoring(false);
      }
    } else if (r) {
      restoreRef.current = null;
      restoringRef.current = false;
      setRestoring(false);
    }

    skipRef.current = 0;
    busyRef.current = false;
    idsRef.current = new Set();
    setItems([]);
    setErr('');
    setDone(false);
    setOpen(null);
    setSelected(new Set());
    if (!restoreRef.current) window.scrollTo({ top: 0 });

    writeUrl({
      f: folder || null,
      k: kind === 'all' ? null : kind,
      s: sort === 'newest' ? null : sort,
      v: restoreRef.current?.openId ?? null
    });
    try { localStorage.setItem('g.folder', folder); } catch {}

    setTotal(null);
    const fid = favIdOf(folder);
    let countUrl: string;
    if (folder === NEW) countUrl = `/api/whatsnew?kind=${kind}`;
    else {
      const qs = new URLSearchParams({ count: '1', kind });
      if (fid) qs.set('list', fid);
      else if (folder) qs.set('folder', folder);
      countUrl = fid ? `/api/favorites/items?${qs}` : `/api/images?${qs}`;
    }
    fetch(countUrl)
      .then(r2 => {
        if (r2.status === 401) { kick(); return {}; }
        return r2.ok ? r2.json() : {};
      })
      .then((d: { total?: number | null; count?: number }) => {
        if (keyRef.current !== key) return;
        setTotal(typeof d.total === 'number' ? d.total : typeof d.count === 'number' ? d.count : null);
      })
      .catch(() => {});

    void loadMore();
  }, [folder, kind, sort, reloadTick, loadMore, kick]);

  /* ---------------- restore ---------------- */
  useEffect(() => {
    const r = restoreRef.current;
    if (!r || r.initial || r.key !== keyRef.current || endedRef.current) return;

    const found = r.openId ? items.findIndex(i => i.id === r.openId) : -1;
    const needOpen = !!r.openId && found < 0;
    const needRows = items.length < r.n;

    if ((needOpen || needRows) && !done && !err && items.length < RESTORE_CAP) {
      if (!busyRef.current) void loadRef.current();
      return;
    }

    restoreRef.current = null;
    requestAnimationFrame(() => {
      window.scrollTo({ top: r.y });
      if (found >= 0) setOpen(found);
      else if (r.openId) writeUrl({ v: null });
      restoringRef.current = false;
      setRestoring(false);
    });
  }, [items, done, err, pageTick]);

  /* ---------------- infinite scroll + remember position ---------------- */
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting && !restoringRef.current) void loadRef.current(); },
      { rootMargin: `${AHEAD}px` }
    );
    io.observe(el);

    let ticking = false;
    let lastSave = 0;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        if (!restoringRef.current && nearBottom()) void loadRef.current();
        const now = Date.now();
        if (now - lastSave > 300) { lastSave = now; saveScroll(); }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    window.addEventListener('pagehide', saveScroll);
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('pagehide', saveScroll);
    };
  }, [saveScroll]);

  /* ---------------- lightbox + history ---------------- */
  const openAt = (i: number) => {
    const it = items[i];
    if (!it || endedRef.current) return;
    setOpen(i);
    void checkAccess();
    if (!lbPushedRef.current) {
      writeUrl({ v: it.id }, true);
      lbPushedRef.current = true;
    }
  };

  const close = useCallback(() => {
    if (lbPushedRef.current) {
      lbPushedRef.current = false;
      window.history.back();
    } else {
      setOpen(null);
      writeUrl({ v: null });
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (!new URLSearchParams(window.location.search).get('v')) {
        lbPushedRef.current = false;
        setOpen(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (open === null) return;
    const id = items[open]?.id;
    if (id) writeUrl({ v: id });
    void checkAccess();
  }, [open, items, checkAccess]);

  /* ---------------- bell panel ---------------- */
  const openBell = useCallback(async () => {
    if (bellOpen) { setBellOpen(false); return; }
    setBellOpen(true);
    flushAll();
    setBell(b => ({ ...b, loading: true, err: '' }));
    try {
      const r = await fetch('/api/whatsnew?preview=12');
      const d = (await r.json().catch(() => ({}))) as NewResp;
      if (r.status === 401) { kick(); return; }
      if (!r.ok) throw new Error(d.error || `Could not check (${r.status})`);
      setBell({ loading: false, err: '', items: d.items || [], count: d.count ?? 0, capped: !!d.capped });
      applyNew(d);
    } catch (e) {
      setBell(b => ({ ...b, loading: false, err: (e as Error).message }));
    }
  }, [bellOpen, kick, flushAll, applyNew]);

  useEffect(() => {
    if (!bellOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setBellOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [bellOpen]);

  function viewNew(openId?: string) {
    setBellOpen(false);
    window.scrollTo({ top: 0 });
    if (openId) {
      if (folder === NEW) {
        const idx = items.findIndex(i => i.id === openId);
        if (idx >= 0) { openAt(idx); return; }
      }
      restoreRef.current = { initial: true, key: '', y: 0, n: 0, openId };
      restoringRef.current = true;
      setRestoring(true);
    }
    if (folder === NEW) setReloadTick(t => t + 1);
    else setFolder(NEW);
  }

  /* ---------------- versions of the open item ---------------- */
  useEffect(() => {
    setAlt(null);
    setVItems([]);
    if (!currentId || !currentVersions || currentVersions < 2) return;
    let alive = true;
    fetch(`/api/versions?fileId=${encodeURIComponent(currentId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { items?: VItem[] } | null) => { if (alive && d?.items) setVItems(d.items); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentId, currentVersions, versionsTick]);

  async function versionAction(op: 'primary' | 'unlink', fileId: string) {
    const r = await fetch('/api/versions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op, fileId })
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setToast((d as { error?: string }).error || 'Could not update versions');
      return;
    }
    setVersionsTick(t => t + 1);
  }

  const step = useCallback((d: number) => {
    setOpen(cur => {
      if (cur === null) return cur;
      const next = cur + d;
      if (next < 0 || next >= items.length) return cur;
      if (next > items.length - 5) void loadRef.current();
      return next;
    });
  }, [items.length]);

  /* ---------------- remove items from the visible list ---------------- */
  const dropItems = useCallback((gone: Set<string>) => {
    if (!gone.size) return;
    gone.forEach(id => idsRef.current.delete(id));
    if (skipRef.current !== null) skipRef.current = Math.max(0, skipRef.current - gone.size);
    setItems(prev => {
      const remaining = prev.filter(i => !gone.has(i.id));
      setOpen(o => {
        if (o === null) return o;
        if (!remaining.length) { setTimeout(() => close(), 0); return o; }
        return Math.min(o, remaining.length - 1);
      });
      return remaining;
    });
    setTotal(t => (t === null ? t : Math.max(0, t - gone.size)));
    setSelected(prev => {
      const n = new Set(prev);
      gone.forEach(id => n.delete(id));
      return n;
    });
  }, [close]);

  /* ---------------- one-tap heart ---------------- */
  const toggleFav = useCallback(async (it: Item) => {
    const was = favIds.has(it.id);
    const flip = (on: boolean) => setFavIds(prev => {
      const n = new Set(prev);
      if (on) n.add(it.id); else n.delete(it.id);
      return n;
    });
    flip(!was);
    try {
      const r = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'toggle_default', fileId: it.id })
      });
      const d = (await r.json().catch(() => ({}))) as { saved?: boolean; listId?: string; error?: string };
      if (!r.ok) throw new Error(d.error || 'Could not save');
      flip(!!d.saved);
      void reloadLists();
      if (!d.saved && favId && d.listId && favId === String(d.listId)) dropItems(new Set([it.id]));
    } catch (e) {
      flip(was);
      setToast((e as Error).message);
    }
  }, [favIds, favId, reloadLists, dropItems]);

  /* ---------------- selection (admin) ---------------- */
  const toggle = (id: string) =>
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  const exitSelect = () => { setSelecting(false); setSelected(new Set()); };

  function onLinked(ids: string[], main: string, totalInGroup: number) {
    setLinkFor(null);
    dropItems(new Set(ids.filter(id => id !== main)));
    setItems(prev => prev.map(i => (i.id === main ? { ...i, versions: totalInGroup } : i)));
    exitSelect();
    setToast(`Linked ${totalInGroup} versions`);
  }

  async function doDelete(ids: string[]) {
    setDeleting(true);
    setDelErr('');
    const known = new Map([...items, ...vItems].map(i => [i.id, i]));
    const files = ids.map(id => {
      const it = known.get(id);
      return { id, urls: it ? [it.original, it.thumb, it.view].filter(Boolean).map(bareUrl) : [] };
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
      if (res.status === 401) { kick(); return; }
      if (!res.ok) throw new Error(d.error || 'Delete failed');

      const gone = new Set(d.deleted || []);
      dropItems(gone);
      if (alt && gone.has(alt.id)) setAlt(null);
      if (vItems.some(v => gone.has(v.id))) setVersionsTick(t => t + 1);

      if (d.failed?.length) setDelErr(`${d.failed.length} of ${ids.length} could not be moved`);
      else setConfirm(null);
    } catch (e) {
      setDelErr((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  /* ---------------- collections ---------------- */
  function onSaveClosed(r: SaveResult) {
    setSaveFor(null);
    loadFavIds();
    void reloadLists();
    if (favId && r.removedFrom.includes(favId)) dropItems(new Set([r.itemId]));
  }

  async function renameCollection() {
    if (!currentCol) return;
    const name = window.prompt('Rename collection', currentCol.name);
    if (!name || !name.trim() || name.trim() === currentCol.name) return;
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'rename', listId: currentCol.id, name })
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setToast((d as { error?: string }).error || 'Could not rename');
      return;
    }
    void reloadLists();
  }

  async function deleteCollection() {
    if (!currentCol) return;
    if (!window.confirm(`Delete the collection “${currentCol.name}”? The files themselves stay in the gallery.`)) return;
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'delete', listId: currentCol.id })
    });
    if (!r.ok) { setToast('Could not delete'); return; }
    loadFavIds();
    await reloadFolders();
  }

  /* ---------------- new uploads ---------------- */
  async function markAllSeen() {
    try {
      pendingSeen.current.clear();
      const r = await fetch('/api/whatsnew', { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { since?: string };
      if (!r.ok) throw new Error();
      setNewCount(0);
      setSeenIds(new Set());
      setBell({ loading: false, err: '', items: [], count: 0, capped: false });
      if (d.since) setNewSince(d.since);
      if (isNewView) {
        const first = folders[0]?.path ?? (collections[0] ? `fav:${collections[0].id}` : '');
        setFolder(first);
      }
    } catch {
      setToast('Could not save — try again');
    }
  }

  /* ---------------- upload finished ---------------- */
  function onUploaded(target: string, isNew: boolean) {
    if (isNew || target !== folder) void reloadFolders(target);
    else setReloadTick(t => t + 1);
    loadNew();
  }

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirm || reportFor || saveFor) return;
      const main = items[open];
      const showing = alt ?? main;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key.toLowerCase() === 'f' && showing) void toggleFav(showing);
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && vItems.length > 1) {
        e.preventDefault();
        const idx = vItems.findIndex(v => v.id === showing?.id);
        const next = vItems[(idx + (e.key === 'ArrowDown' ? 1 : -1) + vItems.length) % vItems.length];
        setAlt(next.id === main?.id ? null : next);
      } else if (e.key === 'Delete' && isAdmin && showing) {
        setDelErr('');
        setConfirm({ ids: [showing.id] });
      }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close, step, confirm, reportFor, saveFor, isAdmin, items, vItems, alt, toggleFav]);

  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) setConfirm(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, deleting]);

  /* ---------------- swipe ---------------- */
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('video, audio, button, a, input, select, textarea, .vbar')) { touch.current = null; return; }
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
    if (restricted || !url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    setCopied(true);
    setToast('Link copied — it works for a few hours');
    setTimeout(() => setCopied(false), 1600);
  }

  async function signOut() {
    flushAll();
    try { sessionStorage.removeItem('g.scroll'); } catch {}
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  if (ended) {
    return (
      <main className="wrap">
        <div className="gm" style={{ zIndex: 2000 }}>
          <div className="gm-sheet" style={{ textAlign: 'center' }}>
            <h3>Your access has ended</h3>
            <p className="muted" style={{ margin: 0 }}>
              This account was suspended, removed, or has expired. Signing you out…
            </p>
          </div>
        </div>
      </main>
    );
  }

  const current = open !== null ? items[open] : null;
  const shown = alt ?? current;
  const hasV = vItems.length > 1;
  const shownIsPrimary = !!shown && !!vItems.find(v => v.id === shown.id)?.primary;
  const noun = NOUN[kind];
  const countLabel = total !== null ? `${items.length} / ${total} ${noun}` : `${items.length} loaded`;
  const position = `${(open ?? 0) + 1} / ${total ?? items.length}`;
  const confirmItems = confirm
    ? (confirm.ids.map(id => items.find(i => i.id === id) || vItems.find(v => v.id === id)).filter(Boolean) as Item[])
    : [];
  const canCopy = !restricted && !!shown?.original;
  const noFolders = folder === '' && folders.length === 0 && collections.length === 0 && !isAdmin;
  const sinceLabel = newSince ? new Date(newSince).toLocaleDateString() : '';

  const renderCell = (it: Item, i: number, ratio?: number) => {
    const sel = selected.has(it.id);
    const fav = favIds.has(it.id);
    const activate = () => (selecting ? toggle(it.id) : openAt(i));
    return (
      <div
        key={it.id}
        role="button"
        tabIndex={0}
        className={`cell${sel ? ' sel' : ''}`}
        style={ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined}
        onClick={activate}
        onKeyDown={e => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
        }}
        title={it.name}
        aria-label={it.name}
        aria-pressed={selecting ? sel : undefined}
      >
        <Thumb it={it} />
        {it.media === 'video' && <span className="badge"><Play size={10} fill="currentColor" /></span>}
        {it.media === 'audio' && <span className="badge"><Music size={10} /></span>}
        {it.versions && it.versions > 1 ? <span className="badge-v"><Layers size={10} /> {it.versions}</span> : null}
        {!selecting && isNewItem(it) && <span className="badge-new">NEW</span>}
        {!selecting && (
          <button
            type="button"
            className={`tile-fav${fav ? ' on' : ''}`}
            aria-label={fav ? 'Remove from Favourites' : 'Add to Favourites'}
            aria-pressed={fav}
            onClick={e => { e.stopPropagation(); void toggleFav(it); }}
          >
            <Heart size={16} strokeWidth={2.2} fill={fav ? 'currentColor' : 'none'} />
          </button>
        )}
        {selecting && <span className="check">{sel ? '✓' : ''}</span>}
      </div>
    );
  };

  return (
    <main className={`wrap${selecting ? ' selecting' : ''}${shield ? ' shielded' : ''}`}>
      {restricted && <div className="wm wm-page" style={{ backgroundImage: wmUrl }} />}

      <div className="top">
        <h1>Gallery</h1>
        <span className="muted">{countLabel}</span>
        <span style={{ marginLeft: 'auto' }} />
        {me && <span className="muted who">{me.username}</span>}
        <button
          className="icon-btn"
          onClick={() => void openBell()}
          aria-expanded={bellOpen}
          aria-haspopup="dialog"
          title={newCount ? `${newCount} new` : 'Nothing new'}
          aria-label="New uploads"
        >
          <Bell size={16} />
          {newCount > 0 && <span className="dot">{newCount > 99 ? '99+' : newCount}</span>}
        </button>
        {isAdmin && (
          <Link href={openReports > 0 ? '/admin?tab=reports' : '/admin'} className="btn btn-ic">
            <Settings size={15} /> <span className="who">Settings</span>
            {openReports > 0 && <span className="dot">{openReports}</span>}
          </Link>
        )}
        <button className="btn btn-ic" onClick={signOut} title="Sign out">
          <LogOut size={15} /> <span className="who">Sign out</span>
        </button>
      </div>

      {bellOpen && (
        <>
          <div className="bell-shade" onClick={() => setBellOpen(false)} />
          <div className="bell-panel" role="dialog" aria-label="New uploads">
            <div className="bp-head">
              <b><Sparkles size={15} /> New uploads</b>
              {!bell.loading && !bell.err && bell.count > 0 && (
                <span className="muted">{bell.count}{bell.capped ? '+' : ''} unopened since {sinceLabel}</span>
              )}
              <button className="bp-close" onClick={() => setBellOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>

            {bell.loading ? (
              <p className="bp-empty">Checking every folder…</p>
            ) : bell.err ? (
              <p className="gm-err" style={{ margin: 0 }}>{bell.err}</p>
            ) : bell.items.length === 0 ? (
              <p className="bp-empty">You're all caught up.</p>
            ) : (
              <div className="bp-grid">
                {bell.items.map(it => (
                  <button key={it.id} className="bp-tile" onClick={() => viewNew(it.id)} title={it.name}>
                    {it.thumb
                      ? <img src={it.thumb} alt="" loading="lazy" draggable={false} />
                      : it.media === 'audio' ? <Music size={20} /> : <FileText size={20} />}
                    {it.media === 'video' && <span className="bp-play"><Play size={12} fill="currentColor" /></span>}
                  </button>
                ))}
              </div>
            )}

            <p className="muted" style={{ margin: 0 }}>Anything you open stops being new for you.</p>

            <div className="bp-acts">
              <button className="btn btn-ic" disabled={bell.loading || !bell.count} onClick={() => void markAllSeen()}>
                <Check size={14} /> Mark all as seen
              </button>
              <button className="btn btn-primary" disabled={bell.loading || !bell.count} onClick={() => viewNew()}>
                See all {bell.count > 0 ? bell.count : ''}
              </button>
            </div>
          </div>
        </>
      )}

      {(folders.length > 0 || collections.length > 0 || newCount > 0) && (
        <>
          <div className="folders">
            {(newCount > 0 || isNewView) && (
              <button className="chip new" aria-pressed={isNewView} onClick={() => viewNew()}>
                <Sparkles size={13} /> New {newCount > 0 && <span className="cnt">{newCount}</span>}
              </button>
            )}
            {folders.map(f => (
              <button key={f.path} className="chip" aria-pressed={folder === f.path} onClick={() => setFolder(f.path)}>
                {f.name}
              </button>
            ))}
            {collections.map(c => (
              <button
                key={c.id}
                className="chip fav"
                aria-pressed={folder === `fav:${c.id}`}
                onClick={() => setFolder(`fav:${c.id}`)}
              >
                {c.isDefault ? <Heart size={12} fill="currentColor" /> : <Bookmark size={12} />}
                {c.name} <span className="cnt">{c.n}</span>
              </button>
            ))}
          </div>
          <label className="folder-pick">
            <span className="muted">Show</span>
            <select value={folder ?? ''} onChange={e => setFolder(e.target.value)}>
              {(newCount > 0 || isNewView) && <option value={NEW}>✦ New ({newCount})</option>}
              {folders.length > 0 && (
                <optgroup label="Folders">
                  {folders.map(f => <option key={f.path} value={f.path}>{f.name}</option>)}
                </optgroup>
              )}
              {collections.length > 0 && (
                <optgroup label="My collections">
                  {collections.map(c => <option key={c.id} value={`fav:${c.id}`}>{c.isDefault ? '♥' : '•'} {c.name} ({c.n})</option>)}
                </optgroup>
              )}
            </select>
          </label>
        </>
      )}

      {isNewView && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> New since {sinceLabel || 'your last visit'}</span>
          <span className="muted">{newCount} unopened · from every folder you can see</span>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn btn-ic" onClick={() => void markAllSeen()}><Check size={14} /> Mark all as seen</button>
        </div>
      )}

      {currentCol && (
        <div className="colbar">
          <span className="cb-name">
            {currentCol.isDefault ? <Heart size={14} fill="currentColor" /> : <Bookmark size={14} />} {currentCol.name}
          </span>
          <span className="muted">your private collection</span>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn btn-ic" onClick={() => void renameCollection()}><Pencil size={13} /> Rename</button>
          <button className="btn btn-danger btn-ic" onClick={() => void deleteCollection()}><Trash2 size={13} /> Delete</button>
        </div>
      )}

      <div className="tools">
        <div className="seg" role="group" aria-label="Show">
          {KINDS.map(k => (
            <button key={k.key} aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.label}</button>
          ))}
        </div>
        {!isNewView && (
          <select className="sort" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort">
            {SORT_KEYS.filter(s => !favId || (s !== 'largest' && s !== 'smallest')).map(s => (
              <option key={s} value={s}>{favId && (s === 'newest' || s === 'oldest') ? `${SORT_LABELS[s]} (added)` : SORT_LABELS[s]}</option>
            ))}
          </select>
        )}
        <div className="viewtog" role="group" aria-label="Layout">
          <button aria-pressed={view === 'masonry'} onClick={() => setView('masonry')} title="Masonry" aria-label="Masonry layout">
            <LayoutDashboard size={16} />
          </button>
          <button aria-pressed={view === 'grid'} onClick={() => setView('grid')} title="Grid" aria-label="Grid layout">
            <LayoutGrid size={16} />
          </button>
        </div>
        {isAdmin && !selecting && (
          <>
            {!favId && <button className="btn btn-primary btn-ic" onClick={() => setUploadOpen(true)}><Upload size={15} /> Upload</button>}
            <button className="btn" onClick={() => setSelecting(true)} disabled={!items.length}>Select</button>
            <Link href="/admin/duplicates" className="btn btn-ic"><ScanSearch size={15} /> Duplicates</Link>
            <Link href="/admin/insights" className="btn btn-ic"><Activity size={15} /> Insights</Link>
          </>
        )}
      </div>

      {noFolders ? (
        <p className="muted" style={{ marginTop: 24 }}>No folders have been shared with you yet.</p>
      ) : view === 'masonry' ? (
        <Masonry items={items} render={(it, i, r) => renderCell(it, i, r)} />
      ) : (
        <div className="grid">
          {items.map((it, i) => renderCell(it, i))}
        </div>
      )}

      {err && <p style={{ color: '#ff7b72', marginTop: 18 }}>{err}</p>}
      {!busy && done && !items.length && !err && !noFolders && (
        <p className="muted" style={{ marginTop: 24 }}>
          {isNewView ? 'Nothing new right now.'
            : favId ? 'Nothing here yet — tap the heart on any tile to add it.'
            : `No ${noun} in this folder.`}
        </p>
      )}
      {(busy || restoring) && (
        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>
          {restoring ? `Restoring your place… ${items.length}` : isNewView && !items.length ? 'Checking every folder…' : 'Loading…'}
        </p>
      )}
      {done && items.length > 0 && !busy && !restoring && (
        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>All {items.length} {noun} loaded</p>
      )}

      <div ref={sentinel} className="sentinel" />

      {selecting && (
        <div className="selbar">
          <span>{selected.size} selected</span>
          <span className="grow" />
          <button className="btn" onClick={() => setSelected(new Set(items.map(i => i.id)))}>All {items.length}</button>
          <button className="btn" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
          <button
            className="btn btn-ic"
            disabled={selected.size < 2 || selected.size > 50}
            title={selected.size > 50 ? 'Up to 50 at a time' : 'Pick 2 or more'}
            onClick={() => setLinkFor(items.filter(i => selected.has(i.id)))}
          >
            <Layers size={14} /> Link as versions
          </button>
          <button
            className="btn btn-danger btn-ic"
            disabled={!selected.size}
            onClick={() => { setDelErr(''); setConfirm({ ids: [...selected] }); }}
          >
            <Trash2 size={14} /> Trash {selected.size || ''}
          </button>
          <button className="btn" onClick={exitSelect}>Done</button>
        </div>
      )}

      {current && shown && (
        <div className={`lb${hasV ? ' has-v' : ''}`} onClick={close} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="lb-bar" onClick={e => e.stopPropagation()}>
            <span className="lb-count">
              {position}
              {shown.size != null && <span className="meta"> · {fmtSize(shown.size)}</span>}
              {alt && <span className="meta"> · another version</span>}
            </span>
            <span className="lb-spacer" />
            {canCopy && (
              <button className="lb-icon" onClick={() => void copyLink(shown.original)} title="Copy link (works for a few hours)">
                {copied ? <Check size={17} /> : <Copy size={17} />}
              </button>
            )}
            <button
              className={`lb-icon${favIds.has(shown.id) ? ' lb-fav-on' : ''}`}
              onClick={() => void toggleFav(shown)}
              title="Favourite (F)"
            >
              <Heart size={18} fill={favIds.has(shown.id) ? 'currentColor' : 'none'} />
            </button>
            <button className="lb-icon" onClick={() => setSaveFor(shown)} title="Add to other collections">
              <BookmarkPlus size={18} />
            </button>
            {!isAdmin && (
              <button className="lb-icon" onClick={() => { pauseAll(); setReportFor(shown); }} title="Report">
                <Flag size={17} />
              </button>
            )}
            {isAdmin && (
              <button
                className="lb-icon lb-del"
                onClick={() => { setDelErr(''); setConfirm({ ids: [shown.id] }); }}
                title="Move to Trash (Del)"
              >
                <Trash2 size={17} />
              </button>
            )}
            <button className="lb-icon" onClick={close} title="Close (Esc)"><X size={19} /></button>
          </div>

          <div className="lb-media" onClick={e => e.stopPropagation()}>
            {shown.media === 'video' ? (
              <video
                key={shown.id}
                src={shown.view}
                poster={shown.thumb || undefined}
                controls
                autoPlay
                playsInline
                {...(restricted ? LOCKED_MEDIA : {})}
              />
            ) : shown.media === 'audio' ? (
              <div className="lb-audio">
                <div className="lb-audio-ico"><Music size={40} /></div>
                <div className="lb-audio-name">{shown.name}</div>
                <audio
                  key={shown.id}
                  src={shown.view}
                  controls
                  autoPlay
                  {...(restricted ? (LOCKED_MEDIA as unknown as React.AudioHTMLAttributes<HTMLAudioElement>) : {})}
                />
              </div>
            ) : shown.media === 'other' ? (
              <div className="lb-audio">
                <div className="lb-audio-ico"><FileText size={40} /></div>
                <div className="lb-audio-name">{shown.name}</div>
                {!restricted && shown.original && (
                  <a className="btn" href={shown.original} target="_blank" rel="noopener noreferrer">Open file</a>
                )}
              </div>
            ) : (
              <img key={shown.id} src={shown.view} alt={shown.name} draggable={false} />
            )}
          </div>

          {restricted && <div className="wm" style={{ backgroundImage: wmUrl }} />}

          {hasV && (
            <div className="vbar" onClick={e => e.stopPropagation()}>
              <div className="vhead"><Layers size={12} /> {vItems.length} versions</div>
              {vItems.map(v => (
                <button
                  key={v.id}
                  className={`vt${shown.id === v.id ? ' on' : ''}`}
                  onClick={() => setAlt(v.id === current.id ? null : v)}
                  title={v.width && v.height ? `${v.name} · ${v.width}×${v.height}` : v.name}
                >
                  {v.thumb
                    ? <img src={v.thumb} alt="" draggable={false} />
                    : <span className="vt-ph">{v.media === 'audio' ? <Music size={18} /> : v.media === 'video' ? <Play size={18} /> : <FileText size={18} />}</span>}
                  {v.primary && <span className="vp">main</span>}
                </button>
              ))}
              {isAdmin && (
                <div className="vadmin">
                  {!shownIsPrimary && (
                    <button className="btn" onClick={() => void versionAction('primary', shown.id)}>Make main</button>
                  )}
                  <button className="btn" onClick={() => void versionAction('unlink', shown.id)}>Unlink this</button>
                </div>
              )}
            </div>
          )}

          {open !== null && open > 0 && (
            <button className="lb-nav lb-prev" onClick={e => { e.stopPropagation(); step(-1); }} title="Previous (←)">
              <ChevronLeft size={30} />
            </button>
          )}
          {open !== null && open < items.length - 1 && (
            <button className="lb-nav lb-next" onClick={e => { e.stopPropagation(); step(1); }} title="Next (→)">
              <ChevronRight size={30} />
            </button>
          )}

          <div className="lb-foot" onClick={e => e.stopPropagation()}>
            <button className="lb-fbtn" disabled={!open} onClick={() => step(-1)}><ChevronLeft size={18} /> Prev</button>
            <span className="lb-count">{position}</span>
            <button className="lb-fbtn" disabled={open === null || open >= items.length - 1} onClick={() => step(1)}>Next <ChevronRight size={18} /></button>
          </div>
        </div>
      )}

      {confirm && (
        <div className="gm" onClick={() => { if (!deleting) setConfirm(null); }}>
          <div className="gm-sheet" onClick={e => e.stopPropagation()}>
            <h3>Move {confirm.ids.length} {confirm.ids.length === 1 ? 'file' : 'files'} to Trash?</h3>
            <p className="muted" style={{ margin: 0 }}>
              They leave the gallery now. You can restore them from Settings → Trash for 30 days.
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
                {deleting ? 'Moving…' : 'Move to Trash'}
              </button>
            </div>
          </div>
        </div>
      )}

      {linkFor && <LinkSheet picked={linkFor} onClose={() => setLinkFor(null)} onLinked={onLinked} />}

      {uploadOpen && (
        <UploadSheet folders={folders} current={folder} onClose={() => setUploadOpen(false)} onUploaded={onUploaded} />
      )}

      {reportFor && <ReportSheet item={reportFor} onClose={() => setReportFor(null)} />}
      {saveFor && <SaveSheet item={saveFor} onClose={onSaveClosed} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}