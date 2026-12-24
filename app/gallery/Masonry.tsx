'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { tileRatio, type Density, type Item } from './types';

export function columnsFor(width: number, density: Density): number {
  const target = density === 'compact' ? 155 : density === 'large' ? 330 : 240;
  return Math.max(density === 'large' ? 1 : 2, Math.min(10, Math.round(width / target)));
}

/** Shortest column wins; placements never move as more items arrive. */
export default function Masonry({ items, render, density }: {
  items: Item[];
  density: Density;
  render: (it: Item, i: number, ratio: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState(() =>
    3
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setCols(columnsFor(el.clientWidth, density));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width || 0;
      if (w) setCols(c => {
        const n = columnsFor(w, density);
        return n === c ? c : n;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [density]);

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