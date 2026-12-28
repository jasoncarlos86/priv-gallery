import type ImageKit from 'imagekit';
import { q } from './db';
import { INBOX, folderOf, ikx, isInboxPath, isTrashPath, mediaOf, dim, errMsg, urlsFor, type IKFile } from './imagekit';
import { goneFromInbox } from './inbox';
import { stacksOf } from './versions';
import { allLocked, ensureFileLockTables } from './filelocks';
import type { Pair, Side } from './dup-sets';
import { recentMissing } from './recent';
import { ALGO, fingerprint, similarity, thumbUrlFor } from './fingerprint';
import { ensureAutoCleanTables, videoSum } from './autoclean';
import { digestOriginal } from './verify-duplicate';
import { bandwidthHigh } from './guard';
import { pool } from './walk';
import { LOOK_MAX, rank, type Candidate } from './inbox-match';

/*
 * "Check for duplicates" in the inbox. It runs only when the admin presses the button. Every file is read once: a picture as a
 * 128-pixel copy, a video as its first and last 64 KB. The result is kept, and goes along when the file is put on a board.
 */
const VERIFY_MAX = 10 * 1024 * 1024;

let ready: Promise<void> | null = null;
export function ensureChecks(): Promise<void> {
  ready ??= (async () => {
    await ensureAutoCleanTables();
    await q`
      CREATE TABLE IF NOT EXISTS inbox_checks (
        file_id TEXT PRIMARY KEY,
        seq     BIGSERIAL,
        media   TEXT NOT NULL,
        mark    TEXT NOT NULL,
        size    BIGINT,
        width   INT,
        height  INT,
        state   TEXT NOT NULL DEFAULT 'clear',
        kind    TEXT,
        other   TEXT,
        sim     INT,
        at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

/** Everything in the inbox, newest first. */
export async function inboxFiles(ik: ImageKit): Promise<IKFile[]> {
  const out: IKFile[] = [];
  for (let skip = 0; skip < 5000; skip += 1000) {
    const batch = ((await ik.listFiles({ path: INBOX, type: 'file', sort: 'DESC_CREATED', skip, limit: 1000 } as never)
      ) as unknown as IKFile[]).filter(f => f.type !== 'folder');
    out.push(...batch);
    if (batch.length < 1000) break;
  }
  const gone = await goneFromInbox();
  const fresh = await recentMissing(ik, INBOX, new Set(out.map(f => f.fileId))).catch(() => []);
  return [...fresh, ...out].filter(f => !gone.has(f.fileId));
}

type Check = { file_id: string; state: string; kind: 'exact' | 'look' | null; other: string | null; sim: number | null };
export type DupInfo = { kind: 'exact' | 'look'; sim: number; other: string };

/** The open questions: files that look like something else and weren't decided yet. */
export async function openDuplicates(ids: string[]): Promise<Map<string, DupInfo>> {
  if (!process.env.DATABASE_URL || !ids.length) return new Map();
  await ensureChecks();
  const rows = await q<Check>`SELECT file_id, state, kind, other, sim FROM inbox_checks WHERE state = 'dup' AND file_id = ANY(${ids}::text[])`;
  return new Map(rows.flatMap(r => (r.kind && r.other ? [[r.file_id, { kind: r.kind, sim: r.sim ?? 100, other: r.other }] as const] : [])));
}

const comparable = (f: IKFile) => { const m = mediaOf(f); return m === 'image' || (m === 'video' && !!f.size); };

/** Read and compare what wasn't checked yet, oldest first, for a while. */
export async function checkInbox(ik: ImageKit, ms: number) {
  await ensureChecks();
  const deadline = Date.now() + ms;
  const all = (await inboxFiles(ik)).filter(comparable).reverse();
  const known = new Set((await q<{ file_id: string }>`SELECT file_id FROM inbox_checks WHERE file_id = ANY(${all.map(f => f.fileId)}::text[])`).map(r => r.file_id));
  const todo = all.filter(f => !known.has(f.fileId));
  const thrifty = await bandwidthHigh().catch(() => true);
  let checked = 0, found = 0, failed = 0, why = '';

  while (todo.length && Date.now() < deadline) {
    const part = todo.splice(0, 12);
    const read = new Map<string, string>();
    await pool(part, 6, async f => {
      try { read.set(f.fileId, mediaOf(f) === 'image' ? await fingerprint(thumbUrlFor(ik, f.filePath, 'image')) : await videoSum(ik, f.filePath, f.size!)); }
      catch (e) { failed++; why = errMsg(e); }
    });
    for (const f of part) {                              // one after the other: two copies that came together must see each other
      const mark = read.get(f.fileId); if (!mark) continue;
      const media = mediaOf(f), size = f.size ?? null, width = dim(f.width), height = dim(f.height);
      const hit = media === 'image' ? await pictureMatch(ik, f, mark, thrifty) : await videoMatch(ik, f, mark);
      await q`
        INSERT INTO inbox_checks (file_id, media, mark, size, width, height, state, kind, other, sim)
        VALUES (${f.fileId}, ${media}, ${mark}, ${size}, ${width}, ${height}, ${hit ? 'dup' : 'clear'}, ${hit?.kind ?? null}, ${hit?.other ?? null}, ${hit?.sim ?? null})
        ON CONFLICT (file_id) DO NOTHING`;
      checked++; if (hit) found++;
    }
  }
  return { checked, found, failed, left: todo.length, why };
}

/** The file as it is now, or null when it is gone, in the trash or archived. */
async function alive(ik: ImageKit, id: string): Promise<IKFile | null> {
  const f = (await ikx(ik).getFileDetails(id).catch(() => null)) as IKFile | null;
  return f?.filePath && (isInboxPath(f.filePath) || !isTrashPath(f.filePath)) ? f : null;   // isTrashPath also says yes to the archive and the inbox
}
async function saidDifferent(id: string): Promise<Set<string>> {
  return new Set((await q<{ o: string }>`SELECT CASE WHEN a = ${id} THEN b ELSE a END AS o FROM dup_ignores WHERE a = ${id} OR b = ${id}`).map(r => r.o));
}

async function pictureMatch(ik: ImageKit, f: IKFile, hash: string, thrifty: boolean): Promise<DupInfo | null> {
  type Row = { id: string; path: string; size: string | number | null; width: number | null; height: number | null; diff: number };
  // compared inside the database, so the list of fingerprints never travels
  const rows = await q<Row>`
    SELECT * FROM (
      SELECT file_id AS id, file_path AS path, size, width, height, bit_count(('x' || hash)::bit(64) # ('x' || ${hash}::text)::bit(64))::int AS diff
        FROM image_hashes WHERE algo = ${ALGO} AND media = 'image' AND hash ~ '^[0-9a-f]{16}$' AND file_id <> ${f.fileId}
      UNION ALL
      SELECT file_id, ${INBOX}::text, size, width, height, bit_count(('x' || mark)::bit(64) # ('x' || ${hash}::text)::bit(64))::int
        FROM inbox_checks WHERE media = 'image' AND mark ~ '^[0-9a-f]{16}$' AND file_id <> ${f.fileId}
    ) x WHERE diff <= ${LOOK_MAX} ORDER BY diff LIMIT 12`;
  if (!rows.length) return null;
  const me = { hash, size: f.size ?? null, width: dim(f.width), height: dim(f.height) };
  const different = await saidDifferent(f.fileId);
  const list: Candidate[] = rows.map(r => ({ ...r, size: r.size === null ? null : Number(r.size) }));
  for (const c of rank(me, list)) {
    if (different.has(c.id)) continue;
    const other = await alive(ik, c.id); if (!other) continue;
    let exact = false;
    if (c.diff === 0 && me.size && other.size === me.size && me.size <= VERIFY_MAX && !thrifty) {
      const [a, b] = await Promise.all([digestOriginal(ik, f), digestOriginal(ik, other)]).catch(() => ['', '-']);   // "exact" is only said after reading both
      exact = a === b;
    }
    return { kind: exact ? 'exact' : 'look', sim: similarity(c.diff), other: c.id };
  }
  return null;
}
/** Videos: the same length in bytes, the same beginning and the same end. */
async function videoMatch(ik: ImageKit, f: IKFile, sum: string): Promise<DupInfo | null> {
  const rows = await q<{ id: string }>`
    SELECT file_id AS id FROM video_sums WHERE sum = ${sum} AND file_id <> ${f.fileId}
    UNION SELECT file_id FROM inbox_checks WHERE media = 'video' AND mark = ${sum} AND file_id <> ${f.fileId} LIMIT 8`;
  const different = rows.length ? await saidDifferent(f.fileId) : new Set<string>();
  for (const r of rows) if (!different.has(r.id) && (await alive(ik, r.id))) return { kind: 'exact', sim: 100, other: r.id };
  return null;
}

/** For the review: each open question with both files. A question whose other file is gone is asked afresh next time. */
export async function reviewList(ik: ImageKit) {
  await ensureChecks();
  const files = (await inboxFiles(ik)).filter(comparable), ids = files.map(f => f.fileId);
  const open = await openDuplicates(ids);
  const [n] = await q<{ n: number }>`SELECT count(*)::int AS n FROM inbox_checks WHERE file_id = ANY(${ids}::text[])`;
  const found: { kind: 'exact' | 'look'; sim: number; file: IKFile; other: IKFile }[] = [];
  const stale: string[] = [];
  await pool(files.filter(f => open.has(f.fileId)).slice(0, 500), 8, async f => {
    const d = open.get(f.fileId)!, o = await alive(ik, d.other);
    if (o) found.push({ kind: d.kind, sim: d.sim, file: f, other: o }); else stale.push(f.fileId);
  });
  const { group } = await stacksOf([...new Set(found.flatMap(p => [p.file.fileId, p.other.fileId]))]);
  await ensureFileLockTables();
  const locks = new Map((await allLocked()).map(r => [r.file_id, r.hides]));
  const show = (f: IKFile): Side => {
    const media = mediaOf(f), u = urlsFor(ik, f.filePath, media), folder = folderOf(f.filePath), waiting = isInboxPath(f.filePath);
    return { id: f.fileId, name: f.name, media, size: f.size ?? null, width: dim(f.width), height: dim(f.height), thumb: u.thumb, view: u.view, created: f.createdAt ?? null,
      folder, group: group.get(f.fileId)?.id ?? null, main: group.get(f.fileId)?.main ?? false, locked: locks.has(f.fileId) ? (locks.get(f.fileId) ? 'hide' : 'lock') : null, waiting, board: waiting ? 'the inbox' : (folder.split('/').filter(Boolean).pop() || 'Everything else').replace(/[-_]+/g, ' ') };
  };
  const dups: Pair[] = found.map(p => ({ kind: p.kind, sim: p.sim, file: show(p.file), other: show(p.other) }));
  if (stale.length) await q`DELETE FROM inbox_checks WHERE file_id = ANY(${stale}::text[])`;
  const place = new Map(ids.map((id, i) => [id, i]));
  dups.sort((a, b) => Number(b.kind === 'exact') - Number(a.kind === 'exact') || place.get(a.file.id)! - place.get(b.file.id)!);
  return { dups, unchecked: Math.max(0, ids.length - (n?.n ?? 0) + stale.length), total: ids.length };
}
export type Review = Awaited<ReturnType<typeof reviewList>>;

/** An answer was given: the files that stay are never held against each other again, and questions about files that went are closed. */
export async function settled(keep: string[], gone: string[]): Promise<void> {
  await ensureChecks();
  await q`UPDATE inbox_checks SET state = 'kept' WHERE state = 'dup' AND file_id = ANY(${keep}::text[]) AND other = ANY(${[...keep, ...gone]}::text[])`;
  if (keep.length > 1) await q`
    INSERT INTO dup_ignores (a, b) SELECT x COLLATE "C", y COLLATE "C" FROM unnest(${keep}::text[]) x, unnest(${keep}::text[]) y WHERE x COLLATE "C" < y COLLATE "C" ON CONFLICT DO NOTHING`;
}

/** Files left the inbox for a board: what was read goes with them, so nothing is read twice. */
export async function carryOver(moved: { id: string; was: string; path: string }[]): Promise<void> {
  if (!process.env.DATABASE_URL || !moved.length) return;
  try {
    await ensureChecks();
    const was = moved.map(m => m.was), ids = moved.map(m => m.id), paths = moved.map(m => m.path);
    await q`
      INSERT INTO image_hashes (file_id, name, file_path, media, size, width, height, hash, algo, seen_at)
      SELECT m.id, regexp_replace(m.path, '^.*/', ''), m.path, 'image', c.size, c.width, c.height, c.mark, ${ALGO}, now()
        FROM unnest(${ids}::text[], ${was}::text[], ${paths}::text[]) AS m(id, was, path) JOIN inbox_checks c ON c.file_id = m.was AND c.media = 'image'
      ON CONFLICT (file_id) DO NOTHING`;
    await q`
      INSERT INTO video_sums (file_id, file_path, size, sum)
      SELECT m.id, m.path, c.size, c.mark
        FROM unnest(${ids}::text[], ${was}::text[], ${paths}::text[]) AS m(id, was, path) JOIN inbox_checks c ON c.file_id = m.was AND c.media = 'video'
      ON CONFLICT (file_id) DO NOTHING`;
    for (const m of moved) if (m.id !== m.was) {
      await q`INSERT INTO dup_ignores (a, b) SELECT least(${m.id}::text COLLATE "C", o COLLATE "C"), greatest(${m.id}::text COLLATE "C", o COLLATE "C")
                FROM (SELECT CASE WHEN a = ${m.was} THEN b ELSE a END AS o FROM dup_ignores WHERE a = ${m.was} OR b = ${m.was}) x ON CONFLICT DO NOTHING`;
      await q`UPDATE inbox_checks SET other = ${m.id} WHERE other = ${m.was}`;
    }
    await forgetChecks(was);
  } catch (e) { console.warn('[inbox checks]', e); }
}
export async function forgetChecks(ids: string[]): Promise<void> {
  if (!process.env.DATABASE_URL || !ids.length) return;
  await ensureChecks();
  await q`DELETE FROM inbox_checks WHERE file_id = ANY(${ids}::text[])`;
}
