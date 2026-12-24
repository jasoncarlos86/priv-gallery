'use client';

/** The board used last: one press of Save goes there. */
export type LastBoard = { id: string; name: string };
const KEY = 'g.lastBoard';

export function lastBoard(): LastBoard | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as LastBoard | null;
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? v : null;
  } catch { return null; }
}
export function setLastBoard(b: LastBoard | null) {
  try { if (b) localStorage.setItem(KEY, JSON.stringify({ id: b.id, name: b.name })); else localStorage.removeItem(KEY); } catch {}
}
