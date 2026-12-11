import { NextResponse } from 'next/server';
// import { createSession, COOKIE, cookieOptions } from '@/lib/auth';
import { createSession, COOKIE, cookieOptions } from '../../../../lib/auth';
import { derive, hexToBytes, sameBytes } from '../../../../lib/hash';

export const runtime = 'edge';

async function verify(username: string, password: string): Promise<boolean> {
  const rows = (process.env.USERS || '').split(';').map(r => r.trim()).filter(Boolean);
  const row = rows.find(r => r.split(':')[0] === username);

  // an unknown user still pays the full cost, so timing gives nothing away
  const parts = row ? row.split(':') : ['', '00'.repeat(16), '00'.repeat(32)];
  const saltHex = parts[1] || '00'.repeat(16);
  const hashHex = parts[2] || '00'.repeat(32);

  const got = await derive(password, hexToBytes(saltHex));
  if (!row) return false;
  return sameBytes(got, hexToBytes(hashHex));
}

export async function POST(req: Request) {
  let username: unknown, password: unknown;
  try {
    const body = await req.json();
    username = body?.username;
    password = body?.password;
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }

  if (typeof username !== 'string' || typeof password !== 'string') {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }

  if (!(await verify(username, password))) {
    return NextResponse.json({ error: 'Wrong username or password' }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await createSession(username), cookieOptions);
  return res;
}