'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Wand2, Square, RotateCcw, Trash2, Save } from 'lucide-react';
import { parseGroups, pickTags } from '@/lib/autotag-groups';
import { loadClip } from '@/lib/clip-client';
import { api } from './ui';

type Pending = { id: string; name: string; thumb: string };
type State = {
  groups: string; threshold: number; version: string;
  total: number; done: number; autoTags: number; pending: Pending[];
};
type Result = { fileId: string; picks: { name: string; score: number }[] };

export default function AutoTagPanel() {
  const [s, setS] = useState<State | null>(null);
  const [groups, setGroups] = useState('');
  const [threshold, setThreshold] = useState(0.6);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState('');
  const [made, setMade] = useState({ looked: 0, added: 0, failed: 0 });
  const [lastFail, setLastFail] = useState('');
  const [err, setErr] = useState('');
  const stopRef = useRef(false);

  const refresh = useCallback(async (keepText = false) => {
    try {
      const d = await api<State>('/api/admin/autotag');
      setS(d);
      if (!keepText) { setGroups(d.groups); setThreshold(d.threshold); setDirty(false); }
      setErr('');
      return d;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const parsed = parseGroups(groups);

  async function save() {
    setErr('');
    try {
      await api('/api/admin/autotag', { method: 'POST', body: JSON.stringify({ op: 'config', groups, threshold }) });
      setDirty(false);
      await refresh();
      setMsg('Saved.');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function run() {
    if (!s) return;
    setRunning(true); setErr(''); setLastFail('');
    setMade({ looked: 0, added: 0, failed: 0 });
    stopRef.current = false;

    try {
      const clip = await loadClip(setMsg);
      const gs = parseGroups(s.groups);
      if (!gs.length) throw new Error('No usable groups — each needs at least two labels');
      const prompts = [...new Set(gs.flatMap(g => g.labels.map(l => l.prompt)))];
      setMsg('Reading your labels…');
      const embs = await clip.texts(prompts);
      const byPrompt = new Map(prompts.map((p, i) => [p, embs[i]]));

      let cur: State | null = s;
      while (cur && cur.pending.length && !stopRef.current) {
        let batch: Result[] = [];
        for (const p of cur.pending) {
          if (stopRef.current) break;
          setMsg(`Looking at ${p.name}`);
          try {
            const img = await clip.image(p.thumb);
            batch.push({ fileId: p.id, picks: pickTags(img, gs, byPrompt, cur.threshold) });
            setMade(m => ({ ...m, looked: m.looked + 1 }));
          } catch (e) {
            setMade(m => ({ ...m, failed: m.failed + 1 }));
            setLastFail(`${p.name}: ${(e as Error).message}`);
          }
          if (batch.length >= 10) {
            const d = await api<{ added: number }>('/api/admin/autotag', {
              method: 'POST', body: JSON.stringify({ op: 'apply', version: cur.version, results: batch })
            });
            setMade(m => ({ ...m, added: m.added + d.added }));
            batch = [];
          }
        }
        if (batch.length) {
          const d = await api<{ added: number }>('/api/admin/autotag', {
            method: 'POST', body: JSON.stringify({ op: 'apply', version: cur.version, results: batch })
          });
          setMade(m => ({ ...m, added: m.added + d.added }));
        }
        cur = stopRef.current ? null : await refresh(true);
      }
      setMsg(stopRef.current ? 'Stopped.' : 'Done.');
    } catch (e) {
      setErr((e as Error).message);
      setMsg('');
    } finally {
      setRunning(false);
      await refresh(true);
    }
  }

  async function act(op: 'rescan' | 'clear') {
    const q = op === 'clear'
      ? 'Remove every tag the auto-tagger added? Tags you added yourself stay.'
      : 'Look at every picture again with the current labels? Tags already added stay.';
    if (!window.confirm(q)) return;
    setErr('');
    try {
      const d = await api<{ removed?: number }>('/api/admin/autotag', { method: 'POST', body: JSON.stringify({ op }) });
      setMsg(op === 'clear' ? `Removed ${d.removed ?? 0} auto tags.` : 'Every picture will be looked at again.');
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;

  const left = s ? s.total - s.done : 0;
  const pct = s && s.total ? Math.round((s.done / s.total) * 100) : 0;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {s ? `${s.done} of ${s.total} pictures looked at · ${s.autoTags} auto tags` : ''}
        </span>
        <span style={{ marginLeft: 'auto' }} />
        {running ? (
          <button className="btn btn-ic" onClick={() => { stopRef.current = true; }}><Square size={13} /> Stop</button>
        ) : (
          <button className="btn btn-primary btn-ic" disabled={!s || !left || dirty} onClick={() => void run()}
            title={dirty ? 'Save your labels first' : ''}>
            <Wand2 size={14} /> Tag {left || ''} picture{left === 1 ? '' : 's'}
          </button>
        )}
        <button className="btn btn-ic" disabled={running} onClick={() => void act('rescan')}><RotateCcw size={13} /> Look at all again</button>
        <button className="btn btn-danger btn-ic" disabled={running || !s?.autoTags} onClick={() => void act('clear')}><Trash2 size={13} /> Remove all auto tags</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        An image model (CLIP) runs <b>in this browser</b> — your pictures never leave your device. The first run downloads
        about 150 MB once. Roughly one picture a second; keep this tab open. Try it on a few dozen first, look at the
        results in the gallery, then let it do the rest.
      </p>

      {(running || made.looked > 0 || msg) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${running ? Math.max(3, pct) : pct}%` }} /></div>
          <span className="muted">
            {msg}{made.looked ? ` · looked at ${made.looked} · ${made.added} tags added` : ''}
            {made.failed ? ` · ${made.failed} failed` : ''}
          </span>
        </div>
      )}
      {lastFail && <p className="gm-err">{lastFail}</p>}
      {err && <p className="gm-err">{err}</p>}

      <div className="field" style={{ marginTop: 12 }}>
        <label>Label groups</label>
        <textarea
          value={groups}
          disabled={running}
          onChange={e => { setGroups(e.target.value); setDirty(true); }}
          rows={10}
          spellCheck={false}
          style={{ width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12, lineHeight: 1.5, padding: 10, borderRadius: 10, border: '1px solid #3a3a3a', background: '#0f0f0f', color: '#eee' }}
        />
        <span className="muted">
          {parsed.length} group{parsed.length === 1 ? '' : 's'}: {parsed.map(g => `${g.name} (${g.labels.length})`).join(' · ') || '—'}
          {' '}· changing the groups makes every picture worth another look.
        </span>
      </div>

      <div className="field">
        <label>How sure the model must be: {Math.round(threshold * 100)}%</label>
        <input
          type="range" min={0.4} max={0.9} step={0.05} value={threshold} disabled={running}
          onChange={e => { setThreshold(Number(e.target.value)); setDirty(true); }}
        />
        <span className="muted">Higher = fewer tags, but more of them right. 60% is a good start.</span>
      </div>

      <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-primary btn-ic" disabled={!dirty || running || !parsed.length} onClick={() => void save()}>
          <Save size={14} /> Save labels
        </button>
      </div>
    </>
  );
}