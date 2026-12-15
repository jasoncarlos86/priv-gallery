import { q } from './db';
import { ikClient, ikx, mediaOf, urlsFor, isTrashPath, type IKFile, type Media } from './imagekit';
import { pool } from './walk';
import { ensureEngageTables, folderLabel } from './engage';

export type FileInfo = {
  name: string;
  media: Media;
  thumb: string;
  view: string;
  folder: string;
  created: string | null;
} | null;

/**
 * Current name, folder and signed thumbnail for each id; null when deleted or trashed.
 * Also remembers each file's folder and kind for taste calculations.
 */
export async function resolveFiles(ids: string[], max = 150): Promise<Record<string, FileInfo>> {
  const ik = ikClient();
  const out: Record<string, FileInfo> = {};
  if (!ik) return out;
  const uniq = [...new Set(ids)].slice(0, max);
  const found: { id: string; name: string; path: string; folder: string; media: Media }[] = [];

  await pool(uniq, 8, async id => {
    try {
      const d = (await ikx(ik).getFileDetails(id)) as IKFile;
      if (!d?.filePath || isTrashPath(d.filePath)) { out[id] = null; return; }
      const media = mediaOf(d);
      const u = urlsFor(ik, d.filePath, media);
      const folder = folderLabel(d.filePath);
      out[id] = { name: d.name, media, thumb: u.thumb, view: u.view, folder, created: d.createdAt ?? null };
      found.push({ id, name: d.name, path: d.filePath, folder, media });
    } catch {
      out[id] = null;
    }
  });

  if (process.env.DATABASE_URL && found.length) {
    try {
      await ensureEngageTables();
      await q`
        INSERT INTO file_meta (file_id, name, file_path, folder, media)
        SELECT * FROM unnest(
          ${found.map(f => f.id)}::text[],
          ${found.map(f => f.name)}::text[],
          ${found.map(f => f.path)}::text[],
          ${found.map(f => f.folder)}::text[],
          ${found.map(f => f.media)}::text[]
        )
        ON CONFLICT (file_id) DO UPDATE
           SET name = EXCLUDED.name, file_path = EXCLUDED.file_path,
               folder = EXCLUDED.folder, media = EXCLUDED.media, updated_at = now()`;
    } catch (e) {
      console.warn('[file_meta]', e);
    }
  }
  return out;
}