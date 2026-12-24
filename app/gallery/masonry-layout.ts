import type { Density } from './types';

export function columnsFor(width: number, density: Density): number {
  const target = density === 'compact' ? 155 : density === 'large' ? 330 : 235;
  const minimum = density === 'large' || width < 280 ? 1 : 2;
  return Math.max(minimum, Math.min(10, Math.round(width / target)));
}

/** Shortest-column placement. Appending tiles never changes existing positions. */
export function masonryLayout(ratios: number[], width: number, columns: number, gap: number) {
  const w = Math.max(1, (width - (columns - 1) * gap) / columns);
  const heights = Array<number>(columns).fill(0);
  const tiles = ratios.map(r => {
    const column = heights.indexOf(Math.min(...heights));
    const height = w * r;
    const tile = { x: column * (w + gap), y: heights[column], width: w, height };
    heights[column] += height + gap;
    return tile;
  });
  return { tiles, height: Math.max(0, ...heights) - (tiles.length ? gap : 0) };
}
