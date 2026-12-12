import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, urlsFor, errMsg, type Media } from '@/lib/imagekit';
import { moveToTrash } from '@/lib/trash';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Row = {
  file_id: string;
  name: string | null;
  path: string | null;
  media: string | null;
  n: number;
  last: string | Date;
  items: unknown;
};
type Entry = { by: string; reason: string; note: string | null; at: string };

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    await ensureSchema();

    if (new URL(req.url).searchParams.get('count') === '1') {
      const r = await q<{ n: number }>`SELECT count(DISTINCT file_id)::int AS n FROM reports WHERE status = 'open'`;
      return NextResponse.json({ open: r[0]?.n ?? 0 }, noStore);
    }

    const ik = ikClient();
    const rows = await q<Row>`
      SELECT file_id,
             max(file_name) AS name,
             max(file_path) AS path,
             max(media)     AS media,
             count(*)::int  AS n,
             max(created_at) AS last,
             json_agg(json_build_object('by', reporter, 'reason', reason, 'note', note, 'at', created_at)
                      ORDER BY created_at DESC) AS items
        FROM reports
       WHERE status = 'open'
       GROUP BY file_id
       ORDER BY max(created_at) DESC
       LIMIT 200`;

    const reports = rows.map(r => {
      const media = (['image', 'video', 'audio', 'other'].includes(r.media || '') ? r.media : 'other') as Media;
      const u = ik && r.path ? urlsFor(ik, r.path, media) : { thumb: '', view: '', original: '' };
      const items = (typeof r.items === 'string' ? JSON.parse(r.items) : r.items) as Entry[];
      return {
        fileId: r.file_id,
        name: r.name || r.file_id,
        path: r.path || '',
        media,
        thumb: u.thumb,
        view: u.view,
        n: r.n,
        last: new Date(r.last).toISOString(),
        items: (items || []).map(i => ({ ...i, at: new Date(i.at).toISOString() }))
      };
    });

    return NextResponse.json({ reports }, noStore);
  } catch (e) {
    console.error('[admin reports]', e);
    return fail('Could not load reports', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return fail('Bad file');
    await ensureSchema();

    if (op === 'dismiss') {
      await q`
        UPDATE reports SET status = 'dismissed', resolved_at = now(), resolved_by = ${admin}
         WHERE file_id = ${fileId} AND status = 'open'`;
      await logEvent({ actor: admin, action: 'report_dismiss', target: fileId, ip: clientIp(req) });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'trash') {
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      let name = fileId;
      try {
        const d = await moveToTrash(ik, fileId, admin); // also closes the reports
        name = d.name;
      } catch (e) {
        const m = errMsg(e);
        // already gone? then just close the reports
        if (!/not found|already in trash|does not exist/i.test(m)) return fail(m, 502);
        await q`
          UPDATE reports SET status = 'resolved', resolved_at = now(), resolved_by = ${admin}
           WHERE file_id = ${fileId} AND status = 'open'`;
      }
      await logEvent({ actor: admin, action: 'report_trash', target: name, ip: clientIp(req) });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[admin report action]', e);
    return fail('Action failed', 500);
  }
}