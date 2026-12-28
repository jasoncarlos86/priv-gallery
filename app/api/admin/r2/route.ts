import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { errMsg } from '@/lib/imagekit';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { lookUrl, putGrant, r2, r2Delete, r2Get, r2Head, r2Problems, r2Put } from '@/lib/r2';
import { candidatesFor, imagekitUsage, moveToR2, r2Mode, r2Used, setR2Mode, waiting, type Which } from '@/lib/r2-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });
const TEST = /^r2_check[a-f0-9]{32}\.txt$/;

/** Admin: how full both storages are, and what could move. Never a key. */
export async function GET(req: NextRequest) {
  try {
    if ((await getViewer(req))?.role !== 'admin') return fail('forbidden', 403);
    const b = r2(), problems = r2Problems();
    if (!process.env.DATABASE_URL) return NextResponse.json({ on: false, problems: ['R2 needs the database (DATABASE_URL)'] }, { headers });
    if (!b) return NextResponse.json({ on: false, problems }, { headers });
    const [used, ik, mode, wait, all] = await Promise.all([r2Used(), imagekitUsage(), r2Mode(), waiting(), candidatesFor('all')]);
    const sum = (l: typeof all) => ({ files: l.length, bytes: l.reduce((n, p) => n + (p.data.size ?? 0), 0) });
    return NextResponse.json({
      on: true, bucket: b.bucket, mode, waiting: wait,
      r2: { ...used, limit: b.limit }, imagekit: { used: ik.used, limit: ik.limit, error: ik.error ?? null },
      can: { all: sum(all), big: sum(all.filter(p => (p.data.size ?? 0) >= 10 * 1024 * 1024)), videos: sum(await candidatesFor('videos')) }
    }, { headers });
  } catch (e) { console.error('[r2]', e); return fail(errMsg(e), 500); }
}

/** Admin: { op: 'mode', mode } · { op: 'check' } · { op: 'checked', name } · { op: 'move', what } */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const b = r2();
    if (!b || !process.env.DATABASE_URL) return fail('R2 is not set up', 503);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;

    if (body?.op === 'mode' && (body.mode === 'auto' || body.mode === 'r2')) {
      await setR2Mode(body.mode);
      await logEvent({ actor: v.username, action: 'r2_mode', target: body.mode === 'r2' ? 'always R2' : 'automatic', ip: clientIp(req) });
      return NextResponse.json({ ok: true }, { headers });
    }
    if (body?.op === 'check') {
      // the server's half: write, look, read back, remove
      const name = `r2_check${randomUUID().replace(/-/g, '')}.txt`, text = Buffer.from('priv gallery');
      await r2Put(b, name, text, 'text/plain');
      const ok = (await r2Head(b, name))?.size === text.length && (await r2Get(b, name)).equals(text);
      await r2Delete(b, name);
      if (!ok) return fail('R2 gave back something else than was put in', 502);
      // the browser's half: it may only upload when the bucket's CORS rule names this site
      const mine = `r2_check${randomUUID().replace(/-/g, '')}.txt`;
      return NextResponse.json({ name: mine, put: putGrant(b, mine, 'text/plain'), get: lookUrl(b, mine, 300) }, { headers });
    }
    if (body?.op === 'checked' && typeof body.name === 'string' && TEST.test(body.name)) {
      await r2Delete(b, body.name);
      return NextResponse.json({ ok: true }, { headers });
    }
    if (body?.op === 'move' && ['videos', 'big', 'all'].includes(String(body.what))) {
      const r = await moveToR2(body.what as Which, 20_000);
      await invalidateCounts();
      if (r.moved) await logEvent({ actor: v.username, action: 'r2_move', target: `${r.moved} file${r.moved === 1 ? '' : 's'}`, ip: clientIp(req) });
      return NextResponse.json(r, { headers });
    }
    return fail('Unknown request');
  } catch (e) { console.error('[r2]', errMsg(e)); return fail(errMsg(e), 502); }
}
