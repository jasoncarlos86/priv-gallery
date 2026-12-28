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
 * A lock group that hides goes further: people who aren't on its list get no sign of the file at all, not even a lock.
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
  await q`ALTER TABLE lock_groups ADD COLUMN IF NOT EXISTS hides BOOLEAN NOT NULL DEFAULT false`;
  await q`CREATE UNIQUE INDEX IF NOT EXISTS lock_groups_one_hides ON lock_groups (hides) WHERE hides`;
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
export type LockFields = { locked?: boolean; lockGroup?: string; lockMark?: boolean; hideMark?: boolean };
export type Shaper = <T extends LockableItem>(item: T, filePath: string) => T & LockFields;

const pass: Shaper = <T extends LockableItem>(item: T) => item as T & LockFields;

/** Which of these files carry a lock of their own. Throws if that can't be read. */
export async function ownLocks(ids: string[]): Promise<Set<string>> {
  if (!process.env.DATABASE_URL || !ids.length) return new Set();
  await ensureFileLockTables();
  return new Set((await q<{ file_id: string }>`SELECT file_id FROM file_locks WHERE file_id = ANY(${ids}::text[])`).map(r => r.file_id));
}

/** Storage gave a moved file a new id: its lock goes along. Throws if that didn't work, so the caller can take the move back. */
export async function moveLock(was: string, now: string): Promise<void> {
  if (was === now) return;
  const put = await q`
    INSERT INTO file_locks (file_id, group_id, locked_by, locked_at)
    SELECT ${now}, group_id, locked_by, locked_at FROM file_locks WHERE file_id = ${was}
    ON CONFLICT (file_id) DO UPDATE SET group_id = EXCLUDED.group_id, locked_by = EXCLUDED.locked_by RETURNING 1`;
  if (!put.length) throw new Error('lock not found');
  await q`DELETE FROM file_locks WHERE file_id = ${was}`.catch(() => {});
}

export async function forgetLocks(ids: string[]): Promise<void> {
  if (!process.env.DATABASE_URL || !ids.length) return;
  await ensureFileLockTables();
  await q`DELETE FROM file_locks WHERE file_id = ANY(${ids}::text[])`;
}

type LockRow = { file_id: string; group_id: string; hides: boolean };
/** Every locked file with its lock: its own lock first, otherwise its folder group's. */
export async function allLocked(): Promise<LockRow[]> {
  return q<LockRow>`
    SELECT f.file_id, f.group_id::text AS group_id, l.hides FROM file_locks f JOIN lock_groups l ON l.id = f.group_id
    UNION ALL
    SELECT i.file_id, lg.id::text AS group_id, lg.hides
      FROM file_group_items i
      JOIN file_groups g  ON g.id = i.group_id
      JOIN lock_groups lg ON lg.id = g.lock_group_id
     WHERE NOT EXISTS (SELECT 1 FROM file_locks fl WHERE fl.file_id = i.file_id)`;
}

/** Locked file id → its lock, for files this person can't open. Throws if the locks can't be read. */
async function lockedMap(v: Viewer): Promise<Map<string, LockRow>> {
  const [rows, mine] = await Promise.all([
    allLocked(),
    q<{ group_id: string }>`SELECT group_id::text AS group_id FROM lock_group_users WHERE username = ${v.lockName ?? v.username}`
  ]);
  const open = new Set(mine.map(r => r.group_id));
  return new Map(rows.filter(r => !open.has(r.group_id)).map(r => [r.file_id, r]));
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

/** Files this person must not even know about. Leave them out of lists and counts. Throws like lockedIdsFor. */
export async function hiddenIdsFor(v: Viewer | null): Promise<Set<string>> {
  if (!v || v.role === 'admin' || !process.env.DATABASE_URL) return new Set();
  await ensureFileLockTables();
  return new Set([...(await lockedMap(v)).values()].filter(r => r.hides).map(r => r.file_id));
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
      const all = new Map((await allLocked()).map(r => [r.file_id, r.hides]));
      if (!all.size) return pass;
      return <T extends LockableItem>(item: T) =>
        (all.has(item.id) ? { ...item, lockMark: true, ...(all.get(item.id) && { hideMark: true }) } : item) as T & LockFields;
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
    // lists leave hidden files out before this; if one ever slips through, it still shows nothing
    const src = g.hides ? '' : item.media === 'image' ? filePath : item.media === 'video' ? posterPath(filePath) : '';
    return {
      ...item,
      name: 'Locked',
      thumb: src ? signedUrl(ik, src, [{ width: '200', quality: '40', blur: '90' }]) : '',
      view: '',
      original: '',
      locked: true,
      lockGroup: g.hides ? '' : g.group_id
    } as T & LockFields;
  };
}