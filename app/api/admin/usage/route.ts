import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { checkUsage, EVERY_MS, lastUsage, markSeen, notices, setPause, type Snapshot } from '@/lib/guard';
import { loadHold } from '@/lib/r2-hold';
import { rescue, setRescue } from '@/lib/rescue';
import { r2 } from '@/lib/r2';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { errMsg } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NEON_FREE_BYTES = 1024 ** 3; // 1 GB per project on Neon's free plan
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

async function answer(snap: Snapshot) {
  await ensureSchema();
  const [s] = await q<{ n: string }>`SELECT pg_database_size(current_database())::text AS n`.catch(() => [] as { n: string }[]);
  const { skip, day, ...moving } = await rescue();
  return NextResponse.json({
    closed: snap.closed, rescue: r2() ? moving : null,
    at: snap.at, accounts: snap.accounts, blind: snap.blind, notices: await notices(), hold: r2() ? await loadHold(0) : null,
    dbBytes: Number(s?.n) || null, dbLimitBytes: NEON_FREE_BYTES
  }, { headers });
}

/** Admin: how much of every free plan is used. ?brief=1 gives the last numbers without looking again. */
export async function GET(req: NextRequest) {
  try {
    if ((await getViewer(req))?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Usage needs the database (DATABASE_URL)', 503);
    const last = await lastUsage(), old = Date.now() - last.at > EVERY_MS;
    return await answer(old && !req.nextUrl.searchParams.has('brief') ? await checkUsage() : last);
  } catch (e) { console.error('[usage]', e); return fail(errMsg(e), 500); }
}

/** Admin: { op: 'check' } · { op: 'seen' } · { op: 'rescue', on } · { op: 'pause', pause: 'none' | 'writes' | 'all' } */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Usage needs the database (DATABASE_URL)', 503);
    const body = await req.json().catch(() => null) as { op?: unknown; pause?: unknown; on?: unknown } | null;
    if (body?.op === 'check') return await answer(await checkUsage());
    if (body?.op === 'seen') { await markSeen(); return NextResponse.json({ ok: true }, { headers }); }
    if (body?.op === 'pause' && (body.pause === 'none' || body.pause === 'writes' || body.pause === 'all')) {
      await setPause(body.pause);
      await logEvent({ actor: v.username, action: 'r2_pause', target: { none: 'running', writes: 'no new files', all: 'fully paused' }[body.pause], ip: clientIp(req) });
      return await answer(await lastUsage());
    }
    if (body?.op === 'rescue' && typeof body.on === 'boolean' && r2()) {
      await setRescue(body.on);
      await logEvent({ actor: v.username, action: 'r2_rescue', target: body.on ? 'on' : 'off', ip: clientIp(req) });
      return await answer(await lastUsage());
    }
    return fail('Unknown request');
  } catch (e) { console.error('[usage]', e); return fail(errMsg(e), 500); }
}
