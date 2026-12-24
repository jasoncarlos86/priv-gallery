'use client';

import { useCallback, useEffect, useState } from 'react';
import { Play, Eye, Trash2, Archive, Flag, X } from 'lucide-react';
import { api, ago, when } from './ui';

type Ref = { id: string; name: string; path: string; media: string };
type Entry = Ref & {
  keep: Ref; sim: number; why: string;
  thumb: string; view: string; keepLook: { thumb: string; view: string };
};
type Plan = {
  at: string; applied: boolean; files: number;
  trash: Entry[]; archive: Entry[]; flagged: Entry[];
  result?: { trashed: number; archived: number; failed: number; unfinished: boolean };
};
type Run = {
  id: number; at: string; trigger: string; mode: string; hashed: number;
  trashed: number; archived: number; flagged: number; failed: number; note: string | null;
};
type State = {
  mode: 'off' | 'report' | 'on';
  lastClean: string | null;
  pending: boolean;
  archived: number;
  cronReady: boolean;
  plan: Plan | null;
  runs: Run[];
};

const MODE_TEXT: Record<State['mode'], string> = {
  off: 'Nothing runs automatically. You can still preview by hand.',
  report: 'Every week it checks and shows what it would do here. Nothing is moved.',
  on: 'Every week eligible byte-verified copies up to 32 MB may go to Trash. Look-alikes are flagged for manual review.'
};

function Pic({ thumb, view, label }: { thumb: string; view: string; label: string }) {
  return (
    <a className="bp-tile" href={view} target="_blank" rel="noopener noreferrer" style={{ width: 72, height: 72 }} title={label}>
      {thumb ? <img src={thumb} alt="" loading="lazy" /> : <span className="muted" style={{ fontSize: 10 }}>file</span>}
    </a>
  );
}

