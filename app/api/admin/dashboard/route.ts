import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables } from '@/lib/devices';
import { ensureEngageTables } from '@/lib/engage';
import { resolveFiles } from '@/lib/resolve-files';
import { errMsg } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('The dashboard needs the database', 500);
    await ensureTrackingTables();
    await ensureEngageTables();

    const days = Math.min(365, Math.max(1, parseInt(new URL(req.url).searchParams.get('days') || '30', 10) || 30));
    const tzRaw = process.env.GALLERY_TZ || 'UTC';
    const tz = /^[A-Za-z_+\-/]{1,40}$/.test(tzRaw) ? tzRaw : 'UTC';

    const [users] = await q<{ total: number; suspended: number; viewonly: number }>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
             count(*) FILTER (WHERE restricted)::int AS viewonly
        FROM gallery_users`;

    // with only a handful of users, one person's opinion is enough to rank
    const minPeople = (users?.total ?? 0) >= 5 ? 2 : 1;

    const [active] = await q<{ today: number; period: number }>`
      SELECT count(DISTINCT d.username) FILTER (WHERE d.last_seen > now() - interval '1 day')::int AS today,
             count(DISTINCT d.username) FILTER (WHERE d.last_seen > now() - make_interval(days => ${days}::int))::int AS period
        FROM user_devices d JOIN gallery_users u ON u.username = d.username`;

    const [views] = await q<{ today: number; period: number; people: number }>`
      SELECT count(*) FILTER (WHERE viewed_at > now() - interval '1 day')::int AS today,
             count(*)::int AS period,
             count(DISTINCT username)::int AS people
        FROM file_views WHERE viewed_at > now() - make_interval(days => ${days}::int)`;

    const [time] = await q<{ total: string | number; today: string | number; people: number }>`
      SELECT coalesce(sum(ms), 0)::bigint AS total,
             coalesce(sum(ms) FILTER (WHERE at > now() - interval '1 day'), 0)::bigint AS today,
             count(DISTINCT username)::int AS people
        FROM dwell WHERE at > now() - make_interval(days => ${days}::int)`;

    let daily: { d: string; n: number; people: number }[] = [];
    try {
      daily = await q<{ d: string; n: number; people: number }>`
        SELECT to_char(g.d, 'YYYY-MM-DD') AS d,
               coalesce(x.n, 0)::int AS n,
               coalesce(x.people, 0)::int AS people
          FROM generate_series(
                 date_trunc('day', now() AT TIME ZONE ${tz}::text) - make_interval(days => ${days - 1}::int),
                 date_trunc('day', now() AT TIME ZONE ${tz}::text),
                 interval '1 day'
               ) AS g(d)
          LEFT JOIN (
            SELECT date_trunc('day', viewed_at AT TIME ZONE ${tz}::text) AS d,
                   count(*) AS n, count(DISTINCT username) AS people
              FROM file_views
             WHERE viewed_at > now() - make_interval(days => ${days}::int)
             GROUP BY 1
          ) x ON x.d = g.d
         ORDER BY g.d`;
    } catch (e) {
      console.warn('[dashboard daily]', e);
    }

    const [likes] = await q<{ n: number }>`
      SELECT count(*)::int AS n
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.is_default AND i.added_at > now() - make_interval(days => ${days}::int)`;

    const [eng] = await q<{ comments: number; dislikes: number }>`
      SELECT (SELECT count(*) FROM comments
               WHERE deleted_at IS NULL AND created_at > now() - make_interval(days => ${days}::int))::int AS comments,
             (SELECT count(*) FROM dislikes
               WHERE created_at > now() - make_interval(days => ${days}::int))::int AS dislikes`;

    const mostActive = await q<{ username: string; views: number; files: number; last: string | Date }>`
      SELECT username, count(*)::int AS views, count(DISTINCT file_id)::int AS files, max(viewed_at) AS last
        FROM file_views WHERE viewed_at > now() - make_interval(days => ${days}::int)
       GROUP BY username ORDER BY views DESC LIMIT 8`;

    const likesBy = await q<{ username: string; n: number }>`
      SELECT l.owner AS username, count(*)::int AS n
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.is_default AND i.added_at > now() - make_interval(days => ${days}::int)
       GROUP BY l.owner`;

    const commentsBy = await q<{ username: string; n: number }>`
      SELECT username, count(*)::int AS n FROM comments
       WHERE deleted_at IS NULL AND created_at > now() - make_interval(days => ${days}::int)
       GROUP BY username`;

    const timeBy = await q<{ username: string; ms: string | number }>`
      SELECT username, sum(ms)::bigint AS ms FROM dwell
       WHERE at > now() - make_interval(days => ${days}::int)
       GROUP BY username`;

    const topViewed = await q<{ file_id: string; n: number; people: number }>`
      SELECT file_id, count(*)::int AS n, count(DISTINCT username)::int AS people
        FROM file_views WHERE viewed_at > now() - make_interval(days => ${days}::int)
       GROUP BY file_id ORDER BY n DESC LIMIT 12`;

    const topLiked = await q<{ file_id: string; n: number }>`
      SELECT i.file_id, count(DISTINCT l.owner)::int AS n
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE i.added_at > now() - make_interval(days => ${days}::int)
       GROUP BY i.file_id ORDER BY n DESC LIMIT 12`;

    const topCommented = await q<{ file_id: string; n: number; people: number }>`
      SELECT file_id, count(*)::int AS n, count(DISTINCT username)::int AS people
        FROM comments
       WHERE deleted_at IS NULL AND created_at > now() - make_interval(days => ${days}::int)
       GROUP BY file_id ORDER BY n DESC LIMIT 12`;

    const topDisliked = await q<{ file_id: string; n: number }>`
      SELECT file_id, count(*)::int AS n
        FROM dislikes WHERE created_at > now() - make_interval(days => ${days}::int)
       GROUP BY file_id ORDER BY n DESC LIMIT 12`;

    // images people lingered on: time per person, so one obsessive viewer can't win alone
    const heldImages = await q<{ file_id: string; per_person: number; people: number }>`
      SELECT d.file_id,
             (sum(d.ms) / count(DISTINCT d.username))::int AS per_person,
             count(DISTINCT d.username)::int AS people
        FROM dwell d LEFT JOIN file_meta m ON m.file_id = d.file_id
       WHERE d.at > now() - make_interval(days => ${days}::int)
         AND coalesce(d.media, m.media, 'image') = 'image'
       GROUP BY d.file_id
      HAVING count(DISTINCT d.username) >= ${minPeople}::int
       ORDER BY per_person DESC LIMIT 12`;

    // videos and audio people played to the end
    const watchedThrough = await q<{ file_id: string; frac: number; people: number }>`
      SELECT file_id,
             avg(LEAST(1.0, coalesce(played_ms, 0)::float / duration_ms))::float AS frac,
             count(DISTINCT username)::int AS people
        FROM dwell
       WHERE at > now() - make_interval(days => ${days}::int) AND duration_ms > 0
       GROUP BY file_id
      HAVING count(DISTINCT username) >= ${minPeople}::int
       ORDER BY frac DESC LIMIT 12`;

    const recentComments = await q<{ id: string; file_id: string; username: string; body: string; created_at: string | Date }>`
      SELECT id::text AS id, file_id, username, body, created_at
        FROM comments WHERE deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 10`;

    const [logins] = await q<{ ok: number; bad: number }>`
      SELECT count(*) FILTER (WHERE action = 'login')::int AS ok,
             count(*) FILTER (WHERE action = 'login_failed')::int AS bad
        FROM activity_log WHERE at > now() - interval '1 day'`;

    const [reports] = await q<{ n: number }>`
      SELECT count(DISTINCT file_id)::int AS n FROM reports WHERE status = 'open'`;

    const sharing = await q<{ username: string; n: number; cities: number }>`
      SELECT username, count(*)::int AS n, count(DISTINCT city)::int AS cities
        FROM user_devices
       WHERE last_seen > now() - make_interval(days => ${days}::int)
         AND username IN (SELECT username FROM gallery_users)
       GROUP BY username
      HAVING count(*) >= 3 OR count(DISTINCT city) >= 2
       ORDER BY count(*) DESC`;

    const files = await resolveFiles([
      ...topViewed.map(t => t.file_id),
      ...topLiked.map(t => t.file_id),
      ...topCommented.map(t => t.file_id),
      ...topDisliked.map(t => t.file_id),
      ...heldImages.map(t => t.file_id),
      ...watchedThrough.map(t => t.file_id),
      ...recentComments.map(c => c.file_id)
    ], 100);

    const lm = new Map(likesBy.map(l => [l.username, l.n]));
    const cm = new Map(commentsBy.map(l => [l.username, l.n]));
    const tm = new Map(timeBy.map(l => [l.username, Number(l.ms)]));
    const totalMs = Number(time?.total ?? 0);

    return NextResponse.json({
      days,
      users: { total: users?.total ?? 0, suspended: users?.suspended ?? 0, viewonly: users?.viewonly ?? 0 },
      active: { today: active?.today ?? 0, period: active?.period ?? 0 },
      views: { today: views?.today ?? 0, period: views?.period ?? 0, people: views?.people ?? 0 },
      time: {
        totalMs,
        todayMs: Number(time?.today ?? 0),
        perPersonMs: time?.people ? Math.round(totalMs / time.people) : 0
      },
      likes: likes?.n ?? 0,
      comments: eng?.comments ?? 0,
      dislikes: eng?.dislikes ?? 0,
      logins: { ok: logins?.ok ?? 0, bad: logins?.bad ?? 0 },
      openReports: reports?.n ?? 0,
      daily,
      mostActive: mostActive.map(m => ({
        username: m.username,
        views: m.views,
        files: m.files,
        likes: lm.get(m.username) ?? 0,
        comments: cm.get(m.username) ?? 0,
        ms: tm.get(m.username) ?? 0,
        last: new Date(m.last).toISOString()
      })),
      topViewed: topViewed.map(t => ({ id: t.file_id, n: t.n, people: t.people })),
      topLiked: topLiked.map(t => ({ id: t.file_id, n: t.n })),
      topCommented: topCommented.map(t => ({ id: t.file_id, n: t.n, people: t.people })),
      topDisliked: topDisliked.map(t => ({ id: t.file_id, n: t.n })),
      heldImages: heldImages.map(t => ({ id: t.file_id, ms: t.per_person, people: t.people })),
      watchedThrough: watchedThrough.map(t => ({ id: t.file_id, pct: Math.round(Number(t.frac) * 100), people: t.people })),
      recentComments: recentComments.map(c => ({
        id: c.id, fileId: c.file_id, username: c.username, body: c.body, at: new Date(c.created_at).toISOString()
      })),
      sharing,
      files
    }, noStore);
  } catch (e) {
    console.error('[dashboard]', e);
    return fail(errMsg(e), 500);
  }
}