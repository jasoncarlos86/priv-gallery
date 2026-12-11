import { NextResponse } from 'next/server';
// import { COOKIE } from '@/lib/auth';
import { COOKIE } from '../../../../lib/auth';

export const runtime = 'edge';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}