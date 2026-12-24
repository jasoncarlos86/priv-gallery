'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, MousePointerClick, X } from 'lucide-react';
import './tour.css';

export type TourStep = {
  id: string;
  /** The first of these that is on screen gets the light. None = a card in the middle. */
  target?: string;
  title: string;
  body: ReactNode;
  /** Runs before the step looks for its target (open something, scroll somewhere). */
  before?: () => void;
  /** The person does it themselves: the step moves on when this becomes true. */
  until?: () => boolean;
  /** Label for the button that does it for them. */
  doIt?: { label: string; run: () => void };
  /** Lets clicks through to the lit part without waiting for them. */
  live?: boolean;
  /** Shows a tile's hidden buttons while it is lit. */
  peek?: boolean;
  /** Replaces "Next". */
  nextLabel?: string;
  /** An extra button on the last card, e.g. on to the next page. */
  link?: { href: string; label: string };
};

type Box = { x: number; y: number; w: number; h: number; r: number };
const PAD = 8;
const keyOf = (name: string) => `g.tour.v2.${name}`;
export const tourSeen = (name: string) => { try { return !!localStorage.getItem(keyOf(name)); } catch { return true; } };
const markSeen = (name: string) => { try { localStorage.setItem(keyOf(name), '1'); } catch {} };

