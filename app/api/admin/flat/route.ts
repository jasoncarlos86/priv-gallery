import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { errMsg } from '@/lib/imagekit';
import { flatStatus, flatStep } from '@/lib/flatten';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

/** Admin: how many files are still in ImageKit folders. */
export async function GET(req: NextRequest) {
  try {
    if ((await getViewer(req))?.role !== 'admin') return fail('forbidden', 403);
    return NextResponse.json(await flatStatus(), { headers });
  } catch (e) { console.error('[flat]', e); return fail(errMsg(e), 500); }
}

/** Admin: bring the next batch to the top folder. The page repeats this until nothing is left. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const r = await flatStep(20_000);
    await invalidateCounts();
    if (r.moved) await logEvent({ actor: v.username, action: 'flat', target: `${r.moved} file${r.moved === 1 ? '' : 's'}`, ip: clientIp(req) });
    return NextResponse.json(r, { headers });
  } catch (e) { console.error('[flat]', e); return fail(errMsg(e), 500); }
}
