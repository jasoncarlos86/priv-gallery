'use client';

import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export type ThemeChoice = 'auto' | 'light' | 'dark';
const KEY = 'g.theme';
const COLORS = { light: '#f2f4f7', dark: '#140e0f' };

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const read = (): ThemeChoice => {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; }
};
function apply(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')?.setAttribute('content', dark ? COLORS.dark : COLORS.light);
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>('auto');
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const sync = () => { const c = read(); setChoice(c); const d = c === 'dark' || (c === 'auto' && systemDark()); setDark(d); apply(d); };
    sync();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', sync);
    window.addEventListener('storage', sync);          // another tab
    window.addEventListener('gallery:theme', sync);    // another switch on this page
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('gallery:theme', sync);
    };
  }, []);

  /** Pass the point that was pressed: the new theme opens from there like a door letting light in. */
  const set = useCallback((next: ThemeChoice, from?: { x: number; y: number }) => {
    const change = () => {
      try { if (next === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch {}
      flushSync(() => window.dispatchEvent(new Event('gallery:theme')));
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
    const willBeDark = next === 'dark' || (next === 'auto' && systemDark());
    const same = willBeDark === (document.documentElement.dataset.theme === 'dark');
    if (same || !from || !doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
    const r = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
    doc.startViewTransition(change).ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${from.x}px ${from.y}px)`, `circle(${r}px at ${from.x}px ${from.y}px)`] },
        { duration: 520, easing: 'cubic-bezier(.3,.7,.2,1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
  }, []);

  return { choice, dark, set };
}

/** Where a click happened; for the keyboard, the middle of the button. */
export function pointOf(e: React.MouseEvent<HTMLElement>) {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const b = e.currentTarget.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}
