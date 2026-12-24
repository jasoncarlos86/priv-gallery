import type ImageKit from 'imagekit';
import { q } from './db';
import { folderOf, isTrashPath, ikx, type IKFile } from './imagekit';
import { allLocks, upcoming, under } from './locks';
import { ensureFileLockTables } from './filelocks';
import { canSee, isEnvAdmin, parseFolders } from './users';
import type { ShareRow } from './shares';

/** Public links must not bypass individual, group or folder protections, including admin shares. */
export function sharePathAllowed(file: IKFile, lockedPaths: readonly string[], locked: boolean): boolean {
  return !!file.filePath && !isTrashPath(file.filePath) && canSee(null, folderOf(file.filePath)) &&
    !locked && !lockedPaths.some(path => under(folderOf(file.filePath), path));
}

export async function canShareFile(file: IKFile): Promise<boolean> {
  await ensureFileLockTables();
  const [locked, folders, schedules] = await Promise.all([
    q`SELECT 1 FROM file_locks WHERE file_id = ${file.fileId}
      UNION ALL
      SELECT 1 FROM file_group_items i JOIN file_groups g ON g.id = i.group_id
      WHERE i.file_id = ${file.fileId} AND g.lock_group_id IS NOT NULL`,
    allLocks(),
    upcoming()
  ]);
  return sharePathAllowed(file, [...folders, ...schedules.map(s => s.path)], locked.length > 0);
}

/** Re-resolve by stable media ID. A stored path can now name a different file. */
export async function redeemableFile(ik: ImageKit, share: ShareRow): Promise<IKFile | null> {
  // Provider/network errors propagate: do not claim or expose a file when validation fails.
  const file = await ikx(ik).getFileDetails(share.file_id).catch((e: unknown) => {
    if ((e as { status?: number } | null)?.status === 404) return null;
    throw e;
  }) as IKFile | null;
  if (!file || file.fileId !== share.file_id || !(await canShareFile(file))) return null;
  if (isEnvAdmin(share.created_by)) return file;
  // A recreated username cannot inherit a link from a previous account.
  const [owner] = await q<{ allowed_folders: string | null }>`
    SELECT allowed_folders FROM gallery_users
    WHERE username = ${share.created_by} AND status = 'active' AND NOT restricted
      AND created_at <= ${share.created_at} AND (expires_at IS NULL OR expires_at > now())`;
  return owner && canSee(parseFolders(owner.allowed_folders), folderOf(file.filePath)) ? file : null;
}

/** Never issue a CDN URL for longer than the remaining share lifetime. */
export function remainingShareSeconds(expiresAt: string | Date, now = Date.now()): number {
  const seconds = Math.floor((new Date(expiresAt).getTime() - now) / 1000);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
}