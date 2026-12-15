import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, parseFolders } from '@/lib/users';
import { ensureTrackingTables } from '@/lib/devices';
import { resolveFiles } from '@/lib/resolve-files';
import { errMsg } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (t: string | Date | null) => (t ? new Date(t).toISOString() : null);

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Profiles need the database', 500);
    await ensureTrackingTables();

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

    const [saved] = await q<{ likes: number; saved: number; lists: number }>`
      SELECT count(*) FILTER (WHERE l.is_default)::int AS likes,
             count(*)::int AS saved,
             count(DISTINCT l.id)::int AS lists
        FROM fav_lists l LEFT JOIN fav_items i ON i.list_id = l.id
       WHERE l.owner = ${u}`;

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

    const likes = await q<{ file_id: string; added_at: string | Date; list: string; is_default: boolean }>`
      SELECT i.file_id, i.added_at, l.name AS list, l.is_default
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.owner = ${u} ORDER BY i.added_at DESC LIMIT 60`;

    const logs = await q<{ id: number; at: string | Date; action: string; target: string | null; ip: string | null; detail: string | null }>`
      SELECT id, at, action, target, ip, detail FROM activity_log
       WHERE actor = ${u} ORDER BY at DESC LIMIT 40`;

    const files = await resolveFiles([...views.map(x => x.file_id), ...likes.map(x => x.file_id)]);

    /* taste: which folders and kinds of media they lean towards (a like counts 3× a view) */
    const folderScore = new Map<string, { views: number; likes: number }>();
    const mediaScore = new Map<string, { views: number; likes: number }>();
    const bump = (m: Map<string, { views: number; likes: number }>, key: string, k: 'views' | 'likes') => {
      const cur = m.get(key) || { views: 0, likes: 0 };
      cur[k]++;
      m.set(key, cur);
    };
    for (const x of views) {
      const f = files[x.file_id];
      if (!f) continue;
      bump(folderScore, f.folder, 'views');
      bump(mediaScore, f.media, 'views');
    }
    for (const x of likes) {
      const f = files[x.file_id];
      if (!f) continue;
      bump(folderScore, f.folder, 'likes');
      bump(mediaScore, f.media, 'likes');
    }
    const score = (s: { views: number; likes: number }) => s.views + s.likes * 3;
    const taste = {
      basis: views.length + likes.length,
      folders: [...folderScore.entries()]
        .map(([name, s]) => ({ name, ...s, score: score(s) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 8),
      media: [...mediaScore.entries()]
        .map(([name, s]) => ({ name, ...s, score: score(s) }))
        .sort((a, b) => b.score - a.score)
    };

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
      days,
      counts: {
        views: counts?.views ?? 0,
        files: counts?.files ?? 0,
        allViews: counts?.all_views ?? 0,
        likes: saved?.likes ?? 0,
        saved: saved?.saved ?? 0,
        lists: saved?.lists ?? 0,
        devices: devices.length
      },
      taste,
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
      views: views.map(x => ({ id: x.file_id, at: iso(x.viewed_at), device: x.device_id })),
      likes: likes.map(x => ({ id: x.file_id, at: iso(x.added_at), list: x.list, heart: !!x.is_default })),
      logs: logs.map(l => ({ id: l.id, at: iso(l.at), action: l.action, target: l.target, ip: l.ip, detail: l.detail })),
      files
    }, noStore);
  } catch (e) {
    console.error('[user-profile]', e);
    return fail(errMsg(e), 500);
  }
}