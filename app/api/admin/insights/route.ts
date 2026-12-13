import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables } from '@/lib/devices';
import { ikClient, ikx, mediaOf, urlsFor, isTrashPath, folderOf, errMsg, type IKFile, type Media } from '@/lib/imagekit';
import { pool } from '@/lib/walk';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type FileInfo = { name: string; media: Media; thumb: string; view: string; folder: string } | null;

/** Current name, folder and signed thumbnail for each file id (null if gone). */
async function resolveFiles(ids: string[]): Promise<Record<string, FileInfo>> {
  const ik = ikClient();
  const out: Record<string, FileInfo> = {};
  if (!ik) return out;
  const uniq = [...new Set(ids)].slice(0, 150);
  await pool(uniq, 8, async id => {
    try {
      const d = (await ikx(ik).getFileDetails(id)) as IKFile;
      if (!d?.filePath || isTrashPath(d.filePath)) { out[id] = null; return; }
      const media = mediaOf(d);
      const u = urlsFor(ik, d.filePath, media);
      out[id] = {
        name: d.name,
        media,
        thumb: u.thumb,
        view: u.view,
        folder: folderOf(d.filePath).split('/').filter(Boolean).pop() || 'root'
      };
    } catch {
      out[id] = null;
    }
  });
  return out;
}

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Insights need the database', 500);
    await ensureTrackingTables();

    const sp = new URL(req.url).searchParams;
    const op = sp.get('op') || 'overview';
    const days = Math.min(365, Math.max(1, parseInt(sp.get('days') || '30', 10) || 30));

    if (op === 'overview') {
      const users = await q<{ username: string; status: string; last_login: string | Date | null }>`
        SELECT username, status, last_login FROM gallery_users`;
      const views = await q<{ username: string; n: number; files: number; last: string | Date }>`
        SELECT username, count(*)::int AS n, count(DISTINCT file_id)::int AS files, max(viewed_at) AS last
          FROM file_views WHERE viewed_at > now() - make_interval(days => ${days}::int)
         GROUP BY username`;
      const likes = await q<{ username: string; n: number }>`
        SELECT l.owner AS username, count(*)::int AS n
          FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
         GROUP BY l.owner`;
      const devices = await q<{ username: string; n: number; cities: number; last: string | Date }>`
        SELECT username,
               count(*) FILTER (WHERE last_seen > now() - make_interval(days => ${days}::int))::int AS n,
               count(DISTINCT city) FILTER (WHERE last_seen > now() - make_interval(days => ${days}::int))::int AS cities,
               max(last_seen) AS last
          FROM user_devices GROUP BY username`;

      const names = new Set([
        ...users.map(u => u.username),
        ...views.map(x => x.username),
        ...devices.map(x => x.username)
      ]);
      const vm = new Map(views.map(x => [x.username, x]));
      const lm = new Map(likes.map(x => [x.username, x]));
      const dm = new Map(devices.map(x => [x.username, x]));
      const um = new Map(users.map(x => [x.username, x]));

      const rows = [...names].map(name => {
        const d = dm.get(name);
        const vv = vm.get(name);
        const last = [d?.last, vv?.last, um.get(name)?.last_login]
          .filter(Boolean)
          .map(t => new Date(t as string).getTime())
          .sort((a, b) => b - a)[0];
        return {
          username: name,
          status: um.get(name)?.status ?? 'admin',
          views: vv?.n ?? 0,
          files: vv?.files ?? 0,
          likes: lm.get(name)?.n ?? 0,
          devices: d?.n ?? 0,
          cities: d?.cities ?? 0,
          lastSeen: last ? new Date(last).toISOString() : null
        };
      }).sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));

      const topViewed = await q<{ file_id: string; n: number; people: number }>`
        SELECT file_id, count(*)::int AS n, count(DISTINCT username)::int AS people
          FROM file_views WHERE viewed_at > now() - make_interval(days => ${days}::int)
         GROUP BY file_id ORDER BY n DESC LIMIT 12`;
      const topLiked = await q<{ file_id: string; n: number }>`
        SELECT i.file_id, count(DISTINCT l.owner)::int AS n
          FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
         GROUP BY i.file_id ORDER BY n DESC LIMIT 12`;

      const files = await resolveFiles([...topViewed.map(t => t.file_id), ...topLiked.map(t => t.file_id)]);

      return NextResponse.json({
        days,
        users: rows,
        topViewed: topViewed.map(t => ({ id: t.file_id, n: t.n, people: t.people })),
        topLiked: topLiked.map(t => ({ id: t.file_id, n: t.n })),
        files
      }, noStore);
    }

    if (op === 'user') {
      const u = (sp.get('u') || '').slice(0, 80);
      if (!u) return fail('Missing user');

      const devices = await q<{
        device_id: string; first_seen: string | Date; last_seen: string | Date; hits: number;
        browser: string | null; os: string | null; kind: string | null;
        ip: string | null; country: string | null; city: string | null; info: string | null;
      }>`
        SELECT device_id, first_seen, last_seen, hits, browser, os, kind, ip, country, city, info
          FROM user_devices WHERE username = ${u} ORDER BY last_seen DESC`;

      const views = await q<{ file_id: string; viewed_at: string | Date; device_id: string | null }>`
        SELECT file_id, viewed_at, device_id FROM file_views
         WHERE username = ${u} ORDER BY viewed_at DESC LIMIT 48`;

      const likes = await q<{ file_id: string; added_at: string | Date; list: string }>`
        SELECT i.file_id, i.added_at, l.name AS list
          FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
         WHERE l.owner = ${u} ORDER BY i.added_at DESC LIMIT 48`;

      const files = await resolveFiles([...views.map(x => x.file_id), ...likes.map(x => x.file_id)]);
      const iso = (t: string | Date) => new Date(t).toISOString();

      return NextResponse.json({
        username: u,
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
        likes: likes.map(x => ({ id: x.file_id, at: iso(x.added_at), list: x.list })),
        files
      }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[insights]', e);
    return fail(errMsg(e), 500);
  }
}