import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { takeRateLimit } from '@/lib/rate-limit';
import { getViewer } from '@/lib/users';
import { codeMatches, MAX_FAILS, FAIL_WINDOW_MIN } from '@/lib/locks';
import { ensureFileLockTables } from '@/lib/filelocks';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** { groupId, code } — the right code opens every file with that code, for good. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (v.role === 'admin') return NextResponse.json({ ok: true }, noStore);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureFileLockTables();

    const body = (await req.json().catch(() => null)) as { groupId?: unknown; code?: unknown } | null;
    const groupId = String(body?.groupId ?? '');
    const code = String(body?.code ?? '').trim().slice(0, 64);
    if (!/^\d+$/.test(groupId) || !code) return fail('Enter the code');

    const [g] = await q<{ salt: string | null; hash: string | null; name: string }>`
      SELECT salt, hash, name FROM lock_groups WHERE id = ${groupId}::bigint AND NOT hides`;
    if (!g) return NextResponse.json({ ok: true }, noStore); // not locked any more
    if (!g.salt || !g.hash) return fail('These files have no code yet — ask the admin', 403);

    const key = `files:${groupId}`;
    const [recent] = await q<{ n: number }>`
      SELECT count(*)::int AS n FROM lock_attempts
       WHERE username = ${v.username} AND path = ${key} AND NOT ok
         AND at > now() - make_interval(mins => ${FAIL_WINDOW_MIN}::int)`;
    if ((recent?.n ?? 0) >= MAX_FAILS) return fail(`Too many wrong codes — try again in ${FAIL_WINDOW_MIN} minutes`, 429);

    // one atomic counter: guesses sent at the same moment all count
    const quota = await takeRateLimit('file-code', `${v.username}|${groupId}`, MAX_FAILS, FAIL_WINDOW_MIN * 60);
    if (!quota.allowed) return fail(`Too many tries — try again in ${Math.ceil(quota.retryAfter / 60)} minutes`, 429);

    const ok = codeMatches(code, g.salt, g.hash);
    await q`INSERT INTO lock_attempts (username, path, ok) VALUES (${v.username}, ${key}, ${ok})`;
    if (!ok) {
      await logEvent({ actor: v.username, action: 'file_unlock_failed', target: g.name, ip: clientIp(req) });
      const left = MAX_FAILS - (recent?.n ?? 0) - 1;
      return fail(left > 0 ? `Wrong code — ${left} ${left === 1 ? 'try' : 'tries'} left` : `Wrong code — wait ${FAIL_WINDOW_MIN} minutes`);
    }

    await q`
      INSERT INTO lock_group_users (group_id, username, via) VALUES (${groupId}::bigint, ${v.username}, 'code')
      ON CONFLICT (group_id, username) DO NOTHING`;
    await logEvent({ actor: v.username, action: 'file_unlock_code', target: g.name, ip: clientIp(req) });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[file unlock]', e);
    return fail('Could not check the code', 500);
  }
}