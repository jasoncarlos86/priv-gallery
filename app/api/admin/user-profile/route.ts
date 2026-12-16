import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, parseFolders } from '@/lib/users';
import { ensureTrackingTables } from '@/lib/devices';
import { ensureEngageTables } from '@/lib/engage';
import { resolveFiles } from '@/lib/resolve-files';
import { errMsg } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (t: string | Date | null) => (t ? new Date(t).toISOString() : null);

type TasteRow = {
  name: string; views: number; likes: number; dislikes: number; comments: number; seconds: number; score: number;
};

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Profiles need the database', 500);
    await ensureTrackingTables();
    await ensureEngageTables();

    const sp = new URL(req.url).searchParams;
    const u = (sp.get('u') || '').slice(0, 80);
    if (!u) return fail('Missing user');
    const days = Math.min(365, Math.max(1, parseInt(sp.get('days') || '30', 10) || 30));

    const acc = await q<{
      status: string; created_at: string | Date; last_login: string | Date | null;
      expires_at: string | Date | null; restricted: boolean; allowed_folders: string | null;
    }>`
      SELECT status, created_at, last_login, expires_at, restricted, allowed_folders
        FROM gallery_users WHERE username = ${u}`;

    const [counts] = await q<{ views: number; files: number; all_views: number }>`
      SELECT count(*) FILTER (WHERE viewed_at > now() - make_interval(days => ${days}::int))::int AS views,
             count(DISTINCT file_id) FILTER (WHERE viewed_at > now() - make_interval(days => ${days}::int))::int AS files,
             count(*)::int AS all_views
        FROM file_views WHERE username = ${u}`;

    const [time] = await q<{ period: string | number; looks: number; avg: number; all: string | number }>`
      SELECT coalesce(sum(ms) FILTER (WHERE at > now() - make_interval(days => ${days}::int)), 0)::bigint AS period,
             count(*) FILTER (WHERE at > now() - make_interval(days => ${days}::int))::int AS looks,
             coalesce(avg(ms) FILTER (WHERE at > now() - make_interval(days => ${days}::int)), 0)::int AS avg,
             coalesce(sum(ms), 0)::bigint AS all
        FROM dwell WHERE username = ${u}`;

    const [saved] = await q<{ likes: number; saved: number; lists: number }>`
      SELECT count(i.file_id) FILTER (WHERE l.is_default)::int AS likes,
             count(i.file_id)::int AS saved,
             count(DISTINCT l.id)::int AS lists
        FROM fav_lists l LEFT JOIN fav_items i ON i.list_id = l.id
       WHERE l.owner = ${u}`;

    const [eng] = await q<{ dislikes: number; comments: number; muted: boolean }>`
      SELECT (SELECT count(*) FROM dislikes WHERE username = ${u})::int AS dislikes,
             (SELECT count(*) FROM comments WHERE username = ${u} AND deleted_at IS NULL)::int AS comments,
             EXISTS (SELECT 1 FROM comment_mutes WHERE username = ${u}) AS muted`;

    const devices = await q<{
      device_id: string; first_seen: string | Date; last_seen: string | Date; hits: number;
      browser: string | null; os: string | null; kind: string | null;
      ip: string | null; country: string | null; city: string | null; info: string | null;
    }>`
      SELECT device_id, first_seen, last_seen, hits, browser, os, kind, ip, country, city, info
        FROM user_devices WHERE username = ${u} ORDER BY last_seen DESC`;

    const views = await q<{ file_id: string; viewed_at: string | Date; device_id: string | null }>`
      SELECT file_id, viewed_at, device_id FROM file_views
       WHERE username = ${u} ORDER BY viewed_at DESC LIMIT 60`;

    const longest = await q<{ file_id: string; ms: string | number; looks: number }>`
      SELECT file_id, sum(ms)::bigint AS ms, count(*)::int AS looks
        FROM dwell WHERE username = ${u}
       GROUP BY file_id ORDER BY sum(ms) DESC LIMIT 24`;

    const likes = await q<{ file_id: string; added_at: string | Date; list: string; is_default: boolean }>`
      SELECT i.file_id, i.added_at, l.name AS list, l.is_default
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.owner = ${u} ORDER BY i.added_at DESC LIMIT 60`;

    const dislikes = await q<{ file_id: string; created_at: string | Date }>`
      SELECT file_id, created_at FROM dislikes WHERE username = ${u} ORDER BY created_at DESC LIMIT 48`;

    const comments = await q<{ id: string; file_id: string; body: string; created_at: string | Date }>`
      SELECT id::text AS id, file_id, body, created_at FROM comments
       WHERE username = ${u} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 30`;

    const logs = await q<{ id: number; at: string | Date; action: string; target: string | null; ip: string | null; detail: string | null }>`
      SELECT id, at, action, target, ip, detail FROM activity_log
       WHERE actor = ${u} ORDER BY at DESC LIMIT 40`;

    const files = await resolveFiles([
      ...longest.map(x => x.file_id),
      ...views.map(x => x.file_id),
      ...likes.map(x => x.file_id),
      ...dislikes.map(x => x.file_id),
      ...comments.map(x => x.file_id)
    ], 200);

    /* taste over the whole history:
       view +1 · comment +2 · like +3 · dislike −3 · every 10s looked at +1 (max +3 per file) */
    const tasteFolders = await q<TasteRow>`
      WITH sig AS (
        SELECT m.folder AS name, 'view' AS k, 1 AS w, 0 AS s
          FROM file_views f JOIN file_meta m ON m.file_id = f.file_id
         WHERE f.username = ${u}
        UNION ALL
        SELECT coalesce(substring(i.file_path from '([^/]+)/[^/]+$'), 'root'), 'like', 3, 0
          FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
         WHERE l.owner = ${u} AND l.is_default
        UNION ALL
        SELECT coalesce(d.folder, 'root'), 'dislike', -3, 0 FROM dislikes d WHERE d.username = ${u}
        UNION ALL
        SELECT coalesce(c.folder, 'root'), 'comment', 2, 0 FROM comments c
         WHERE c.username = ${u} AND c.deleted_at IS NULL
        UNION ALL
        SELECT m.folder, 'time', LEAST(3, (t.total / 10000))::int, (t.total / 1000)::int
          FROM (SELECT file_id, sum(ms) AS total FROM dwell WHERE username = ${u} GROUP BY file_id) t
          JOIN file_meta m ON m.file_id = t.file_id
      )
      SELECT coalesce(name, 'root') AS name,
             count(*) FILTER (WHERE k = 'view')::int AS views,
             count(*) FILTER (WHERE k = 'like')::int AS likes,
             count(*) FILTER (WHERE k = 'dislike')::int AS dislikes,
             count(*) FILTER (WHERE k = 'comment')::int AS comments,
             sum(s)::int AS seconds,
             sum(w)::int AS score
        FROM sig GROUP BY 1 ORDER BY score DESC LIMIT 10`;

    const tasteMedia = await q<TasteRow>`
      WITH sig AS (
        SELECT m.media AS name, 'view' AS k, 1 AS w, 0 AS s
          FROM file_views f JOIN file_meta m ON m.file_id = f.file_id
         WHERE f.username = ${u}
        UNION ALL
        SELECT i.media, 'like', 3, 0
          FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
         WHERE l.owner = ${u} AND l.is_default
        UNION ALL
        SELECT d.media, 'dislike', -3, 0 FROM dislikes d WHERE d.username = ${u}
        UNION ALL
        SELECT c.media, 'comment', 2, 0 FROM comments c WHERE c.username = ${u} AND c.deleted_at IS NULL
        UNION ALL
        SELECT m.media, 'time', LEAST(3, (t.total / 10000))::int, (t.total / 1000)::int
          FROM (SELECT file_id, sum(ms) AS total FROM dwell WHERE username = ${u} GROUP BY file_id) t
          JOIN file_meta m ON m.file_id = t.file_id
      )
      SELECT coalesce(name, 'other') AS name,
             count(*) FILTER (WHERE k = 'view')::int AS views,
             count(*) FILTER (WHERE k = 'like')::int AS likes,
             count(*) FILTER (WHERE k = 'dislike')::int AS dislikes,
             count(*) FILTER (WHERE k = 'comment')::int AS comments,
             sum(s)::int AS seconds,
             sum(w)::int AS score
        FROM sig GROUP BY 1 ORDER BY score DESC`;

    const [coverage] = await q<{ known: number; total: number }>`
      SELECT count(m.file_id)::int AS known, count(*)::int AS total
        FROM file_views f LEFT JOIN file_meta m ON m.file_id = f.file_id
       WHERE f.username = ${u}`;

    const a = acc[0];
    return NextResponse.json({
      username: u,
      account: a ? {
        status: a.status,
        created: iso(a.created_at),
        lastLogin: iso(a.last_login),
        expires: iso(a.expires_at),
        restricted: !!a.restricted,
        folders: parseFolders(a.allowed_folders)
      } : null,
      muted: !!eng?.muted,
      days,
      counts: {
        views: counts?.views ?? 0,
        files: counts?.files ?? 0,
        allViews: counts?.all_views ?? 0,
        likes: saved?.likes ?? 0,
        saved: saved?.saved ?? 0,
        lists: saved?.lists ?? 0,
        dislikes: eng?.dislikes ?? 0,
        comments: eng?.comments ?? 0,
        devices: devices.length
      },
      time: {
        periodMs: Number(time?.period ?? 0),
        looks: time?.looks ?? 0,
        avgMs: time?.avg ?? 0,
        allMs: Number(time?.all ?? 0)
      },
      taste: {
        folders: tasteFolders,
        media: tasteMedia,
        coverage: { known: coverage?.known ?? 0, total: coverage?.total ?? 0 }
      },
      devices: devices.map(d => ({
        id: d.device_id,
        firstSeen: iso(d.first_seen),
        lastSeen: iso(d.last_seen),
        hits: d.hits,
        browser: d.browser,
        os: d.os,
        kind: d.kind,
        ip: d.ip,
        country: d.country,
        city: d.city,
        info: (() => { try { return d.info ? JSON.parse(d.info) : null; } catch { return null; } })()
      })),
      longest: longest.map(x => ({ id: x.file_id, ms: Number(x.ms), looks: x.looks })),
      views: views.map(x => ({ id: x.file_id, at: iso(x.viewed_at), device: x.device_id })),
      likes: likes.map(x => ({ id: x.file_id, at: iso(x.added_at), list: x.list, heart: !!x.is_default })),
      dislikes: dislikes.map(x => ({ id: x.file_id, at: iso(x.created_at) })),
      comments: comments.map(x => ({ id: x.id, fileId: x.file_id, body: x.body, at: iso(x.created_at) })),
      logs: logs.map(l => ({ id: l.id, at: iso(l.at), action: l.action, target: l.target, ip: l.ip, detail: l.detail })),
      files
    }, noStore);
  } catch (e) {
    console.error('[user-profile]', e);
    return fail(errMsg(e), 500);
  }
}