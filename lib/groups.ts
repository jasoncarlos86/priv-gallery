import { q, ensureSchema } from './db';

/*
 * Named groups inside a folder ("Beach day", "Studio set"). A file is in at most one group.
 * Groups live only in the database; the files stay where they are in ImageKit.
 */

let ready = false;
export async function ensureGroupTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS file_groups (
      id         BIGSERIAL PRIMARY KEY,
      folder     TEXT NOT NULL,
      name       TEXT NOT NULL,
      position   INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS file_groups_folder ON file_groups (folder, position)`;
  await q`
    CREATE TABLE IF NOT EXISTS file_group_items (
      file_id  TEXT PRIMARY KEY,
      group_id BIGINT NOT NULL REFERENCES file_groups(id) ON DELETE CASCADE,
      added_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS file_group_items_group ON file_group_items (group_id)`;
  // a whole group can carry a file lock (a lock_groups id); its files are locked while they're in it
  await q`ALTER TABLE file_groups ADD COLUMN IF NOT EXISTS lock_group_id BIGINT`;
  ready = true;
}

export type Group = { id: string; name: string; position: number; lock: string | null };

/** A folder's groups, in the admin's order. */
export async function groupsIn(folder: string): Promise<Group[]> {
  if (!process.env.DATABASE_URL || !folder) return [];
  await ensureGroupTables();
  return q<Group>`
    SELECT id::text AS id, name, position, lock_group_id::text AS lock FROM file_groups
     WHERE folder = ${folder} ORDER BY position, id`;
}

/** file id → group id, for one folder's groups. */
export async function membership(folder: string): Promise<Map<string, string>> {
  await ensureGroupTables();
  const rows = await q<{ file_id: string; group_id: string }>`
    SELECT i.file_id, i.group_id::text AS group_id
      FROM file_group_items i JOIN file_groups g ON g.id = i.group_id
     WHERE g.folder = ${folder}`;
  return new Map(rows.map(r => [r.file_id, r.group_id]));
}

export const cleanGroupName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 60);