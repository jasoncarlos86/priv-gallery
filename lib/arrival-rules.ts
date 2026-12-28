/* New files on the boards, put into words and groups. No database here, so it can be tested. */

export type Media = 'image' | 'video' | 'audio' | 'other';
export type Counts = Record<Media, number>;
export type Arrived = { id: number; fileId: string; folder: string; media: Media; at: number };
export type Batch = { folder: string; at: number; counts: Counts; fileIds: string[] };

export const none = (): Counts => ({ image: 0, video: 0, audio: 0, other: 0 });
export const total = (c: Counts) => c.image + c.video + c.audio + c.other;
export function countOf(rows: { media: Media }[]): Counts {
  const c = none();
  for (const r of rows) c[r.media]++;
  return c;
}
export const addUp = (a: Counts, b: Counts): Counts => ({ image: a.image + b.image, video: a.video + b.video, audio: a.audio + b.audio, other: a.other + b.other });

const list = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0] ?? '');

/** "12 new pictures and 1 video" */
export function newsText(c: Counts, fresh = true): string {
  const parts = ([['image', 'picture', 'pictures'], ['video', 'video', 'videos'], ['audio', 'sound', 'sounds'], ['other', 'other file', 'other files']] as const)
    .filter(([k]) => c[k]).map(([k, one, more]) => ({ n: c[k], w: c[k] === 1 ? one : more }));
  return list(parts.map((p, i) => `${p.n.toLocaleString('en')}${fresh && !i ? ' new' : ''} ${p.w}`));
}
/** "Nature, City and 3 more boards" */
export function boardsText(names: string[], most = 2): string {
  const more = names.length - most;
  return more > 0 ? list([...names.slice(0, most), `${more} more board${more === 1 ? '' : 's'}`]) : list(names);
}

/** Files that came to the same board close together are one entry of the feed. Newest first. */
export function batches(rows: Arrived[], gapMs = 20 * 60_000): Batch[] {
  const open = new Map<string, Batch & { from: number }>();
  const out: (Batch & { from: number })[] = [];
  for (const r of [...rows].sort((a, b) => b.at - a.at || b.id - a.id)) {
    let b = open.get(r.folder);
    if (!b || b.from - r.at > gapMs) { b = { folder: r.folder, at: r.at, from: r.at, counts: none(), fileIds: [] }; open.set(r.folder, b); out.push(b); }
    b.from = r.at; b.counts[r.media]++; b.fileIds.push(r.fileId);
  }
  return out.map(({ from: _from, ...b }) => b);
}

/** What a browser remembers: whose browser it was, and the last news it showed. */
export function readMark(raw: string | null, user: string): number | null {
  const i = raw?.lastIndexOf(':') ?? -1, n = Number(raw?.slice(i + 1));
  return raw && i > 0 && raw.slice(0, i) === user && Number.isSafeInteger(n) && n >= 0 && /^\d+$/.test(raw.slice(i + 1)) ? n : null;
}
