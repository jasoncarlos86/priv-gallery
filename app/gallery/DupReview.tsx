'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { fmtSize } from './types';
import type { Dup } from './hooks/useInboxDupes';
import './dup-review.css';

type Side = Dup['file'];
const pixels = (f: Side) => (f.width ?? 0) * (f.height ?? 0);

function Picture({ f, head, plus }: { f: Side; head: string; plus: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [f.id]);
  return (
    <figure>
      <figcaption><b>{head}</b><span>{f.waiting ? 'In the inbox' : `On ${f.board}`}</span></figcaption>
      <a href={f.view} target="_blank" rel="noopener noreferrer" title="Open in full size">
        {f.media === 'video' ? <video key={f.id} src={f.view} controls muted playsInline preload="metadata" />
          : bad ? <span className="muted">The picture can’t be shown just now</span> : <img src={f.view} alt="" onError={() => setBad(true)} />}
      </a>
      <p>{[f.width && f.height ? `${f.width} × ${f.height}` : '', fmtSize(f.size), f.created ? new Date(f.created).toLocaleDateString() : ''].filter(Boolean).join(' · ')}{plus && <em>{plus}</em>}</p>
    </figure>
  );
}

/** One question at a time: the new file beside the one that is already here. */
export default function DupReview({ list, start, onClose, onDecided }: {
  list: Dup[]; start: string; onClose: () => void; onDecided: (ids: string[], deleted: boolean) => void;
}) {
  const [at, setAt] = useState(() => Math.max(0, list.findIndex(d => d.file.id === start)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const i = Math.min(at, list.length - 1), d = list[i];
  const exact = list.filter(x => x.kind === 'exact');

  useEffect(() => { if (!list.length) onClose(); }, [list.length, onClose]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
      if (e.key === 'ArrowLeft') setAt(Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setAt(Math.min(list.length - 1, i + 1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [i, list.length, busy, onClose]);
  if (!d) return null;

  async function decide(ids: string[], remove: boolean) {
    setBusy(true); setErr('');
    try {
      const done: string[] = []; let problem = '';
      for (let n = 0; n < ids.length; n += 100) {
        const part = ids.slice(n, n + 100);
        const r = await fetch(remove ? '/api/admin/inbox' : '/api/admin/inbox/duplicates', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: remove ? 'discard' : 'keep', ids: part })
        });
        const x = (await r.json().catch(() => ({}))) as { discardedIds?: string[]; failed?: { error: string }[]; error?: string };
        if (!r.ok) { problem = x.error || 'Could not save that'; break; }
        done.push(...(remove ? x.discardedIds ?? [] : part));
        if (x.failed?.length) problem = `${x.failed.length} could not be deleted: ${x.failed[0].error}`;
      }
      if (done.length) onDecided(done, remove);
      if (problem) setErr(problem);
    } catch { setErr('Could not reach the server. Try again.'); }
    setBusy(false);
  }
  const deleteExact = () => {
    if (window.confirm(`Delete ${exact.length} exact ${exact.length === 1 ? 'copy' : 'copies'} from the inbox for good? The ones already in the gallery stay.`)) void decide(exact.map(x => x.file.id), true);
  };
  const more = pixels(d.file) > pixels(d.other) * 1.05 ? 'Larger' : '', less = pixels(d.other) > pixels(d.file) * 1.05 ? 'Larger' : '';

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <section className="gm-sheet dup-sheet" role="dialog" aria-modal="true" aria-label="Decide about duplicates" onClick={e => e.stopPropagation()}>
        <header>
          <h3 className="sheet-title"><Copy size={20} /> {d.kind === 'exact' ? 'An exact copy' : `Looks the same (${d.sim}% match)`}</h3>
          <span className="muted">{i + 1} of {list.length}</span>
          <button type="button" className="icon-btn" aria-label="Previous" disabled={!i} onClick={() => setAt(i - 1)}><ChevronLeft size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Next" disabled={i >= list.length - 1} onClick={() => setAt(i + 1)}><ChevronRight size={20} /></button>
        </header>
        <div className="dup-two">
          <Picture f={d.file} head="Just came in" plus={more} />
          <Picture f={d.other} head={d.other.waiting ? 'Came in earlier' : 'Already in the gallery'} plus={less} />
        </div>
        {err && <p className="gm-err" role="alert">{err}</p>}
        <div className="gm-acts">
          {exact.length > 1 && <button type="button" className="btn dup-all" disabled={busy} onClick={deleteExact}>Delete all {exact.length} exact copies</button>}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void decide([d.file.id], false)}>Keep both</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void decide([d.file.id], true)}>{busy ? 'Working…' : 'Delete the new one'}</button>
        </div>
      </section>
    </div>
  );
}
