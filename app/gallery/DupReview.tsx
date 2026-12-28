'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, EyeOff, Layers, Lock, Maximize2, Trash2 } from 'lucide-react';
import { answer, buildSets, bySize, canReplace, largest, sure, without, type Card, type DupSet, type Pair, type Side } from '@/lib/dup-sets';
import { link, settle, type Done } from './dupActions';
import { fmtSize } from './types';
import './dup-review.css';

const px = (f: Side) => (f.width ?? 0) * (f.height ?? 0);
const n = (x: number, one = 'file', many = 'files') => `${x} ${x === 1 ? one : many}`;

function Picture({ c, on, best, busy, onPick }: { c: Card; on: boolean; best: boolean; busy: boolean; onPick: () => void }) {
  const f = c.top, [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [f.id]);
  return (
    <figure className={on ? 'on' : ''}>
      <div className="dup-pic">
        {f.media === 'video' ? <video key={f.id} src={f.view} muted playsInline preload="metadata" />
          : bad ? <span className="muted">The picture can’t be shown just now</span> : <img src={f.view} alt="" onError={() => setBad(true)} />}
        <button type="button" className="dup-pick" role="checkbox" aria-checked={on} aria-label={`Select ${f.name}, ${f.waiting ? 'in the inbox' : `on ${f.board}`}`} disabled={busy} onClick={onPick}><i>{on && <Check size={18} strokeWidth={3} />}</i></button>
        <a className="icon-btn dup-zoom" href={f.view} target="_blank" rel="noopener noreferrer" aria-label="Open in full size" title="Open in full size"><Maximize2 size={17} /></a>
        {c.files.length > 1 && <span className="t-mark dup-stack"><Layers size={13} /> {c.files.length} linked</span>}
      </div>
      <figcaption>
        <b>{f.waiting ? 'New, in the inbox' : `On ${f.board}`}{f.locked && (f.locked === 'hide' ? <EyeOff size={14} aria-label="Hidden" /> : <Lock size={14} aria-label="Locked" />)}</b>
        <span>{[f.width && f.height ? `${f.width} × ${f.height}` : '', fmtSize(f.size)].filter(Boolean).join(' · ')}{best && <em>Largest</em>}</span>
      </figcaption>
    </figure>
  );
}

