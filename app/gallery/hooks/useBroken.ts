'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Pictures this browser could not load. They leave the feed at once; the server looks for itself and keeps them out until they are back. */
export function useBroken(resetKey: string) {
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const waiting = useRef<Set<string>>(new Set()), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { setBroken(b => (b.size ? new Set() : b)); }, [resetKey]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onBroken = useCallback((id: string) => {
    if (!navigator.onLine) return; // our own connection, not the picture
    setBroken(b => (b.has(id) ? b : new Set(b).add(id)));
    waiting.current.add(id);
    timer.current ??= setTimeout(() => {
      timer.current = undefined;
      const ids = [...waiting.current].slice(0, 24); ids.forEach(x => waiting.current.delete(x));
      void fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'broken', ids }) }).catch(() => {});
    }, 1200);
  }, []);
  return { broken, onBroken };
}
