import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { logEvent, pruneLogs } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Row = {
  id: number | string;
  at: string | Date;
  actor: string | null;
  action: string;
  target: string | null;
  ip: string | null;
  detail: string | null;
};
type LockRow = { username: string; ip: string; n: number; last: string | Date };

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    await ensureSchema();
    await pruneLogs();

    const rows = await q<Row>`SELECT * FROM activity_log ORDER BY at DESC LIMIT 300`;
    const locks = await q<LockRow>`
      SELECT username, ip, count(*)::int AS n, max(at) AS last
        FROM login_attempts
       WHERE ok = false AND at > now() - interval '15 minutes'
       GROUP BY username, ip
      HAVING count(*) >= 5
       ORDER BY last DESC`;

    return NextResponse.json({
      events: rows.map(r => ({
        id: Number(r.id),
        at: new Date(r.at).toISOString(),
        actor: r.actor,
        action: r.action,
        target: r.target,
        ip: r.ip,
        detail: r.detail
      })),
      locks: locks.map(l => ({
        username: l.username,
        ip: l.ip,
        n: l.n,
        until: new Date(new Date(l.last).getTime() + 15 * 60_000).toISOString()
      }))
    }, noStore);
  } catch (e) {
    console.error('[activity]', e);
    return fail('Could not load activity — is DATABASE_URL set?', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.op !== 'unlock') return fail('Unknown operation');
    const ip = String(body?.ip ?? '').slice(0, 64);
    const username = String(body?.username ?? '').slice(0, 64);
    if (!ip) return fail('Missing ip');

    await ensureSchema();
    await q`
      DELETE FROM login_attempts
       WHERE ip = ${ip} AND ok = false
         AND at > now() - interval '15 minutes'
         AND (${username}::text = '' OR username = ${username})`;

    await logEvent({ actor: admin, action: 'unlock', target: username || ip, ip: clientIp(req), detail: ip });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[unlock]', e);
    return fail('Could not unlock', 500);
  }
}