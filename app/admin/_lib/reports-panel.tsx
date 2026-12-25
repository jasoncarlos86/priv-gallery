'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search, RotateCcw, Trash2, X } from 'lucide-react';
import { api, ago, folderName, MiniThumb, type Media } from './ui';

type Item = {
  id: string; by: string; reason: string; note: string | null; at: string | null;
  status: string; resolvedBy: string | null; resolvedAt: string | null;
};
type Rep = {
  fileId: string; name: string; path: string; media: Media; thumb: string; view: string;
  inTrash: boolean; open: number; last: string | null; items: Item[];
};
type Resp = {
  reports: Rep[];
  counts: { open: number; closed: number };
  reasons: { reason: string; n: number }[];
  reporters: { name: string; n: number }[];
};
type Status = 'open' | 'closed' | 'all';

export const REASON_LABEL: Record<string, string> = {
  broken: "Won't load / broken",
  duplicate: 'Duplicate',
  wrong_folder: 'Wrong board',
  remove: 'Please remove this',
  other: 'Other'
};

function closedNote(r: Rep): string {
  if (r.inTrash) return 'File is in the trash';
  const last = [...r.items].filter(i => i.status !== 'open').sort((a, b) => (b.resolvedAt || '').localeCompare(a.resolvedAt || ''))[0];
  if (!last) return 'Closed';
  const how = last.status === 'dismissed' ? 'Dismissed' : 'Resolved';
  return `${how}${last.resolvedBy ? ` by ${last.resolvedBy}` : ''} ${ago(last.resolvedAt)}`;
}

