import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { errMsg, gallery } from '@/lib/imagekit';
import { invalidateLibraryCache } from '@/lib/library';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { lookUrl, putGrant, r2, r2Delete, r2Get, r2Head, r2Problems, r2Put } from '@/lib/r2';
import { findGiven, placeGiven, takeGiven } from '@/lib/r2-import';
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
      const { busy, ...r } = await moveToR2(body.what as Which, 20_000);
      if (busy) r.stop += '. Nothing is lost. The gallery keeps trying by itself (Usage), or bring the files from your computer, below';
      await invalidateCounts();
      if (r.moved) await logEvent({ actor: v.username, action: 'r2_move', target: `${r.moved} file${r.moved === 1 ? '' : 's'}`, ip: clientIp(req) });
      return NextResponse.json(r, { headers });
    }
    // files the admin downloaded from ImageKit's website: { op: 'find', files } · { op: 'give', id } · { op: 'given', id, uuid }
    if (body?.op === 'find') return NextResponse.json(await findGiven(body.files), { headers });
    if (body?.op === 'give' && typeof body.id === 'string') return NextResponse.json({ grant: await placeGiven(body.id) }, { headers });
    if (body?.op === 'given' && typeof body.id === 'string' && typeof body.uuid === 'string') {
      await takeGiven(body.id, body.uuid);
      return NextResponse.json({ ok: true }, { headers });
    }
    if (body?.op === 'brought' && Number(body.n) > 0) {
      gallery()?.g.forget(); invalidateLibraryCache(); await invalidateCounts();
      await logEvent({ actor: v.username, action: 'r2_move', target: `${Math.floor(Number(body.n))} files from a computer`, ip: clientIp(req) });
      return NextResponse.json({ ok: true }, { headers });
    }
    return fail('Unknown request');
  } catch (e) { const s = (e as { status?: number }).status ?? 502; console.error('[r2]', errMsg(e)); return fail(errMsg(e), [400, 404, 409, 503, 507].includes(s) ? s : 502); }
}
