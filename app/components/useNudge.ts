'use client';

import { useCallback, useEffect, useState } from 'react';

const KEY = 'g.uploaded', REST = 7 * 86_400_000;

/** A small shake now and then, so people notice they can add pictures too. Once they press it, it stays quiet for a week. */
export function useNudge(on: boolean): { shake: boolean; used: () => void } {
  const [shake, setShake] = useState(false);
  const [quiet, setQuiet] = useState(true);
  useEffect(() => {
    try { setQuiet(Date.now() - Number(localStorage.getItem(KEY) || 0) < REST); } catch { setQuiet(false); }
  }, []);
  useEffect(() => {
    if (!on || quiet) return;
    let off: ReturnType<typeof setTimeout> | undefined;
    const go = () => { if (document.hidden) return; setShake(true); off = setTimeout(() => setShake(false), 1000); };
    const first = setTimeout(go, 8000), t = setInterval(go, 45_000);
    return () => { clearTimeout(first); clearInterval(t); clearTimeout(off); };
  }, [on, quiet]);
  const used = useCallback(() => { setQuiet(true); setShake(false); try { localStorage.setItem(KEY, String(Date.now())); } catch {} }, []);
  return { shake, used };
}
