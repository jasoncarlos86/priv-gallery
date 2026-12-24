import type ImageKit from 'imagekit';
import { q } from './db';
import { signedUrl, posterPath } from './imagekit';
import { ensureLockTables } from './locks';
import { ensureGroupTables } from './groups';
import type { Viewer } from './users';

/*
 * Locked files stay where they are. People without access get a heavily blurred, nameless
 * thumbnail and no address for the real file. A lock group = one code; people can be let in
 * by the admin (no code, no notice) or by typing the code once.
 * A file is locked if it has its own lock, or sits in a folder group that carries one.
 *
 * FAIL CLOSED: if the locks can't be read, nothing is shown to non-admins — the error goes up
 * and the request fails. Never fall back to "no locks".
 */

let ready = false;
export async function ensureFileLockTables(): Promise<void> {
  if (ready) return;
  await ensureLockTables();
  await ensureGroupTables();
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

/** Every locked file with its lock: its own lock first, otherwise its folder group's. */
export async function allLocked(): Promise<{ file_id: string; group_id: string }[]> {
  return q<{ file_id: string; group_id: string }>`
    SELECT file_id, group_id::text AS group_id FROM file_locks
    UNION ALL
    SELECT i.file_id, lg.id::text AS group_id
      FROM file_group_items i
      JOIN file_groups g  ON g.id = i.group_id
      JOIN lock_groups lg ON lg.id = g.lock_group_id
     WHERE NOT EXISTS (SELECT 1 FROM file_locks fl WHERE fl.file_id = i.file_id)`;
}

/** Locked file id → its lock, for files this person can't open. Throws if the locks can't be read. */
async function lockedMap(v: Viewer): Promise<Map<string, string>> {
  const [rows, mine] = await Promise.all([
    allLocked(),
    q<{ group_id: string }>`SELECT group_id::text AS group_id FROM lock_group_users WHERE username = ${v.username}`
  ]);
  const open = new Set(mine.map(r => r.group_id));
  return new Map(rows.filter(r => !open.has(r.group_id)).map(r => [r.file_id, r.group_id]));
}

/**
 * Files this person can't open. Throws when the locks can't be read —
 * callers must let that fail the request, never treat it as "nothing locked".
 */
export async function lockedIdsFor(v: Viewer | null): Promise<Set<string>> {
  if (!v || v.role === 'admin' || !process.env.DATABASE_URL) return new Set();
  await ensureFileLockTables();
  return new Set((await lockedMap(v)).keys());
}

/**
 * Returns a function that turns a gallery item into what this viewer may see:
 * unchanged, unchanged with a small lock mark (admin), or locked (blurred, no addresses).
 * For anyone but the admin, a failure to read the locks throws (fail closed).
 */
export async function lockShaper(ik: ImageKit, v: Viewer | null): Promise<Shaper> {
  if (!v || !process.env.DATABASE_URL) return pass;

  if (v.role === 'admin') {
    // the admin may see everything anyway; a failure only costs the small lock marks
    try {
      await ensureFileLockTables();
      const all = new Set((await allLocked()).map(r => r.file_id));
      if (!all.size) return pass;
      return <T extends LockableItem>(item: T) =>
        (all.has(item.id) ? { ...item, lockMark: true } : item) as T & LockFields;
    } catch (e) {
      console.error('[file locks] admin marks unavailable', e);
      return pass;
    }
  }

  // everyone else: no try/catch — if this fails, the request fails and nothing locked is shown
  await ensureFileLockTables();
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
}