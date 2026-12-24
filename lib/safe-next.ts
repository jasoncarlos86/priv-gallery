/**
 * Where to go after signing in: only ever a page of this site.
 * Browsers drop tabs and line breaks from addresses, so "/<tab>/evil.com" really means "//evil.com";
 * parsing the address the way the browser does is the only reliable check.
 */
export function safeNext(next: string | null | undefined, origin: string, fallback = '/gallery'): string {
  if (!next || !next.startsWith('/')) return fallback;
  try {
    const u = new URL(next, origin);
    if (u.origin !== new URL(origin).origin || u.pathname.startsWith('//') || u.pathname.startsWith('/api/')) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