/** One question at a time: every file that looks the same, side by side. Pick any of them, then save, delete or link. */
export default function DupReview({ list, start, onClose, onChange, onLeft, onLinked }: {
  list: Pair[]; start: string; onClose: () => void;
  /** The questions that are still open. */
  onChange: (pairs: Pair[]) => void;
  /** These are no longer in the inbox (or stand behind a linked one now). */
  onLeft: (ids: string[]) => void;
  onLinked: (id: string, versions: number) => void;
}) {
  const sets = useMemo(() => buildSets(list), [list]);
  const [at, setAt] = useState(() => Math.max(0, sets.findIndex(s => s.cards.some(c => c.files.some(f => f.id === start)))));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const i = Math.min(at, sets.length - 1), s = sets[i];
  const go = useCallback((k: number) => { setAt(k); setPicked(new Set()); setErr(''); }, []);

  useEffect(() => { if (!sets.length && !busy) onClose(); }, [sets.length, busy, onClose]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (busy) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && i > 0) go(i - 1);
      if (e.key === 'ArrowRight' && i < sets.length - 1) go(i + 1);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [i, sets.length, busy, onClose, go]);
  if (!s) return null;

  const cards = s.cards.filter(c => picked.has(c.id)), some = cards.length > 0, all = cards.length === s.cards.length;
  const saving = answer(s, picked, 'save'), deleting = answer(s, picked, 'delete');
  const swap = some && !all && (canReplace(saving) || canReplace(deleting));
  const oldBoard = s.cards.flatMap(c => c.files).find(f => !f.waiting)?.board ?? '';
  const best = largest(s), hasBest = s.cards.some(c => px(c.top) * 1.05 < px(best.top));
  const easy = sets.filter(sure);

  const toggle = (id: string) => setPicked(p => { const x = new Set(p); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const finish = (pairs: Pair[], keep: Side[], d: Done) => {
    if (d.left.length) onLeft(d.left);
    return without(pairs, new Set(keep.map(f => f.id)), new Set([...d.gone, ...d.left]));
  };
  async function run(work: () => Promise<void>) {
    setBusy('Working…'); setErr('');
    try { await work(); } catch (e) { setErr((e as Error).message || 'Could not reach the server. Try again.'); }
    setBusy('');
  }
  const decide = (action: 'save' | 'delete') => {
    const a = action === 'save' ? saving : deleting;
    if (!a.keep.length && !window.confirm(`Delete all ${a.remove.length}? No copy of this picture stays.`)) return;
    void run(async () => {
      const d = await settle(a, replace, setBusy);
      onChange(finish(list, a.keep, d)); setPicked(new Set());
      if (d.problem) setErr(d.problem);
    });
  };
  const keepAll = () => void run(async () => {
    const files = s.cards.flatMap(c => c.files);
    await settle({ keep: files, remove: [] }, false, setBusy);
    onChange(finish(list, files, { left: [], gone: [], problem: '' })); setPicked(new Set());
  });
  const linkThem = () => void run(async () => {
    const files = cards.flatMap(c => c.files), r = await link(files, setBusy);
    const mine = new Set(files.map(f => f.id)), top = files.find(f => r.ids.get(f.id) === r.main)!, board = files.filter(f => !f.waiting).sort(bySize)[0];
    // from now on they are one picture in this question
    const put = (f: Side): Side => !mine.has(f.id) ? f : { ...f, id: r.ids.get(f.id)!, group: r.main, main: f.id === top.id,
      ...(board && f.waiting && { waiting: false, board: board.board, folder: board.folder, locked: board.locked ?? f.locked }) };
    onLinked(r.main, files.length);
    // what stands behind a linked one is no longer a tile of its own
    onLeft(board ? r.left : files.filter(f => f !== top).map(f => f.id));
    onChange(without(list, mine, new Set()).map(p => ({ ...p, file: put(p.file), other: put(p.other) })));
    setPicked(new Set());
  });
  /** Only where the pictures are practically identical. Everything else is asked one by one. */
  const largestEverywhere = () => {
    const out = easy.map(q => answer(q, new Set([largest(q).id]), 'save')), gone = out.flatMap(a => a.remove), boards = gone.filter(f => !f.waiting).length;
    if (!window.confirm(`Keep the largest in ${n(easy.length, 'set', 'sets')} and delete ${n(gone.length)}?\n\n${[gone.length - boards ? `${gone.length - boards} in the inbox: deleted for good` : '', boards ? `${boards} on boards: moved to the trash, and the larger one takes the place` : ''].filter(Boolean).join('\n')}`)) return;
    void run(async () => {
      let pairs = list, k = 0;
      for (const a of out) {
        const d = await settle(a, true, t => setBusy(`${k + 1} of ${out.length}: ${t}`));
        pairs = finish(pairs, a.keep, d); onChange(pairs); k++;
        if (d.problem) throw new Error(`Stopped at ${k} of ${out.length}. ${d.problem}`);
      }
      go(0);
    });
  };

  const what = (list: Side[]) => { const b = list.filter(f => !f.waiting).length; return b ? ` (${b === list.length ? '' : `${b} `}to the trash)` : ''; };
  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <section className="gm-sheet dup-sheet" role="dialog" aria-modal="true" aria-label="Decide about duplicates" onClick={e => e.stopPropagation()}>
        <header>
          <h3 className="sheet-title"><Copy size={20} /> {s.exact ? (s.cards.length > 2 ? `${s.cards.length} exact copies` : 'An exact copy') : `${s.cards.length} look the same (${s.sim}% match)`}</h3>
          <span className="muted">{i + 1} of {sets.length}</span>
          <button type="button" className="icon-btn" aria-label="Previous" disabled={!i || !!busy} onClick={() => go(i - 1)}><ChevronLeft size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Next" disabled={i >= sets.length - 1 || !!busy} onClick={() => go(i + 1)}><ChevronRight size={20} /></button>
        </header>

        <div className={`dup-grid${s.cards.length === 2 ? ' two' : ''}`}>
          {s.cards.map(c => <Picture key={c.id} c={c} on={picked.has(c.id)} best={hasBest && c === best} busy={!!busy} onPick={() => toggle(c.id)} />)}
        </div>

        <p className="dup-say" role="status">
          {busy || (!some ? 'Press the pictures you mean, then choose what happens to them.'
            : <>{!all && <span><b>Save</b> keeps {saving.keep.length} and deletes the other {saving.remove.length}{what(saving.remove)}.</span>} <span><b>Delete</b> removes {deleting.remove.length}{what(deleting.remove)}{all ? '. Nothing stays' : ` and keeps the other ${deleting.keep.length}`}.</span></>)}
        </p>
        {swap && !busy && (
          <label className="check-row dup-swap">
            <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />
            <span><b>If the one on {oldBoard} goes, put the kept one in its place</b><br /><span className="muted">With its hearts, tags, group and lock. Otherwise the kept one waits in the inbox.</span></span>
          </label>
        )}
        {err && <p className="gm-err" role="alert">{err}</p>}

        <div className="gm-acts dup-acts">
          <button type="button" className="btn" disabled={!!busy} onClick={keepAll}>Keep all {s.cards.length}</button>
          <button type="button" className="btn" disabled={!!busy || !hasBest} onClick={() => setPicked(new Set([best.id]))}>Select largest</button>
          <span className="push" />
          <button type="button" className="btn btn-ic" disabled={!!busy || cards.length < 2} title={cards.length < 2 ? 'Select 2 or more' : 'They become one picture with versions'} onClick={linkThem}><Layers size={16} /> Link{cards.length > 1 ? ` ${cards.length}` : ''}</button>
          <button type="button" className="btn btn-danger btn-ic" disabled={!!busy || !some} onClick={() => decide('delete')}><Trash2 size={16} /> Delete{some ? ` ${deleting.remove.length}` : ''}</button>
          <button type="button" className="btn btn-primary btn-ic" disabled={!!busy || !some || all} onClick={() => decide('save')}><Check size={16} /> Save{some ? ` ${saving.keep.length}` : ''}</button>
        </div>
        {easy.length > 1 && <button type="button" className="btn dup-all" disabled={!!busy} onClick={largestEverywhere}>Keep the largest in all {easy.length} sets that are practically identical</button>}
      </section>
    </div>
  );
}
