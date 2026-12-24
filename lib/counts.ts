import { q, ensureSchema } from './db';
import { invalidateLibraryCache } from './library';
import { invalidateFolderCache } from './walk';

const TTL_SECONDS = 600; // 10 minutes; any file change clears it sooner

export async function getCachedCount(key: string): Promise<number | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    await ensureSchema();
    const r = await q<{ total: number }>`
      SELECT total FROM count_cache
       WHERE key = ${key} AND at > now() - make_interval(secs => ${TTL_SECONDS}::float8)`;
    return r[0] ? r[0].total : null;
  } catch {
    return null; // a cache miss is never an error
  }
}

export async function setCachedCount(key: string, total: number): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    await ensureSchema();
    await q`
      INSERT INTO count_cache (key, total) VALUES (${key}, ${total})
      ON CONFLICT (key) DO UPDATE SET total = EXCLUDED.total, at = now()`;
  } catch {}
}

/** Called after uploads, trash, restore and renames. */
export async function invalidateCounts(): Promise<void> {
  invalidateLibraryCache();
  invalidateFolderCache();
  if (!process.env.DATABASE_URL) return;
  try {
    await ensureSchema();
    await q`DELETE FROM count_cache`;
  } catch {}
}