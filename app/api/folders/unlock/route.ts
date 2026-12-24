import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { takeRateLimit } from '@/lib/rate-limit';
import { getViewer, canSee } from '@/lib/users';
import { cleanPath } from '@/lib/imagekit';
import { ensureLockTables, codeMatches, MAX_FAILS, FAIL_WINDOW_MIN } from '@/lib/locks';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
// never 401 here: the gallery treats 401 as "signed out"
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** A user enters a locked folder's code. Right code → it stays open for them. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    if (v.role === 'admin') return NextResponse.json({ ok: true }, noStore);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureLockTables();

    const body = (await req.json().catch(() => null)) as { path?: unknown; code?: unknown } | null;
    const path = cleanPath(String(body?.path ?? ''));
    const code = String(body?.code ?? '').trim().slice(0, 64);
    if (!path || !code) return fail('Enter the code');

    const [lock] = await q<{ salt: string; hash: string }>`SELECT salt, hash FROM folder_locks WHERE path = ${path}`;
    if (!lock) return NextResponse.json({ ok: true }, noStore); // not locked any more
    if (!canSee(v.baseFolders ?? null, path)) return fail('This folder is not shared with you', 403);

    const [recent] = await q<{ n: number }>`
      SELECT count(*)::int AS n FROM lock_attempts
       WHERE username = ${v.username} AND NOT ok
         AND at > now() - make_interval(mins => ${FAIL_WINDOW_MIN}::int)`;
    if ((recent?.n ?? 0) >= MAX_FAILS) {
      return fail(`Too many wrong codes — try again in ${FAIL_WINDOW_MIN} minutes`, 429);
    }

    // one atomic counter: guesses sent at the same moment all count
    const quota = await takeRateLimit('folder-code', `${v.username}|${path}`, MAX_FAILS, FAIL_WINDOW_MIN * 60);
    if (!quota.allowed) return fail(`Too many tries — try again in ${Math.ceil(quota.retryAfter / 60)} minutes`, 429);

    const ok = codeMatches(code, lock.salt, lock.hash);
    await q`INSERT INTO lock_attempts (username, path, ok) VALUES (${v.username}, ${path}, ${ok})`;
    const name = path.split('/').pop() || path;

    if (!ok) {
      await logEvent({ actor: v.username, action: 'folder_unlock_failed', target: name, ip: clientIp(req) });
      const left = MAX_FAILS - (recent?.n ?? 0) - 1;
      return fail(left > 0 ? `Wrong code — ${left} ${left === 1 ? 'try' : 'tries'} left` : `Wrong code — wait ${FAIL_WINDOW_MIN} minutes`);
    }

    await q`
      INSERT INTO folder_grants (path, username, via, granted_by)
      VALUES (${path}, ${v.username}, 'code', ${v.username})
      ON CONFLICT (path, username) DO NOTHING`;
    await invalidateCounts();
    await logEvent({ actor: v.username, action: 'folder_unlock', target: name, ip: clientIp(req) });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[folder unlock]', e);
    return fail('Could not check the code', 500);
  }
}