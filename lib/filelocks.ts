import type ImageKit from 'imagekit';
import { q } from './db';
import { signedUrl, posterPath } from './imagekit';
import { ensureLockTables } from './locks';
import type { Viewer } from './users';

/*
 * Locked files stay where they are. People without access get a heavily blurred, nameless
 * thumbnail and no address for the real file. A lock group = one code; people can be let in
 * by the admin (no code, no notice) or by typing the code once.
 */

let ready = false;
export async function ensureFileLockTables(): Promise<void> {
  if (ready) return;
  await ensureLockTables(); // lock_attempts, shared with folder locks
  await q`
    CREATE TABLE IF NOT EXISTS lock_groups (
      id         BIGSERIAL PRIMARY KEY,
      name       TEXT NOT NULL,
      salt       TEXT,
      hash       TEXT,
      is_default BOOLEAN NOT NULL DEFAULT false,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE UNIQUE INDEX IF NOT EXISTS lock_groups_one_default ON lock_groups (is_default) WHERE is_default`;
  await q`
    CREATE TABLE IF NOT EXISTS file_locks (
      file_id   TEXT PRIMARY KEY,
      group_id  BIGINT NOT NULL REFERENCES lock_groups(id) ON DELETE CASCADE,
      locked_by TEXT,
      locked_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS file_locks_group ON file_locks (group_id)`;
  // via = 'admin' (let in by the admin) or 'code' (typed the code)
  await q`
    CREATE TABLE IF NOT EXISTS lock_group_users (
      group_id BIGINT NOT NULL REFERENCES lock_groups(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      via      TEXT NOT NULL DEFAULT 'admin',
      at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (group_id, username)
    )`;
  ready = true;
}

export type LockableItem = { id: string; name: string; media: string; thumb: string; view: string; original: string };
export type LockFields = { locked?: boolean; lockGroup?: string; lockMark?: boolean };
export type Shaper = <T extends LockableItem>(item: T, filePath: string) => T & LockFields;

const pass: Shaper = <T extends LockableItem>(item: T) => item as T & LockFields;

/** Locked file id → its group, for files this person can't open. Empty for the admin. */
async function lockedMap(v: Viewer): Promise<Map<string, string>> {
  const rows = await q<{ file_id: string; group_id: string }>`
    SELECT fl.file_id, fl.group_id::text AS group_id
      FROM file_locks fl
     WHERE NOT EXISTS (
       SELECT 1 FROM lock_group_users u WHERE u.group_id = fl.group_id AND u.username = ${v.username})`;
  return new Map(rows.map(r => [r.file_id, r.group_id]));
}

export async function lockedIdsFor(v: Viewer | null): Promise<Set<string>> {
  if (!v || v.role === 'admin' || !process.env.DATABASE_URL) return new Set();
  await ensureFileLockTables();
  return new Set((await lockedMap(v)).keys());
}

/**
 * Returns a function that turns a gallery item into what this viewer may see:
 * unchanged, unchanged with a small lock mark (admin), or locked (blurred, no addresses).
 */
export async function lockShaper(ik: ImageKit, v: Viewer | null): Promise<Shaper> {
  if (!v || !process.env.DATABASE_URL) return pass;
  try {
    await ensureFileLockTables();

    if (v.role === 'admin') {
      const all = new Set((await q<{ file_id: string }>`SELECT file_id FROM file_locks`).map(r => r.file_id));
      if (!all.size) return pass;
      return <T extends LockableItem>(item: T) =>
        (all.has(item.id) ? { ...item, lockMark: true } : item) as T & LockFields;
    }

    const locked = await lockedMap(v);
    if (!locked.size) return pass;
    return <T extends LockableItem>(item: T, filePath: string) => {
      const g = locked.get(item.id);
      if (!g) return item as T & LockFields;
      const src = item.media === 'image' ? filePath : item.media === 'video' ? posterPath(filePath) : '';
      return {
        ...item,
        name: 'Locked',
        thumb: src ? signedUrl(ik, src, [{ width: '200', quality: '40', blur: '90' }]) : '',
        view: '',
        original: '',
        locked: true,
        lockGroup: g
      } as T & LockFields;
    };
  } catch (e) {
    console.error('[file locks]', e);
    return pass;
  }
}