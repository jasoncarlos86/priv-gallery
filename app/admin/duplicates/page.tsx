'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import '../../features.css';

type H = {
  id: string; name: string; path: string;
  size: number | null; width: number | null; height: number | null;
  hash: string; thumb: string; view: string;
};
type Todo = { id: string; name: string; path: string; size: number | null; width: number | null; height: number | null; tiny: string };
type AllResp = { hashes: H[]; ignores: [string, string][]; versions: { id: string; group: string }[] };
type Group = { key: string; members: H[]; minD: number; identical: boolean };

// distance is out of 64 bits
const LEVELS = [
  { label: 'Identical only', d: 0 },
  { label: '95%+ similar', d: 3 },
  { label: '90%+ similar', d: 6 },
  { label: '85%+ similar', d: 9 },
  { label: '80%+ similar', d: 12 }
];

async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

const fmtSize = (b: number | null) =>
  b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
const folderOf = (p: string) => p.slice(0, p.lastIndexOf('/')).split('/').filter(Boolean).pop() || 'root';

/** biggest picture wins, then biggest file */
function best(members: H[]): H {
  return [...members].sort((a, b) =>
    ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)) ||
    (b.size || 0) - (a.size || 0) ||
    a.name.localeCompare(b.name)
  )[0];
}

/* ---------- fingerprint: 64-bit difference hash ---------- */
const lum = (d: Uint8ClampedArray, i: number) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;

class CorsError extends Error {}

async function dhashOf(url: string, canvas: HTMLCanvasElement): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('load failed'));
    im.src = url;
  });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No canvas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 9, 8);
  ctx.drawImage(img, 0, 0, 9, 8);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, 9, 8).data;
  } catch {
    throw new CorsError('cors');
  }
  let hi = 0;
  let lo = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const bit = lum(data, (y * 9 + x) * 4) > lum(data, (y * 9 + x + 1) * 4) ? 1 : 0;
      const k = y * 8 + x;
      if (k < 32) hi = (hi | (bit << (31 - k))) >>> 0;
      else lo = (lo | (bit << (63 - k))) >>> 0;
    }
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/* ---------- grouping ---------- */
function computeGroups(hashes: H[], maxD: number, ignores: Set<string>, vg: Map<string, string>): Group[] {
  const n = hashes.length;
  const hi = new Uint32Array(n);
  const lo = new Uint32Array(n);
  hashes.forEach((h, i) => {
    hi[i] = parseInt(h.hash.slice(0, 8), 16) >>> 0;
    lo[i] = parseInt(h.hash.slice(8, 16), 16) >>> 0;
  });

  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };

  const minD = new Map<number, number>();
  const identicalPair = new Set<number>();
  const edges: [number, number, number][] = [];

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = popcount(hi[i] ^ hi[j]) + popcount(lo[i] ^ lo[j]);
      if (d > maxD) continue;
      const a = hashes[i].id;
      const b = hashes[j].id;
      if (ignores.has(pairKey(a, b))) continue;
      const ga = vg.get(a);
      if (ga && ga === vg.get(b)) continue; // already linked together
      edges.push([i, j, d]);
      const ri = find(i), rj = find(j);
      if (ri !== rj) parent[ri] = rj;
    }
  }

  for (const [i, j, d] of edges) {
    const r = find(i);
    minD.set(r, Math.min(minD.get(r) ?? 64, d));
    if (d === 0 && hashes[i].size != null && hashes[i].size === hashes[j].size) identicalPair.add(r);
  }

  const byRoot = new Map<number, H[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!minD.has(r)) continue;
    const arr = byRoot.get(r) || [];
    arr.push(hashes[i]);
    byRoot.set(r, arr);
  }

  const out: Group[] = [];
  byRoot.forEach((members, r) => {
    if (members.length < 2) return;
    out.push({
      key: members.map(m => m.id).sort().join(','),
      members,
      minD: minD.get(r) ?? 64,
      identical: identicalPair.has(r)
    });
  });
  return out.sort((a, b) => Number(b.identical) - Number(a.identical) || a.minD - b.minD || b.members.length - a.members.length);
}

/* ================================================================== */