export default function ReportsPanel() {
  const [status, setStatus] = useState<Status>('open');
  const [reason, setReason] = useState('');
  const [user, setUser] = useState('');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [days, setDays] = useState(0);
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // wait for typing to settle before searching
  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ status, reason, user, q: query, days: String(days) });
      setData(await api<Resp>(`/api/admin/reports?${qs}`));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [status, reason, user, query, days]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(()=>{const update=()=>{if(!busy&&!document.hidden)void refresh();};window.addEventListener('admin:reports-changed',update);return()=>window.removeEventListener('admin:reports-changed',update);},[refresh,busy]);
  useEffect(() => { setPicked(new Set()); }, [status, reason, user, query, days]);

  const reports = data?.reports ?? [];
  const pickedReps = useMemo(() => reports.filter(r => picked.has(r.fileId)), [reports, picked]);
  const canDismiss = pickedReps.some(r => r.open > 0);
  const canTrash = pickedReps.some(r => !r.inTrash);
  const canReopen = pickedReps.some(r => r.open === 0 && !r.inTrash);

  const togglePick = (id: string) => setPicked(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  async function act(op: 'dismiss' | 'trash' | 'reopen', ids: string[]) {
    if (!ids.length) return;
    if (op === 'trash' && !window.confirm(`Move ${ids.length} file${ids.length === 1 ? '' : 's'} to Trash? You can restore them for 30 days.`)) return;
    setBusy(true);
    try {
      const d = await api<{ done: string[]; failed: { id: string; error: string }[] }>('/api/admin/reports', {
        method: 'POST',
        body: JSON.stringify({ op, fileIds: ids })
      });
      setErr(d.failed?.length ? `${d.failed.length} failed: ${d.failed[0].error}` : '');
      setPicked(new Set());
      await refresh();
      window.dispatchEvent(new Event('admin:reports'));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="tools">
        <div className="seg" role="group" aria-label="Status">
          <button aria-pressed={status === 'open'} onClick={() => setStatus('open')}>Open {data ? `(${data.counts.open})` : ''}</button>
          <button aria-pressed={status === 'closed'} onClick={() => setStatus('closed')}>Closed {data ? `(${data.counts.closed})` : ''}</button>
          <button aria-pressed={status === 'all'} onClick={() => setStatus('all')}>All</button>
        </div>
      </div>

      <div className="tools">
        <label style={{ position: 'relative', flex: '1 1 200px', display: 'flex' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 9, opacity: .5 }} />
          <input
            className="search"
            style={{ paddingLeft: 30 }}
            placeholder="Search file name…"
            value={text}
            onChange={e => setText(e.target.value)}
          />
        </label>
        <select className="sort" style={{ marginLeft: 0 }} value={reason} onChange={e => setReason(e.target.value)}>
          <option value="">Any reason</option>
          {Object.entries(REASON_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="sort" style={{ marginLeft: 0 }} value={user} onChange={e => setUser(e.target.value)}>
          <option value="">Anyone</option>
          {(data?.reporters ?? []).map(r => <option key={r.name} value={r.name}>{r.name} ({r.n})</option>)}
        </select>
        <select className="sort" style={{ marginLeft: 0 }} value={days} onChange={e => setDays(Number(e.target.value))}>
          <option value={0}>Any time</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        {(reason || user || text || days) ? (
          <button className="btn btn-ic" onClick={() => { setReason(''); setUser(''); setText(''); setDays(0); }}>
            <X size={13} /> Clear
          </button>
        ) : null}
      </div>

      {data && data.reasons.length > 0 && status !== 'closed' && (
        <p className="muted" style={{ margin: '0 0 12px' }}>
          Open by reason: {data.reasons.map(r => `${REASON_LABEL[r.reason] || r.reason} ${r.n}`).join(' · ')}
        </p>
      )}

      {reports.length > 0 && (
        <div className="tools" style={{ background: 'var(--muted)', borderRadius: 18, padding: '8px 10px' }}>
          <label className="check-row" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={picked.size > 0 && picked.size === reports.length}
              onChange={e => setPicked(e.target.checked ? new Set(reports.map(r => r.fileId)) : new Set())}
            />
            <span>{picked.size ? `${picked.size} selected` : `Select all ${reports.length}`}</span>
          </label>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn" disabled={busy || !canDismiss} onClick={() => void act('dismiss', pickedReps.filter(r => r.open > 0).map(r => r.fileId))}>
            Dismiss
          </button>
          <button className="btn btn-ic" disabled={busy || !canReopen} onClick={() => void act('reopen', pickedReps.filter(r => r.open === 0 && !r.inTrash).map(r => r.fileId))}>
            <RotateCcw size={13} /> Reopen
          </button>
          <button className="btn btn-danger btn-ic" disabled={busy || !canTrash} onClick={() => void act('trash', pickedReps.filter(r => !r.inTrash).map(r => r.fileId))}>
            <Trash2 size={13} /> Trash
          </button>
        </div>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading && !data ? (
        <p className="muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="muted">{status === 'open' && !reason && !user && !query && !days ? 'No open reports. 🎉' : 'Nothing matches these filters.'}</p>
      ) : (
        <div className="rlist">
          {reports.map(r => {
            const isOpen = r.open > 0;
            return (
              <div className="rcard" key={r.fileId} style={picked.has(r.fileId) ? { borderColor: 'var(--primary)' } : undefined}>
                <div className="rmedia" style={{ position: 'relative' }}>
                  <MiniThumb media={r.media} thumb={r.thumb} view={r.view} />
                  <input
                    type="checkbox"
                    checked={picked.has(r.fileId)}
                    onChange={() => togglePick(r.fileId)}
                    style={{ position: 'absolute', top: 6, left: 6 }}
                    aria-label="Select"
                  />
                </div>
                <div className="rbody">
                  <span className="rname">
                    {r.name} {r.items.length > 1 && <span className="dot">{r.items.length}</span>}
                  </span>
                  <span className="muted">
                    {r.path ? `in ${folderName(r.path.slice(0, r.path.lastIndexOf('/')) || '/')} · ` : ''}
                    {isOpen
                      ? <span className="pill pill-suspended">Open · {r.open}</span>
                      : <span className="pill pill-active">{closedNote(r)}</span>}
                  </span>
                  <div className="reasons">
                    {r.items.map(i => (
                      <div className="r" key={i.id} style={i.status !== 'open' ? { opacity: .6 } : undefined}>
                        <b>{REASON_LABEL[i.reason] || i.reason}</b> —{' '}
                        <Link href={`/admin/users/${encodeURIComponent(i.by)}`} style={{ color: 'inherit' }}>{i.by}</Link>
                        <span className="muted"> · {ago(i.at)}{i.status !== 'open' ? ` · ${i.status}` : ''}</span>
                        {i.note && <div style={{ marginTop: 3, opacity: .85 }}>“{i.note}”</div>}
                      </div>
                    ))}
                  </div>
                  <div className="racts">
                    {r.view && <a className="btn" href={r.view} target="_blank" rel="noopener noreferrer">Open</a>}
                    {isOpen && <button className="btn" disabled={busy} onClick={() => void act('dismiss', [r.fileId])}>Dismiss</button>}
                    {!isOpen && !r.inTrash && (
                      <button className="btn btn-ic" disabled={busy} onClick={() => void act('reopen', [r.fileId])}>
                        <RotateCcw size={12} /> Reopen
                      </button>
                    )}
                    {!r.inTrash && (
                      <button className="btn btn-danger" disabled={busy} onClick={() => void act('trash', [r.fileId])}>Move to Trash</button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {reports.length >= 600 && <p className="muted" style={{ marginTop: 12 }}>Showing the newest 600 reports — narrow the filters to see older ones.</p>}
    </>
  );
}