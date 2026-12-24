import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { refuseConnected, ikx, ARCHIVE, folderOf, type Media } from './imagekit';
import { isValidFolderPath } from './folder-names';
import { moveToTrash } from './trash';

let ready = false;

export async function ensureArchiveTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS archive (
      file_id       TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      original_path TEXT NOT NULL,
      archive_path  TEXT NOT NULL,
      media         TEXT,
      kept_id       TEXT,
      similarity    INT,
      reason        TEXT,
      archived_by   TEXT,
      archived_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

export type ArchiveRow = {
  file_id: string;
  name: string;
  original_path: string;
  archive_path: string;
  media: string | null;
  kept_id: string | null;
  similarity: number | null;
  reason: string | null;
  archived_by: string | null;
  archived_at: string | Date;
};

/** Move a file into /_archive/<fileId>/, where only the admin's Archive page sees it. */
export async function moveToArchive(
  ik: ImageKit,
  f: { id: string; name: string; path: string; media: Media },
  info: { keptId: string | null; similarity: number | null; reason: string; actor: string }
): Promise<void> {
  await ensureArchiveTables();
  refuseConnected(f.path, f.id);
  const x = ikx(ik);
  await x.createFolder({ folderName: ARCHIVE.slice(1), parentFolderPath: '/' }).catch(() => {});
  await x.createFolder({ folderName: f.id, parentFolderPath: ARCHIVE }).catch(() => {});

  const dir = `${ARCHIVE}/${f.id}`;
  await x.moveFile({ sourceFilePath: f.path, destinationPath: dir });
  const newPath = `${dir}/${f.name}`;

  await q`
    INSERT INTO archive (file_id, name, original_path, archive_path, media, kept_id, similarity, reason, archived_by)
    VALUES (${f.id}, ${f.name}, ${folderOf(f.path)}, ${newPath}, ${f.media},
            ${info.keptId}, ${info.similarity}, ${info.reason}, ${info.actor})
    ON CONFLICT (file_id) DO UPDATE
       SET name = EXCLUDED.name, original_path = EXCLUDED.original_path, archive_path = EXCLUDED.archive_path,
           media = EXCLUDED.media, kept_id = EXCLUDED.kept_id, similarity = EXCLUDED.similarity,
           reason = EXCLUDED.reason, archived_by = EXCLUDED.archived_by, archived_at = now()`;
  await q`UPDATE image_hashes SET file_path = ${newPath} WHERE file_id = ${f.id}`;
}

/** Put it back where it came from, and never archive this pair again. */
export async function restoreFromArchive(ik: ImageKit, row: ArchiveRow): Promise<void> {
  const x = ikx(ik);
  const dest = row.original_path || '/';

  if (dest !== '/' && !isValidFolderPath(dest)) {
    const nm = dest.split('/').filter(Boolean).pop() || dest;
    throw new Error(`"${nm}" has spaces or symbols ImageKit won't accept — rename it in Settings → Boards first`);
  }
  if (dest !== '/') {
    const cut = dest.lastIndexOf('/');
    await x.createFolder({ folderName: dest.slice(cut + 1), parentFolderPath: dest.slice(0, cut) || '/' }).catch(() => {});
  }

  await x.moveFile({ sourceFilePath: row.archive_path, destinationPath: dest });
  await x.deleteFolder(`${ARCHIVE}/${row.file_id}/`).catch(() => {});
  await q`DELETE FROM archive WHERE file_id = ${row.file_id}`;
  await q`UPDATE image_hashes SET file_path = ${`${dest === '/' ? '' : dest}/${row.name}`} WHERE file_id = ${row.file_id}`;

  if (row.kept_id) {
    const [a, b] = row.kept_id < row.file_id ? [row.kept_id, row.file_id] : [row.file_id, row.kept_id];
    await q`INSERT INTO dup_ignores (a, b) VALUES (${a}, ${b}) ON CONFLICT DO NOTHING`;
  }
}

/** From the archive to the trash; restoring from the trash later goes to the original folder. */
export async function trashFromArchive(ik: ImageKit, row: ArchiveRow, actor: string): Promise<void> {
  await moveToTrash(ik, row.file_id, actor);
  await q`UPDATE trash SET original_path = ${row.original_path} WHERE file_id = ${row.file_id}`;
  await ikx(ik).deleteFolder(`${ARCHIVE}/${row.file_id}/`).catch(() => {});
  await q`DELETE FROM archive WHERE file_id = ${row.file_id}`;
}