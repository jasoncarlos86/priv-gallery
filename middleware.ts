import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, readSession } from './lib/auth';

export async function middleware(req: NextRequest) {
  const session = await readSession(req.cookies.get(COOKIE)?.value);
  if (session) return NextResponse.next();

  if (req.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.searchParams.set('next', req.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/gallery/:path*', '/api/images/:path*']
};