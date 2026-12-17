'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Wand2, Square, RotateCcw, Trash2, Save, Eye, Sparkles } from 'lucide-react';
import {
  parseGroups, allPrompts, labelVectors, scoreGroups, pickTags, MARGIN, type GroupScore, type Group, type Label
} from '@/lib/autotag-groups';
import { loadClip, MODELS, DEFAULT_MODEL, type Clip } from '@/lib/clip-client';
import { api } from './ui';

type Pending = { id: string; name: string; thumb: string };
type State = {
  groups: string; threshold: number; model: string; suggested: string; version: string;
  total: number; done: number; indexed: number; autoTags: number; pending: Pending[];
};
type Result = { fileId: string; picks: { name: string; score: number }[]; vec?: number[] };
type PreviewRow = { p: Pending; scores: GroupScore[] | null; error?: string };

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Read every label description once and turn them into label directions. */
async function prepare(clip: Clip, gs: Group[]): Promise<Map<Label, Float32Array>> {
  const prompts = allPrompts(gs);
  const embs = await clip.texts(prompts);
  return labelVectors(gs, new Map(prompts.map((p, i) => [p, embs[i]])));
}

export default function AutoTagPanel() {
  const [s, setS] = useState<State | null>(null);
  const [groups, setGroups] = useState('');
  const [threshold, setThreshold] = useState(0.6);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [msg, setMsg] = useState('');
  const [made, setMade] = useState({ looked: 0, added: 0, failed: 0 });
  const [lastFail, setLastFail] = useState('');
  const [err, setErr] = useState('');
  const stopRef = useRef(false);

  const refresh = useCallback(async (keepText = false) => {
    try {
      const d = await api<State>('/api/admin/autotag');
      setS(d);
      if (!keepText) { setGroups(d.groups); setThreshold(d.threshold); setModel(d.model); setDirty(false); }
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
  const busy = running || previewing;

  async function save() {
    setErr('');
    try {
      await api('/api/admin/autotag', { method: 'POST', body: JSON.stringify({ op: 'config', groups, threshold, model }) });
      setDirty(false);
      await refresh();
      setMsg('Saved.');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  /* try the current (even unsaved) labels on a few random pictures — nothing is saved */
  async function runPreview() {
    setPreviewing(true); setErr(''); setPreview(null);
    try {
      const gs = parseGroups(groups);
      if (!gs.length) throw new Error('No usable groups — each needs at least two labels');
      const d = await api<{ sample: Pending[] }>('/api/admin/autotag?sample=12');
      const clip = await loadClip(model, setMsg);
      setMsg('Reading your labels…');
      const vecs = await prepare(clip, gs);
      const rowsOut: PreviewRow[] = [];
      for (const p of d.sample) {
        setMsg(`Preview: looking at ${p.name}`);
        try {
          const img = await clip.image(p.thumb);
          rowsOut.push({ p, scores: scoreGroups(img, gs, vecs, threshold) });
        } catch (e) {
          rowsOut.push({ p, scores: null, error: (e as Error).message });
        }
        setPreview([...rowsOut]);
      }
      setMsg('Preview ready — nothing was saved.');
    } catch (e) {
      setErr((e as Error).message);
      setMsg('');
    } finally {
      setPreviewing(false);
    }
  }

  async function run() {
    if (!s) return;
    setRunning(true); setErr(''); setLastFail('');
    setMade({ looked: 0, added: 0, failed: 0 });
    stopRef.current = false;

    try {
      const gs = parseGroups(s.groups);
      if (!gs.length) throw new Error('No usable groups — each needs at least two labels');
      const clip = await loadClip(s.model, setMsg);
      setMsg('Reading your labels…');
      const vecs = await prepare(clip, gs);

      let cur: State | null = s;
      while (cur && cur.pending.length && !stopRef.current) {
        let batch: Result[] = [];
        const send = async () => {
          if (!batch.length || !cur) return;
          const d = await api<{ added: number }>('/api/admin/autotag', {
            method: 'POST', body: JSON.stringify({ op: 'apply', version: cur.version, results: batch })
          });
          setMade(m => ({ ...m, added: m.added + d.added }));
          batch = [];
        };
        for (const p of cur.pending) {
          if (stopRef.current) break;
          setMsg(`Looking at ${p.name}`);
          try {
            const img = await clip.image(p.thumb);
            batch.push({
              fileId: p.id,
              picks: pickTags(img, gs, vecs, cur.threshold),
              vec: Array.from(img, x => Math.round(x * 1e5) / 1e5)
            });
            setMade(m => ({ ...m, looked: m.looked + 1 }));
          } catch (e) {
            setMade(m => ({ ...m, failed: m.failed + 1 }));
            setLastFail(`${p.name}: ${(e as Error).message}`);
          }
          if (batch.length >= 10) await send();
        }
        await send();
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
    const question = op === 'clear'
      ? 'Remove every tag the auto-tagger added? Tags you added yourself stay.'
      : 'Look at every picture again with the current labels? Tags already added stay.';
    if (!window.confirm(question)) return;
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
  const donePct = s && s.total ? Math.round((s.done / s.total) * 100) : 0;
  const inputStyle = {
    width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12, lineHeight: 1.5, padding: 10,
    borderRadius: 10, border: '1px solid #3a3a3a', background: '#0f0f0f', color: '#eee'
  } as const;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {s ? `${s.done} of ${s.total} pictures done · ${s.autoTags} auto tags · ${s.indexed} ready for Similar & smart search` : ''}
        </span>
        <span style={{ marginLeft: 'auto' }} />
        {running ? (
          <button className="btn btn-ic" onClick={() => { stopRef.current = true; }}><Square size={13} /> Stop</button>
        ) : (
          <button className="btn btn-primary btn-ic" disabled={!s || !left || dirty || busy} onClick={() => void run()}
            title={dirty ? 'Save your labels first' : ''}>
            <Wand2 size={14} /> Tag {left || ''} picture{left === 1 ? '' : 's'}
          </button>
        )}
        <button className="btn btn-ic" disabled={busy} onClick={() => void act('rescan')}><RotateCcw size={13} /> Look at all again</button>
        <button className="btn btn-danger btn-ic" disabled={busy || !s?.autoTags} onClick={() => void act('clear')}><Trash2 size={13} /> Remove all auto tags</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        An image model (CLIP) runs <b>in this browser</b> — your pictures never leave your device.
        Use <b>Preview</b> to try your labels on a few pictures first; nothing is saved until you press <b>Tag</b>.
        A tag is only added when one label clearly wins its group (by at least {pct(MARGIN)}) — and never a <code>~</code> label.
      </p>

      {(busy || made.looked > 0 || msg) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${running ? Math.max(3, donePct) : donePct}%` }} /></div>
          <span className="muted">
            {msg}{made.looked ? ` · looked at ${made.looked} · ${made.added} tags added` : ''}
            {made.failed ? ` · ${made.failed} failed` : ''}
          </span>
        </div>
      )}
      {lastFail && <p className="gm-err">{lastFail}</p>}
      {err && <p className="gm-err">{err}</p>}

      <div className="field" style={{ marginTop: 12 }}>
        <label>Model</label>
        <select value={model} disabled={busy} onChange={e => { setModel(e.target.value); setDirty(true); }}>
          {MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>

      <div className="field">
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          Label groups
          {s && groups.trim() !== s.suggested.trim() && (
            <button
              type="button"
              className="btn btn-ic"
              style={{ marginLeft: 'auto', padding: '3px 9px', fontSize: 12 }}
              disabled={busy}
              onClick={() => { setGroups(s.suggested); setDirty(true); }}
            >
              <Sparkles size={12} /> Use suggested labels
            </button>
          )}
        </label>
        <textarea
          value={groups}
          disabled={busy}
          onChange={e => { setGroups(e.target.value); setDirty(true); }}
          rows={12}
          spellCheck={false}
          style={inputStyle}
        />
        <span className="muted">
          {parsed.length} group{parsed.length === 1 ? '' : 's'}: {parsed.map(g =>
            `${g.name} (${g.labels.filter(l => !l.none).length}${g.labels.some(l => l.none) ? ' + none' : ''}${g.threshold ? ` @${pct(g.threshold)}` : ''})`
          ).join(' · ') || '—'}
        </span>
      </div>

      <div className="field">
        <label>How sure the model must be: {pct(threshold)}</label>
        <input
          type="range" min={0.4} max={0.9} step={0.05} value={threshold} disabled={busy}
          onChange={e => { setThreshold(Number(e.target.value)); setDirty(true); }}
        />
        <span className="muted">Higher = fewer tags, but more of them right. A group written as <code>name@75%:</code> uses its own value.</span>
      </div>

      <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-ic" disabled={busy || !parsed.length} onClick={() => void runPreview()}>
          <Eye size={14} /> {previewing ? 'Previewing…' : 'Preview on 12 pictures'}
        </button>
        <button className="btn btn-primary btn-ic" disabled={!dirty || busy || !parsed.length} onClick={() => void save()}>
          <Save size={14} /> Save
        </button>
      </div>

      {preview && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10, marginTop: 14 }}>
          {preview.map(({ p, scores, error }) => (
            <div key={p.id} style={{ border: '1px solid #ffffff1a', borderRadius: 12, overflow: 'hidden', background: '#151515' }}>
              <img src={p.thumb} alt="" style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' }} />
              <div style={{ padding: 8, display: 'grid', gap: 4, fontSize: 12 }}>
                {error && <span className="gm-err">{error}</span>}
                {scores?.map(g => {
                  const [a, b] = g.ranked;
                  return (
                    <div key={g.group} title={g.ranked.map(r => `${r.none ? '~' : ''}${r.tag} ${pct(r.p)}`).join(' · ')}>
                      <span className="muted">{g.group}: </span>
                      {g.chosen
                        ? <b style={{ color: '#7ee787' }}>#{g.chosen.tag} {pct(g.chosen.p)}</b>
                        : <span style={{ opacity: 0.6 }}>— ({a?.none ? '~' : ''}{a?.tag} {a ? pct(a.p) : ''})</span>}
                      {b && <span className="muted"> · {b.none ? '~' : ''}{b.tag} {pct(b.p)}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}