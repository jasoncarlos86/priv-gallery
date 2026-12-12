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
  const all = new Set(ids);
  const groups = await q<{ group_id: string }>`
    SELECT DISTINCT group_id FROM versions WHERE file_id = ANY(${ids}::text[])`;
  if (groups.length) {
    const more = await q<{ file_id: string }>`
      SELECT file_id FROM versions WHERE group_id = ANY(${groups.map(g => g.group_id)}::text[])`;
    more.forEach(m => all.add(m.file_id));
  }
  const list = [...all];
  if (!list.includes(primary)) throw new Error('Main image must be one of the linked files');

  await q`DELETE FROM versions WHERE file_id = ANY(${list}::text[])`;
  await q`
    INSERT INTO versions (file_id, group_id, is_primary)
    SELECT f, ${primary}::text, f = ${primary}::text
      FROM unnest(${list}::text[]) AS f`;
  return list.length;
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