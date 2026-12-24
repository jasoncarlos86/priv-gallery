/**
 * Did this write come from our own pages? Cookies alone don't prove that: a page on a sister subdomain
 * counts as "same site" and its requests carry them. Browsers always say where a request came from.
 */
export function ownRequest(h: Pick<Headers, 'get'>, host: string | null): boolean {
  const site = h.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';
  const origin = h.get('origin'); // older browsers
  if (!origin) return true;       // not a browser; it still needs a valid session
  try { return new URL(origin).host === host; } catch { return false; }
}

/** API paths that answer without a session. Everything else under /api needs one before it even runs. */
export function publicApi(path: string): boolean {
  return path.startsWith('/api/auth/') || path.startsWith('/api/cron/') || path.startsWith('/api/share/') ||
    path === '/api/inbox/auth' || path === '/api/inbox/done';
}

/** Called by scripts on other sites with their own secret key, so the origin check doesn't apply. */
export const keyedApi = (path: string) => path === '/api/inbox/auth' || path === '/api/inbox/done';
