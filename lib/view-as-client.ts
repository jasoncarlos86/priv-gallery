'use client';

/* While an admin looks through someone's eyes, this tab's reading requests say so. The server decides what that person
 * would get, by the same rules as for them, so the preview can't differ from the real thing. Saving is never affected. */

let as: string | null = null, wrapped = false;
export function setViewAs(who: string | null): void {
  as = who;
  if (wrapped || typeof window === 'undefined') return;
  wrapped = true;
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : '';
    if (as === null || !url.startsWith('/api/') || url.startsWith('/api/admin/') || (init?.method ?? 'GET') !== 'GET') return real(input, init);
    const headers = new Headers(init?.headers);
    headers.set('x-view-as', as === '*' ? '*' : encodeURIComponent(as));
    return real(input, { ...init, headers });
  };
}
