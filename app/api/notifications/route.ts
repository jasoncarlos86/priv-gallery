import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { mediaAccessFor } from '@/lib/media-access';
import { pool } from '@/lib/walk';
import { ikClient, urlsFor, folderOf, mediaOf, type IKFile } from '@/lib/imagekit';
import { ensureEngageTables } from '@/lib/engage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Row = {
  id: string; kind: string; actor: string | null; file_id: string | null; file_path: string | null;
  media: string | null; snippet: string | null; created_at: string | Date; read_at: string | Date | null;
};

/** Replies and @mentions for the person asking — only for files they can still see. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ unread: 0, items: [] }, noStore);
    await ensureEngageTables();

    const me = v.username.toLowerCase();
    // A low-cost change token: never return notification contents or unfiltered counts.
    if(req.nextUrl.searchParams.get('revision')==='1'){
      const [row]=await q<{revision:string}>`
        SELECT md5(concat_ws('|',count(*)::text,coalesce(max(id)::text,''),coalesce(max(read_at)::text,''))) AS revision
        FROM notifications WHERE username=${me}`;
      return NextResponse.json({revision:row?.revision||''},noStore);
    }
    const rows = await q<Row>`
      SELECT id::text AS id, kind, actor, file_id, file_path, media, snippet, created_at, read_at
        FROM notifications WHERE username = ${me}
       ORDER BY created_at DESC LIMIT 40`;

    if (Math.random() < 0.02) await q`DELETE FROM notifications WHERE created_at < now() - interval '60 days'`;

    const ik = ikClient();
    if (!ik) return NextResponse.json({ unread: 0, items: [] }, noStore);
    const access = await mediaAccessFor(v, ik);
    const byId = new Map<string, IKFile>();
    const ids = [...new Set(rows.map(r => r.file_id).filter((id): id is string => !!id))];
    await pool(ids, 4, async id => {
      const file = await access.resolve(id);
      if (file) byId.set(id, file);
    });

    const items = rows.flatMap(r => {
      const file = r.file_id ? byId.get(r.file_id) : undefined;
      if (!file) return [];
      return [{
        id: r.id,
        kind: r.kind === 'reply' ? 'reply' : 'mention',
        actor: r.actor || 'someone',
        fileId: file.fileId,
        folder: folderOf(file.filePath),
        name: file.name,
        thumb: urlsFor(ik, file.filePath, mediaOf(file)).thumb,
        snippet: r.snippet || '',
        at: new Date(r.created_at).toISOString(),
        read: !!r.read_at
      }];
    });

    return NextResponse.json({ unread: items.filter(i => !i.read).length, items }, noStore);
  } catch (e) {
    console.error('[notifications]', e);
    return fail('Could not load notifications', 500);
  }
}

/** { ids } marks those read; no ids marks everything read. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ ok: true }, noStore);
    await ensureEngageTables();

    const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = (Array.isArray(body?.ids) ? body!.ids : [])
      .filter((x): x is string => typeof x === 'string' && /^\d+$/.test(x))
      .slice(0, 200);
    const me = v.username.toLowerCase();

    if (ids.length) {
      await q`
        UPDATE notifications SET read_at = now()
         WHERE username = ${me} AND read_at IS NULL AND id = ANY(${ids}::bigint[])`;
    } else {
      await q`UPDATE notifications SET read_at = now() WHERE username = ${me} AND read_at IS NULL`;
    }
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[notifications read]', e);
    return fail('Could not save', 500);
  }
}