function find(target?: string): HTMLElement | null {
  if (!target) return null;
  for (const el of document.querySelectorAll<HTMLElement>(target)) {
    const r = el.getBoundingClientRect();
    if (r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden') return el;
  }
  return null;
}

/**
 * A guided tour on the real page: the room goes dark, one thing at a time is lit, and a card next to it
 * says what it does. Some steps wait for the person to try it. Steps whose target isn't there are skipped,
 * so the same list works for every kind of account and screen.
 */
export default function Tour({ name, steps, auto = true, ready = true }: { name: string; steps: TourStep[]; auto?: boolean; ready?: boolean }) {
  const [i, setI] = useState<number | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [shown, setShown] = useState(false);
  const dir = useRef(1);
  const card = useRef<HTMLDivElement>(null);
  const lit = useRef<HTMLElement | null>(null);
  const from = useRef<HTMLElement | null>(null);
  const list = useRef(steps);
  list.current = steps;

  const finish = useCallback(() => {
    markSeen(name);
    setI(null); setBox(null); setAt(null); setShown(false);
    from.current?.focus?.({ preventScroll: true });
  }, [name]);
  const go = useCallback((d: number) => {
    dir.current = d;
    setShown(false);
    setI(n => {
      if (n === null) return n;
      const to = n + d;
      return to < 0 ? 0 : to;
    });
  }, []);

  /* start: by itself on a first visit (after any welcome window is gone), or when asked */
  useEffect(() => {
    const start = () => { from.current = document.activeElement as HTMLElement | null; dir.current = 1; setShown(false); setI(0); };
    window.addEventListener('gallery:tour', start);
    let t: ReturnType<typeof setInterval> | undefined;
    const asked = new URLSearchParams(window.location.search).get('tour') === '1';
    if (asked) {
      const u = new URL(window.location.href); u.searchParams.delete('tour');
      window.history.replaceState(window.history.state, '', u);
    }
    if (ready && (asked || (auto && !tourSeen(name)))) {
      t = setInterval(() => {
        if (document.hidden || document.querySelector('.wl, .gm, .lb, .menu')) return;
        clearInterval(t); start();
      }, 700);
    }
    return () => { window.removeEventListener('gallery:tour', start); clearInterval(t); };
  }, [auto, name, ready]);

  useEffect(() => { if (i !== null && i >= steps.length) finish(); }, [i, steps.length, finish]);

  /* each step: find its target, then keep the light on it while the page moves */
  useEffect(() => {
    if (i === null) return;
    const step = list.current[i];
    if (!step) return;
    step.before?.();
    let raf = 0, alive = true, scrolled = false;
    const t0 = performance.now();
    lit.current = null;
    const tick = () => {
      if (!alive) return;
      raf = requestAnimationFrame(tick);
      if (step.until?.()) { alive = false; go(1); return; }
      if (!step.target) { setBox(null); setShown(true); return; }
      const el = lit.current?.isConnected ? lit.current : find(step.target);
      if (!el) {
        if (performance.now() - t0 > 2200) { alive = false; go(i === 0 ? 1 : dir.current); }
        return;
      }
      if (lit.current !== el) { lit.current?.classList.remove('tour-peek'); lit.current = el; if (step.peek) el.classList.add('tour-peek'); }
      const r = el.getBoundingClientRect();
      if (!scrolled) {
        scrolled = true;
        const tall = r.height > innerHeight * .7;
        if (r.top < 70 || r.bottom > innerHeight - (innerWidth < 761 ? 90 : 20)) {
          el.scrollIntoView({ block: tall ? 'start' : 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
      }
      const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 14, Math.min(r.width, r.height) / 2) + PAD;
      const x = Math.max(6, r.left - PAD), y = Math.max(6, r.top - PAD);
      const next = { x, y, w: Math.min(innerWidth - 6, r.right + PAD) - x, h: Math.min(innerHeight - 6, r.bottom + PAD) - y, r: radius };
      setBox(b => (b && Math.abs(b.x - next.x) + Math.abs(b.y - next.y) + Math.abs(b.w - next.w) + Math.abs(b.h - next.h) < .6 ? b : next));
      setShown(true);
    };
    tick();
    return () => { alive = false; cancelAnimationFrame(raf); lit.current?.classList.remove('tour-peek'); };
  }, [i, go]);

  /* the card goes where there is most room, and never covers what it talks about */
  useLayoutEffect(() => {
    const c = card.current;
    if (!c || i === null) return;
    const place = () => {
      const W = innerWidth, H = innerHeight, w = c.offsetWidth, h = c.offsetHeight, gap = 16;
      if (!box) return setAt({ x: (W - w) / 2, y: (H - h) / 2 });
      const fit = (n: number, max: number) => Math.min(Math.max(12, n), Math.max(12, max - 12));
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      if (W >= 761) {
        if (W - (box.x + box.w) > w + gap + 12 && box.w < W * .6) return setAt({ x: box.x + box.w + gap, y: fit(cy - h / 2, H - h) });
        if (H - (box.y + box.h) > h + gap + 12) return setAt({ x: fit(cx - w / 2, W - w), y: box.y + box.h + gap });
        if (box.x > w + gap + 12) return setAt({ x: box.x - w - gap, y: fit(cy - h / 2, H - h) });
        if (box.y > h + gap + 12) return setAt({ x: fit(cx - w / 2, W - w), y: box.y - h - gap });
        return setAt({ x: W - w - 24, y: H - h - 24 });
      }
      // phones: above or below, whichever has room
      const below = H - (box.y + box.h);
      setAt({ x: (W - w) / 2, y: below > h + gap + 8 ? box.y + box.h + gap : box.y > h + gap + 8 ? box.y - h - gap : cy > H / 2 ? 12 : H - h - 12 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [box, i, shown]);

  const step = i === null ? null : steps[i];
  const open = !!step;
  const free = !!step && (!!step.until || !!step.live);

  useEffect(() => {
    if (shown) card.current?.querySelector<HTMLElement>('[data-main]')?.focus({ preventScroll: true });
  }, [shown, i]);

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      const inCard = card.current?.contains(e.target as Node);
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'Escape') { stop(); finish(); }
      else if (e.key === 'ArrowRight' && !step?.until) { stop(); go(1); }
      else if (e.key === 'ArrowLeft') { stop(); if (!step?.until) go(-1); }
      else if (e.key === 'Tab') {
        const nodes = [...(card.current?.querySelectorAll<HTMLElement>('button,a') ?? [])];
        if (free && lit.current) nodes.push(...(lit.current.matches('button,a') ? [lit.current] : [...lit.current.querySelectorAll<HTMLElement>('button,a')].slice(0, 6)));
        if (!nodes.length) return;
        stop();
        const at = nodes.indexOf(document.activeElement as HTMLElement);
        nodes[(at + (e.shiftKey ? -1 : 1) + nodes.length) % nodes.length].focus();
      } else if (!inCard && !free) stop();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open, finish, go, free, step]);

  if (!step || i === null) return null;
  const last = i === steps.length - 1;
  const b = box;

  return (
    <div className="tour" data-step={step.id}>
      {b ? (
        <>
          <span className="tour-block" style={{ inset: `0 0 auto 0`, height: b.y }} />
          <span className="tour-block" style={{ top: b.y + b.h, left: 0, right: 0, bottom: 0 }} />
          <span className="tour-block" style={{ top: b.y, left: 0, width: b.x, height: b.h }} />
          <span className="tour-block" style={{ top: b.y, left: b.x + b.w, right: 0, height: b.h }} />
          {!free && <span className="tour-block" style={{ top: b.y, left: b.x, width: b.w, height: b.h }} />}
          <span className={`tour-light${free ? ' free' : ''}`} style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderRadius: b.r }} />
        </>
      ) : <span className="tour-block tour-dark" />}

      <div
        ref={card}
        className={`tour-card${step.target ? '' : ' big'}${shown && at ? ' on' : ''}`}
        style={at ? { left: at.x, top: at.y } : undefined}
        role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
      >
        <div className="tour-film" aria-hidden>{steps.map((s, n) => <i key={s.id} className={n < i ? 'done' : n === i ? 'now' : ''} />)}</div>
        <button type="button" className="tour-x" onClick={finish} aria-label="Close the tour"><X size={18} /></button>
        <h3 id="tour-title">{step.title}</h3>
        <div id="tour-body" className="tour-body">{step.body}</div>
        {step.until && <p className="tour-try"><MousePointerClick size={18} /> Your turn. Try it now.</p>}
        <div className="tour-acts">
          {i > 0 && !step.until && <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label="Back"><ArrowLeft size={20} /></button>}
          <span className="tour-n">{i + 1} of {steps.length}</span>
          {i === 0 && <button type="button" className="btn btn-quiet" onClick={finish}>Not now</button>}
          {step.link && <a className="btn" href={step.link.href} onClick={() => markSeen(name)}>{step.link.label}</a>}
          {step.until
            ? <button type="button" className="btn" data-main onClick={step.doIt?.run ?? (() => go(1))}>{step.doIt?.label ?? 'Skip this'}</button>
            : <button type="button" className="btn btn-primary" data-main onClick={() => (last ? finish() : go(1))}>{step.nextLabel ?? (last ? 'Start exploring' : 'Next')}{!last && <ArrowRight size={17} />}</button>}
        </div>
      </div>
      <span className="sr" role="status">{step.title}</span>
    </div>
  );
}
