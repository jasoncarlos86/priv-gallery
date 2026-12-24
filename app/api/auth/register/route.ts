import { takeRateLimit, limited } from '@/lib/rate-limit';
import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { isEnvAdmin } from '@/lib/users';
import { hashPassword } from '@/lib/hash';
import { createSession, COOKIE, cookieOptions } from '@/lib/auth';
import { ensureAccountTables, passwordProblem } from '@/lib/account';
import { signupSettings, ensureSignupSchema } from '@/lib/settings';
import { clientIp } from '@/lib/ip';
import { logEvent } from '@/lib/log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PER_IP_PER_DAY = 3;
const MAX_PENDING = 50;
const PENDING_DAYS = 14;
const NAME_RE = /^[a-z0-9][a-z0-9_.-]{2,29}$/;

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Create an account that waits for the admin's approval. */
export async function POST(req: Request) {
  try {
    const sg = await signupSettings();
    if (!sg.enabled) return fail('Sign-ups are closed', 403);
    if (!process.env.DATABASE_URL) return fail('Sign-ups need the database', 500);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    // a hidden field people never see — only bots fill it in; act as if it worked
    if (String(body?.website ?? '').trim()) return NextResponse.json({ ok: true, guest: false }, noStore);
    if (body?.adult !== true) return fail('Please confirm you are 18 or older');

    const username = String(body?.username ?? '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const note = String(body?.note ?? '').trim().slice(0, 300);
    const ip = clientIp(req);
    const quota = await takeRateLimit('register', ip, 12, 3600);
    if (!quota.allowed) return limited(quota.retryAfter);

    if (!NAME_RE.test(username)) {
      return fail('Usernames are 3–30 characters: letters, numbers, “.”, “_” or “-”, starting with a letter or number');
    }
    const problem = passwordProblem(password, username);
    if (problem) return fail(problem);

    await ensureAccountTables();
    await ensureSignupSchema();

    // requests nobody approved within two weeks go away on their own
    await q`
      DELETE FROM gallery_users
       WHERE status = 'pending' AND created_at < now() - make_interval(days => ${PENDING_DAYS}::int)`;

    const [recent] = await q<{ n: number }>`
      SELECT count(*)::int AS n FROM signup_ips WHERE ip = ${ip} AND at > now() - interval '1 day'`;
    if ((recent?.n ?? 0) >= PER_IP_PER_DAY) return fail('Too many sign-ups from here today. Try again tomorrow.', 429);

    const [waiting] = await q<{ n: number }>`SELECT count(*)::int AS n FROM gallery_users WHERE status = 'pending'`;
    if ((waiting?.n ?? 0) >= MAX_PENDING) return fail('Sign-ups are full right now. Please try again later.', 503);

    if (isEnvAdmin(username)) return fail('That username is taken', 409);
    const taken = await q`SELECT 1 FROM gallery_usernames WHERE username = ${username}`;
    if (taken.length) return fail('That username is taken', 409);

    const { salt, hash } = await hashPassword(password);
    const [row] = await q<{ id: number; session_version: number }>`
      WITH reserved AS (
        INSERT INTO gallery_usernames(username) VALUES (${username}) ON CONFLICT DO NOTHING RETURNING username
      )
      INSERT INTO gallery_users (username, salt, hash, status, expire_action, session_version, restricted, signup_note, password_set_at)
      SELECT username, ${salt}, ${hash}, 'pending', 'suspend', 1, true, ${note || null}, now() FROM reserved
      RETURNING id, session_version`;
    if (!row) return fail('That username is taken', 409);
    await q`INSERT INTO signup_ips (ip) VALUES (${ip})`;
    await logEvent({ actor: username, action: 'signup', ip, detail: note ? note.slice(0, 80) : undefined });

    // with guest folders to see, they go straight in; otherwise they wait for approval
    if (sg.guestFolders.length) {
      const res = NextResponse.json({ ok: true, guest: true }, noStore);
      res.cookies.set(COOKIE, await createSession({ u: username, r: 'user', id: row.id, v: row.session_version }), cookieOptions);
      return res;
    }
    return NextResponse.json({ ok: true, guest: false }, noStore);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return fail('That username is taken', 409);
    console.error('[register]', e);
    return fail('Something went wrong, try again', 500);
  }
}