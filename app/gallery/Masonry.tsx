'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { tileRatio, type Density, type Item } from './types';
import { masonryLayout, columnsFor } from './masonry-layout';
export { columnsFor } from './masonry-layout';

/** Keep DOM/navigation order equal to feed order, even with uneven tile heights. */
export default function Masonry({ items, render, density }: {
  items: Item[];
  density: Density;
  render: (it: Item, i: number, ratio: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const gap = width < 600 ? 8 : 14;
  const layout = useMemo(() => width > 0
    ? masonryLayout(items.map(tileRatio), width, columnsFor(width, density), gap)
    : null, [items, width, density, gap]);

  return (
    <div ref={ref} className={`masonry${layout ? ' positioned' : ' pending-layout'}`} style={layout ? { height: layout.height } : undefined}>
      {items.map((it, i) => {
        const p = layout?.tiles[i];
        return <div key={it.id} className="masonry-slot" style={p ? { position: 'absolute', left: p.x, top: p.y, width: p.width, height: p.height } : undefined}>
          {render(it, i, tileRatio(it))}
        </div>;
      })}
    </div>
  );
}
