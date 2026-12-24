import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, readSession, createSession, cookieOptions, issuedAt, REFRESH_AFTER } from './lib/auth';

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith('/api/');
  const token = req.cookies.get(COOKIE)?.value;
  const session = await readSession(token);

  if (!session) {
    if (isApi) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', path + req.nextUrl.search);
    return NextResponse.redirect(url);
  }

  const adminArea = path.startsWith('/admin') || path.startsWith('/api/admin');
  if (adminArea && session.r !== 'admin') {
    if (isApi) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const url = req.nextUrl.clone();
    url.pathname = '/gallery';
    url.search = '';
    return NextResponse.redirect(url);
  }

  // keep active people signed in: about once a day, hand out a fresh 30-day cookie
  const res = NextResponse.next();
  const iat = issuedAt(token);
  if (iat && Date.now() / 1000 - iat > REFRESH_AFTER) {
    res.cookies.set(COOKIE, await createSession(session), cookieOptions);
  }
  return res;
}

export const config = {
  matcher: ['/gallery/:path*', '/admin/:path*', '/api/images/:path*', '/api/admin/:path*', '/api/me', '/api/boards/:path*']
};