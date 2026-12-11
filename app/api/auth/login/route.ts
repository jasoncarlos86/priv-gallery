import { NextResponse } from 'next/server';
import { scryptSync, timingSafeEqual, randomBytes } from 'node:crypto';
import { createSession, COOKIE, cookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

function verify(username: string, password: string) {
  const entries = (process.env.USERS || '').split(';').filter(Boolean);
  const row = entries.find(e => e.split(':')[0] === username);

  // always do the work, so a bad username costs the same as a bad password
  const [, salt, hash] = row ? row.split(':') : ['', randomBytes(16).toString('hex'), ''];
  const got = scryptSync(password, salt, 64);
  if (!row || !hash) return false;

  const want = Buffer.from(hash, 'hex');
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function POST(req: Request) {
  const { username, password } = await req.json().catch(() => ({}));
  if (typeof username !== 'string' || typeof password !== 'string') {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }

  await new Promise(r => setTimeout(r, 400)); // blunt the brute-force rate

  if (!verify(username, password)) {
    return NextResponse.json({ error: 'Wrong username or password' }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await createSession(username), cookieOptions);
  return res;
}