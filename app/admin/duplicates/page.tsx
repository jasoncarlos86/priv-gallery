'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ScanSearch, RotateCcw, Trash2, Layers, X, Play, ArrowLeft, Settings } from 'lucide-react';
import { clusterDuplicates, pairKey } from '@/lib/duplicate-clusters';
import { applyReviewChange, patchReviewGroups, type ReviewChange, type ReviewData } from '@/lib/duplicate-review';

type H = {
  id: string; name: string; path: string; media: 'image' | 'video';
  size: number | null; width: number | null; height: number | null;
  hash: string; thumb: string; view: string;
};
type Todo = { id: string; name: string; path: string; media: string; size: number | null; width: number | null; height: number | null };
type AllResp = { hashes: H[]; ignores: [string, string][]; versions: { id: string; group: string }[] };
type Group = { key: string; members: H[]; maxD: number };
type Stats = {
  folder: number; folders: number; folderName: string;
  files: number; media: number; known: number; hashed: number; failed: number;
};

const LEVELS = [
  { label: 'Matching visual fingerprints', d: 0 },
  { label: '95%+ fingerprint match', d: 3 },
  { label: '90%+ fingerprint match', d: 6 },
  { label: '85%+ fingerprint match', d: 9 },
  { label: '80%+ fingerprint match', d: 12 },
  { label: '75%+ fingerprint match', d: 16 },
  { label: '70%+ fingerprint match', d: 19 }
];

const EMPTY: Stats = { folder: 0, folders: 0, folderName: '', files: 0, media: 0, known: 0, hashed: 0, failed: 0 };

async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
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

/* ================================================================== */

