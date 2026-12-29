import { takeRateLimit } from '@/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureTrackingTables, deviceIdOf, pruneWithRollup } from '@/lib/devices';
import { ensureEngageTables } from '@/lib/engage';
import { ensureFlowTable } from '@/lib/flow';
import { allFiles } from '@/lib/library';
import { ikClient, folderOf } from '@/lib/imagekit';
import { canSee } from '@/lib/users';
import { reportBroken } from '@/lib/reach';
import { readStep } from '@/lib/flow-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MEDIA = ['image', 'video', 'audio', 'other'];
const MIN_MS = 500;               // shorter than this is just flicking past
const MAX_MS = 10 * 60_000;       // longer than this is a tab left open
const MAX_MEDIA_MS = 6 * 3600_000;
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

async function maybePrune() {
  if (Math.random() < 0.02) {
    try { await pruneWithRollup(); } catch (e) { console.warn('[prune]', e); }
  }
}

const clampOrNull = (x: unknown, max: number): number | null => {
  const n = Math.round(Number(x));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
};

/** The gallery reports what was opened, for how long, and a few facts about the screen. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (!process.env.DATABASE_URL) return ok();
    await ensureTrackingTables();

    const body = (await req.json().catch(() => null)) as
      { op?: unknown; ids?: unknown; items?: unknown; info?: unknown; step?: unknown; visit?: unknown } | null;
    const moving = body?.op === 'step' || body?.op === 'leave';
    const quota = await takeRateLimit(moving ? 'track-step' : 'track', v.username, 40, 60);
    if (!quota.allowed) return ok(); // quietly dropped
    // a browser could not show these: the server looks for itself
    if (body?.op === 'broken') {
      const ask = new Set((Array.isArray(body.ids) ? body.ids : []).filter((x): x is string => typeof x === 'string' && ID_RE.test(x)).slice(0, 24)), ik = ikClient();
      if (!ik || !ask.size) return ok();
      const files = (await allFiles(ik)).filter(f => ask.has(f.fileId) && canSee(v.folders ?? null, folderOf(f.filePath)));
      return NextResponse.json({ down: await reportBroken(files) }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const device = deviceIdOf(req);

    // which place someone opened, and when they put the gallery away
    if (moving) {
      if (v.role === 'admin') return ok();
      await ensureFlowTable();
      const s = body?.op === 'step' ? readStep(body.step) : null;
      if (s) {
        await q`
          INSERT INTO flow_steps (username, visit, device_id, place, note, found, src)
          VALUES (${v.username}, ${s.visit}, ${device}, ${s.place}, ${s.note}, ${s.found}, ${s.src})`;
      } else if (body?.op === 'leave' && typeof body.visit === 'string' && /^[a-z0-9]{8,32}$/.test(body.visit)) {
        await q`
          UPDATE flow_steps SET until = now()
           WHERE id = (SELECT id FROM flow_steps WHERE username = ${v.username} AND visit = ${body.visit} ORDER BY id DESC LIMIT 1)`;
      }
      return ok();
    }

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
      await maybePrune();
      return ok();
    }

    if (body?.op === 'dwell') {
      if (v.role === 'admin') return ok();
      const items = (Array.isArray(body.items) ? body.items : [])
        .slice(0, 20)
        .map(x => {
          const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
          const played = clampOrNull(o.played, MAX_MEDIA_MS);
          const duration = clampOrNull(o.duration, MAX_MEDIA_MS);
          return {
            id: String(o.id ?? ''),
            ms: Math.round(Number(o.ms)),
            media: typeof o.media === 'string' && MEDIA.includes(o.media) ? o.media : null,
            played: duration ? played ?? 0 : null,
            duration
          };
        })
        .filter(x => ID_RE.test(x.id) && Number.isFinite(x.ms) && (x.ms >= MIN_MS || (x.played ?? 0) > 0))
        .map(x => ({ ...x, ms: Math.max(0, Math.min(x.ms, MAX_MS)) }));

      if (items.length) {
        await q`
          INSERT INTO dwell (username, file_id, ms, device_id, media, played_ms, duration_ms)
          SELECT ${v.username}, t.i, t.m, ${device}, t.k, t.p, t.d
            FROM unnest(
              ${items.map(i => i.id)}::text[],
              ${items.map(i => i.ms)}::int[],
              ${items.map(i => i.media)}::text[],
              ${items.map(i => i.played)}::int[],
              ${items.map(i => i.duration)}::int[]
            ) AS t(i, m, k, p, d)`;
        await rememberMeta(items.map(i => i.id));
      }
      await maybePrune();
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