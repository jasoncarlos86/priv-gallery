import { createHash } from 'node:crypto';
import { dailyJitter, diversify, type RankedCandidate } from './discovery-ranking';
import type ImageKit from 'imagekit';
import { q } from './db';
import { canSee } from './users';
import { folderOf, mediaOf, type IKFile } from './imagekit';
import { allFiles } from './library';
import { tasteCells } from './taste';
import { folderLabel, ensureEngageTables } from './engage';
import { ensureTrackingTables } from './devices';
import { ensureTagTables } from './tags';
import { ensureEmbedTable, currentModel } from './embeds';
import { ALGO, split, bitsDiff, type Bits } from './fingerprint';
import { versionInfo } from './versions';

export type Pick = { file: IKFile; reason: string };

const TTL = 10 * 60_000;
const DAY = 86_400_000;
/** How much each visit is mixed. Taste, news and what was seen before still count, but the top is a new one every time. */
const SHUFFLE = 6;
const cache = new Map<string, { at: number; picks: Pick[] }>();
const inFlight = new Map<string, Promise<Pick[]>>();

type Scored = RankedCandidate & { file: IKFile; reason: string };

/**
 * A personal ranking of everything this person may see:
 * pictures close to ones they loved (and to their taste overall), folders and kinds they favour,
 * tags of what they loved, what's popular, what's new — minus dislikes, with seen and saved
 * things pushed down, no long runs from one folder, and mixed anew for every visit (`feed`).
 */
export async function forYou(ik: ImageKit, username: string, folders: string[] | null, kind: string, locked: Set<string> = new Set(), feed = ''): Promise<Pick[]> {
  const key = createHash('sha256').update(JSON.stringify([username,kind,folders?.slice().sort() ?? null,[...locked].sort(),feed])).digest('hex');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.picks;

  const running = inFlight.get(key);
  if (running) return running;
  const work = buildPicks(ik, username, folders, kind, locked, feed);
  inFlight.set(key, work);
  try {
    const picks = await work;
    cache.set(key, { at: Date.now(), picks });
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    return picks;
  } finally { inFlight.delete(key); }
}

