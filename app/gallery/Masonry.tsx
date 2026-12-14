'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { tileRatio, type Item } from './types';

function columnsFor(width: number): number {
  if (width < 420) return 2;
  if (width < 700) return 3;
  return Math.max(3, Math.min(7, Math.round(width / 240)));
}

/** Shortest column wins; placements never move as more items arrive. */
export default function Masonry({ items, render }: {
  items: Item[];
  render: (it: Item, i: number, ratio: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState(() =>
    typeof window === 'undefined' ? 3 : columnsFor(window.innerWidth - 32)
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width || 0;
      if (w) setCols(c => {
        const n = columnsFor(w);
        return n === c ? c : n;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const columns = useMemo(() => {
    const heights = new Array<number>(cols).fill(0);
    const out: { it: Item; i: number; r: number }[][] = Array.from({ length: cols }, () => []);
    const GAP = 0.04;
    items.forEach((it, i) => {
      const r = tileRatio(it);
      let c = 0;
      for (let k = 1; k < cols; k++) if (heights[k] < heights[c] - 1e-6) c = k;
      out[c].push({ it, i, r });
      heights[c] += r + GAP;
    });
    return out;
  }, [items, cols]);

  return (
    <div ref={ref} className="masonry">
      {columns.map((col, c) => (
        <div key={c} className="mcol">
          {col.map(({ it, i, r }) => render(it, i, r))}
        </div>
      ))}
    </div>
  );
}