function Pairs({ title, icon, rows, empty, applied, onNot }: {
  title: string; icon: React.ReactNode; rows: Entry[]; empty: string; applied: boolean;
  onNot: (e: Entry) => void;
}) {
  return (
    <section className="ucard" style={{ marginBottom: 10 }}>
      <div className="uc-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{icon} {title} <span className="muted">({rows.length})</span></div>
      {rows.length === 0 ? (
        <span className="muted">{empty}</span>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {rows.map(e => (
            <div key={`${e.id}-${e.keep.id}`} style={{ display: 'flex', gap: 10, alignItems: 'center', background: 'var(--muted)', borderRadius: 16, padding: 10 }}>
              <Pic thumb={e.thumb} view={e.view} label={e.name} />
              <span className="muted">→ keeps</span>
              <Pic thumb={e.keepLook.thumb} view={e.keepLook.view} label={e.keep.name} />
              <div style={{ minWidth: 0, display: 'grid', gap: 2, fontSize: 12 }}>
                <b>{e.why}</b>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {e.name} → {e.keep.name}
                </span>
              </div>
              {!applied && (
                <button className="btn btn-ic" style={{ marginLeft: 'auto', fontSize: 12 }} onClick={() => onNot(e)} title="Never pair these two again">
                  <X size={12} /> Not duplicates
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function AutoCleanPanel() {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setS(await api<State>('/api/admin/autoclean'));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function setMode(mode: State['mode']) {
    if (mode === 'on' && !window.confirm('Turn on? Every week byte-verified copies up to 32 MB may go to Trash (30-day restore). Similar files are flagged.')) return;
    try {
      await api('/api/admin/autoclean', { method: 'POST', body: JSON.stringify({ op: 'mode', mode }) });
      await refresh();
    } catch (e) { setErr((e as Error).message); }
  }

  async function run(preview: boolean) {
    if (!preview && !window.confirm('Clean now? Only byte-verified copies may go to Trash. Similar files are flagged.')) return;
    setBusy(true); setMsg(''); setErr('');
    try {
      const r = await api<{ message: string }>('/api/admin/autoclean', {
        method: 'POST', body: JSON.stringify({ op: 'run', preview })
      });
      setMsg(r.message);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function notDup(e: Entry) {
    try {
      await api('/api/admin/autoclean', { method: 'POST', body: JSON.stringify({ op: 'notdup', a: e.id, b: e.keep.id }) });
      await refresh();
    } catch (x) { setErr((x as Error).message); }
  }

  if (!s) return err ? <p className="gm-err">{err}</p> : <p className="muted">Loading…</p>;
  const p = s.plan;

  return (
    <>
      <div className="tools">
        <div className="seg" role="group" aria-label="Mode">
          <button aria-pressed={s.mode === 'off'} onClick={() => void setMode('off')}>Off</button>
          <button aria-pressed={s.mode === 'report'} onClick={() => void setMode('report')}>Report only</button>
          <button aria-pressed={s.mode === 'on'} onClick={() => void setMode('on')}>On</button>
        </div>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn btn-ic" disabled={busy} onClick={() => void run(true)}><Eye size={14} /> {busy ? 'Working…' : 'Preview now'}</button>
        {s.mode === 'on' && (
          <button className="btn btn-primary btn-ic" disabled={busy} onClick={() => void run(false)}><Play size={14} /> Clean now</button>
        )}
      </div>

      <p className="muted" style={{ margin: '0 0 6px' }}>{MODE_TEXT[s.mode]}</p>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Last weekly check: {s.lastClean ? `${when(s.lastClean)} (${ago(s.lastClean)})` : 'never'}
        {s.pending ? ' · unfinished, continues tonight' : ''} · {s.archived} file{s.archived === 1 ? '' : 's'} in Archive.
        Never touched: version groups, anything liked/saved/commented, and copies in different folders.
      </p>

      {!s.cronReady && (
        <p className="hint">The nightly run isn't set up yet — add CRON_SECRET in Vercel (see the setup note). “Preview now” works without it.</p>
      )}

      {msg && <p className="okmsg">{msg}</p>}
      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {p ? (
        <>
          <p style={{ margin: '0 0 10px' }}>
            <b>{p.applied ? 'Last clean' : 'Last report'}</b>{' '}
            <span className="muted">
              {ago(p.at)} · {p.files} files checked
              {p.applied && p.result
                ? ` · trashed ${p.result.trashed}, archived ${p.result.archived}${p.result.failed ? `, ${p.result.failed} failed` : ''}`
                : ' · nothing was moved'}
            </span>
          </p>
          <Pairs
            title={p.applied ? 'Moved to Trash (exact copies)' : 'Candidates for byte verification before Trash'}
            icon={<Trash2 size={14} />}
            rows={p.trash}
            empty="No matching candidates."
            applied={p.applied}
            onNot={e => void notDup(e)}
          />
          <Pairs
            title={p.applied ? 'Moved to Archive (look-alikes)' : 'Would go to Archive (90%+ look-alikes)'}
            icon={<Archive size={14} />}
            rows={p.archive}
            empty="No look-alikes."
            applied={p.applied}
            onNot={e => void notDup(e)}
          />
          <Pairs
            title="Needs your look — not touched"
            icon={<Flag size={14} />}
            rows={p.flagged}
            empty="Nothing to review."
            applied={false}
            onNot={e => void notDup(e)}
          />
        </>
      ) : (
        <p className="muted">No report yet. Press “Preview now” — a big library may need a few presses the first time while it fingerprints everything.</p>
      )}

      {s.runs.length > 0 && (
        <section className="ucard" style={{ marginTop: 10 }}>
          <div className="uc-title">Recent runs</div>
          <div className="alist">
            {s.runs.map(r => (
              <div className="arow" key={r.id}>
                <span className="t">{when(r.at)}</span>
                <span>
                  <b>{r.trigger === 'cron' ? 'nightly' : 'manual'}</b> · {r.mode}
                  {r.hashed ? ` · fingerprinted ${r.hashed}` : ''}
                  {r.trashed ? ` · trashed ${r.trashed}` : ''}
                  {r.archived ? ` · archived ${r.archived}` : ''}
                  {r.failed ? ` · ${r.failed} failed` : ''}
                  {r.note ? <span className="muted"> · {r.note}</span> : null}
                </span>
                <span />
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}