async function buildPicks(ik: ImageKit, username: string, folders: string[] | null, kind: string, locked: Set<string>, feed: string): Promise<Pick[]> {
  await ensureTrackingTables();
  await ensureEngageTables();
  await ensureTagTables();

  const vinfo = await versionInfo();
  const files = (await allFiles(ik)).filter(f => {
    const m = mediaOf(f);
    return m !== 'other'
      && (kind === 'all' || m === kind)
      && !vinfo.hidden.has(f.fileId)
      && !locked.has(f.fileId)
      && canSee(folders, folderOf(f.filePath));
  });
  if (!files.length) return [];
  const ids = files.map(f => f.fileId);

  const [cells, seenRows, dislikedRows, likedRows, longRows, popRows, likePopRows] = await Promise.all([
    tasteCells(username).catch(() => []),
    q<{ file_id: string; n: number; age: number | string }>`SELECT file_id, count(*)::int AS n, extract(epoch FROM now() - max(viewed_at))/86400 AS age FROM file_views WHERE username = ${username} GROUP BY file_id`,
    q<{ file_id: string }>`SELECT file_id FROM dislikes WHERE username = ${username}`,
    q<{ file_id: string }>`
      SELECT i.file_id, max(i.added_at) AS at FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.owner = ${username} GROUP BY i.file_id ORDER BY at DESC`.catch(() =>
      q<{ file_id: string }>`
        SELECT DISTINCT i.file_id FROM fav_items i JOIN fav_lists l ON l.id = i.list_id WHERE l.owner = ${username}`),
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

  const seen = new Map(seenRows.map(r => [r.file_id, r]));
  const disliked = new Set(dislikedRows.map(r => r.file_id));
  const liked = new Set(likedRows.map(r => r.file_id));
  const allowed = new Set(ids);
  const loved = [...new Set([...likedRows.map(r => r.file_id), ...longRows.map(r => r.file_id)])].filter(id => allowed.has(id) && !disliked.has(id)).slice(0, 100);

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
  const [tagW, fileTags, tagNames, lovedHashes, candHashes, negativeTags] = await Promise.all([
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
      SELECT file_id, hash FROM image_hashes WHERE algo = ${ALGO} AND file_id = ANY(${ids}::text[])`,
    disliked.size ? q<{ t: string; n: number }>`SELECT tag_id::text AS t, count(*)::int AS n FROM file_tags WHERE file_id = ANY(${[...disliked].filter(id => allowed.has(id))}::text[]) GROUP BY tag_id` : Promise.resolve([])
  ]);

  const negatives = new Map(negativeTags.map(r => [r.t, r.n]));
  const hashes = new Map(candHashes.map(r => [r.file_id, r.hash]));
  const tagWeight = new Map(tagW.map(r => [r.t, r.n]));
  const maxT = Math.max(0, ...tagWeight.values());
  const tagName = new Map(tagNames.map(r => [r.id, r.name]));
  const tagsOf = new Map<string, string[]>();
  for (const r of fileTags) tagsOf.set(r.file_id, [...(tagsOf.get(r.file_id) ?? []), r.t]);

  const lovedBits: { id: string; bits: Bits }[] = lovedHashes.map(r => ({ id: r.file_id, bits: split(r.hash) }));
  const bitsOf = new Map(candHashes.map(r => [r.file_id, split(r.hash)]));

  /* the pictures' meaning (CLIP directions): neighbours of each loved file, and closeness to their taste overall */
  const near = new Map<string, number>();   // 0..1, how close to some loved file
  const taste = new Map<string, number>();  // 0..1, how close to the average of everything loved
  if (loved.length) {
    try {
      await ensureEmbedTable();
      const model = await currentModel();
      const recentLoved = loved.slice(0, 20);
      const nb = await q<{ file_id: string; sim: number | string }>`
        SELECT DISTINCT ON (n.file_id) n.file_id, n.sim
          FROM (SELECT vec FROM image_embeds WHERE model = ${model} AND file_id = ANY(${recentLoved}::text[])) l,
               LATERAL (
                 SELECT file_id, 1 - (vec <=> l.vec) AS sim FROM image_embeds
                  WHERE model = ${model} ORDER BY vec <=> l.vec LIMIT 30
               ) n
         ORDER BY n.file_id, n.sim DESC`;
      for (const r of nb) {
        const s = Number(r.sim);
        if (s >= 0.75) near.set(r.file_id, Math.min(1, (s - 0.75) / 0.2));
      }
      const tc = await q<{ file_id: string; sim: number | string }>`
        WITH t AS (SELECT avg(vec) AS c FROM image_embeds WHERE model = ${model} AND file_id = ANY(${loved}::text[]))
        SELECT e.file_id, 1 - (e.vec <=> t.c) AS sim
          FROM image_embeds e, t
         WHERE e.model = ${model} AND t.c IS NOT NULL
         ORDER BY e.vec <=> t.c
         LIMIT 1500`;
      if (tc.length) {
        const sims = tc.map(r => Number(r.sim));
        const hi = Math.max(...sims);
        const lo = Math.min(...sims);
        for (const r of tc) taste.set(r.file_id, hi > lo ? (Number(r.sim) - lo) / (hi - lo) : 0);
      }
    } catch {
      // no directions yet — the older picture fingerprints still help below
    }
  }

  const now = Date.now();
  // every visit has its own shuffle; nothing known about someone yet: only the shuffle
  const seed = username + '|' + (feed || Math.floor(now / DAY)), stranger = !loved.length && seenRows.length < 12;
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

    // look-alike: the CLIP neighbour score, or the old fingerprint when there's none
    let look = near.get(f.fileId) ?? 0;
    if (!look) {
      const mine = bitsOf.get(f.fileId);
      if (mine) {
        for (const l of lovedBits) {
          if (l.id === f.fileId) continue;
          const d = bitsDiff(mine, l.bits);
          if (d <= 10) look = Math.max(look, 1 - d / 11);
        }
      }
    }
    const mood = taste.get(f.fileId) ?? 0;

    const po = maxPop > 0 ? (pop.get(f.fileId) ?? 0) / maxPop : 0;
    const age = f.createdAt ? now - Date.parse(f.createdAt) : Infinity;
    const fresh = Number.isFinite(age) ? Math.exp(-Math.max(0, age) / (21 * DAY)) : 0;

    const parts: [number, string][] = [
      [4 * look, 'Similar to your favourites'],
      [2.5 * mood, 'Matches your interests'],
      [2 * fa, `You like ${folder === 'root' ? 'these' : folder}`],
      [2 * ta, bestTag ? `#${tagName.get(bestTag) ?? 'tag'}` : ''],
      [0.8 * po, 'Popular right now'],
      [2 * fresh, 'Recently added'],
      [1 * ma, '']
    ];
    const negative = Math.max(0, ...(tagsOf.get(f.fileId) ?? []).map(t => (negatives.get(t) ?? 0) / (1 + (tagWeight.get(t) ?? 0))));
    let score = parts.reduce((s, [v]) => s + v, 0) + dailyJitter(seed + '|' + f.fileId) * SHUFFLE - Math.min(4, negative * 0.8);
    const top = parts.filter(([, r]) => r).sort((a, b) => b[0] - a[0])[0];
    let reason = top && top[0] > 0.15 ? top[1] : 'Something different';

    const previous = seen.get(f.fileId);
    if (previous) score -= 1.5 + 4 * Math.exp(-Math.max(0, Number(previous.age)) / 10) + Math.min(2, Math.log1p(previous.n));
    else score += 2;
    if (liked.has(f.fileId)) score -= 5;
    if (stranger) { score = dailyJitter(seed + '|' + f.fileId) * 10; reason = ''; }
    scored.push({ file: f, id: f.fileId, media, folder, score, reason, unseen: !previous, fingerprint: hashes.get(f.fileId) });
  }

  const picks = diversify(scored).map(s => ({ file: s.file, reason: s.reason }));
  return picks;
}