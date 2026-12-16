import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, urlsFor, errMsg, type Media } from '@/lib/imagekit';
import { moveToTrash } from '@/lib/trash';
import { pool } from '@/lib/walk';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (t: string | Date | null) => (t ? new Date(t).toISOString() : null);

type Row = {
  id: string; file_id: string; file_name: string | null; file_path: string | null; media: string | null;
  reporter: string; reason: string; note: string | null; status: string;
  created_at: string | Date; resolved_at: string | Date | null; resolved_by: string | null;
  in_trash: boolean;
};

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    await ensureSchema();
    const sp = new URL(req.url).searchParams;

    /* the badge in the admin menu */
    if (sp.get('count') === '1') {
      const [r] = await q<{ n: number }>`SELECT count(DISTINCT file_id)::int AS n FROM reports WHERE status = 'open'`;
      return NextResponse.json({ open: r?.n ?? 0 }, noStore);
    }

    const s = sp.get('status');
    const status = s === 'closed' || s === 'all' ? s : 'open';
    const reason = (sp.get('reason') || '').slice(0, 40);
    const user = (sp.get('user') || '').slice(0, 80);
    const text = (sp.get('q') || '').slice(0, 80);
    const days = Math.min(3650, Math.max(0, parseInt(sp.get('days') || '0', 10) || 0));

    const rows = await q<Row>`
      SELECT r.id::text AS id, r.file_id, r.file_name, r.file_path, r.media, r.reporter, r.reason, r.note,
             r.status, r.created_at, r.resolved_at, r.resolved_by,
             EXISTS (SELECT 1 FROM trash t WHERE t.file_id = r.file_id) AS in_trash
        FROM reports r
       WHERE (${status}::text = 'all'
              OR (${status}::text = 'open' AND r.status = 'open')
              OR (${status}::text = 'closed' AND r.status <> 'open'))
         AND (${reason}::text = '' OR r.reason = ${reason}::text)
         AND (${user}::text = '' OR r.reporter = ${user}::text)
         AND (${text}::text = '' OR r.file_name ILIKE '%' || ${text}::text || '%')
         AND (${days}::int = 0 OR r.created_at > now() - make_interval(days => ${days}::int))
       ORDER BY r.created_at DESC
       LIMIT 600`;

    // one card per file, newest activity first
    const ik = ikClient();
    const groups = new Map<string, {
      fileId: string; name: string; path: string; media: Media; thumb: string; view: string;
      inTrash: boolean; open: number; last: string | null;
      items: {
        id: string; by: string; reason: string; note: string | null; at: string | null;
        status: string; resolvedBy: string | null; resolvedAt: string | null;
      }[];
    }>();

    for (const r of rows) {
      let g = groups.get(r.file_id);
      if (!g) {
        const media = (['image', 'video', 'audio', 'other'].includes(r.media || '') ? r.media : 'other') as Media;
        const u = ik && r.file_path && !r.in_trash ? urlsFor(ik, r.file_path, media) : null;
        g = {
          fileId: r.file_id,
          name: r.file_name || r.file_id,
          path: r.file_path || '',
          media,
          thumb: u?.thumb ?? '',
          view: u?.view ?? '',
          inTrash: r.in_trash,
          open: 0,
          last: iso(r.created_at),
          items: []
        };
        groups.set(r.file_id, g);
      }
      if (r.status === 'open') g.open++;
      g.items.push({
        id: r.id, by: r.reporter, reason: r.reason, note: r.note, at: iso(r.created_at),
        status: r.status, resolvedBy: r.resolved_by, resolvedAt: iso(r.resolved_at)
      });
    }

    const [counts] = await q<{ open: number; closed: number }>`
      SELECT count(DISTINCT file_id) FILTER (WHERE status = 'open')::int AS open,
             count(DISTINCT file_id) FILTER (WHERE status <> 'open')::int AS closed
        FROM reports`;
    const reasons = await q<{ reason: string; n: number }>`
      SELECT reason, count(*)::int AS n FROM reports WHERE status = 'open' GROUP BY reason ORDER BY n DESC`;
    const reporters = await q<{ reporter: string; n: number }>`
      SELECT reporter, count(*)::int AS n FROM reports GROUP BY reporter ORDER BY n DESC LIMIT 100`;

    return NextResponse.json({
      reports: [...groups.values()],
      counts: { open: counts?.open ?? 0, closed: counts?.closed ?? 0 },
      reasons,
      reporters: reporters.map(r => ({ name: r.reporter, n: r.n }))
    }, noStore);
  } catch (e) {
    console.error('[reports list]', e);
    return fail('Could not load reports', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    await ensureSchema();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const raw = Array.isArray(body?.fileIds) ? body!.fileIds : body?.fileId ? [body.fileId] : [];
    const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 200);
    if (!ids.length) return fail('Nothing selected');

    if (op === 'dismiss') {
      const done = await q<{ file_id: string }>`
        UPDATE reports SET status = 'dismissed', resolved_at = now(), resolved_by = ${admin}
         WHERE file_id = ANY(${ids}::text[]) AND status = 'open'
        RETURNING file_id`;
      const files = [...new Set(done.map(d => d.file_id))];
      if (files.length) {
        await logEvent({ actor: admin, action: 'report_dismiss', target: `${files.length} file${files.length === 1 ? '' : 's'}`, ip: clientIp(req) });
      }
      return NextResponse.json({ done: files, failed: [] }, noStore);
    }

    if (op === 'trash') {
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      const done: string[] = [];
      const failed: { id: string; error: string }[] = [];
      await pool(ids, 3, async id => {
        try {
          await moveToTrash(ik, id, admin); // also closes the file's open reports
          done.push(id);
        } catch (e) {
          failed.push({ id, error: errMsg(e) });
        }
      });
      if (done.length) {
        await logEvent({ actor: admin, action: 'report_trash', target: `${done.length} file${done.length === 1 ? '' : 's'}`, ip: clientIp(req) });
      }
      return NextResponse.json({ done, failed }, noStore);
    }

    if (op === 'reopen') {
      // newest closed report per (file, reporter), skipping files in the trash
      // and anyone who already has an open report on that file
      const done = await q<{ file_id: string }>`
        UPDATE reports r
           SET status = 'open', resolved_at = NULL, resolved_by = NULL
         WHERE r.id IN (
                 SELECT DISTINCT ON (file_id, reporter) id
                   FROM reports
                  WHERE file_id = ANY(${ids}::text[]) AND status <> 'open'
                  ORDER BY file_id, reporter, created_at DESC
               )
           AND NOT EXISTS (
                 SELECT 1 FROM reports o
                  WHERE o.file_id = r.file_id AND o.reporter = r.reporter AND o.status = 'open'
               )
           AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.file_id = r.file_id)
        RETURNING r.file_id`;
      const files = [...new Set(done.map(d => d.file_id))];
      if (files.length) {
        await logEvent({ actor: admin, action: 'report_reopen', target: `${files.length} file${files.length === 1 ? '' : 's'}`, ip: clientIp(req) });
      }
      return NextResponse.json({ done: files, failed: [] }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[reports action]', e);
    return fail('Report action failed', 500);
  }
}