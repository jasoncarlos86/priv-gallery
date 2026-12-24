import { takeRateLimit, takeLocalLimit, limited } from '@/lib/rate-limit';
import { NextResponse } from 'next/server';
import { startSession, COOKIE, cookieOptions, type Session } from '@/lib/auth';
import { checkPassword } from '@/lib/hash';
import { q, ensureSchema } from '@/lib/db';
import { findEnvAdmin, adminKey, settle, type UserRow } from '@/lib/users';
import { clientIp } from '@/lib/ip';
import { logEvent } from '@/lib/log';
import { signupSettings } from '@/lib/settings';

export const runtime = 'nodejs';

const MAX_PER_USER_DEVICE = 5;  // wrong tries for one username from one IP
const MAX_PER_IP = 20;          // wrong tries from one IP across all usernames
const LOCK_MINUTES = 15;

const noStore = { 'Cache-Control': 'private, no-store' };
const bad = () => NextResponse.json({ error: 'Wrong username or password' }, { status: 401, headers: noStore });

async function withSession(s: Session) {
  const res = NextResponse.json({ ok: true }, { headers: noStore });
  res.cookies.set(COOKIE, await startSession(s), cookieOptions);
  return res;
}

/** Locked per username+IP (so an attacker can't lock *you* out) and per IP overall. */
async function lockState(user: string, ip: string): Promise<{ locked: boolean; minutes: number }> {
  if (!process.env.DATABASE_URL) return { locked: false, minutes: 0 };
  try {
    await ensureSchema();
    const pair = await q<{ n: number; last: string | Date | null }>`
      SELECT count(*)::int AS n, max(at) AS last
        FROM login_attempts
       WHERE username = ${user} AND ip = ${ip} AND ok = false
         AND at > now() - interval '15 minutes'
         AND at > COALESCE(
               (SELECT max(at) FROM login_attempts WHERE username = ${user} AND ip = ${ip} AND ok = true),
               'epoch'::timestamptz)`;
    const wide = await q<{ n: number; last: string | Date | null }>`
      SELECT count(*)::int AS n, max(at) AS last
        FROM login_attempts
       WHERE ip = ${ip} AND ok = false AND at > now() - interval '15 minutes'`;

    const hit =
      (pair[0]?.n ?? 0) >= MAX_PER_USER_DEVICE ? pair[0]
      : (wide[0]?.n ?? 0) >= MAX_PER_IP ? wide[0]
      : null;
    if (!hit || !hit.last) return { locked: false, minutes: 0 };

    const until = new Date(hit.last).getTime() + LOCK_MINUTES * 60_000;
    return { locked: true, minutes: Math.max(1, Math.ceil((until - Date.now()) / 60_000)) };
  } catch (e) {
    console.warn('[lockState]', e);
    return { locked: false, minutes: 0 }; // a DB blip must not lock the admin out
  }
}

async function record(user: string, ip: string, ok: boolean) {
  if (!process.env.DATABASE_URL) return;
  try {
    await q`INSERT INTO login_attempts (username, ip, ok) VALUES (${user}, ${ip}, ${ok})`;
  } catch (e) {
    console.warn('[record attempt]', e);
  }
}

export async function POST(req: Request) {
  let username = '';
  let password = '';
  try {
    const b = await req.json();
    username = typeof b?.username === 'string' ? b.username.trim() : '';
    password = typeof b?.password === 'string' ? b.password : '';
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400, headers: noStore });
  }
  if (username.length > 256 || password.length > 1024) {
    return bad();
  }
  if (!username || !password) {
    return NextResponse.json({ error: 'Enter username and password' }, { status: 400, headers: noStore });
  }

  const key = username.toLowerCase();
  const ip = clientIp(req);

  // Atomic burst limit supplements the existing failed-password policy.
  try {
    const quota = await takeRateLimit('login', ip, 60, 15 * 60);
    if (!quota.allowed) return limited(quota.retryAfter);
    // counted before the password is checked, so guesses sent at the same moment can't slip past
    const pair = await takeRateLimit('login-pair', `${key}|${ip}`, 12, LOCK_MINUTES * 60);
    if (!pair.allowed) return limited(pair.retryAfter);
  } catch (e) {
    console.warn('[login quota unavailable]', e);
    if (!findEnvAdmin(username)) return NextResponse.json({ error: 'Sign-in temporarily unavailable' }, { status: 503, headers: noStore });
    // the admin can still get in while the database is down, but guesses stay limited
    const local = takeLocalLimit(`login|${ip}`, 8, LOCK_MINUTES * 60);
    if (!local.allowed) return limited(local.retryAfter);
  }
  // check the lock before doing any expensive hashing
  const lock = await lockState(key, ip);
  if (lock.locked) {
    return NextResponse.json(
      { error: `Too many wrong attempts. Try again in ${lock.minutes} minute${lock.minutes === 1 ? '' : 's'}.` },
      { status: 429, headers: noStore }
    );
  }

  const fail = async () => {
    await record(key, ip, false);
    await logEvent({ actor: key, action: 'login_failed', ip });
    return bad();
  };

  try {
    // 1. the admin, from env
    const admin = findEnvAdmin(username);
    if (admin) {
      if (!(await checkPassword(password, admin.salt, admin.hash))) return fail();
      await record(key, ip, true);
      await logEvent({ actor: admin.username, action: 'login', ip, detail: 'admin' });
      return withSession({ u: admin.username, r: 'admin', k: adminKey(admin.username) ?? undefined });
    }

    // 2. regular users, from the database
    if (!process.env.DATABASE_URL) { await checkPassword(password, '', ''); return bad(); }
    await ensureSchema();
    const rows = await q<UserRow>`SELECT * FROM gallery_users WHERE username = ${key}`;
    const row = rows[0];
    if (!row) { await checkPassword(password, '', ''); return fail(); }
    if (!(await checkPassword(password, row.salt, row.hash))) return fail();

    const live = await settle(row);
    if (!live) return fail(); // expired and deleted
    if (live.status === 'pending') {
      // signed up, not approved yet: in only if there are guest folders to see
      const sg = await signupSettings();
      if (!sg.enabled || !sg.guestFolders.length) {
        return NextResponse.json({ error: 'Your account is waiting for the admin’s approval' }, { status: 403, headers: noStore });
      }
    } else if (live.status !== 'active') {
      await logEvent({ actor: key, action: 'login_failed', ip, detail: 'suspended' });
      return NextResponse.json({ error: 'This account is suspended' }, { status: 403, headers: noStore });
    }

    await record(key, ip, true);
    await q`UPDATE gallery_users SET last_login = now() WHERE id = ${live.id}`;
    await logEvent({ actor: live.username, action: 'login', ip });
    return withSession({ u: live.username, r: 'user', id: live.id, v: live.session_version });
  } catch (e) {
    console.error('[login]', e);
    return NextResponse.json({ error: 'Server error, try again' }, { status: 500, headers: noStore });
  }
}