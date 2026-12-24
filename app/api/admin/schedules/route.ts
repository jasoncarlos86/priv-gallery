import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { cleanPath, isTrashPath, errMsg } from '@/lib/imagekit';
import { ensureLockTables } from '@/lib/locks';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Schedules need the database', 500);
    await ensureLockTables();
    await q`DELETE FROM folder_schedules WHERE opens_at < now() - interval '30 days'`;
    const rows = await q<{ path: string; opens_at: string | Date; hidden: boolean }>`
      SELECT path, opens_at, hidden FROM folder_schedules ORDER BY opens_at`;
    return NextResponse.json({
      schedules: rows.map(r => ({ path: r.path, opensAt: new Date(r.opens_at).toISOString(), hidden: !!r.hidden }))
    }, noStore);
  } catch (e) {
    console.error('[schedules list]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Schedules need the database', 500);
    await ensureLockTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const path = cleanPath(String(body?.path ?? ''));
    if (!path || !isUnder(path, root) || isTrashPath(path)) return fail('Bad folder');
    const name = path.split('/').pop() || path;

    if (op === 'set') {
      const when = new Date(String(body?.opensAt ?? ''));
      if (Number.isNaN(when.getTime())) return fail('Pick a date and time');
      if (when.getTime() <= Date.now() + 60_000) return fail('Pick a time in the future');
      const hidden = body?.hidden === true;
      await q`
        INSERT INTO folder_schedules (path, opens_at, hidden, created_by)
        VALUES (${path}, ${when.toISOString()}::timestamptz, ${hidden}, ${admin})
        ON CONFLICT (path) DO UPDATE SET opens_at = EXCLUDED.opens_at, hidden = EXCLUDED.hidden`;
      await invalidateCounts();
      await logEvent({ actor: admin, action: 'folder_schedule', target: name, ip: clientIp(req), detail: when.toISOString() });
      return NextResponse.json({ ok: true }, noStore);
    }

    // open right away — kept as "opened now" so its files show up as new for everyone
    if (op === 'remove') {
      await q`UPDATE folder_schedules SET opens_at = now(), hidden = false WHERE path = ${path} AND opens_at > now()`;
      await invalidateCounts();
      await logEvent({ actor: admin, action: 'folder_schedule_remove', target: name, ip: clientIp(req) });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[schedules action]', e);
    return fail(errMsg(e), 500);
  }
}