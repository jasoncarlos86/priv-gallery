import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables } from '@/lib/devices';
import { ensureEngageTables, folderLabel } from '@/lib/engage';
import { ikClient, ikx, mediaOf, dim, errMsg, type IKFile } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const STAYED_MS = 10_000;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (t: string | Date | null | undefined) => (t ? new Date(t).toISOString() : null);

/** Everything known about one file, for the admin's stats panel. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Stats need the database', 500);

    const fileId = new URL(req.url).searchParams.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');

    await ensureTrackingTables();
    await ensureEngageTables();

    let file: IKFile | null = null;
    const ik = ikClient();
    if (ik) {
      try { file = (await ikx(ik).getFileDetails(fileId)) as IKFile; } catch { file = null; }
    }

    const tzRaw = process.env.GALLERY_TZ || 'UTC';
    const tz = /^[A-Za-z_+\-/]{1,40}$/.test(tzRaw) ? tzRaw : 'UTC';

    const [views] = await q<{ total: number; people: number; week: number; last: string | Date | null }>`
      SELECT count(*)::int AS total,
             count(DISTINCT username)::int AS people,
             count(*) FILTER (WHERE viewed_at > now() - interval '7 days')::int AS week,
             max(viewed_at) AS last
        FROM file_views WHERE file_id = ${fileId}`;

    const [time] = await q<{ total: string | number; looks: number; avg: number; stayed: number; frac: number | null }>`
      SELECT coalesce(sum(ms), 0)::bigint AS total,
             count(*)::int AS looks,
             coalesce(avg(ms), 0)::int AS avg,
             count(DISTINCT username) FILTER (WHERE ms >= ${STAYED_MS}::int)::int AS stayed,
             avg(LEAST(1.0, coalesce(played_ms, 0)::float / duration_ms)) FILTER (WHERE duration_ms > 0) AS frac
        FROM dwell WHERE file_id = ${fileId}`;

    const viewers = await q<{ username: string; n: number; last: string | Date }>`
      SELECT username, count(*)::int AS n, max(viewed_at) AS last
        FROM file_views WHERE file_id = ${fileId}
       GROUP BY username ORDER BY n DESC, last DESC LIMIT 15`;

    const timeBy = await q<{ username: string; ms: string | number }>`
      SELECT username, sum(ms)::bigint AS ms FROM dwell WHERE file_id = ${fileId} GROUP BY username`;
    const tm = new Map(timeBy.map(t => [t.username, Number(t.ms)]));

    let daily: { d: string; n: number }[] = [];
    try {
      daily = await q<{ d: string; n: number }>`
        SELECT to_char(g.d, 'YYYY-MM-DD') AS d, coalesce(x.n, 0)::int AS n
          FROM generate_series(
                 date_trunc('day', now() AT TIME ZONE ${tz}::text) - interval '13 days',
                 date_trunc('day', now() AT TIME ZONE ${tz}::text),
                 interval '1 day'
               ) AS g(d)
          LEFT JOIN (
            SELECT date_trunc('day', viewed_at AT TIME ZONE ${tz}::text) AS d, count(*) AS n
              FROM file_views
             WHERE file_id = ${fileId} AND viewed_at > now() - interval '14 days'
             GROUP BY 1
          ) x ON x.d = g.d
         ORDER BY g.d`;
    } catch (e) {
      console.warn('[file-stats daily]', e);
    }

    const saved = await q<{ username: string; at: string | Date; is_default: boolean; list: string }>`
      SELECT l.owner AS username, i.added_at AS at, l.is_default, l.name AS list
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE i.file_id = ${fileId}
       ORDER BY i.added_at DESC LIMIT 60`;

    const dislikes = await q<{ username: string; at: string | Date }>`
      SELECT username, created_at AS at FROM dislikes
       WHERE file_id = ${fileId} ORDER BY created_at DESC LIMIT 50`;

    const [comments] = await q<{ n: number; people: number; last: string | Date | null }>`
      SELECT count(*)::int AS n, count(DISTINCT username)::int AS people, max(created_at) AS last
        FROM comments WHERE file_id = ${fileId} AND deleted_at IS NULL`;

    const reports = await q<{ status: string; reason: string; reporter: string; note: string | null; at: string | Date }>`
      SELECT status, reason, reporter, note, created_at AS at FROM reports
       WHERE file_id = ${fileId} ORDER BY created_at DESC LIMIT 20`;

    const [versions] = await q<{ n: number }>`
      SELECT count(*)::int AS n FROM versions
       WHERE group_id = (SELECT group_id FROM versions WHERE file_id = ${fileId})`;

    return NextResponse.json({
      file: file?.filePath ? {
        name: file.name,
        folder: folderLabel(file.filePath),
        media: mediaOf(file),
        uploaded: iso(file.createdAt),
        size: file.size ?? null,
        width: dim(file.width),
        height: dim(file.height)
      } : null,
      versions: versions?.n ?? 0,
      views: {
        total: views?.total ?? 0,
        people: views?.people ?? 0,
        week: views?.week ?? 0,
        last: iso(views?.last)
      },
      time: {
        totalMs: Number(time?.total ?? 0),
        looks: time?.looks ?? 0,
        avgMs: time?.avg ?? 0,
        stayed: time?.stayed ?? 0,
        watchedThrough: time?.frac == null ? null : Math.round(Number(time.frac) * 100)
      },
      daily,
      viewers: viewers.map(x => ({ username: x.username, n: x.n, last: iso(x.last), ms: tm.get(x.username) ?? 0 })),
      likes: saved.filter(s => s.is_default).map(x => ({ username: x.username, at: iso(x.at) })),
      saves: saved.filter(s => !s.is_default).map(x => ({ username: x.username, at: iso(x.at), list: x.list })),
      dislikes: dislikes.map(x => ({ username: x.username, at: iso(x.at) })),
      comments: { n: comments?.n ?? 0, people: comments?.people ?? 0, last: iso(comments?.last) },
      reports: reports.map(r => ({ status: r.status, reason: r.reason, reporter: r.reporter, note: r.note, at: iso(r.at) }))
    }, noStore);
  } catch (e) {
    console.error('[file-stats]', e);
    return fail(errMsg(e), 500);
  }
}