export default function DuplicatesPage() {
  const [data, setData] = useState<{ hashes: H[]; ignores: Set<string>; vg: Map<string, string> } | null>(null);
  const [level, setLevel] = useState(2);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'loading'>('loading');
  const [scanned, setScanned] = useState(0);
  const [images, setImages] = useState(0);
  const [hashed, setHashed] = useState(0);
  const [failedLoads, setFailedLoads] = useState(0);
  const [err, setErr] = useState('');
  const [shown, setShown] = useState(20);

  const loadAll = useCallback(async () => {
    setPhase('loading');
    try {
      const d = await api<AllResp>('/api/admin/dupes?op=all');
      setData({
        hashes: d.hashes,
        ignores: new Set(d.ignores.map(([a, b]) => pairKey(a, b))),
        vg: new Map(d.versions.map(v => [v.id, v.group]))
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPhase('idle');
    }
  }, []);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const groups = useMemo(
    () => (data ? computeGroups(data.hashes, LEVELS[level].d, data.ignores, data.vg) : []),
    [data, level]
  );

  useEffect(() => { setShown(20); }, [level]);

  async function scan() {
    setPhase('scanning'); setErr('');
    setScanned(0); setImages(0); setHashed(0); setFailedLoads(0);

    const canvases = Array.from({ length: 6 }, () => {
      const c = document.createElement('canvas');
      c.width = 9; c.height = 8;
      return c;
    });

    let skip: number | null = 0;
    let startedAt = '';
    let totalHashed = 0;
    let fails = 0;

    try {
      while (skip !== null) {
        const d: { todo: Todo[]; scanned: number; images: number; nextSkip: number | null; startedAt: string | null } =
          await api(`/api/admin/dupes?op=todo&skip=${skip}`);
        if (d.startedAt) startedAt = d.startedAt;
        setScanned(s => s + d.scanned);
        setImages(s => s + d.images);

        const results: (Omit<Todo, 'tiny'> & { hash: string })[] = [];
        let next = 0;
        await Promise.all(canvases.map(async canvas => {
          while (next < d.todo.length) {
            const t = d.todo[next++];
            try {
              const hash = await dhashOf(t.tiny, canvas);
              results.push({ id: t.id, name: t.name, path: t.path, size: t.size, width: t.width, height: t.height, hash });
            } catch (e) {
              if (e instanceof CorsError) throw e;
              fails++;
            }
          }
        }));

        if (results.length) {
          await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'hashes', items: results }) });
          totalHashed += results.length;
          setHashed(totalHashed);
        }
        setFailedLoads(fails);
        skip = d.nextSkip;
      }

      if (startedAt) {
        await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'prune', since: startedAt }) });
      }
      await loadAll();
    } catch (e) {
      setErr(e instanceof CorsError
        ? 'The browser was not allowed to read image pixels from ImageKit (CORS). Tell me and we will switch to another method.'
        : (e as Error).message);
      setPhase('idle');
    }
  }

  /* ---------- after an action, update local state so groups recompute ---------- */
  const onTrashed = (ids: string[]) => setData(d => d && ({ ...d, hashes: d.hashes.filter(h => !ids.includes(h.id)) }));
  const onLinked = (ids: string[], primary: string) => setData(d => {
    if (!d) return d;
    const vg = new Map(d.vg);
    // anything already grouped with these joins the same group
    const old = new Set(ids.map(i => d.vg.get(i)).filter(Boolean) as string[]);
    d.vg.forEach((g, id) => { if (old.has(g)) vg.set(id, primary); });
    ids.forEach(i => vg.set(i, primary));
    return { ...d, vg };
  });
  const onIgnored = (ids: string[]) => setData(d => {
    if (!d) return d;
    const ig = new Set(d.ignores);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) ig.add(pairKey(ids[i], ids[j]));
    return { ...d, ignores: ig };
  });

  return (
    <main className="wrap">
      <div className="top">
        <h1>Duplicates</h1>
        <span style={{ marginLeft: 'auto' }} />
        <Link href="/admin" className="btn">⚙ Settings</Link>
        <Link href="/gallery" className="btn">← Gallery</Link>
      </div>

      <div className="dscan">
        <div className="row">
          <button className="btn btn-primary" onClick={() => void scan()} disabled={phase !== 'idle'}>
            {phase === 'scanning' ? 'Scanning…' : data && data.hashes.length ? 'Scan for new images' : 'Scan library'}
          </button>
          <span className="muted">
            {data ? `${data.hashes.length} images fingerprinted` : ''}
          </span>
          <span style={{ marginLeft: 'auto' }} />
          <label className="row" style={{ gap: 6 }}>
            <span className="muted">Show</span>
            <select className="sort" style={{ marginLeft: 0 }} value={level} onChange={e => setLevel(Number(e.target.value))}>
              {LEVELS.map((l, i) => <option key={l.label} value={i}>{l.label}</option>)}
            </select>
          </label>
        </div>

        {phase === 'scanning' && (
          <div className="progress">
            <div className="progress-bar"><i style={{ width: '100%', opacity: .5 }} /></div>
            <span className="muted">
              Looked at {scanned} files · {images} images · fingerprinted {hashed} new
              {failedLoads ? ` · ${failedLoads} could not load` : ''} — keep this page open
            </span>
          </div>
        )}
        <span className="muted">
          Only new images are fingerprinted on later scans. Each one downloads a tiny 64-pixel copy, so a full scan uses very little bandwidth.
        </span>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {phase === 'loading' && <p className="muted">Loading…</p>}

      {data && phase !== 'loading' && (
        groups.length === 0 ? (
          <p className="muted">
            {data.hashes.length ? 'No duplicates at this level. 🎉' : 'Run a scan to find duplicates.'}
          </p>
        ) : (
          <>
            <p className="muted" style={{ margin: '0 0 10px' }}>
              {groups.length} group{groups.length === 1 ? '' : 's'} found.
              The biggest image in each group is pre-picked as main; the rest are marked for trash. Change anything before you act.
            </p>
            <div className="dlist">
              {groups.slice(0, shown).map(g => (
                <DupGroup key={g.key} group={g} onTrashed={onTrashed} onLinked={onLinked} onIgnored={onIgnored} />
              ))}
            </div>
            {groups.length > shown && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button className="btn" onClick={() => setShown(s => s + 20)}>Show more ({groups.length - shown} left)</button>
              </div>
            )}
          </>
        )
      )}
    </main>
  );
}

