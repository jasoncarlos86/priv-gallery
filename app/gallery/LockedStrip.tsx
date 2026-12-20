'use client';

import { Lock } from 'lucide-react';
import type { Item } from './types';
import './locks.css';

/** The locked part of a section: one blurred row that fades out, and how many are locked. */
export default function LockedStrip({ items, onUnlock }: { items: Item[]; onUnlock: (it: Item) => void }) {
  const n = items.length;
  return (
    <button className="lstrip" onClick={() => onUnlock(items[0])} aria-label={`${n} locked ${n === 1 ? 'file' : 'files'}. Tap to unlock`}>
      <span className="lstrip-row" aria-hidden>
        {items.slice(0, 12).map(it => (
          <span key={it.id} className="lstrip-cell">
            {it.thumb && <img src={it.thumb} alt="" loading="lazy" draggable={false} />}
          </span>
        ))}
      </span>
      <span className="lstrip-label">
        <Lock size={15} /> {n} locked {n === 1 ? 'file' : 'files'} <span className="sub">· Tap to unlock</span>
      </span>
    </button>
  );
}