export default function DuplicatesPage() {
  const [data, setData] = useState<ReviewData<H> | null>(null);
  const [level, setLevel] = useState(1);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'loading'>('loading');
  const [stats, setStats] = useState<Stats>(EMPTY);
  const [lastFail, setLastFail] = useState('');
  const [err, setErr] = useState('');
  const [shown, setShown] = useState(20);
  const [groups, setGroups] = useState<Group[]>([]);
  const [computing, setComputing] = useState(false);
  const [matchedLevel,setMatchedLevel]=useState(level);
  const [media, setMedia] = useState('all');
  const [query, setQuery] = useState('');

  const dataRef = useRef<ReviewData<H> | null>(null);
  const epoch = useRef(0);
  const mutations = useRef(0);
  const workerEpoch = useRef(0);
  const scanning = useRef(false);
  const refreshing = useRef(false);
  const deferred = useRef(false);
  const [notice,setNotice] = useState('');
  const [syncing,setSyncing] = useState(false);

  const loadAll = useCallback(async (initial=false) => {
    if (mutations.current || scanning.current || refreshing.current) { deferred.current=true; return; }
    refreshing.current=true;
    const started=epoch.current;
    if (initial) setPhase('loading'); else setSyncing(true);
    try {
      const d = await api<AllResp>('/api/admin/dupes?op=all', {cache:'no-store'});
      if (started!==epoch.current || mutations.current || scanning.current) {deferred.current=true;return;}
      const next={hashes:d.hashes,ignores:new Set(d.ignores.map(([a,b])=>pairKey(a,b))),vg:new Map(d.versions.map(v=>[v.id,v.group]))};
      dataRef.current=next;
      workerEpoch.current++;
      setData(next);
      setErr('');
    } catch(e) { setErr((e as Error).message); }
    finally {refreshing.current=false;setSyncing(false);if(initial)setPhase('idle');
      if(deferred.current&&!mutations.current&&!scanning.current){deferred.current=false;void loadAll(false);}
    }
  },[]);

  useEffect(()=>{void loadAll(true);},[loadAll]);
  useEffect(()=>{
    const update=()=>{void loadAll(false);};
    window.addEventListener('admin:dupes-changed',update);
    return()=>window.removeEventListener('admin:dupes-changed',update);
  },[loadAll]);
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),5500);return()=>clearTimeout(t);},[notice]);

  useEffect(() => {
    if (!data) { setGroups([]); return; }
    const generation=++workerEpoch.current;
    setComputing(true);
    // Avoid locking up the admin browser while large libraries are compared.
    if (typeof Worker === 'undefined' || data.hashes.length < 400) {
      setGroups(clusterDuplicates(data.hashes, LEVELS[level].d, data.ignores, data.vg));setMatchedLevel(level);
      setComputing(false);
      return;
    }
    const worker = new Worker(new URL('./matching.worker.ts', import.meta.url));
    worker.onmessage = (e: MessageEvent<Group[]>) => { if(generation!==workerEpoch.current)return;setGroups(e.data);setMatchedLevel(level); setComputing(false); };
    worker.onerror = () => {if(generation!==workerEpoch.current)return;setErr('Could not compare fingerprints. Try scanning again.');setComputing(false);};
    worker.postMessage({ hashes: data.hashes, maxD: LEVELS[level].d, ignores: data.ignores, versions: data.vg });
    return () => worker.terminate();
  }, [data, level]);
  const filtered = groups.filter(g => (media === 'all' || g.members[0].media === media) && g.members.some(m => (m.name + ' ' + m.path).toLowerCase().includes(query.trim().toLowerCase())));
  useEffect(() => { setShown(20); }, [level, media, query]);

  async function scan(reset = false) {
    if (reset && !window.confirm('Rebuild fingerprints for the whole library? This will take longer.')) return;
    if(scanning.current||mutations.current)return;scanning.current=true;epoch.current++;
    setPhase('scanning'); setErr(''); setLastFail('');
    const s: Stats = { ...EMPTY };
    setStats({ ...s });

    try {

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
            await api(`/api/admin/dupes?op=todo&folder=${encodeURIComponent(folder)}&skip=${skip}${reset ? '&force=1' : ''}`);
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

      if (f.startedAt && !s.failed) {
        await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'prune', since: f.startedAt }) });
      }
      setNotice('Scan complete: '+s.hashed+' fingerprints added or updated.');
    } catch(e) {setErr((e as Error).message);}
    finally{scanning.current=false;setPhase('idle');deferred.current=false;void loadAll();window.dispatchEvent(new Event('admin:live-refresh'));}

  }

  function beginMutation(){mutations.current++;epoch.current++;}
  function endMutation(){mutations.current=Math.max(0,mutations.current-1);if(!mutations.current&&deferred.current){deferred.current=false;void loadAll(false);}}
  function applyChange(change:ReviewChange,message:string){
    const before=dataRef.current;if(!before)return;
    const next=applyReviewChange(before,change);
    dataRef.current=next;workerEpoch.current++;epoch.current++;
    setGroups(g=>patchReviewGroups(g,before,next,change,LEVELS[level].d));
    setData(next);setNotice(message);
    window.dispatchEvent(new Event('admin:live-refresh'));
  }
  const onTrashed=(ids:string[])=>{if(ids.length)applyChange({kind:'trash',ids},ids.length+' moved to Trash.');};
  const onLinked=(ids:string[],primary:string)=>applyChange({kind:'link',ids,primary},ids.length+' linked as versions.');
  const onIgnored=(ids:string[])=>applyChange({kind:'ignore',ids},'Group marked as not duplicates.');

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
        <div className="duplicate-summary"><div><strong>{imgCount + vidCount}</strong><span>Indexed files</span></div><div><strong>{groups.length}</strong><span>Review groups</span></div><div><strong>{groups.filter(g => g.maxD === 0).length}</strong><span>Matching fingerprints</span></div></div>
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
                ? `Board ${stats.folder} of ${stats.folders}${stats.folderName ? ` (${stats.folderName})` : ''} · `
                : `Checked ${stats.folders} boards · `}
              {stats.files} files · {stats.media} images &amp; videos · {stats.known} already done ·
              {' '}{stats.hashed} new fingerprints{stats.failed ? ` · ${stats.failed} failed` : ''}
              {phase === 'scanning' ? ' — keep this page open' : ''}
            </span>
            {lastFail && <span className="gm-err" style={{ margin: 0 }}>Last failure — {lastFail}</span>}
          </div>
        )}

        <span className="muted">
          Every pair in a group must match the visual threshold. Video matches compare thumbnails only; verify original bytes before treating any pair as identical.
          Crops, rotations and mirrored copies usually won't match. Lower levels find more, but also pull in pictures that are merely similar.
        </span>
      </div>

      <div className="tools duplicate-filters">
        <input className="search" aria-label="Search duplicate groups" placeholder="Search filename or board" value={query} onChange={e => setQuery(e.target.value)} />
        <select className="sort" aria-label="Media type" value={media} onChange={e => setMedia(e.target.value)}><option value="all">All media</option><option value="image">Images</option><option value="video">Videos</option></select>
      </div>
      {notice && <p className="dup-notice" role="status">{notice}</p>}
      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      <p className="muted dup-update" role="status">{!data?'Loading…':computing?'Updating matches in the background…':syncing?'Checking for updates…':' '}</p>

      {data && (
        filtered.length === 0 ? (
          <p className="muted">
            {computing?'Comparing fingerprints…':data.hashes.length ? 'Nothing matches at this level — try a lower one.' : 'Run a scan to find duplicates.'}
          </p>
        ) : (
          <>
            <p className="muted" style={{ margin: '0 0 10px' }}>
              {filtered.length} review group{filtered.length === 1 ? '' : 's'}. Recommended main files are selected by resolution and size. No files are preselected for trash.
            </p>
            <div className="dlist">
              {filtered.slice(0, shown).map(g => (
                <DupGroup key={g.members[0].id} group={g} onTrashed={onTrashed} onLinked={onLinked} onIgnored={onIgnored} onBegin={beginMutation} onEnd={endMutation} disabled={phase==='scanning'||matchedLevel!==level} />
              ))}
            </div>
            {filtered.length > shown && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button className="btn" onClick={() => setShown(s => s + 20)}>Show more ({filtered.length - shown} left)</button>
              </div>
            )}
          </>
        )
      )}
    </main>
  );
}

