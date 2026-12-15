import { ikClient, ikx, mediaOf, urlsFor, isTrashPath, folderOf, type IKFile, type Media } from './imagekit';
import { pool } from './walk';

export type FileInfo = {
  name: string;
  media: Media;
  thumb: string;
  view: string;
  folder: string;
  created: string | null;
} | null;

/** Current name, folder and signed thumbnail for each id; null when deleted or trashed. */
export async function resolveFiles(ids: string[], max = 150): Promise<Record<string, FileInfo>> {
  const ik = ikClient();
  const out: Record<string, FileInfo> = {};
  if (!ik) return out;
  const uniq = [...new Set(ids)].slice(0, max);
  await pool(uniq, 8, async id => {
    try {
      const d = (await ikx(ik).getFileDetails(id)) as IKFile;
      if (!d?.filePath || isTrashPath(d.filePath)) { out[id] = null; return; }
      const media = mediaOf(d);
      const u = urlsFor(ik, d.filePath, media);
      out[id] = {
        name: d.name,
        media,
        thumb: u.thumb,
        view: u.view,
        folder: folderOf(d.filePath).split('/').filter(Boolean).pop() || 'root',
        created: d.createdAt ?? null
      };
    } catch {
      out[id] = null;
    }
  });
  return out;
}