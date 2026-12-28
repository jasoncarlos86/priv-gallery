/* What a "step" is: someone arriving at a place inside the gallery. Kept free of the database so it can be tested. */

export const PLACES: Record<string, string> = {
  foryou: 'For you', new: 'New for you', search: 'Search', smart: 'Smart search', similar: 'Lookalikes',
  collection: 'Their own collection', reel: 'Daily reel', myboards: 'Their own boards', myboard: 'One of their own boards',
  community: 'Community', communityboard: 'A community board', profile: 'Account page'
};

export type StepIn = { visit: string; place: string; note: string | null; found: number | null; src: string | null };

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Accept only what the gallery itself sends; anything else is dropped. */
export function readStep(raw: unknown): StepIn | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const visit = typeof o.visit === 'string' && /^[a-z0-9]{8,32}$/.test(o.visit) ? o.visit : '';
  const place = typeof o.place === 'string' ? clean(o.place, 220) : '';
  if (!visit) return null;
  if (!(Object.hasOwn(PLACES, place) || /^tag:\d{1,18}$/.test(place) || /^board:\//.test(place))) return null;
  const searching = place === 'search' || place === 'smart';
  const note = searching && typeof o.note === 'string' ? clean(o.note, 80).toLowerCase() || null : null;
  const n = Number(o.found);
  const found = searching && o.found !== null && Number.isInteger(n) && n >= 0 ? Math.min(n, 1_000_000) : null;
  const src = typeof o.src === 'string' && /^(direct|app|[a-z0-9.-]{3,100})$/.test(o.src) ? o.src : null;
  return { visit, place, note, found, src };
}

/** Only the site's name is ever kept, never the page someone was reading. */
export function sourceOf(referrer: string, here: string, app: boolean): string {
  try {
    const u = new URL(referrer);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (/^https?:$/.test(u.protocol) && u.host !== here && /^[a-z0-9.-]{3,100}$/.test(host)) return host;
  } catch { /* typed address, bookmark or app */ }
  return app ? 'app' : 'direct';
}

/** The gallery's own view key, as a place name. Personal collections keep no name. */
export function placeOf(folder: string): string {
  if (folder === 'new' || folder === 'foryou') return folder;
  if (folder.startsWith('q:')) return 'search';
  if (folder.startsWith('smart:')) return 'smart';
  if (folder.startsWith('tag:')) return folder;
  if (folder.startsWith('sim:')) return 'similar';
  if (folder.startsWith('fav:')) return 'collection';
  return `board:${folder || '/'}`;
}
