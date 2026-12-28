'use client';

import { useEffect, useRef } from 'react';
import { sourceOf } from '@/lib/flow-rules';

const IDLE = 30 * 60_000; // half an hour away and it's a new visit
const VISIT = 'g.visit', FROM = 'g.from';

/** Called on the sign-in page too: the site someone came from is only known on the first page they land on. */
export function noteArrival() {
  try {
    if (sessionStorage.getItem(FROM)) return;
    sessionStorage.setItem(FROM, sourceOf(document.referrer, window.location.host, window.matchMedia('(display-mode: standalone)').matches));
  } catch {}
}

function visit(): { id: string; fresh: boolean } {
  const now = Date.now();
  let id = '', last = 0;
  try { const v = JSON.parse(localStorage.getItem(VISIT) || '{}') as { id?: string; at?: number }; id = v.id || ''; last = v.at || 0; } catch {}
  const fresh = !id || now - last > IDLE;
  if (fresh) id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(VISIT, JSON.stringify({ id, at: now })); } catch {}
  return { id, fresh };
}

const send = (body: Record<string, unknown>) =>
  fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {});

/**
 * Tell the gallery which place is on screen, once someone has actually stayed there for a moment.
 * `place` is null while it isn't known, or when nothing should be recorded (an admin, a preview).
 */
export function useStep(place: string | null, note = '', found: number | null = null) {
  const told = useRef('');
  const waitForCount = (place === 'search' || place === 'smart') && found === null;

  useEffect(() => {
    if (!place) return;
    noteArrival();
    const key = `${place}\n${note}`;
    if (told.current === key) return;
    const t = setTimeout(() => {
      told.current = key;
      const v = visit();
      let src: string | null = null;
      if (v.fresh) try { src = sessionStorage.getItem(FROM) || 'direct'; sessionStorage.setItem(FROM, 'direct'); } catch {}
      void send({ op: 'step', step: { visit: v.id, place, note, found, src } });
    }, waitForCount ? 6000 : 1200);
    return () => clearTimeout(t);
  }, [place, note, found, waitForCount]);

  // when they put the page away: how long the last place was open
  const on = !!place;
  useEffect(() => {
    if (!on) return;
    const away = () => { if (document.hidden && told.current) void send({ op: 'leave', visit: visit().id }); };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [on]);
}