/* ================================================================== */

function DupGroup({ group, onTrashed, onLinked, onIgnored, onBegin, onEnd, disabled }: {
  group: Group;
  onTrashed: (ids: string[]) => void;
  onLinked: (ids: string[], primary: string) => void;
  onIgnored: (ids: string[]) => void;
  onBegin:()=>void;onEnd:()=>void;disabled:boolean;
}) {
  const initialMain = useMemo(() => best(group.members).id, [group.members]);
  const [main, setMain] = useState(initialMain);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [verified, setVerified] = useState<Record<string,string>>({});
  const [verifying, setVerifying] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [action,setAction]=useState<'trash'|'link'|'ignore'|null>(null);
  const [err, setErr] = useState('');

  // Affected groups may shrink; preserve valid choices and discard stale selections.
  useEffect(()=>{const ids=new Set(group.members.map(m=>m.id));setMarked(old=>new Set([...old].filter(id=>ids.has(id))));setMain(old=>ids.has(old)?old:initialMain);},[group.members,initialMain]);
  const pct = Math.round((1 - group.maxD / 64) * 100);
  const keep = group.members.filter(m => !marked.has(m.id));

  function pickMain(id: string) {
    setMain(id);
    setVerified({});
    setMarked(prev => { const n = new Set(prev); n.delete(id); return n; });
  }
  function toggleMark(id: string) {
    if (id === main) return;
    setMarked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function verify(id: string) {
    setVerifying(id); setErr('');
    try {
      const d = await api<{ result: string }>('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'verify', ids: [main, id] }) });
      setVerified(prev => ({ ...prev, [id]: d.result }));
    } catch (e) { setErr((e as Error).message); }
    finally { setVerifying(null); }
  }

  async function trash() {
    const ids = [...marked];
    if (!ids.length) return;
    if (!window.confirm(`Move ${ids.length} file${ids.length === 1 ? '' : 's'} to Trash? You can restore them for 30 days.`)) return;
    if(disabled||busy)return;onBegin();setBusy(true);setAction('trash');setErr('');
    try {
      const d = await api<{ deleted?: string[]; failed?: { id: string }[] }>('/api/admin/files/delete', {
        method: 'POST',
        body: JSON.stringify({ files: ids.map(id => ({ id, urls: [] })) })
      });
      if (d.failed?.length) setErr(`${d.failed.length} could not be moved`);
      const deleted=d.deleted||[];setMarked(old=>new Set([...old].filter(id=>!deleted.includes(id))));onTrashed(deleted);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);setAction(null);onEnd();
    }
  }

  async function link() {
    const ids = keep.map(m => m.id);
    if (ids.length < 2) { setErr('Leave at least two unmarked to link them as versions.'); return; }
    if(disabled||busy)return;onBegin();setBusy(true);setAction('link');setErr('');
    try {
      await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'link', ids, primary: main }) });
      onLinked(ids, main);
    } catch (e) {
      setErr((e as Error).message);
    } finally {setBusy(false);setAction(null);onEnd();}
  }

  async function ignore() {
    if(disabled||busy)return;onBegin();setBusy(true);setAction('ignore');setErr('');
    try {
      const ids = group.members.map(m => m.id);
      await api('/api/admin/dupes', { method: 'POST', body: JSON.stringify({ op: 'ignore', ids }) });
      onIgnored(ids);
    } catch (e) {
      setErr((e as Error).message);
    } finally {setBusy(false);setAction(null);onEnd();}
  }

  return (
    <div className="dgroup" aria-busy={busy}>
      <div className="dg-head">
        {group.maxD === 0
          ? <span className="dg-tag same">Matching fingerprints</span>
          : <span className="dg-tag sim">{pct}% minimum fingerprint match</span>}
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
              in {folderOf(m.path)}<br /><span title={m.path}>{m.path}</span>
            </div>
            <div className="opts">
              <label>
                <input type="radio" name={`main-${group.key}`} checked={m.id === main} onChange={() => pickMain(m.id)} disabled={disabled || busy || !!verifying} />
                {m.id === initialMain ? 'Recommended main' : 'Main'}
              </label>
              <label>
                <input type="checkbox" checked={marked.has(m.id)} onChange={() => toggleMark(m.id)} disabled={disabled || busy || m.id === main} />
                Trash
              </label>
            </div>
            {m.id !== main && <div className="verify-row">
              <button className="btn" disabled={disabled || busy || !!verifying} onClick={() => void verify(m.id)}>{verifying === m.id ? 'Verifying…' : 'Verify bytes'}</button>
              {verified[m.id] && <small role="status">{verified[m.id] === 'identical' ? 'Byte-identical' : verified[m.id] === 'different' ? 'Different originals' : 'Over 32 MB; inspect manually'}</small>}
            </div>}
          </div>
        ))}
      </div>

      {err && <p className="gm-err">{err}</p>}
      <div className="dg-acts">
        <button className="btn btn-danger btn-ic" onClick={() => void trash()} disabled={disabled || busy || !marked.size}>
          <Trash2 size={14} /> {action==='trash'?'Moving to Trash…':`Trash marked (${marked.size})`}
        </button>
        <button className="btn btn-primary btn-ic" onClick={() => void link()} disabled={disabled || busy || keep.length < 2}>
          <Layers size={14} /> {action==='link'?'Linking versions…':`Link ${keep.length} as versions`}
        </button>
        <button className="btn btn-ic" onClick={() => void ignore()} disabled={disabled || busy}>
          <X size={14} /> {action==='ignore'?'Saving…':'Not duplicates'}
        </button>
      </div>
    </div>
  );
}