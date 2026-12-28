import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { cleanPath, folderOf, ikx, isInboxPath, isTrashPath, mediaOf, type IKFile } from './imagekit';
import { allFiles } from './library';
import { pool } from './walk';
import type { Arrived, Media } from './arrival-rules';

/*
 * When a file reached its board. A file can wait in the inbox for days, so its own date says nothing about when people
 * could first see it. This is what the live news, the bell and "New for you" go by.
 */
let ready: Promise<void> | null = null;
export function ensureArrivals(): Promise<void> {
  ready ??= (async () => {
    await ensureSchema();
    await q`
      CREATE TABLE IF NOT EXISTS arrivals (
        id      BIGSERIAL PRIMARY KEY,
        file_id TEXT NOT NULL UNIQUE,
        folder  TEXT NOT NULL,
        media   TEXT NOT NULL,
        at      TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await q`CREATE INDEX IF NOT EXISTS arrivals_at ON arrivals (at)`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

/** Tell people about these. Never stops the upload or the filing it belongs to. */
export async function announce(files: { id: string; path: string; media: Media }[]): Promise<void> {
  const list = files.filter(f => f.path && !isInboxPath(f.path) && !isTrashPath(f.path));
  if (!process.env.DATABASE_URL || !list.length) return;
  try {
    await ensureArrivals();
    await q`
      INSERT INTO arrivals (file_id, folder, media)
      SELECT * FROM unnest(${list.map(f => f.id)}::text[], ${list.map(f => folderOf(f.path))}::text[], ${list.map(f => f.media)}::text[])
      ON CONFLICT (file_id) DO UPDATE SET id = EXCLUDED.id, folder = EXCLUDED.folder, media = EXCLUDED.media, at = now()`;
  } catch (e) { console.warn('[arrivals]', e); }
}

export async function announceIds(ik: ImageKit, ids: string[]): Promise<void> {
  const files: { id: string; path: string; media: Media }[] = [];
  await pool(ids, 5, async id => {
    const d = (await ikx(ik).getFileDetails(id).catch(() => null)) as IKFile | null;
    if (d?.filePath) files.push({ id: d.fileId, path: d.filePath, media: mediaOf(d) });
  });
  await announce(files);
}

export async function lastArrival(): Promise<number> {
  if (!process.env.DATABASE_URL) return 0;
  await ensureArrivals();
  const [r] = await q<{ n: string | number }>`SELECT coalesce(max(id), 0) AS n FROM arrivals`;
  return Number(r?.n) || 0;
}

const FRESH_MS = 3 * 60_000; // the shared list of files may not have these yet

/** Arrivals after a moment and a number, as things are now: moved files on their new board, deleted ones left out. */
export async function arrivedSince(ik: ImageKit, sinceMs: number, afterId = 0): Promise<{ rows: Arrived[]; files: Map<string, IKFile> }> {
  await ensureArrivals();
  const raw = await q<{ id: string; file_id: string; folder: string; media: Media; at: string | Date }>`
    SELECT id::text AS id, file_id, folder, media, at FROM arrivals
     WHERE at > ${new Date(sinceMs).toISOString()}::timestamptz AND id > ${afterId}::bigint ORDER BY id DESC LIMIT 3000`;
  const rows = raw.map(r => ({ id: Number(r.id), fileId: r.file_id, folder: r.folder, media: r.media, at: new Date(r.at).getTime() }));
  const files = new Map<string, IKFile>();
  if (rows.some(r => Date.now() - r.at > FRESH_MS)) for (const f of await allFiles(ik)) files.set(f.fileId, f);
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  return {
    rows: rows.flatMap(r => {
      const f = files.get(r.fileId);
      if (!f) return Date.now() - r.at <= FRESH_MS ? [r] : [];
      return [{ ...r, folder: folderOf(f.filePath) || root }];
    }),
    files
  };
}

export async function pruneArrivals(): Promise<void> {
  await ensureArrivals();
  await q`DELETE FROM arrivals WHERE at < now() - interval '60 days'`;
}
