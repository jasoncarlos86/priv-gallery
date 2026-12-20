import { q, ensureSchema } from './db';

/*
 * Named groups inside a folder ("Beach day", "Studio set"). A file is in at most one group.
 * Groups live only in the database; the files stay where they are in ImageKit.
 * A group can carry a description and a file lock.
 * Folder paths are compared without a trailing slash, so "/a" and "/a/" are the same folder.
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
  await q`
    ALTER TABLE file_groups
      ADD COLUMN IF NOT EXISTS lock_group_id BIGINT,
      ADD COLUMN IF NOT EXISTS description TEXT`;
  ready = true;
}

export type Group = { id: string; name: string; position: number; lock: string | null; note: string | null };

const bare = (folder: string) => folder.replace(/\/+$/, '');

/** A folder's groups, in the admin's order. */
export async function groupsIn(folder: string): Promise<Group[]> {
  if (!process.env.DATABASE_URL || !folder) return [];
  await ensureGroupTables();
  return q<Group>`
    SELECT id::text AS id, name, position, lock_group_id::text AS lock, description AS note
      FROM file_groups
     WHERE rtrim(folder, '/') = ${bare(folder)}
     ORDER BY position, id`;
}

/** file id → group id, for one folder's groups. */
export async function membership(folder: string): Promise<Map<string, string>> {
  await ensureGroupTables();
  const rows = await q<{ file_id: string; group_id: string }>`
    SELECT i.file_id, i.group_id::text AS group_id
      FROM file_group_items i JOIN file_groups g ON g.id = i.group_id
     WHERE rtrim(g.folder, '/') = ${bare(folder)}`;
  return new Map(rows.map(r => [r.file_id, r.group_id]));
}

export const cleanGroupName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 60);

/** The group with this name in a folder — made if it doesn't exist. Returns its id. */
export async function groupNamed(folder: string, name: string, note?: string | null): Promise<string> {
  await ensureGroupTables();
  const [g] = await q<{ id: string }>`
    SELECT id::text AS id FROM file_groups
     WHERE rtrim(folder, '/') = ${bare(folder)} AND name = ${name}
     ORDER BY id LIMIT 1`;
  if (g) {
    if (note) await q`UPDATE file_groups SET description = COALESCE(description, ${note}) WHERE id = ${g.id}::bigint`;
    return g.id;
  }
  const [n] = await q<{ id: string }>`
    INSERT INTO file_groups (folder, name, position, description)
    VALUES (${bare(folder)}, ${name},
            COALESCE((SELECT max(position) + 1 FROM file_groups WHERE rtrim(folder, '/') = ${bare(folder)}), 0),
            ${note ?? null})
    RETURNING id::text AS id`;
  return n.id;
}

/** Put files in a group (moving them out of any other). Returns how many. */
export async function addToGroup(groupId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  await ensureGroupTables();
  const rows = await q`
    INSERT INTO file_group_items (file_id, group_id)
    SELECT f, ${groupId}::bigint FROM unnest(${ids}::text[]) AS f
    ON CONFLICT (file_id) DO UPDATE SET group_id = EXCLUDED.group_id, added_at = now()
    RETURNING 1`;
  return rows.length;
}