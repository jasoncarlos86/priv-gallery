/** Stable tie-breaking across instances; rankings don't reshuffle at each page request. */
export function dailyJitter(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

export type RankedCandidate = { folder: string; media: string; score: number; fingerprint?: string; unseen: boolean; id: string };

/** Re-rank a bounded candidate window. Reward novelty; penalize repeated folders,
 * media types and matching visual fingerprints. Preserve all eligible candidates. */
export function diversify<T extends RankedCandidate>(input: T[]): T[] {
  const pending = [...input].sort((a,b) => b.score-a.score || a.id.localeCompare(b.id));
  const result: T[] = [];
  const recent: T[] = [];
  const window = pending.splice(0, 64);
  let cursor = 0;
  while (window.length) {
    let best = 0; let bestScore = -Infinity;
    for (let i = 0; i < window.length; i++) {
      const c = window[i];
      const folderRepeat = recent.filter(r => r.folder === c.folder).length;
      const mediaRepeat = recent.filter(r => r.media === c.media).length;
      const duplicate = c.fingerprint && recent.some(r => r.fingerprint === c.fingerprint && r.media === c.media);
      const value = c.score - folderRepeat * 1.4 - Math.max(0, mediaRepeat - 3) * 0.45 - (duplicate ? 12 : 0) + (c.unseen ? 0.5 : 0);
      if (value > bestScore) { best = i; bestScore = value; }
    }
    const [next] = window.splice(best, 1);
    result.push(next);
    recent.push(next);
    if (recent.length > 12) recent.shift();
    if (cursor < pending.length) window.push(pending[cursor++]);
  }
  return result;
}
