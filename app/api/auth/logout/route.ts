import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, readSession } from '@/lib/auth';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const s = await readSession(req.cookies.get(COOKIE)?.value);
  if (s) await logEvent({ actor: s.u, action: 'logout', ip: clientIp(req) });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}