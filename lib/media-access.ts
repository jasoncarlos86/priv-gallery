import type ImageKit from 'imagekit';
import { ikClient, ikx, isTrashPath, folderOf, type IKFile } from './imagekit';
import { canSee, type Viewer } from './users';
import { lockedIdsFor } from './filelocks';

export type MediaAccess = {
  allows: (file: IKFile) => boolean;
  resolve: (id: string) => Promise<IKFile | null>;
};

/**
 * Per-request access policy for endpoints returning unblurred media or metadata.
 * Resolve current ImageKit details before using stored IDs or paths.
 * A lock-query error propagates instead of granting access.
 */
export async function mediaAccessFor(viewer: Viewer, ik: ImageKit | null = ikClient()): Promise<MediaAccess> {
  const locked = await lockedIdsFor(viewer);
  return createMediaAccess(viewer, locked, async id =>
    ik ? await ikx(ik).getFileDetails(id) as IKFile : null
  );
}

/** Pure policy plus injected lookup for isolated regression tests. */
export function createMediaAccess(
  viewer: Viewer,
  locked: ReadonlySet<string>,
  lookup: (id: string) => Promise<IKFile | null>
): MediaAccess {
  const allows = (file: IKFile) =>
    !!file.filePath && !isTrashPath(file.filePath) &&
    canSee(viewer.folders, folderOf(file.filePath)) && !locked.has(file.fileId);

  return {
    allows,
    async resolve(id) {
      if (!id || locked.has(id)) return null;
      const file = await lookup(id).catch(() => null);
      return file && file.fileId === id && allows(file) ? file : null;
    }
  };
}