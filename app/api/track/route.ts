import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables, deviceIdOf } from '@/lib/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const ok = () => NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });

/** The gallery reports what was opened, and a few facts about the screen it runs on. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (!process.env.DATABASE_URL) return ok();
    await ensureTrackingTables();

    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown; info?: unknown } | null;
    const device = deviceIdOf(req);

    if (body?.op === 'views') {
      if (v.role === 'admin') return ok(); // the admin's own browsing isn't recorded
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
        .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 50);
      if (ids.length) {
        await q`
          INSERT INTO file_views (username, file_id, device_id)
          SELECT ${v.username}, f, ${device} FROM unnest(${ids}::text[]) AS f`;
      }
      // keep 90 days
      if (Math.random() < 0.02) await q`DELETE FROM file_views WHERE viewed_at < now() - interval '90 days'`;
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
    return ok(); // tracking must never get in the way
  }
}