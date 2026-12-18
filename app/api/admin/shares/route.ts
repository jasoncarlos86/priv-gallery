import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureShareTable, stateFor, TOKEN_RE, type ShareRow } from '@/lib/shares';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The latest shared links and what happened to them. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return NextResponse.json({ shares: [] }, noStore);
    await ensureShareTable();
    if (Math.random() < 0.05) await q`DELETE FROM shares WHERE created_at < now() - interval '90 days'`;

    const rows = await q<ShareRow>`SELECT * FROM shares ORDER BY created_at DESC LIMIT 150`;
    return NextResponse.json({
      shares: rows.map(r => {
        const s = stateFor(r, null);
        return {
          token: r.token,
          name: r.name,
          media: r.media,
          mode: r.mode,
          by: r.created_by,
          at: new Date(r.created_at).toISOString(),
          views: r.views,
          openedAt: r.opened_at ? new Date(r.opened_at).toISOString() : null,
          status: s === 'used' || s === 'mine' ? 'opened' : s
        };
      })
    }, noStore);
  } catch (e) {
    console.error('[shares list]', e);
    return fail('Could not load', 500);
  }
}

/** { op: 'revoke', token } — switch a link off before its time is up. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    await ensureShareTable();
    const body = (await req.json().catch(() => null)) as { op?: unknown; token?: unknown } | null;
    const token = String(body?.token ?? '');
    if (body?.op !== 'revoke' || !TOKEN_RE.test(token)) return fail('Bad request');
    const [r] = await q<{ name: string | null }>`
      UPDATE shares SET revoked_at = now() WHERE token = ${token} AND revoked_at IS NULL RETURNING name`;
    if (r) await logEvent({ actor: v.username, action: 'share_revoke', target: r.name, ip: clientIp(req) });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[shares revoke]', e);
    return fail('Could not save', 500);
  }
}