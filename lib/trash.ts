import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { refuseConnected, ikx, mediaOf, isTrashPath, folderOf, TRASH, type IKFile } from './imagekit';
import { invalidateCounts } from './counts';
import { detachVersion } from './versions';

let trashFolderReady = false;

async function ensureTrashFolder(ik: ImageKit) {
  if (trashFolderReady) return;
  await ikx(ik).createFolder({ folderName: TRASH.slice(1), parentFolderPath: '/' }).catch(() => {});
  trashFolderReady = true;
}

/**
 * Moves one file into /_trash/<fileId>/ and records it so it can be restored.
 * Open reports on the file are closed, and it leaves any version group.
 */
export async function moveToTrash(ik: ImageKit, fileId: string, actor: string): Promise<IKFile> {
  const x = ikx(ik);
  await ensureSchema();
  await ensureTrashFolder(ik);

  const d = (await x.getFileDetails(fileId)) as IKFile;
  if (!d?.filePath) throw new Error('file not found');
  if (isTrashPath(d.filePath)) throw new Error('already in trash');
  refuseConnected(d.filePath, fileId);

  const from = folderOf(d.filePath);
  const dest = `${TRASH}/${fileId}`;

  await x.createFolder({ folderName: fileId, parentFolderPath: TRASH }).catch(() => {});
  await x.moveFile({ sourceFilePath: d.filePath, destinationPath: dest });

  await q`
    INSERT INTO trash (file_id, name, original_path, trash_path, media, deleted_by)
    VALUES (${fileId}, ${d.name}, ${from}, ${`${dest}/${d.name}`}, ${mediaOf(d)}, ${actor})
    ON CONFLICT (file_id) DO UPDATE
       SET name = EXCLUDED.name, original_path = EXCLUDED.original_path,
           trash_path = EXCLUDED.trash_path, media = EXCLUDED.media,
           deleted_by = EXCLUDED.deleted_by, deleted_at = now()`;

  await q`
    UPDATE reports SET status = 'resolved', resolved_at = now(), resolved_by = ${actor}
     WHERE file_id = ${fileId} AND status = 'open'`;

  await detachVersion(fileId).catch(() => {});
  await q`DELETE FROM image_hashes WHERE file_id = ${fileId}`;

  await invalidateCounts();
  return d;
}

export const TRASH_DAYS = 30;

/** Delete one trashed file for good, with everything that pointed at it. */
export async function purgeTrashed(ik: ImageKit, fileId: string): Promise<void> {
  const x = ikx(ik);
  try {
    await x.deleteFolder(`${TRASH}/${fileId}/`);
  } catch (first) {
    try { await x.deleteFile(fileId); }
    catch (second) {
      // already gone at ImageKit: just tidy our side
      if ((second as { status?: number }).status !== 404) throw first;
    }
  }
  await q`DELETE FROM trash WHERE file_id = ${fileId}`;
  await q`DELETE FROM fav_items WHERE file_id = ${fileId}`;
  await q`DELETE FROM file_tags WHERE file_id = ${fileId}`.catch(() => []);
  await q`DELETE FROM image_embeds WHERE file_id = ${fileId}`.catch(() => []);
}
