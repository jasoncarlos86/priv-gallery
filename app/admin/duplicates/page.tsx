'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ScanSearch, RotateCcw, Trash2, Layers, X, Play, ArrowLeft, Settings } from 'lucide-react';
import '../../features.css';

type H = {
  id: string; name: string; path: string; media: 'image' | 'video';
  size: number | null; width: number | null; height: number | null;
  hash: string; thumb: string; view: string;
};
type Todo = { id: string; name: string; path: string; media: string; size: number | null; width: number | null; height: number | null };
type AllResp = { hashes: H[]; ignores: [string, string][]; versions: { id: string; group: string }[] };
type Group = { key: string; members: H[]; minD: number };
type Stats = {
  folder: number; folders: number; folderName: string;
  files: number; media: number; known: number; hashed: number; failed: number;
};

const LEVELS = [
  { label: 'Look identical', d: 0 },
  { label: '95%+ alike', d: 3 },
  { label: '90%+ alike', d: 6 },
  { label: '85%+ alike', d: 9 },
  { label: '80%+ alike', d: 12 },
  { label: '75%+ alike', d: 16 },
  { label: '70%+ alike', d: 19 }
];

const EMPTY: Stats = { folder: 0, folders: 0, folderName: '', files: 0, media: 0, known: 0, hashed: 0, failed: 0 };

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
const lastPart = (p: string) => p.split('/').filter(Boolean).pop() || 'root';

function best(members: H[]): H {
  return [...members].sort((a, b) =>
    ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)) ||
    (b.size || 0) - (a.size || 0) ||
    a.name.localeCompare(b.name)
  )[0];
}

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
  const edges: [number, number, number][] = [];

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (hashes[i].media !== hashes[j].media) continue;
      const d = popcount(hi[i] ^ hi[j]) + popcount(lo[i] ^ lo[j]);
      if (d > maxD) continue;
      const a = hashes[i].id;
      const b = hashes[j].id;
      if (ignores.has(pairKey(a, b))) continue;
      const ga = vg.get(a);
      if (ga && ga === vg.get(b)) continue;
      edges.push([i, j, d]);
      const ri = find(i), rj = find(j);
      if (ri !== rj) parent[ri] = rj;
    }
  }

  const minD = new Map<number, number>();
  for (const [i, , d] of edges) {
    const r = find(i);
    minD.set(r, Math.min(minD.get(r) ?? 64, d));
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
    out.push({ key: members.map(m => m.id).sort().join(','), members, minD: minD.get(r) ?? 64 });
  });
  return out.sort((a, b) => a.minD - b.minD || b.members.length - a.members.length);
}

/* ================================================================== */

