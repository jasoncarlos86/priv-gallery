import type ImageKit from 'imagekit';
import { q } from './db';
import { canSee } from './users';
import { folderOf, mediaOf, type IKFile } from './imagekit';
import { allFiles } from './library';
import { tasteCells } from './taste';
import { folderLabel, ensureEngageTables } from './engage';
import { ensureTrackingTables } from './devices';
import { ensureTagTables } from './tags';
import { ALGO, split, bitsDiff, type Bits } from './fingerprint';
import { versionInfo } from './versions';

export type Pick = { file: IKFile; reason: string };

const TTL = 10 * 60_000;
const DAY = 86_400_000;
const cache = new Map<string, { at: number; picks: Pick[] }>();

type Scored = { file: IKFile; folder: string; score: number; reason: string };

/**
 * A personal ranking of everything this person may see:
 * folders and kinds they favour, tags and look-alikes of what they loved,
 * what's popular, what's new — minus dislikes, with seen and saved things pushed down,
 * and no long runs from one folder.
 */
export async function forYou(ik: ImageKit, username: string, folders: string[] | null, kind: string): Promise<Pick[]> {
  const key = `${username}|${kind}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.picks;

  await ensureTrackingTables();
  await ensureEngageTables();
  await ensureTagTables();

  const vinfo = await versionInfo();
  const files = (await allFiles(ik)).filter(f => {
    const m = mediaOf(f);
    return m !== 'other'
      && (kind === 'all' || m === kind)
      && !vinfo.hidden.has(f.fileId)
      && canSee(folders, folderOf(f.filePath));
  });
  if (!files.length) return [];
  const ids = files.map(f => f.fileId);

  const [cells, seenRows, dislikedRows, likedRows, longRows, popRows, likePopRows] = await Promise.all([
    tasteCells(username).catch(() => []),
    q<{ file_id: string }>`SELECT DISTINCT file_id FROM file_views WHERE username = ${username}`,
    q<{ file_id: string }>`SELECT file_id FROM dislikes WHERE username = ${username}`,
    q<{ file_id: string }>`
      SELECT DISTINCT i.file_id FROM fav_items i JOIN fav_lists l ON l.id = i.list_id WHERE l.owner = ${username}`,
    q<{ file_id: string }>`
      SELECT file_id FROM dwell WHERE username = ${username} GROUP BY file_id HAVING sum(ms) >= 15000`,
    q<{ file_id: string; n: number }>`
      SELECT file_id, count(DISTINCT username)::int AS n FROM file_views
       WHERE viewed_at > now() - interval '30 days' GROUP BY file_id`,
    q<{ file_id: string; n: number }>`
      SELECT i.file_id, count(DISTINCT l.owner)::int AS n
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.is_default GROUP BY i.file_id`
  ]);

  const seen = new Set(seenRows.map(r => r.file_id));
  const disliked = new Set(dislikedRows.map(r => r.file_id));
  const liked = new Set(likedRows.map(r => r.file_id));
  const loved = [...new Set([...liked, ...longRows.map(r => r.file_id)])];

  /* folder and kind leanings, 0..1 */
  const folderScore = new Map<string, number>();
  const mediaScore = new Map<string, number>();
  for (const c of cells) {
    folderScore.set(c.folder, (folderScore.get(c.folder) ?? 0) + c.score);
    mediaScore.set(c.media, (mediaScore.get(c.media) ?? 0) + c.score);
  }
  const maxF = Math.max(0, ...folderScore.values());
  const maxM = Math.max(0, ...mediaScore.values());

  /* popularity, 0..1 */
  const pop = new Map<string, number>();
  for (const r of popRows) pop.set(r.file_id, r.n);
  for (const r of likePopRows) pop.set(r.file_id, (pop.get(r.file_id) ?? 0) + r.n * 2);
  const maxPop = Math.max(0, ...pop.values());

  /* tags of what they loved, and the tags on each candidate */
  const [tagW, fileTags, tagNames, lovedHashes, candHashes] = await Promise.all([
    loved.length
      ? q<{ t: string; n: number }>`
          SELECT tag_id::text AS t, count(*)::int AS n FROM file_tags
           WHERE file_id = ANY(${loved}::text[]) GROUP BY tag_id`
      : Promise.resolve([] as { t: string; n: number }[]),
    q<{ file_id: string; t: string }>`
      SELECT file_id, tag_id::text AS t FROM file_tags WHERE file_id = ANY(${ids}::text[])`,
    q<{ id: string; name: string }>`SELECT id::text AS id, name FROM tags`,
    loved.length
      ? q<{ file_id: string; hash: string }>`
          SELECT file_id, hash FROM image_hashes
           WHERE algo = ${ALGO} AND file_id = ANY(${loved}::text[]) LIMIT 60`
      : Promise.resolve([] as { file_id: string; hash: string }[]),
    q<{ file_id: string; hash: string }>`
      SELECT file_id, hash FROM image_hashes WHERE algo = ${ALGO} AND file_id = ANY(${ids}::text[])`
  ]);

  const tagWeight = new Map(tagW.map(r => [r.t, r.n]));
  const maxT = Math.max(0, ...tagWeight.values());
  const tagName = new Map(tagNames.map(r => [r.id, r.name]));
  const tagsOf = new Map<string, string[]>();
  for (const r of fileTags) tagsOf.set(r.file_id, [...(tagsOf.get(r.file_id) ?? []), r.t]);

  const lovedBits: { id: string; bits: Bits }[] = lovedHashes.map(r => ({ id: r.file_id, bits: split(r.hash) }));
  const bitsOf = new Map(candHashes.map(r => [r.file_id, split(r.hash)]));

  const now = Date.now();
  const scored: Scored[] = [];

  for (const f of files) {
    if (disliked.has(f.fileId)) continue;
    const folder = folderLabel(f.filePath);
    const media = mediaOf(f);

    const fa = maxF > 0 ? Math.max(0, folderScore.get(folder) ?? 0) / maxF : 0;
    const ma = maxM > 0 ? Math.max(0, mediaScore.get(media) ?? 0) / maxM : 0;

    let ta = 0;
    let bestTag = '';
    for (const t of tagsOf.get(f.fileId) ?? []) {
      const w = tagWeight.get(t) ?? 0;
      if (w > ta) { ta = w; bestTag = t; }
    }
    ta = maxT > 0 ? ta / maxT : 0;

    let sim = 0;
    const mine = bitsOf.get(f.fileId);
    if (mine) {
      for (const l of lovedBits) {
        if (l.id === f.fileId) continue;
        const d = bitsDiff(mine, l.bits);
        if (d <= 10) sim = Math.max(sim, 1 - d / 11);
      }
    }

    const po = maxPop > 0 ? (pop.get(f.fileId) ?? 0) / maxPop : 0;
    const age = f.createdAt ? now - Date.parse(f.createdAt) : Infinity;
    const fresh = age < 14 * DAY ? 1 - age / (14 * DAY) : 0;

    const parts: [number, string][] = [
      [3 * sim, 'Looks like one you loved'],
      [3 * fa, `You like ${folder === 'root' ? 'these' : folder}`],
      [2 * ta, bestTag ? `#${tagName.get(bestTag) ?? 'tag'}` : ''],
      [1.5 * po, 'Popular right now'],
      [1 * fresh, 'New'],
      [1 * ma, '']
    ];
    let score = parts.reduce((s, [v]) => s + v, 0) + Math.random() * 0.3;
    const top = parts.filter(([, r]) => r).sort((a, b) => b[0] - a[0])[0];
    const reason = top && top[0] > 0.15 ? top[1] : 'Something different';

    if (seen.has(f.fileId)) score *= 0.25;
    if (liked.has(f.fileId)) score *= 0.3;

    scored.push({ file: f, folder, score, reason });
  }

  scored.sort((a, b) => b.score - a.score);

  // no more than two of the last five from the same folder
  const head = scored.slice(0, 800);
  const rest = scored.slice(800);
  const out: Scored[] = [];
  const recent: string[] = [];
  while (head.length) {
    let idx = head.findIndex(s => recent.filter(r => r === s.folder).length < 2);
    if (idx < 0) idx = 0;
    const [s] = head.splice(idx, 1);
    out.push(s);
    recent.push(s.folder);
    if (recent.length > 5) recent.shift();
  }

  const picks = [...out, ...rest].map(s => ({ file: s.file, reason: s.reason }));
  cache.set(key, { at: Date.now(), picks });
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return picks;
}