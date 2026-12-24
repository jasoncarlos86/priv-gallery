'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, Maximize2, Pause, Play, X } from 'lucide-react';
import { prettyName, type Item } from './types';
import './reel.css';

const SECONDS = 5;

/** Today's reel: ten pictures you haven't opened, one after the other. Hold to pause, tap the sides to move. */
export default function Reel({ items, isFav, onFav, onSave, onOpen, onClose }: {
  items: Item[];
  isFav: (id: string) => boolean;
  onFav: (it: Item) => void;
  onSave?: (it: Item) => void;
  onOpen: (it: Item) => void;
  onClose: () => void;
}) {
  const [n, setN] = useState(0);
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const down = useRef(0);
  const it = items[n];
  const over = n >= items.length;
  const still = held || paused || (!!it && ready !== it.id);

  const move = useCallback((d: number) => setN(x => Math.max(0, Math.min(items.length, x + d))), [items.length]);

  useEffect(() => {
    root.current?.focus();
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (document.querySelector('.gm')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowLeft') move(-1);
      else if (e.key.toLowerCase() === 'p') setPaused(x => !x);
      else if (e.key === 'Tab') {
        const nodes = [...(root.current?.querySelectorAll<HTMLElement>('button:not([tabindex="-1"])') ?? [])];
        const at = nodes.indexOf(document.activeElement as HTMLElement);
        nodes[(at + (e.shiftKey ? -1 : 1) + nodes.length) % nodes.length]?.focus();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [move, onClose]);

  const release = (d: number) => { setHeld(false); if (Date.now() - down.current < 280) move(d); };
  const hold = () => { down.current = Date.now(); setHeld(true); };

  return (
    <div className="reel" role="dialog" aria-modal="true" aria-label="Today’s reel" ref={root} tabIndex={-1}>
      {it && <img className="reel-glow" src={it.thumb} alt="" aria-hidden key={`g${it.id}`} />}
      <div className="reel-bars" aria-hidden>
        {items.map((x, i) => <i key={x.id} className={i < n ? 'done' : ''}>{i === n && <b key={it?.id} style={{ animationDuration: `${SECONDS}s`, animationPlayState: still ? 'paused' : 'running' }} onAnimationEnd={() => move(1)} />}</i>)}
      </div>
      <button type="button" className="icon-btn reel-x" onClick={onClose} aria-label="Close"><X size={24} /></button>
      {over ? (
        <div className="reel-end">
          <div className="tour-fan" aria-hidden>{items.slice(-5).map((x, i) => <i key={x.id} style={{ backgroundImage: `url("${x.thumb}")`, transform: `rotate(${(i - 2) * 13}deg)`, animationDelay: `${i * 60}ms` }} />)}</div>
          <h2>That’s today’s reel</h2>
          <p>Ten more tomorrow, picked from what you haven’t opened yet.</p>
          <div><button type="button" className="btn" onClick={() => setN(0)}>Watch again</button><button type="button" className="btn btn-primary" onClick={onClose}>Back to the gallery</button></div>
        </div>
      ) : (
        <>
          <img key={it.id} className="reel-pic" src={it.view} alt={prettyName(it.name)} draggable={false} onLoad={() => setReady(it.id)} onError={() => move(1)} />
          <button type="button" tabIndex={-1} className="reel-tap l" aria-label="Previous" onPointerDown={hold} onPointerUp={() => release(-1)} onPointerCancel={() => setHeld(false)} onContextMenu={e => e.preventDefault()} />
          <button type="button" tabIndex={-1} className="reel-tap r" aria-label="Next" onPointerDown={hold} onPointerUp={() => release(1)} onPointerCancel={() => setHeld(false)} onContextMenu={e => e.preventDefault()} />
          <div className="reel-foot">
            <div><b>{prettyName(it.name)}</b><small>{it.reason?.replace(/[-_]+/g, ' ')}</small></div>
            <button type="button" className="icon-btn" onClick={() => setPaused(x => !x)} aria-label={paused ? 'Play' : 'Pause'}>{paused ? <Play size={22} /> : <Pause size={22} />}</button>
            <button type="button" className="icon-btn" onClick={() => onOpen(it)} aria-label="Open this picture"><Maximize2 size={21} /></button>
            <button type="button" className={`icon-btn${isFav(it.id) ? ' red' : ''}`} aria-pressed={undefined} onClick={() => onFav(it)} aria-label={isFav(it.id) ? 'Remove from Favourites' : 'Add to Favourites'}><Heart size={23} fill={isFav(it.id) ? 'currentColor' : 'none'} /></button>
            {onSave && <button type="button" className="btn btn-primary" onClick={() => onSave(it)}>Save</button>}
          </div>
        </>
      )}
    </div>
  );
}
