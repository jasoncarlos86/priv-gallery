import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables, deviceIdOf } from '@/lib/devices';
import { ensureEngageTables } from '@/lib/engage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MIN_MS = 500;           // shorter than this is just flicking past
const MAX_MS = 10 * 60_000;   // longer than this is a tab left open
const ok = () => NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });

/** Fill in folder/kind from the duplicate-scan fingerprints where we already know them. */
async function rememberMeta(ids: string[]) {
  try {
    await ensureEngageTables();
    await q`
      INSERT INTO file_meta (file_id, name, file_path, folder, media)
      SELECT h.file_id, h.name, h.file_path,
             coalesce(substring(h.file_path from '([^/]+)/[^/]+$'), 'root'), h.media
        FROM image_hashes h
       WHERE h.file_id = ANY(${ids}::text[])
      ON CONFLICT (file_id) DO NOTHING`;
  } catch { /* best effort */ }
}

/** The gallery reports what was opened, for how long, and a few facts about the screen. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (!process.env.DATABASE_URL) return ok();
    await ensureTrackingTables();

    const body = (await req.json().catch(() => null)) as
      { op?: unknown; ids?: unknown; items?: unknown; info?: unknown } | null;
    const device = deviceIdOf(req);

    if (body?.op === 'views') {
      if (v.role === 'admin') return ok(); // the admin's own browsing isn't recorded
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
        .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 50);
      if (ids.length) {
        await q`
          INSERT INTO file_views (username, file_id, device_id)
          SELECT ${v.username}, f, ${device} FROM unnest(${ids}::text[]) AS f`;
        await rememberMeta(ids);
      }
      if (Math.random() < 0.02) await q`DELETE FROM file_views WHERE viewed_at < now() - interval '90 days'`;
      return ok();
    }

    if (body?.op === 'dwell') {
      if (v.role === 'admin') return ok();
      const items = (Array.isArray(body.items) ? body.items : [])
        .slice(0, 20)
        .map(x => {
          const o = (x && typeof x === 'object' ? x : {}) as { id?: unknown; ms?: unknown };
          return { id: String(o.id ?? ''), ms: Math.round(Number(o.ms)) };
        })
        .filter(x => ID_RE.test(x.id) && Number.isFinite(x.ms) && x.ms >= MIN_MS)
        .map(x => ({ id: x.id, ms: Math.min(x.ms, MAX_MS) }));
      if (items.length) {
        await q`
          INSERT INTO dwell (username, file_id, ms, device_id)
          SELECT ${v.username}, t.i, t.m, ${device}
            FROM unnest(${items.map(i => i.id)}::text[], ${items.map(i => i.ms)}::int[]) AS t(i, m)`;
        await rememberMeta(items.map(i => i.id));
      }
      if (Math.random() < 0.02) await q`DELETE FROM dwell WHERE at < now() - interval '90 days'`;
      return ok();
    }

    if (body?.op === 'device' && device) {
      const raw = (body.info && typeof body.info === 'object' ? body.info : {}) as Record<string, unknown>;
      const info = {
        screen: typeof raw.screen === 'string' ? raw.screen.slice(0, 30) : null,
        tz: typeof raw.tz === 'string' ? raw.tz.slice(0, 60) : null,
        lang: typeof raw.lang === 'string' ? raw.lang.slice(0, 20) : null,
        touch: raw.touch === true,
        app: raw.app === true
      };
      await q`
        UPDATE user_devices SET info = ${JSON.stringify(info)}
         WHERE username = ${v.username} AND device_id = ${device}`;
      return ok();
    }

    return ok();
  } catch (e) {
    console.warn('[track]', e);
    return ok();
  }
}