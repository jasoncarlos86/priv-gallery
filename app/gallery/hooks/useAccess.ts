'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HEARTBEAT, MIN_CHECK_GAP, watermark, pauseAll, type Me } from '../types';

/**
 * Who is looking, and whether they still may: checks /api/me on a heartbeat, when the tab comes back
 * and when the account expires; signs out with "Your access has ended" when it's gone.
 * Also the view-only protections (no copy/save, watermark, blur when the window loses focus).
 */
export function useAccess() {
  const [me, setMe] = useState<Me | null>(null);
  const [ended, setEnded] = useState(false);
  const [shield, setShield] = useState(false);
  const endedRef = useRef(false);
  const lastCheckRef = useRef(0);

  const kick = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    document.querySelectorAll('video, audio').forEach(el => {
      const m = el as HTMLMediaElement;
      try { m.pause(); m.removeAttribute('src'); m.load(); } catch {}
    });
    setEnded(true);
    try { sessionStorage.removeItem('g.scroll'); } catch {}
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setTimeout(() => window.location.replace('/login?ended=1'), 2500);
  }, []);

  const checkAccess = useCallback(async (force = false) => {
    if (endedRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < MIN_CHECK_GAP) return;
    lastCheckRef.current = now;
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { kick(); return; }
      if (r.ok) {
        const d: Me = await r.json();
        setMe(prev =>
          prev &&
          prev.username === d.username &&
          prev.role === d.role &&
          prev.expiresAt === d.expiresAt &&
          prev.restricted === d.restricted &&
          prev.resting === d.resting
            ? prev
            : d
        );
      }
    } catch {
      // a network blip is not a reason to sign anyone out
    }
  }, [kick]);

  useEffect(() => { void checkAccess(true); }, [checkAccess]);

  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void checkAccess(); }, HEARTBEAT);
    const onBack = () => { if (!document.hidden) void checkAccess(true); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [checkAccess]);

  useEffect(() => {
    if (!me?.expiresAt) return;
    const ms = new Date(me.expiresAt).getTime() - Date.now() + 1500;
    if (ms > 2_000_000_000) return;
    const t = setTimeout(() => void checkAccess(true), Math.max(0, ms));
    return () => clearTimeout(t);
  }, [me?.expiresAt, checkAccess]);

  /* device facts, once per page load */
  useEffect(() => {
    if (!me) return;
    try {
      const info = {
        screen: `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        lang: navigator.language,
        touch: (navigator.maxTouchPoints || 0) > 0,
        app: window.matchMedia('(display-mode: standalone)').matches
      };
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'device', info })
      }).catch(() => {});
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.username]);

  const isAdmin = me?.role === 'admin';
  const restricted = !!me && me.role !== 'admin' && me.restricted === true;

  /* view-only protections */
  useEffect(() => {
    document.body.classList.toggle('vo', restricted);
    return () => document.body.classList.remove('vo');
  }, [restricted]);

  useEffect(() => {
    if (!restricted) return;
    const block = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('textarea, input')) return;
      e.preventDefault();
    };
    const keys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'p')) e.preventDefault();
    };
    const prtsc = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen') navigator.clipboard?.writeText(' ').catch(() => {});
    };
    document.addEventListener('contextmenu', block, true);
    document.addEventListener('dragstart', block, true);
    document.addEventListener('copy', block, true);
    document.addEventListener('keydown', keys, true);
    document.addEventListener('keyup', prtsc, true);
    return () => {
      document.removeEventListener('contextmenu', block, true);
      document.removeEventListener('dragstart', block, true);
      document.removeEventListener('copy', block, true);
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('keyup', prtsc, true);
    };
  }, [restricted]);

  useEffect(() => {
    if (!restricted) { setShield(false); return; }
    const on = () => { setShield(true); pauseAll(); };
    const off = () => { if (!document.hidden) setShield(false); };
    const vis = () => (document.hidden ? on() : off());
    window.addEventListener('blur', on);
    window.addEventListener('focus', off);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('blur', on);
      window.removeEventListener('focus', off);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [restricted]);

  const wmUrl = useMemo(
    () => (restricted && me ? watermark(`${me.username} · ${new Date().toLocaleDateString()}`) : ''),
    [restricted, me]
  );

  return { me, isAdmin, restricted, ended, endedRef, kick, checkAccess, shield, wmUrl };
}