import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, readSession } from './lib/auth';

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith('/api/');
  const session = await readSession(req.cookies.get(COOKIE)?.value);

  if (!session) {
    if (isApi) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', path);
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

  return NextResponse.next();
}

export const config = {
  matcher: ['/gallery/:path*', '/admin/:path*', '/api/images/:path*', '/api/admin/:path*', '/api/me']
};