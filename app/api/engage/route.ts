import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, ikx, mediaOf, isTrashPath, folderOf, errMsg, type IKFile } from '@/lib/imagekit';
import { ensureEngageTables, folderLabel } from '@/lib/engage';
import { notifyComment, adminNames } from '@/lib/notify';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MAX_LEN = 1000;
const RATE_WINDOW_MIN = 10;
const RATE_MAX = 30;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The file, if it exists, isn't in the trash, and this viewer may see it. */
async function visibleFile(fileId: string, folders: string[] | null): Promise<IKFile | null> {
  const ik = ikClient();
  if (!ik) return null;
  try {
    const d = (await ikx(ik).getFileDetails(fileId)) as IKFile;
    if (!d?.filePath || isTrashPath(d.filePath) || !canSee(folders, folderOf(d.filePath))) return null;
    return d;
  } catch {
    return null;
  }
}

type CRow = { id: string; username: string; body: string; created_at: string | Date; parent_id: string | null };
const toComment = (c: CRow, me: string) => ({
  id: c.id,
  username: c.username,
  body: c.body,
  at: new Date(c.created_at).toISOString(),
  mine: c.username === me,
  parentId: c.parent_id
});

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const sp = new URL(req.url).searchParams;

    // names offered when someone types "@": the admin (commenters come from the thread itself)
    if (sp.get('people') === '1') {
      return NextResponse.json({ admins: adminNames() }, noStore);
    }

    if (!process.env.DATABASE_URL) return NextResponse.json({ comments: [], disliked: false, muted: false }, noStore);
    await ensureEngageTables();

    if (sp.get('mine') === '1') {
      const rows = await q<{ file_id: string }>`
        SELECT file_id FROM dislikes WHERE username = ${v.username} ORDER BY created_at DESC LIMIT 5000`;
      return NextResponse.json({ disliked: rows.map(r => r.file_id) }, noStore);
    }

    const fileId = sp.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');

    // people limited to some folders only see comments on files they're allowed to see
    if (v.folders && !(await visibleFile(fileId, v.folders))) return fail('File not found', 404);

    const comments = await q<CRow>`
      SELECT id::text AS id, username, body, created_at, parent_id::text AS parent_id
        FROM comments
       WHERE file_id = ${fileId} AND deleted_at IS NULL
       ORDER BY created_at ASC
       LIMIT 300`;
    const dis = await q`SELECT 1 FROM dislikes WHERE username = ${v.username} AND file_id = ${fileId}`;
    const mute = await q`SELECT 1 FROM comment_mutes WHERE username = ${v.username}`;

    return NextResponse.json({
      comments: comments.map(c => toComment(c, v.username)),
      disliked: dis.length > 0,
      muted: mute.length > 0,
      canModerate: v.role === 'admin'
    }, noStore);
  } catch (e) {
    console.error('[engage get]', e);
    return fail('Could not load comments', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureEngageTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const isAdmin = v.role === 'admin';

    /* 👎 on / off */
    if (op === 'dislike') {
      const fileId = String(body?.fileId ?? '');
      if (!ID_RE.test(fileId)) return fail('Bad file');
      if (body?.on === true) {
        const d = await visibleFile(fileId, v.folders ?? null);
        if (!d) return fail('File not found', 404);
        await q`
          INSERT INTO dislikes (username, file_id, folder, media)
          VALUES (${v.username}, ${fileId}, ${folderLabel(d.filePath)}, ${mediaOf(d)})
          ON CONFLICT (username, file_id) DO NOTHING`;
        return NextResponse.json({ disliked: true }, noStore);
      }
      await q`DELETE FROM dislikes WHERE username = ${v.username} AND file_id = ${fileId}`;
      return NextResponse.json({ disliked: false }, noStore);
    }

    /* new comment, or a reply */
    if (op === 'comment') {
      const fileId = String(body?.fileId ?? '');
      if (!ID_RE.test(fileId)) return fail('Bad file');
      const text = String(body?.body ?? '').replace(/\r\n/g, '\n').trim();
      if (!text) return fail('Write something first');
      if (text.length > MAX_LEN) return fail(`Keep it under ${MAX_LEN} characters`);

      const muted = await q`SELECT 1 FROM comment_mutes WHERE username = ${v.username}`;
      if (muted.length) return fail('Commenting is turned off for your account', 403);

      const [recent] = await q<{ n: number }>`
        SELECT count(*)::int AS n FROM comments
         WHERE username = ${v.username} AND created_at > now() - make_interval(mins => ${RATE_WINDOW_MIN}::int)`;
      if ((recent?.n ?? 0) >= RATE_MAX) return fail('Too many comments — try again in a few minutes', 429);

      const d = await visibleFile(fileId, v.folders ?? null);
      if (!d) return fail('File not found', 404);

      // replies hang off the first comment of the thread; the person answered still gets told
      let rootId: string | null = null;
      let replyTo: string | null = null;
      const parentRaw = body?.parentId == null ? '' : String(body.parentId);
      if (parentRaw) {
        if (!/^\d+$/.test(parentRaw)) return fail('Bad reply');
        const [p] = await q<{ id: string; username: string; parent_id: string | null }>`
          SELECT id::text AS id, username, parent_id::text AS parent_id FROM comments
           WHERE id = ${parentRaw}::bigint AND file_id = ${fileId} AND deleted_at IS NULL`;
        if (!p) return fail('That comment is gone', 404);
        rootId = p.parent_id ?? p.id;
        replyTo = p.username;
      }

      const [row] = await q<CRow>`
        INSERT INTO comments (file_id, username, body, folder, media, parent_id)
        VALUES (${fileId}, ${v.username}, ${text}, ${folderLabel(d.filePath)}, ${mediaOf(d)}, ${rootId}::bigint)
        RETURNING id::text AS id, username, body, created_at, parent_id::text AS parent_id`;

      try {
        await notifyComment({
          actor: v.username, fileId, filePath: d.filePath, media: mediaOf(d),
          commentId: row.id, text, replyTo
        });
      } catch (e) {
        console.warn('[notify]', e);
      }
      return NextResponse.json({ comment: toComment(row, v.username) }, noStore);
    }

    /* delete: your own, or anyone's if admin */
    if (op === 'delete_comment') {
      const id = String(body?.id ?? '');
      if (!/^\d+$/.test(id)) return fail('Bad comment');
      const [row] = await q<{ username: string; body: string; file_id: string }>`
        SELECT username, body, file_id FROM comments WHERE id = ${id}::bigint AND deleted_at IS NULL`;
      if (!row) return fail('Comment not found', 404);
      if (!isAdmin && row.username !== v.username) return fail('forbidden', 403);
      await q`UPDATE comments SET deleted_at = now(), deleted_by = ${v.username} WHERE id = ${id}::bigint`;
      await q`DELETE FROM notifications WHERE comment_id = ${id}::bigint`;
      if (isAdmin && row.username !== v.username) {
        await logEvent({
          actor: v.username, action: 'comment_delete', target: row.username,
          ip: clientIp(req), detail: row.body.slice(0, 80)
        });
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    /* admin: stop / allow someone commenting */
    if (op === 'mute') {
      if (!isAdmin) return fail('forbidden', 403);
      const username = String(body?.username ?? '').slice(0, 80);
      if (!username) return fail('Missing user');
      if (body?.on === true) {
        await q`
          INSERT INTO comment_mutes (username, muted_by) VALUES (${username}, ${v.username})
          ON CONFLICT (username) DO NOTHING`;
      } else {
        await q`DELETE FROM comment_mutes WHERE username = ${username}`;
      }
      await logEvent({
        actor: v.username, action: body?.on === true ? 'user_mute' : 'user_unmute',
        target: username, ip: clientIp(req)
      });
      return NextResponse.json({ ok: true, muted: body?.on === true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[engage post]', e);
    return fail(errMsg(e), 500);
  }
}