/* ================================================================== */

function DupGroup({ group, onTrashed, onLinked, onIgnored }: {
  group: Group;
  onTrashed: (ids: string[]) => void;
  onLinked: (ids: string[], primary: string) => void;
  onIgnored: (ids: string[]) => void;
}) {
  const initialMain = useMemo(() => best(group.members).id, [group.members]);
  const [main, setMain] = useState(initialMain);
  const [marked, setMarked] = useState<Set<string>>(() => new Set(group.members.filter(m => m.id !== initialMain).map(m => m.id)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const pct = Math.round((1 - group.minD / 64) * 100);
  const keep = group.members.filter(m => !marked.has(m.id));

  function pickMain(id: string) {
    setMain(id);
    setMarked(prev => { const n = new Set(prev); n.delete(id); return n; });
  }

  function toggleMark(id: string) {
    if (id === main) return;
    setMarked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function trash() {
    const ids = [...marked];
    if (!ids.length) return;
    if (!window.confirm(`Move ${ids.length} file${ids.length === 1 ? '' : 's'} to Trash? You can restore them for 30 days.`)) return;
    setBusy(true); setErr('');
    try {
      const d = await api<{ deleted?: string[]; failed?: { id: string }[] }>('/api/admin/files/delete', {
        method: 'POST',
        body: JSON.stringify({ files: ids.map(id => ({ id, urls: [] })) })
      });
      const gone = d.deleted || [];
      if (d.failed?.length) setErr(`${d.failed.length} could not be moved`);
      onTrashed(gone);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    const ids = keep.map(m => m.id);
    if (ids.length < 2) { setErr('Leave at least two images unmarked to link them as versions.'); return; }
    setBusy(true); setErr('');
    try {
      await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'link', ids, primary: main }) });
      onLinked(ids, main);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  async function ignore() {
    setBusy(true); setErr('');
    try {
      const ids = group.members.map(m => m.id);
      await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'ignore', ids }) });
      onIgnored(ids);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="dgroup">
      <div className="dg-head">
        {group.identical
          ? <span className="dg-tag same">Identical</span>
          : <span className="dg-tag sim">{pct}% similar</span>}
        <b>{group.members.length} images</b>
        <span className="muted">· main is outlined green, red ones go to trash</span>
      </div>

      <div className="dg-items">
        {group.members.map(m => (
          <div key={m.id} className={`dg-item${m.id === main ? ' main' : ''}${marked.has(m.id) ? ' marked' : ''}`}>
            <a className="im" href={m.view} target="_blank" rel="noopener noreferrer" title="Open full size">
              <img src={m.thumb} alt="" loading="lazy" />
            </a>
            <div className="meta">
              <b>{m.name}</b><br />
              {m.width && m.height ? `${m.width}×${m.height}` : '—'} · {fmtSize(m.size)}<br />
              in {folderOf(m.path)}
            </div>
            <div className="opts">
              <label>
                <input type="radio" name={`main-${group.key}`} checked={m.id === main} onChange={() => pickMain(m.id)} disabled={busy} />
                Main
              </label>
              <label>
                <input type="checkbox" checked={marked.has(m.id)} onChange={() => toggleMark(m.id)} disabled={busy || m.id === main} />
                Trash
              </label>
            </div>
          </div>
        ))}
      </div>

      {err && <p className="gm-err">{err}</p>}
      <div className="dg-acts">
        <button className="btn btn-danger" onClick={() => void trash()} disabled={busy || !marked.size}>
          Trash marked ({marked.size})
        </button>
        <button className="btn btn-primary" onClick={() => void link()} disabled={busy || keep.length < 2}>
          Link {keep.length} as versions
        </button>
        <button className="btn" onClick={() => void ignore()} disabled={busy}>Not duplicates</button>
      </div>
    </div>
  );
}