export default function DuplicatesPage() {
  const [data, setData] = useState<{ hashes: H[]; ignores: Set<string>; vg: Map<string, string> } | null>(null);
  const [level, setLevel] = useState(2);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'loading'>('loading');
  const [stats, setStats] = useState<Stats>(EMPTY);
  const [lastFail, setLastFail] = useState('');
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

  async function scan(reset = false) {
    if (reset && !window.confirm('Throw away all fingerprints and scan the whole library again?')) return;
    setPhase('scanning'); setErr(''); setLastFail('');
    const s: Stats = { ...EMPTY };
    setStats({ ...s });

    try {
      if (reset) await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'reset' }) });

      // walk every folder; the library root alone only lists folders, not their files
      const f = await api<{ folders: string[]; startedAt: string | null }>('/api/admin/dupes?op=folders');
      s.folders = f.folders.length;
      setStats({ ...s });

      for (let fi = 0; fi < f.folders.length; fi++) {
        const folder = f.folders[fi];
        s.folder = fi + 1;
        s.folderName = lastPart(folder);
        setStats({ ...s });

        let skip: number | null = 0;
        while (skip !== null) {
          const d: { todo: Todo[]; scanned: number; media: number; known: number; nextSkip: number | null } =
            await api(`/api/admin/dupes?op=todo&folder=${encodeURIComponent(folder)}&skip=${skip}`);
          s.files += d.scanned;
          s.media += d.media;
          s.known += d.known;
          setStats({ ...s });

          for (let k = 0; k < d.todo.length; k += 24) {
            const chunk = d.todo.slice(k, k + 24);
            const r = await api<{ saved: number; failed: { name: string; error: string }[] }>('/api/admin/dupes', {
              method: 'POST',
              body: JSON.stringify({ op: 'hash', items: chunk })
            });
            s.hashed += r.saved;
            s.failed += r.failed.length;
            if (r.failed[0]) setLastFail(`${r.failed[0].name}: ${r.failed[0].error}`);
            setStats({ ...s });
          }
          skip = d.nextSkip;
        }
      }

      if (f.startedAt) {
        await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'prune', since: f.startedAt }) });
      }
      await loadAll();
    } catch (e) {
      setErr((e as Error).message);
      setPhase('idle');
    }
  }

  const onTrashed = (ids: string[]) => setData(d => d && ({ ...d, hashes: d.hashes.filter(h => !ids.includes(h.id)) }));
  const onLinked = (ids: string[], primary: string) => setData(d => {
    if (!d) return d;
    const vg = new Map(d.vg);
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

  const imgCount = data?.hashes.filter(h => h.media === 'image').length ?? 0;
  const vidCount = data?.hashes.filter(h => h.media === 'video').length ?? 0;
  const folderPct = stats.folders ? Math.round(((stats.folder - (phase === 'scanning' ? 1 : 0)) / stats.folders) * 100) : 0;

  return (
    <main className="wrap">
      <div className="top">
        <h1>Duplicates</h1>
        <span style={{ marginLeft: 'auto' }} />
        <Link href="/admin" className="btn btn-ic"><Settings size={15} /> Settings</Link>
        <Link href="/gallery" className="btn btn-ic"><ArrowLeft size={15} /> Gallery</Link>
      </div>

      <div className="dscan">
        <div className="row">
          <button className="btn btn-primary btn-ic" onClick={() => void scan(false)} disabled={phase !== 'idle'}>
            <ScanSearch size={15} />
            {phase === 'scanning' ? 'Scanning…' : data && data.hashes.length ? 'Scan for new files' : 'Scan library'}
          </button>
          <button className="btn btn-ic" onClick={() => void scan(true)} disabled={phase !== 'idle'}>
            <RotateCcw size={14} /> Re-scan everything
          </button>
          <span style={{ marginLeft: 'auto' }} />
          <label className="row" style={{ gap: 6 }}>
            <span className="muted">Show</span>
            <select className="sort" style={{ marginLeft: 0 }} value={level} onChange={e => setLevel(Number(e.target.value))}>
              {LEVELS.map((l, i) => <option key={l.label} value={i}>{l.label}</option>)}
            </select>
          </label>
        </div>

        <div className="dstats">
          <span><b>{imgCount}</b> images</span>
          <span><b>{vidCount}</b> videos</span>
          <span className="muted">fingerprinted so far</span>
        </div>

        {(phase === 'scanning' || stats.files > 0) && (
          <div className="progress">
            <div className="progress-bar">
              <i style={{ width: `${phase === 'scanning' ? Math.max(3, folderPct) : 100}%` }} />
            </div>
            <span className="muted">
              {phase === 'scanning'
                ? `Folder ${stats.folder} of ${stats.folders}${stats.folderName ? ` (${stats.folderName})` : ''} · `
                : `Checked ${stats.folders} folders · `}
              {stats.files} files · {stats.media} images &amp; videos · {stats.known} already done ·
              {' '}{stats.hashed} new fingerprints{stats.failed ? ` · ${stats.failed} failed` : ''}
              {phase === 'scanning' ? ' — keep this page open' : ''}
            </span>
            {lastFail && <span className="gm-err" style={{ margin: 0 }}>Last failure — {lastFail}</span>}
          </div>
        )}

        <span className="muted">
          Matching is done on what the picture looks like — names, sizes and dates are ignored. Videos are compared by their thumbnail frame.
          Crops, rotations and mirrored copies usually won't match. Lower levels find more, but also pull in pictures that are merely similar.
        </span>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {phase === 'loading' && <p className="muted">Loading…</p>}

      {data && phase !== 'loading' && (
        groups.length === 0 ? (
          <p className="muted">
            {data.hashes.length ? 'Nothing matches at this level — try a lower one.' : 'Run a scan to find duplicates.'}
          </p>
        ) : (
          <>
            <p className="muted" style={{ margin: '0 0 10px' }}>
              {groups.length} group{groups.length === 1 ? '' : 's'}. The largest picture in each is pre-picked as main (green); the rest are marked for trash (red). Change anything before you act.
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
      if (d.failed?.length) setErr(`${d.failed.length} could not be moved`);
      onTrashed(d.deleted || []);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    const ids = keep.map(m => m.id);
    if (ids.length < 2) { setErr('Leave at least two unmarked to link them as versions.'); return; }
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
        {group.minD === 0
          ? <span className="dg-tag same">Look identical</span>
          : <span className="dg-tag sim">{pct}% alike</span>}
        <b>{group.members.length} {group.members[0].media === 'video' ? 'videos' : 'images'}</b>
      </div>

      <div className="dg-items">
        {group.members.map(m => (
          <div key={m.id} className={`dg-item${m.id === main ? ' main' : ''}${marked.has(m.id) ? ' marked' : ''}`}>
            <a className="im" href={m.view} target="_blank" rel="noopener noreferrer" title="Open full size">
              {m.thumb ? <img src={m.thumb} alt="" loading="lazy" /> : null}
              {m.media === 'video' && <span className="im-play"><Play size={18} fill="currentColor" /></span>}
            </a>
            <div className="meta">
              <b>{m.name}</b><br />
              {m.width && m.height ? `${m.width}×${m.height}` : '—'}{m.size ? ` · ${fmtSize(m.size)}` : ''}<br />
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
        <button className="btn btn-danger btn-ic" onClick={() => void trash()} disabled={busy || !marked.size}>
          <Trash2 size={14} /> Trash marked ({marked.size})
        </button>
        <button className="btn btn-primary btn-ic" onClick={() => void link()} disabled={busy || keep.length < 2}>
          <Layers size={14} /> Link {keep.length} as versions
        </button>
        <button className="btn btn-ic" onClick={() => void ignore()} disabled={busy}>
          <X size={14} /> Not duplicates
        </button>
      </div>
    </div>
  );
}