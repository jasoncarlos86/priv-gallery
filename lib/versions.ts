import { q, ensureSchema } from './db';

export type VersionInfo = {
  hidden: Set<string>;        // non-primary versions: kept out of folder listings
  sizes: Map<string, number>; // any grouped file -> how many versions in its group
};

const empty = (): VersionInfo => ({ hidden: new Set(), sizes: new Map() });

export async function versionInfo(): Promise<VersionInfo> {
  if (!process.env.DATABASE_URL) return empty();
  try {
    await ensureSchema();
    const rows = await q<{ file_id: string; is_primary: boolean; n: number }>`
      SELECT file_id, is_primary, (count(*) OVER (PARTITION BY group_id))::int AS n
        FROM versions`;
    const info = empty();
    for (const r of rows) {
      info.sizes.set(r.file_id, r.n);
      if (!r.is_primary) info.hidden.add(r.file_id);
    }
    return info;
  } catch {
    return empty();
  }
}

/** Link files as versions of each other. Any groups they already belong to are merged in. */
export async function linkVersions(ids: string[], primary: string): Promise<number> {
  await ensureSchema();
  if (!ids.includes(primary)) throw new Error('Main image must be one of the linked files');
  // One atomic UPSERT; the old delete+insert could leave a half-finished group on failure.
  const rows=await q<{file_id:string}>`
    WITH selected AS (
      SELECT DISTINCT group_id FROM versions WHERE file_id=ANY(${ids}::text[])
    ), members AS (
      SELECT unnest(${ids}::text[]) AS file_id
      UNION SELECT file_id FROM versions WHERE group_id IN (SELECT group_id FROM selected)
    )
    INSERT INTO versions(file_id,group_id,is_primary)
      SELECT file_id,${primary}::text,file_id=${primary}::text FROM members
      ON CONFLICT(file_id) DO UPDATE SET group_id=EXCLUDED.group_id,is_primary=EXCLUDED.is_primary,linked_at=now()
      RETURNING file_id`;
  return rows.length;
}

/** Take one file out of its group; promotes a new primary or dissolves a group of one. */
export async function detachVersion(fileId: string): Promise<void> {
  await ensureSchema();
  const row = await q<{ group_id: string; is_primary: boolean }>`
    SELECT group_id, is_primary FROM versions WHERE file_id = ${fileId}`;
  if (!row[0]) return;

  await q`DELETE FROM versions WHERE file_id = ${fileId}`;
  const rest = await q<{ file_id: string }>`
    SELECT file_id FROM versions WHERE group_id = ${row[0].group_id} ORDER BY linked_at, file_id`;

  if (rest.length <= 1) {
    await q`DELETE FROM versions WHERE group_id = ${row[0].group_id}`;
  } else if (row[0].is_primary) {
    await q`UPDATE versions SET is_primary = true WHERE file_id = ${rest[0].file_id}`;
  }
}

export async function setPrimary(fileId: string): Promise<void> {
  await ensureSchema();
  const row = await q<{ group_id: string }>`SELECT group_id FROM versions WHERE file_id = ${fileId}`;
  if (!row[0]) throw new Error('Not part of a version group');
  await q`UPDATE versions SET is_primary = (file_id = ${fileId}) WHERE group_id = ${row[0].group_id}`;
}