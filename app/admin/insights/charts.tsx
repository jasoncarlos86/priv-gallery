'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { hourName, LEFT, WEEKDAYS, type FlowMap } from '@/lib/insight-rules';

export const day = (d: number, long = false) =>
  new Date(d * 86_400_000).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}) });
export const n1 = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 1 : 0 });
export const pct = (n: number) => `${Math.round(n * 100)}%`;
export function mins(m: number): string {
  if (m <= 0) return '0 min';
  if (m < 1) return `${Math.max(1, Math.round(m * 60))} s`;
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return r === 60 ? `${h + 1} h` : r ? `${h} h ${r} min` : `${h} h`;
}
/** How long a visit was: one lone event has no length to show. */
export const stay = (m: number) => (m < 1 ? 'under 1 min' : mins(m));
export const many = (n: number, one: string, more = `${one}s`) => `${n1(n)} ${n === 1 ? one : more}`;

export function Panel({ title, note, wide, children }: { title: string; note?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`panel${wide ? ' in-wide' : ''}`}>
      <div className="in-head"><h2>{title}</h2>{note && <p className="muted">{note}</p>}</div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="muted in-empty">{children}</p>;

/** A list of names with a bar each: how much of the biggest one it is. */
export function Rows({ rows, unit, max }: { rows: { name: ReactNode; n: number; text?: string; sub?: string }[]; unit?: string; max?: number }) {
  const top = Math.max(max ?? 0, ...rows.map(r => r.n), 0) || 1;
  return (
    <ul className="in-rows">
      {rows.map((r, i) => (
        <li key={i}>
          <span className="nm">{r.name}{r.sub && <small>{r.sub}</small>}</span>
          <span className="val">{r.text ?? `${n1(r.n)}${unit ? ` ${unit}` : ''}`}</span>
          <span className="bar"><i style={{ width: `${(r.n / top) * 100}%` }} /></span>
        </li>
      ))}
    </ul>
  );
}

/** One column per day or week. */
export function Columns({ rows, label }: { rows: { key: string; n: number; tip: string }[]; label: string }) {
  const top = Math.max(1, ...rows.map(r => r.n));
  return (
    <div className="in-cols" role="img" aria-label={label}>
      <span className="top">{n1(top)}</span>
      <div className="plot" style={{ gap: rows.length > 60 ? 1 : 2 }}>
        {rows.map((r, i) => (
          <span key={r.key} className={`c${i < rows.length / 4 ? ' l' : i > rows.length * 0.75 ? ' r' : ''}`} data-tip={r.tip}><i style={{ height: `${(r.n / top) * 100}%` }} /></span>
        ))}
      </div>
      <div className="x"><span>{rows[0]?.key}</span><span>{rows.at(-1)?.key}</span></div>
    </div>
  );
}

const shade = (v: number, top: number) => (v ? `color-mix(in oklab, var(--lens) ${Math.round(18 + (v / top) * 82)}%, var(--card))` : 'var(--muted)');

export function WeekMap({ grid }: { grid: number[][] }) {
  const top = Math.max(1, ...grid.flat());
  return (
    <div className="in-scroll">
      <div className="in-week" role="img" aria-label="How many visits, for each hour of the week">
        {grid.map((row, d) => (
          <div key={d} className="r">
            <span className="d">{WEEKDAYS[d].slice(0, 3)}</span>
            {row.map((v, h) => (
              <span key={h} className={`h${h < 6 ? ' l' : h > 17 ? ' r' : ''}`} style={{ background: shade(v, top) }} data-tip={`${WEEKDAYS[d]}, ${hourName(h)}: ${many(v, 'visit')}`} />
            ))}
          </div>
        ))}
        <div className="r x"><span className="d" />{grid[0].map((_, h) => <span key={h} className="hx">{h % 6 === 0 ? hourName(h) : ''}</span>)}</div>
      </div>
      <Scale top={top} unit="visits" />
    </div>
  );
}

export function Scale({ top, unit }: { top: number; unit: string }) {
  return (
    <div className="in-scale muted">none {[0, 0.25, 0.5, 0.75, 1].map(v => <i key={v} style={{ background: v ? shade(v, 1) : 'var(--muted)' }} />)} {n1(top)} {unit}</div>
  );
}

/** Who was here on which day: a row per person. */
export function Presence({ people, from }: { people: { name: string; days: number[] }[]; from: number }) {
  const top = Math.max(1, ...people.flatMap(p => p.days)), len = people[0]?.days.length ?? 0;
  return (
    <div className="in-scroll">
      <div className="in-pres" style={{ minWidth: 110 + len * 9 }}>
        {people.map(p => (
          <div key={p.name} className="r">
            <span className="d" title={p.name}>{p.name}</span>
            {p.days.map((v, i) => (
              <span key={i} className={`h${i < len / 4 ? ' l' : i > len * 0.75 ? ' r' : ''}`} style={{ background: shade(v, top) }} data-tip={`${day(from + i, true)}: ${many(v, 'visit')}`} />
            ))}
          </div>
        ))}
        <div className="r x"><span className="d" /><span className="ends"><span>{day(from)}</span><span>{day(from + len - 1)}</span></span></div>
      </div>
      <Scale top={top} unit="visits in a day" />
    </div>
  );
}

export const Hours = ({ hours }: { hours: number[] }) => {
  const top = Math.max(1, ...hours);
  return (
    <div className="in-hours">
      <div className="r">{hours.map((v, h) => <span key={h} className={`h${h < 6 ? ' l' : h > 17 ? ' r' : ''}`} style={{ background: shade(v, top) }} data-tip={`${hourName(h)}: ${many(v, 'visit')}`} />)}</div>
      <div className="ends muted"><span>midnight</span><span>noon</span><span>midnight</span></div>
    </div>
  );
};

/** Where visits go, stop by stop. Band width = number of visits; press or point at a place to follow it. */
export function FlowChart({ map, heads }: { map: FlowMap; heads: string[] }) {
  const [on, setOn] = useState<string | null>(null);
  const W = 1000, NODE = 10, GAP = 26, HEAD = 34;
  const { nodes, bands, H } = useMemo(() => {
    const cols = map.columns, most = Math.max(...cols.map(c => c.length)), room = Math.max(220, most * 46);
    const unit = Math.min(...cols.map(c => (room - (c.length - 1) * GAP) / c.reduce((a, x) => a + x.n, 0)));
    const step = cols.length > 1 ? (W - 150 - NODE) / (cols.length - 1) : 0;
    const nodes = new Map<string, { x: number; y: number; h: number; name: string; n: number; col: number; out: number; in: number }>();
    cols.forEach((c, col) => {
      let y = HEAD;
      for (const x of c) { const h = Math.max(3, x.n * unit); nodes.set(`${col}\n${x.name}`, { x: col * step, y, h, name: x.name, n: x.n, col, out: 0, in: 0 }); y += h + GAP; }
    });
    const order = (col: number, name: string) => cols[col].findIndex(x => x.name === name);
    const bands = [...map.links].sort((a, b) => order(a.col, a.from) - order(b.col, b.from) || order(a.col + 1, a.to) - order(b.col + 1, b.to)).flatMap(l => {
      const a = nodes.get(`${l.col}\n${l.from}`), b = nodes.get(`${l.col + 1}\n${l.to}`);
      if (!a || !b) return [];
      const h = Math.max(1.5, l.n * unit), y1 = a.y + a.out, y2 = b.y + b.in, x1 = a.x + NODE + 1, x2 = b.x - 1, m = (x1 + x2) / 2;
      a.out += l.n * unit; b.in += l.n * unit;
      return [{ ...l, key: `${l.col}\n${l.from}\n${l.to}`, d: `M${x1},${y1}C${m},${y1} ${m},${y2} ${x2},${y2}V${y2 + h}C${m},${y2 + h} ${m},${y1 + h} ${x1},${y1 + h}Z` }];
    });
    return { nodes: [...nodes.entries()], bands, H: Math.max(...[...nodes.values()].map(n => n.y + n.h)) + 16 };
  }, [map]);

  const lit = (b: (typeof bands)[number]) => on === null || on === b.key || on === `${b.col}\n${b.from}` || on === `${b.col + 1}\n${b.to}`;
  const band = bands.find(b => b.key === on), node = nodes.find(([k]) => k === on)?.[1];
  const words = band ? `${band.from} → ${band.to}: ${many(band.n, 'visit')}`
    : node ? `${node.name}: ${many(node.n, 'visit')} (${pct(node.n / map.visits)})` : 'Point at a band or a place to see how many visits it is.';
  return (
    <div className="in-flow">
      <p className="say" aria-live="polite">{words}</p>
      <div className="in-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Paths of visits through the gallery, stop by stop" onMouseLeave={() => setOn(null)}>
          {map.columns.map((_, c) => <text key={c} className="head" x={nodes.find(([, n]) => n.col === c)?.[1].x} y={16}>{heads[c]}</text>)}
          {bands.map(b => <path key={b.key} d={b.d} className={`band${b.to === LEFT ? ' gone' : ''}${lit(b) ? '' : ' dim'}`} onMouseEnter={() => setOn(b.key)} onClick={() => setOn(b.key)} />)}
          {nodes.map(([k, n]) => (
            <g key={k} onMouseEnter={() => setOn(k)} onClick={() => setOn(k)}>
              <rect x={n.x} y={n.y} width={NODE} height={n.h} rx={3} className={n.name === LEFT ? 'gone' : ''} />
              <rect x={n.x - 4} y={n.y - 8} width={150} height={Math.max(24, n.h + 14)} fill="transparent" />
              <text x={n.x + NODE + 7} y={n.y + Math.min(n.h / 2, 60) + 5}>{n.name.length > 17 ? `${n.name.slice(0, 16)}…` : n.name}<tspan className="c" dx={6}>{n.n}</tspan></text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
