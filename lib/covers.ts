import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { mediaOf, type IKFile } from './imagekit';
import { pool } from './walk';

const FRESH_HOURS = 12;

let ready = false;
async function ensureCoverTable() {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS folder_covers (
      path      TEXT PRIMARY KEY,
      file_path TEXT,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

/**
 * A cover picture per folder: a random one of its newest 100 images,
 * kept for FRESH_HOURS so it doesn't change on every page load.
 * Null when the folder has no images (e.g. videos only).
 */
export async function coversFor(ik: ImageKit, paths: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!paths.length || !process.env.DATABASE_URL) return out;
  await ensureCoverTable();

  const rows = await q<{ path: string; file_path: string | null; fresh: boolean }>`
    SELECT path, file_path, (at > now() - make_interval(hours => ${FRESH_HOURS}::int)) AS fresh
      FROM folder_covers WHERE path = ANY(${paths}::text[])`;
  const have = new Map(rows.map(r => [r.path, r]));

  const stale = paths.filter(p => !have.get(p)?.fresh);
  await pool(stale, 4, async p => {
    try {
      const batch = (await ik.listFiles({
        path: p, type: 'file', sort: 'DESC_CREATED', limit: 100
      } as never)) as unknown as IKFile[];
      const images = batch.filter(f => f.type !== 'folder' && mediaOf(f) === 'image');
      const pick = images.length ? images[Math.floor(Math.random() * images.length)].filePath : null;
      await q`
        INSERT INTO folder_covers (path, file_path, at) VALUES (${p}, ${pick}, now())
        ON CONFLICT (path) DO UPDATE SET file_path = EXCLUDED.file_path, at = now()`;
      have.set(p, { path: p, file_path: pick, fresh: true });
    } catch {
      // keep whatever we had
    }
  });

  for (const p of paths) out.set(p, have.get(p)?.file_path ?? null);
  return out;
}