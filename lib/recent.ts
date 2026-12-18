import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { ikx, cleanPath, folderOf, isTrashPath, type IKFile } from './imagekit';
import { pool } from './walk';

/*
 * ImageKit stores an upload at once, but its file *list* can take seconds to a minute or two
 * to include it. We remember what was just uploaded (looked up by id, which is immediate)
 * and add it to listings until ImageKit's list catches up.
 */

const KEEP_MIN = 15;

let ready = false;
async function ensureRecentTables() {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS recent_files (
      file_id TEXT PRIMARY KEY,
      folder  TEXT NOT NULL,
      data    JSONB NOT NULL,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS recent_files_folder ON recent_files (folder, at)`;
  await q`
    CREATE TABLE IF NOT EXISTS recent_folders (
      path TEXT PRIMARY KEY,
      at   TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

/** The gallery's name for a file's folder: '' for the root, '/name' otherwise. */
const folderKey = (filePath: string) => {
  const f = folderOf(filePath);
  return f === '/' ? '' : f;
};

/** Is this folder directly under the gallery root (so it gets a folder card)? */
const isTopLevel = (path: string) => {
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  if (!path || !path.startsWith(root + '/')) return false;
  return !path.slice(root.length + 1).includes('/');
};

export async function recordFolder(path: string): Promise<void> {
  if (!process.env.DATABASE_URL || !isTopLevel(path)) return;
  await ensureRecentTables();
  await q`INSERT INTO recent_folders (path) VALUES (${path}) ON CONFLICT (path) DO UPDATE SET at = now()`;
}

/** Look up freshly uploaded files by id and remember them for a while. */
export async function recordFiles(ik: ImageKit, ids: string[]): Promise<number> {
  if (!process.env.DATABASE_URL || !ids.length) return 0;
  await ensureRecentTables();
  let n = 0;
  const folders = new Set<string>();
  await pool(ids, 5, async id => {
    try {
      const d = (await ikx(ik).getFileDetails(id)) as IKFile;
      if (!d?.filePath || isTrashPath(d.filePath)) return;
      const folder = folderKey(d.filePath);
      await q`
        INSERT INTO recent_files (file_id, folder, data) VALUES (${d.fileId}, ${folder}, ${JSON.stringify(d)}::jsonb)
        ON CONFLICT (file_id) DO UPDATE SET folder = EXCLUDED.folder, data = EXCLUDED.data, at = now()`;
      folders.add(folder);
      n++;
    } catch { /* not there — nothing to remember */ }
  });
  for (const f of folders) await recordFolder(f).catch(() => {});
  if (Math.random() < 0.05) await q`DELETE FROM recent_files WHERE at < now() - interval '1 day'`;
  return n;
}

/** New top-level folders ImageKit may not list yet. */
export async function recentFolders(): Promise<string[]> {
  if (!process.env.DATABASE_URL) return [];
  await ensureRecentTables();
  const rows = await q<{ path: string }>`
    SELECT path FROM recent_folders WHERE at > now() - make_interval(mins => ${KEEP_MIN}::int)`;
  return rows.map(r => r.path);
}

export async function forgetFolders(paths: string[]): Promise<void> {
  if (!paths.length || !process.env.DATABASE_URL) return;
  await q`DELETE FROM recent_folders WHERE path = ANY(${paths}::text[])`;
}

/**
 * Just-uploaded files in this folder that ImageKit's list doesn't show yet.
 * Each one is checked again (it may have been trashed or moved since), and
 * forgotten as soon as the list includes it.
 */
export async function recentMissing(ik: ImageKit, folder: string, present: Set<string>): Promise<IKFile[]> {
  if (!process.env.DATABASE_URL) return [];
  await ensureRecentTables();
  const rows = await q<{ file_id: string }>`
    SELECT file_id FROM recent_files
     WHERE folder = ${folder} AND at > now() - make_interval(mins => ${KEEP_MIN}::int)
     ORDER BY at DESC LIMIT 60`;
  if (!rows.length) return [];

  const caughtUp = rows.filter(r => present.has(r.file_id)).map(r => r.file_id);
  if (caughtUp.length) await q`DELETE FROM recent_files WHERE file_id = ANY(${caughtUp}::text[])`;

  const out: IKFile[] = [];
  const gone: string[] = [];
  await pool(rows.filter(r => !present.has(r.file_id)), 5, async r => {
    try {
      const d = (await ikx(ik).getFileDetails(r.file_id)) as IKFile;
      if (d?.filePath && !isTrashPath(d.filePath) && folderKey(d.filePath) === folder) out.push(d);
      else gone.push(r.file_id);
    } catch {
      gone.push(r.file_id);
    }
  });
  if (gone.length) await q`DELETE FROM recent_files WHERE file_id = ANY(${gone}::text[])`;
  return out.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
}