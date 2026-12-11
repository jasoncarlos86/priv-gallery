import { NextResponse } from 'next/server';
// import { createSession, COOKIE, cookieOptions } from '@/lib/auth';
import { createSession, COOKIE, cookieOptions } from '../../../../lib/auth';

export const runtime = 'edge';

const ITERATIONS = 310000;

const toBytes = (hex: string) =>
  new Uint8Array((hex.match(/.{1,2}/g) || []).map(b => parseInt(b, 16)));

async function derive(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;   // constant time, no early exit
}

async function verify(username: string, password: string) {
  const rows = (process.env.USERS || '').split(';').filter(Boolean);
  const row = rows.find(r => r.split(':')[0] === username);

  // unknown user still pays the full cost, so timing reveals nothing
  const [, saltHex, hashHex] = row
    ? row.split(':')
    : ['', '00'.repeat(16), '00'.repeat(32)];

  const got = await derive(password, toBytes(saltHex));
  if (!row) return false;
  return sameBytes(got, toBytes(hashHex));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({} as any));
  const { username, password } = body;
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