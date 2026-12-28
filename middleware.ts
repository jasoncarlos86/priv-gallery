import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, readSession, createSession, cookieOptions, issuedAt, REFRESH_AFTER } from './lib/auth';
import { pageCsp } from './lib/csp';
import { r2Source } from './lib/r2-host';
import { ownRequest, publicApi, keyedApi } from './lib/request-origin';

const noStore = { 'Cache-Control': 'private, no-store' };
const isWrite = (m: string) => m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS';

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith('/api/');

  // writes must come from this site's own pages
  if (isApi && isWrite(req.method) && !keyedApi(path) && !ownRequest(req.headers, req.headers.get('host'))) {
    return NextResponse.json({ error: 'This request did not come from the gallery' }, { status: 403, headers: noStore });
  }

  const guarded = isApi ? !publicApi(path) : path.startsWith('/gallery') || path.startsWith('/admin');
  const token = req.cookies.get(COOKIE)?.value;
  const session = guarded ? await readSession(token) : null;

  if (guarded && !session) {
    if (isApi) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', path + req.nextUrl.search);
    return NextResponse.redirect(url);
  }

  if (session && session.r !== 'admin' && (path.startsWith('/admin') || path.startsWith('/api/admin'))) {
    if (isApi) return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: noStore });
    const url = req.nextUrl.clone();
    url.pathname = '/gallery';
    url.search = '';
    return NextResponse.redirect(url);
  }

  let res: NextResponse;
  if (isApi) {
    res = NextResponse.next();
  } else {
    const nonce = btoa(crypto.randomUUID());
    const csp = pageCsp(nonce, {
      admin: path.startsWith('/admin'),
      dev: process.env.NODE_ENV !== 'production',
      https: req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
      imagekit: process.env.IMAGEKIT_URL_ENDPOINT,
      r2: r2Source({ R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID, R2_ENDPOINT: process.env.R2_ENDPOINT, R2_BUCKET: process.env.R2_BUCKET })
    });
    // Next.js reads the nonce from the request's policy and puts it on its own scripts
    const headers = new Headers(req.headers);
    headers.set('x-nonce', nonce);
    headers.set('Content-Security-Policy', csp);
    res = NextResponse.next({ request: { headers } });
    res.headers.set('Content-Security-Policy', csp);
    res.headers.set('Cache-Control', 'private, no-store'); // nothing private stays behind after signing out
  }

  // keep active people signed in: about once a day, hand out a fresh 30-day cookie
  if (session) {
    const iat = issuedAt(token);
    if (iat && Date.now() / 1000 - iat > REFRESH_AFTER) res.cookies.set(COOKIE, await createSession(session), cookieOptions);
  }
  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|fonts/|sw\\.js|favicon\\.ico|icon|apple-icon|pwa-icon/|manifest\\.webmanifest).*)']
};
