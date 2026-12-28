import { isPoolId } from '@/lib/pool-config';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, cleanPath, folderOf, mediaOf, posterPath, isTrashPath, errMsg, type IKFile } from '@/lib/imagekit';
import { hashCode } from '@/lib/locks';
import { ensureFileLockTables } from '@/lib/filelocks';
import { ensureInboxTable } from '@/lib/inbox';
import { ensureEngageTables, folderLabel } from '@/lib/engage';
import { allFolders, pool } from '@/lib/walk';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { isCorner, CORNER } from '@/lib/corner';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const goodCode = (c: string) => c.length >= 4 && c.length <= 64;

async function followMove(fileId: string, newPath: string) {
  await q`UPDATE fav_items SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE reports SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE image_hashes SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE file_meta SET file_path = ${newPath}, folder = ${folderLabel(newPath)} WHERE file_id = ${fileId}`;
  try { await q`UPDATE video_sums SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* no table */ }
  try { await q`UPDATE file_tags SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* no table */ }
}

/** Folders left over from the old "locked corner" way, with how many files are in each. */
async function oldCorners(): Promise<{ path: string; files: IKFile[] }[]> {
  const ik = ikClient();
  if (!ik) return [];
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  const corners = (await allFolders(ik, root, true)).filter(isCorner);
  const out: { path: string; files: IKFile[] }[] = [];
  for (const path of corners) {
    const files = ((await ik.listFiles({ path, type: 'file', limit: 1000 } as never).catch(() => [])) as unknown as IKFile[])
      .filter(f => f.type !== 'folder' && !isTrashPath(f.filePath));
    out.push({ path, files });
  }
  return out;
}

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureFileLockTables();

    const sp = new URL(req.url).searchParams;

    /* how many files are locked — for the admin's chip */
    if (sp.get('count') === '1') {
      // files still in the inbox aren't in the list of locked files, so they don't count here
      await ensureInboxTable();
      const [c] = await q<{ n: number }>`SELECT count(*)::int AS n FROM file_locks f WHERE NOT EXISTS (SELECT 1 FROM inbox_items i WHERE i.file_id = f.file_id)`;
      return NextResponse.json({ total: c?.n ?? 0 }, noStore);
    }

    /* just the groups, for the dropdown in the gallery */
    if (sp.get('groups') === '1') {
      await ensureInboxTable();
      const gs = await q<{ id: string; name: string; n: number }>`
        SELECT g.id::text AS id, g.name, count(fl.file_id)::int AS n
          FROM lock_groups g LEFT JOIN file_locks fl ON fl.group_id = g.id AND NOT EXISTS (SELECT 1 FROM inbox_items i WHERE i.file_id = fl.file_id)
         GROUP BY g.id ORDER BY g.is_default DESC, g.created_at DESC`;
      return NextResponse.json({ groups: gs }, noStore);
    }

    /* the locked files themselves, as gallery tiles — newest locked first */
    if (sp.get('items') === '1') {
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      const group = sp.get('group') || 'all';
      if (group !== 'all' && !/^\d+$/.test(group)) return fail('Bad group');
      const k = sp.get('kind');
      const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';

      const rows = group === 'all'
        ? await q<{ file_id: string; name: string; hides: boolean }>`
            SELECT fl.file_id, g.name, g.hides FROM file_locks fl JOIN lock_groups g ON g.id = fl.group_id
             ORDER BY fl.locked_at DESC`
        : await q<{ file_id: string; name: string; hides: boolean }>`
            SELECT fl.file_id, g.name, g.hides FROM file_locks fl JOIN lock_groups g ON g.id = fl.group_id
             WHERE fl.group_id = ${group}::bigint ORDER BY fl.locked_at DESC`;

      const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
      const missing = rows.filter(r => !byId.has(r.file_id)).slice(0, 60);
      await pool(missing, 5, async r => {
        try {
          const d = (await ikx(ik).getFileDetails(r.file_id)) as IKFile;
          if (d?.filePath && !isTrashPath(d.filePath)) byId.set(d.fileId, d);
        } catch { /* gone */ }
      });

      const files = rows
        .map(r => ({ f: byId.get(r.file_id), g: r.name, h: r.hides }))
        .filter((x): x is { f: IKFile; g: string; h: boolean } =>
          !!x.f && !isTrashPath(x.f.filePath) && (kind === 'all' || mediaOf(x.f) === kind));

      if (sp.get('total') === '1') return NextResponse.json({ total: files.length }, noStore);

      const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
      const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
      const vinfo = await versionInfo();
      return NextResponse.json({
        items: files.slice(skip, skip + limit).map(x => ({ ...toItem(ik, x.f, vinfo, false, x.g), lockMark: true, ...(x.h && { hideMark: true }) })),
        nextSkip: skip + limit < files.length ? skip + limit : null
      }, noStore);
    }

    const groups = await q<{ id: string; name: string; is_default: boolean; has_code: boolean; hides: boolean; n: number }>`
      SELECT g.id::text AS id, g.name, g.is_default, g.hides, (g.hash IS NOT NULL) AS has_code, count(fl.file_id)::int AS n
        FROM lock_groups g LEFT JOIN file_locks fl ON fl.group_id = g.id
       GROUP BY g.id ORDER BY g.is_default DESC, g.created_at DESC`;
    const grants = await q<{ group_id: string; username: string; via: string }>`
      SELECT group_id::text AS group_id, username, via FROM lock_group_users ORDER BY username`;
    const users = await q<{ username: string }>`SELECT username FROM gallery_users WHERE status = 'active' ORDER BY username`;
    const corners = await oldCorners().catch(() => []);

    return NextResponse.json({
      groups: groups.map(g => ({
        id: g.id, name: g.name, isDefault: g.is_default, hides: g.hides, hasCode: g.has_code, files: g.n,
        admitted: grants.filter(x => x.group_id === g.id && x.via === 'admin').map(x => x.username),
        byCode: grants.filter(x => x.group_id === g.id && x.via === 'code').map(x => x.username)
      })),
      users: users.map(u => u.username),
      oldCornerFiles: corners.reduce((s, c) => s + c.files.length, 0)
    }, noStore);
  } catch (e) {
    console.error('[filelocks get]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureFileLockTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 500);
    const usernames = [...new Set((Array.isArray(body?.users) ? body!.users : [])
      .filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80))];
    const code = String(body?.code ?? '').trim();
    const groupId = String(body?.groupId ?? '');

    /* lock files: with the default code, an existing group, or a new code */
    if (op === 'lock') {
      const fileGroupId = /^\d+$/.test(String(body?.fileGroupId ?? '')) ? String(body?.fileGroupId) : '';
      if (!ids.length && !fileGroupId) return fail('Nothing selected');
      const which = String(body?.group ?? 'default');
      let gid: string;

      if (which === 'default') {
        const [d] = await q<{ id: string; has_code: boolean }>`
          SELECT id::text AS id, (hash IS NOT NULL) AS has_code FROM lock_groups WHERE is_default`;
        if (!d?.has_code) {
          if (!goodCode(code)) return fail('Set the default code first (4 to 64 characters)');
          const { salt, hash } = hashCode(code);
          if (d) await q`UPDATE lock_groups SET salt = ${salt}, hash = ${hash} WHERE id = ${d.id}::bigint`;
          else await q`INSERT INTO lock_groups (name, salt, hash, is_default, created_by) VALUES ('Default', ${salt}, ${hash}, true, ${v.username})`;
        }
        const [g] = await q<{ id: string }>`SELECT id::text AS id FROM lock_groups WHERE is_default`;
        gid = g.id;
      } else if (which === 'hide') {
        // no code: nobody sees that there is something to open
        await q`INSERT INTO lock_groups (name, hides, created_by) VALUES ('Hidden files', true, ${v.username}) ON CONFLICT (hides) WHERE hides DO NOTHING`;
        const [g] = await q<{ id: string }>`SELECT id::text AS id FROM lock_groups WHERE hides`;
        gid = g.id;
        await q`DELETE FROM lock_group_users WHERE group_id = ${gid}::bigint AND NOT (username = ANY(${usernames}::text[]))`;
      } else if (which === 'new') {
        if (!goodCode(code)) return fail('Use a code of 4 to 64 characters');
        const name = String(body?.name ?? '').trim().slice(0, 60) ||
          `Locked ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
        const { salt, hash } = hashCode(code);
        const [g] = await q<{ id: string }>`
          INSERT INTO lock_groups (name, salt, hash, created_by) VALUES (${name}, ${salt}, ${hash}, ${v.username})
          RETURNING id::text AS id`;
        gid = g.id;
      } else if (/^\d+$/.test(which)) {
        const [g] = await q<{ id: string }>`SELECT id::text AS id FROM lock_groups WHERE id = ${which}::bigint AND NOT hides`;
        if (!g) return fail('That group is gone');
        gid = g.id;
      } else {
        return fail('Choose a code');
      }

      if (ids.length) await q`
        INSERT INTO file_locks (file_id, group_id, locked_by)
        SELECT f, ${gid}::bigint, ${v.username} FROM unnest(${ids}::text[]) AS f
        ON CONFLICT (file_id) DO UPDATE SET group_id = EXCLUDED.group_id, locked_by = EXCLUDED.locked_by, locked_at = now()`;
      if (usernames.length) {
        await q`
          INSERT INTO lock_group_users (group_id, username, via)
          SELECT ${gid}::bigint, u, 'admin' FROM unnest(${usernames}::text[]) AS u
          ON CONFLICT (group_id, username) DO UPDATE SET via = 'admin'`;
      }
      // a whole folder group: the lock sits on the group, so files added later are locked too
      if (fileGroupId) {
        await q`UPDATE file_groups SET lock_group_id = ${gid}::bigint WHERE id = ${fileGroupId}::bigint`;
        await logEvent({ actor: v.username, action: 'file_lock', target: 'a whole group', ip });
      }
      await logEvent({ actor: v.username, action: 'file_lock', target: `${ids.length} file${ids.length === 1 ? '' : 's'}`, ip, ...(which === 'hide' && { detail: 'hidden' }) });
      return NextResponse.json({ ok: true, groupId: gid }, noStore);
    }

    if (op === 'unlock_file_group') {
      const fg = String(body?.fileGroupId ?? '');
      if (!/^\d+$/.test(fg)) return fail('Bad group');
      await q`UPDATE file_groups SET lock_group_id = NULL WHERE id = ${fg}::bigint`;
      await logEvent({ actor: v.username, action: 'file_unlock', target: 'a whole group', ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'unlock') {
      if (!ids.length) return fail('Nothing selected');
      const gone = await q`DELETE FROM file_locks WHERE file_id = ANY(${ids}::text[]) RETURNING 1`;
      await logEvent({ actor: v.username, action: 'file_unlock', target: `${gone.length} file${gone.length === 1 ? '' : 's'}`, ip });
      return NextResponse.json({ ok: true, unlocked: gone.length }, noStore);
    }

    /* the default code (changing it means people who typed the old one need the new one) */
    if (op === 'default_code') {
      if (!goodCode(code)) return fail('Use a code of 4 to 64 characters');
      const { salt, hash } = hashCode(code);
      const [d] = await q<{ id: string }>`SELECT id::text AS id FROM lock_groups WHERE is_default`;
      if (d) {
        await q`UPDATE lock_groups SET salt = ${salt}, hash = ${hash} WHERE id = ${d.id}::bigint`;
        await q`DELETE FROM lock_group_users WHERE group_id = ${d.id}::bigint AND via = 'code'`;
      } else {
        await q`INSERT INTO lock_groups (name, salt, hash, is_default, created_by) VALUES ('Default', ${salt}, ${hash}, true, ${v.username})`;
      }
      await logEvent({ actor: v.username, action: 'lock_group_code', target: 'Default', ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    /* unlock every file with one code — or every locked file */
    if (op === 'unlock_group') {
      await ensureInboxTable(); // what waits in the inbox keeps its lock: it isn't in the list this button belongs to
      const gone = groupId === 'all'
        ? await q`DELETE FROM file_locks f WHERE NOT EXISTS (SELECT 1 FROM inbox_items i WHERE i.file_id = f.file_id) RETURNING 1`
        : /^\d+$/.test(groupId)
          ? await q`DELETE FROM file_locks f WHERE group_id = ${groupId}::bigint AND NOT EXISTS (SELECT 1 FROM inbox_items i WHERE i.file_id = f.file_id) RETURNING 1`
          : null;
      if (!gone) return fail('Bad group');
      await logEvent({ actor: v.username, action: 'file_unlock', target: `${gone.length} file${gone.length === 1 ? '' : 's'}`, ip });
      return NextResponse.json({ ok: true, unlocked: gone.length }, noStore);
    }

    if (!/^\d+$/.test(groupId) && op !== 'cleanup_corners') return fail('Bad group');

    if (op === 'group_code') {
      if (!goodCode(code)) return fail('Use a code of 4 to 64 characters');
      const { salt, hash } = hashCode(code);
      await q`UPDATE lock_groups SET salt = ${salt}, hash = ${hash} WHERE id = ${groupId}::bigint AND NOT hides`;
      await q`DELETE FROM lock_group_users WHERE group_id = ${groupId}::bigint AND via = 'code'`;
      await logEvent({ actor: v.username, action: 'lock_group_code', target: `group ${groupId}`, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    /* who sees this group's files without a code (replaces the list) */
    if (op === 'group_users') {
      await q`
        DELETE FROM lock_group_users
         WHERE group_id = ${groupId}::bigint AND via = 'admin' AND NOT (username = ANY(${usernames}::text[]))`;
      if (usernames.length) {
        await q`
          INSERT INTO lock_group_users (group_id, username, via)
          SELECT ${groupId}::bigint, u, 'admin' FROM unnest(${usernames}::text[]) AS u
          ON CONFLICT (group_id, username) DO UPDATE SET via = 'admin'`;
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    /* take back access someone got by typing the code */
    if (op === 'revoke') {
      const username = String(body?.username ?? '');
      await q`DELETE FROM lock_group_users WHERE group_id = ${groupId}::bigint AND username = ${username}`;
      return NextResponse.json({ ok: true }, noStore);
    }

    /* delete a group — its files are unlocked */
    if (op === 'group_delete') {
      await q`DELETE FROM lock_groups WHERE id = ${groupId}::bigint`;
      await logEvent({ actor: v.username, action: 'lock_group_delete', target: `group ${groupId}`, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    /* the old "locked corner" folders: move every file back where it came from */
    if (op === 'cleanup_corners') {
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      const x = ikx(ik);
      await ensureSchema();
      await ensureEngageTables();
      let moved = 0;
      for (const c of await oldCorners()) {
        const parent = c.path.slice(0, -(CORNER.length + 1));
        await pool(c.files, 4, async f => {
          try {
            await x.moveFile({ sourceFilePath: f.filePath, destinationPath: parent });
            const newPath = `${parent}/${f.name}`;
            await followMove(f.fileId, newPath);
            if (!isPoolId(f.fileId) && mediaOf(f) === 'video') {
              const newName = posterPath(newPath).split('/').pop() as string;
              await x.renameFile({ filePath: posterPath(f.filePath), newFileName: newName, purgeCache: false }).catch(() => {});
            }
            moved++;
          } catch { /* left for another try */ }
        });
        await q`DELETE FROM folder_locks WHERE path = ${c.path}`;
        await q`DELETE FROM folder_grants WHERE path = ${c.path}`;
        await x.deleteFolder(`${c.path}/`).catch(() => {});
      }
      await invalidateCounts();
      await logEvent({ actor: v.username, action: 'file_move', target: `${moved} files`, ip, detail: 'out of old locked corners' });
      return NextResponse.json({ ok: true, moved }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[filelocks post]', e);
    return fail(errMsg(e), 500);
  }
}