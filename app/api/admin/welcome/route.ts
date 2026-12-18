import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureAccountTables } from '@/lib/account';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

type Row = {
  username: string;
  status: string;
  welcome_seen_at: string | Date | null;
  password_set_at: string | Date | null;
  sq_set_at: string | Date | null;
  sq_nag_closed_at: string | Date | null;
};

/** Who has seen the welcome, set their own password, and set security questions. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureAccountTables();

    const rows = await q<Row>`
      SELECT username, status, welcome_seen_at, password_set_at, sq_set_at, sq_nag_closed_at
        FROM gallery_users ORDER BY username`;
    return NextResponse.json({
      users: rows.map(r => ({
        username: r.username,
        active: r.status === 'active',
        welcomeSeenAt: iso(r.welcome_seen_at),
        passwordSetAt: iso(r.password_set_at),
        sqSetAt: iso(r.sq_set_at),
        nagClosedAt: iso(r.sq_nag_closed_at)
      }))
    }, noStore);
  } catch (e) {
    console.error('[welcome admin get]', e);
    return fail('Could not load', 500);
  }
}

/**
 * { op: 'welcome', usernames?: string[] }  — show the welcome again (everyone when no names)
 * { op: 'nag' }                            — bring back the reminder strip for everyone without questions
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureAccountTables();

    const body = (await req.json().catch(() => null)) as { op?: unknown; usernames?: unknown } | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);

    if (op === 'welcome') {
      const names = (Array.isArray(body?.usernames) ? body!.usernames : [])
        .filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80);
      const rows = names.length
        ? await q`UPDATE gallery_users SET welcome_seen_at = NULL WHERE username = ANY(${names}::text[]) RETURNING 1`
        : await q`UPDATE gallery_users SET welcome_seen_at = NULL RETURNING 1`;
      await logEvent({
        actor: v.username, action: 'welcome_reset', ip,
        target: names.length ? names.join(', ').slice(0, 120) : 'everyone',
        detail: `${rows.length} user${rows.length === 1 ? '' : 's'}`
      });
      return NextResponse.json({ ok: true, count: rows.length }, noStore);
    }

    if (op === 'nag') {
      const rows = await q`
        UPDATE gallery_users SET sq_nag_closed_at = NULL
         WHERE sq_set_at IS NULL AND sq_nag_closed_at IS NOT NULL
        RETURNING 1`;
      await logEvent({ actor: v.username, action: 'welcome_nag_reset', ip, detail: `${rows.length} user${rows.length === 1 ? '' : 's'}` });
      return NextResponse.json({ ok: true, count: rows.length }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[welcome admin post]', e);
    return fail('Could not save', 500);
  }
}