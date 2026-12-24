import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { cleanPath, isTrashPath, errMsg } from '@/lib/imagekit';
import { ensureGroupTables, cleanGroupName } from '@/lib/groups';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function folderOk(raw: unknown): string | null {
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  const f = cleanPath(String(raw ?? ''));
  return f && isUnder(f, root) && f !== root && !isTrashPath(f) ? f : null;
}

/** ?folder= → that folder's groups with how many files each. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return NextResponse.json({ groups: [] }, noStore);
    await ensureGroupTables();
    const folder = folderOk(new URL(req.url).searchParams.get('folder'));
    if (!folder) return NextResponse.json({ groups: [] }, noStore);
    const groups = await q<{ id: string; name: string; n: number }>`
      SELECT g.id::text AS id, g.name, count(i.file_id)::int AS n
        FROM file_groups g LEFT JOIN file_group_items i ON i.group_id = g.id
       WHERE g.folder = ${folder}
       GROUP BY g.id ORDER BY g.position, g.id`;
    return NextResponse.json({ groups }, noStore);
  } catch (e) {
    console.error('[groups get]', e);
    return fail(errMsg(e), 500);
  }
}

/**
 * { op: 'assign', folder, ids, groupId? | name? }  put files in a group (a new one when name is given)
 * { op: 'ungroup', ids }                           back to the main folder
 * { op: 'rename', groupId, name } · { op: 'move', groupId, dir: -1 | 1 } · { op: 'delete', groupId }
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Groups need the database', 500);
    await ensureGroupTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 1000);
    const groupId = String(body?.groupId ?? '');

    if (op === 'assign') {
      const folder = folderOk(body?.folder);
      if (!folder) return fail('Groups live inside a folder');
      if (!ids.length) return NextResponse.json({ ok: true }, noStore);

      let gid = groupId;
      const name = cleanGroupName(String(body?.name ?? ''));
      if (name) {
        const [g] = await q<{ id: string }>`
          INSERT INTO file_groups (folder, name, position)
          VALUES (${folder}, ${name}, COALESCE((SELECT max(position) + 1 FROM file_groups WHERE folder = ${folder}), 0))
          RETURNING id::text AS id`;
        gid = g.id;
      }
      if (!/^\d+$/.test(gid)) return fail('Choose a group');
      const [ok] = await q`SELECT 1 FROM file_groups WHERE id = ${gid}::bigint AND folder = ${folder}`;
      if (!ok) return fail('That group is gone', 404);

      await q`
        INSERT INTO file_group_items (file_id, group_id)
        SELECT f, ${gid}::bigint FROM unnest(${ids}::text[]) AS f
        ON CONFLICT (file_id) DO UPDATE SET group_id = EXCLUDED.group_id, added_at = now()`;
      await logEvent({ actor: v.username, action: 'group_assign', target: `${ids.length} file${ids.length === 1 ? '' : 's'}`, ip, detail: name || `group ${gid}` });
      return NextResponse.json({ ok: true, groupId: gid }, noStore);
    }

    if (op === 'ungroup') {
      await q`DELETE FROM file_group_items WHERE file_id = ANY(${ids}::text[])`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (!/^\d+$/.test(groupId)) return fail('Bad group');

    if (op === 'rename') {
      const name = cleanGroupName(String(body?.name ?? ''));
      if (!name) return fail('Give the group a name');
      await q`UPDATE file_groups SET name = ${name} WHERE id = ${groupId}::bigint`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'move') {
      const dir = Number(body?.dir) < 0 ? -1 : 1;
      const [g] = await q<{ folder: string }>`SELECT folder FROM file_groups WHERE id = ${groupId}::bigint`;
      if (!g) return fail('That group is gone', 404);
      const list = await q<{ id: string }>`
        SELECT id::text AS id FROM file_groups WHERE folder = ${g.folder} ORDER BY position, id`;
      const at = list.findIndex(x => x.id === groupId);
      const to = at + dir;
      if (at < 0 || to < 0 || to >= list.length) return NextResponse.json({ ok: true }, noStore);
      [list[at], list[to]] = [list[to], list[at]];
      for (let i = 0; i < list.length; i++) {
        await q`UPDATE file_groups SET position = ${i} WHERE id = ${list[i].id}::bigint`;
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'delete') {
      const [g] = await q<{ name: string }>`DELETE FROM file_groups WHERE id = ${groupId}::bigint RETURNING name`;
      if (g) await logEvent({ actor: v.username, action: 'group_delete', target: g.name, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[groups post]', e);
    return fail(errMsg(e), 500);
  }
}