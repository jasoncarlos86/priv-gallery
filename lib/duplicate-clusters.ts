export type DuplicateCandidate = { id: string; media: string; hash: string; size: number | null; width: number | null; height: number | null };
export const pairKey = (a: string, b: string) => a < b ? a + '|' + b : b + '|' + a;

function pop(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** Every pair in a review group must match. No transitive chains or ignored pairs.
 * Greedy, bounded groups are deterministic and never offer a file in two groups.
 */
export function clusterDuplicates<T extends DuplicateCandidate>(files: T[], maxD: number, ignores: Set<string>, versions: Map<string, string>) {
  const rows = files.filter(f => /^[0-9a-f]{16}$/i.test(f.hash))
    .sort((a,b) => (b.width ?? 0)*(b.height ?? 0) - (a.width ?? 0)*(a.height ?? 0) || (b.size ?? 0) - (a.size ?? 0) || a.id.localeCompare(b.id))
    .map(file => ({ file, hi: parseInt(file.hash.slice(0,8),16), lo: parseInt(file.hash.slice(8),16) }));
  const used = new Set<string>();
  const groups: { key: string; members: T[]; maxD: number }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i];
    if (used.has(first.file.id)) continue;
    const members = [first];
    let worst = 0;
    for (let j = i + 1; j < rows.length && members.length < 30; j++) {
      const next = rows[j];
      if (used.has(next.file.id) || first.file.media !== next.file.media) continue;
      let distance = 0;
      const compatible = members.every(m => {
        if (ignores.has(pairKey(m.file.id,next.file.id))) return false;
        const version = versions.get(m.file.id);
        if (version && version === versions.get(next.file.id)) return false;
        // Large aspect-ratio changes are not safe visual matches.
        const a = m.file, b = next.file;
        if (a.width && a.height && b.width && b.height &&
          Math.abs(Math.log((a.width/a.height)/(b.width/b.height))) > 0.18) return false;
        const d = pop(m.hi ^ next.hi) + pop(m.lo ^ next.lo);
        distance = Math.max(distance, d);
        return d <= maxD;
      });
      if (compatible) { members.push(next); worst = Math.max(worst, distance); }
    }
    if (members.length > 1) {
      const group = members.map(m => m.file);
      group.forEach(m => used.add(m.id));
      groups.push({ key: group.map(m => m.id).sort().join(','), members: group, maxD: worst });
    }
  }
  return groups.sort((a,b) => a.maxD - b.maxD || b.members.length - a.members.length || a.key.localeCompare(b.key));
}
