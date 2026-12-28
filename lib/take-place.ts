import { q } from './db';
import { allLocked, ensureFileLockTables } from './filelocks';
import { ensureInboxTable } from './inbox';
import { addToGroup, ensureGroupTables } from './groups';
import { mediaOf, dim, type IKFile } from './imagekit';

/** The new files get the lock of the ones they replace or are linked to. Throws if locks can't be read, so nothing goes on without it. */
export async function lockLike(from: string[], ids: string[], actor: string): Promise<number> {
  await ensureFileLockTables();
  const set = new Set(from), rows = (await allLocked()).filter(r => set.has(r.file_id));
  const g = rows.find(r => r.hides) ?? rows[0];
  if (!g || !ids.length) return 0;
  const done = await q`
    INSERT INTO file_locks (file_id, group_id, locked_by) SELECT f, ${g.group_id}::bigint, ${actor} FROM unnest(${ids}::text[]) AS f
    ON CONFLICT (file_id) DO UPDATE SET group_id = CASE WHEN (SELECT hides FROM lock_groups WHERE id = file_locks.group_id) THEN file_locks.group_id ELSE EXCLUDED.group_id END
    RETURNING 1`;
  return done.length;
}

/** The new file takes over what people attached to the old one: hearts, tags, their own boards, its group and its prompt. */
export async function takePlace(from: string[], to: IKFile): Promise<void> {
  const media = mediaOf(to), w = dim(to.width), h = dim(to.height);
  const quiet = (p: Promise<unknown>) => p.catch(e => console.warn('[take place]', e));   // a table may not exist yet
  await quiet(q`INSERT INTO fav_items (list_id, file_id, file_name, file_path, media, added_at, width, height)
    SELECT list_id, ${to.fileId}, ${to.name}, ${to.filePath}, ${media}, min(added_at), ${w}::int, ${h}::int FROM fav_items WHERE file_id = ANY(${from}::text[]) GROUP BY list_id ON CONFLICT DO NOTHING`);
  await quiet(q`INSERT INTO file_tags (tag_id, file_id, file_path, file_name, media, width, height, size, created)
    SELECT DISTINCT tag_id, ${to.fileId}, ${to.filePath}, ${to.name}, ${media}, ${w}::int, ${h}::int, ${to.size ?? null}::bigint, ${to.createdAt ?? null}::timestamptz FROM file_tags WHERE file_id = ANY(${from}::text[]) ON CONFLICT DO NOTHING`);
  await quiet(q`INSERT INTO board_items (board_id, file_id, source, added_at, added_by, pinned_at, manual_order)
    SELECT DISTINCT ON (board_id) board_id, ${to.fileId}, source, added_at, added_by, pinned_at, manual_order FROM board_items WHERE file_id = ANY(${from}::text[]) AND source = 'legacy' ORDER BY board_id, added_at ON CONFLICT DO NOTHING`);
  await ensureInboxTable();
  await quiet(q`INSERT INTO file_prompts (file_id, prompt, source) SELECT ${to.fileId}, prompt, source FROM file_prompts WHERE file_id = ANY(${from}::text[]) LIMIT 1 ON CONFLICT DO NOTHING`);
  await ensureGroupTables();
  const [g] = await q<{ id: string }>`SELECT group_id::text AS id FROM file_group_items WHERE file_id = ANY(${from}::text[]) LIMIT 1`;
  if (g) await addToGroup(g.id, [to.fileId]);
}
