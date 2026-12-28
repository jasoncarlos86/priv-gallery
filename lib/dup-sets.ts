/* The review of duplicates: which files belong to one question, and what an answer does. No database, so it can be tested. */

export type Side = {
  id: string; name: string; media: string; size: number | null; width: number | null; height: number | null;
  thumb: string; view: string; created: string | null; waiting: boolean; board: string; folder: string;
  /** Linked as versions of each other: the same group. */
  group: string | null; main: boolean; locked: 'lock' | 'hide' | null;
};
export type Pair = { kind: 'exact' | 'look'; sim: number; file: Side; other: Side };
/** One picture in the question: a single file, or files that are linked as versions and act as one. */
export type Card = { id: string; top: Side; files: Side[] };
export type DupSet = { id: string; exact: boolean; sim: number; cards: Card[] };

const pixels = (f: Side) => (f.width ?? 0) * (f.height ?? 0);
/** Largest first; when equal, the one that is already on a board. */
export const bySize = (a: Side, b: Side) =>
  pixels(b) - pixels(a) || Number(a.waiting) - Number(b.waiting) || (b.size ?? 0) - (a.size ?? 0) || (a.id < b.id ? -1 : 1);

/** A looks like B and B looks like C: one question with three pictures. */
export function buildSets(pairs: Pair[]): DupSet[] {
  const up = new Map<string, string>(), side = new Map<string, Side>();
  const top = (k: string): string => { let x = k; while (up.get(x) !== x) x = up.get(x)!; up.set(k, x); return x; };
  const add = (k: string) => { if (!up.has(k)) up.set(k, k); };
  const join = (a: string, b: string) => { add(a); add(b); up.set(top(b), top(a)); };
  for (const p of pairs) {
    for (const f of [p.file, p.other]) { side.set(f.id, f); add(f.id); if (f.group) join(f.id, 'g:' + f.group); }
    join(p.file.id, p.other.id);
  }
  const sets = new Map<string, DupSet>();
  for (const p of pairs) {
    const k = top(p.file.id), s = sets.get(k);
    if (s) { s.exact &&= p.kind === 'exact'; s.sim = Math.min(s.sim, p.sim); }
    else sets.set(k, { id: k, exact: p.kind === 'exact', sim: p.sim, cards: [] });
  }
  for (const f of side.values()) {
    const s = sets.get(top(f.id))!, c = f.group ? s.cards.find(x => x.top.group === f.group) : undefined;
    if (c) { c.files.push(f); if (f.main) c.top = f; } else s.cards.push({ id: f.group ? 'g:' + f.group : f.id, top: f, files: [f] });
  }
  for (const s of sets.values()) s.cards.sort((a, b) => Number(b.top.waiting) - Number(a.top.waiting) || bySize(a.top, b.top));
  return [...sets.values()].filter(s => s.cards.length > 1);
}

export const largest = (s: DupSet): Card => [...s.cards].sort((a, b) => bySize(a.top, b.top))[0];

export type Answer = { keep: Side[]; remove: Side[] };
/** Save: the chosen stay and the rest goes. Delete: the chosen go and the rest stays. */
export function answer(s: DupSet, picked: ReadonlySet<string>, action: 'save' | 'delete'): Answer {
  const on = s.cards.filter(c => picked.has(c.id)).flatMap(c => c.files), off = s.cards.filter(c => !picked.has(c.id)).flatMap(c => c.files);
  return action === 'save' ? { keep: on, remove: off } : { keep: off, remove: on };
}
/** Nothing of what stays is on a board, but something that goes is: the new one can take its place. */
export const canReplace = (a: Answer) => a.keep.length > 0 && a.keep.every(f => f.waiting) && a.remove.some(f => !f.waiting);

const shape = (f: Side) => (f.width && f.height ? f.width / f.height : 0);
/** Sure enough to answer without looking: practically the same picture and the same shape, nothing linked. Never for "looks similar". */
export const sure = (s: DupSet) =>
  s.sim >= 98 && s.cards.every(c => c.files.length === 1 && !c.top.group && shape(c.top) > 0 && Math.abs(shape(c.top) / shape(s.cards[0].top) - 1) < 0.02);

/** What is left of the questions after an answer. */
export function without(pairs: Pair[], keep: ReadonlySet<string>, gone: ReadonlySet<string>): Pair[] {
  return pairs.filter(p => !gone.has(p.file.id) && !gone.has(p.other.id) && !(keep.has(p.file.id) && keep.has(p.other.id)));
}
