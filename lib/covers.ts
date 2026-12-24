import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { mediaOf, posterPath, type IKFile } from './imagekit';
import { pool } from './walk';

const FRESH_HOURS = 12;

let ready = false;
export async function ensureCoverTable() {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS folder_covers (
      path      TEXT PRIMARY KEY,
      file_path TEXT,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // pinned: the admin chose this cover — never replaced automatically
  await q`ALTER TABLE folder_covers ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false`;
  await q`ALTER TABLE folder_covers ADD COLUMN IF NOT EXISTS file_id TEXT`;
  ready = true;
}

/**
 * A cover picture per folder. If the admin pinned one, that one.
 * Otherwise a random one of its newest 100 images, kept for FRESH_HOURS;
 * a folder with only videos uses the newest video's thumbnail.
 */
export type Cover = { path: string; fileId: string | null };

export async function coversFor(ik: ImageKit, paths: string[]): Promise<Map<string, Cover | null>> {
  const out = new Map<string, Cover | null>();
  if (!paths.length || !process.env.DATABASE_URL) return out;
  await ensureCoverTable();

  const rows = await q<{ path: string; file_path: string | null; file_id: string | null; pinned: boolean; fresh: boolean }>`
    SELECT path, file_path, file_id, pinned, (at > now() - make_interval(hours => ${FRESH_HOURS}::int)) AS fresh
      FROM folder_covers WHERE path = ANY(${paths}::text[])`;
  const have = new Map(rows.map(r => [r.path, r]));

  const stale = paths.filter(p => {
    const r = have.get(p);
    return !r || (!r.pinned && !r.fresh);
  });

  await pool(stale, 4, async p => {
    try {
      const batch = (await ik.listFiles({
        path: p, type: 'file', sort: 'DESC_CREATED', limit: 100
      } as never)) as unknown as IKFile[];
      const files = batch.filter(f => f.type !== 'folder');
      const images = files.filter(f => mediaOf(f) === 'image');
      const firstVideo = files.find(f => mediaOf(f) === 'video');
      const source = images.length ? images[Math.floor(Math.random() * images.length)] : firstVideo;
      const pick = source ? (mediaOf(source) === 'video' ? posterPath(source.filePath) : source.filePath) : null;
      const fileId = source?.fileId ?? null;
      await q`
        INSERT INTO folder_covers (path, file_path, file_id, at) VALUES (${p}, ${pick}, ${fileId}, now())
        ON CONFLICT (path) DO UPDATE SET file_path = EXCLUDED.file_path, file_id = EXCLUDED.file_id, at = now()
         WHERE NOT folder_covers.pinned`;
      have.set(p, { path: p, file_path: pick, file_id: fileId, pinned: false, fresh: true });
    } catch {
      // keep whatever we had
    }
  });

  for (const p of paths) {
    const row = have.get(p);
    out.set(p, row?.file_path ? { path: row.file_path, fileId: row.file_id } : null);
  }
  return out;
}