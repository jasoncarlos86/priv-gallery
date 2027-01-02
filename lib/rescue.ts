import { q } from './db';
import { errMsg, gallery, mediaOf, signedUrl, ikClient } from './imagekit';
import { isPoolId } from './pool-config';
import { isR2, r2 } from './r2';
import { loadHold } from './r2-hold';
import { getSetting, setSetting } from './settings';

/*
 * When ImageKit's free month is used up it stops handing out files, also to us. This notices that, waits until it
 * opens again (its month starts on the 1st), and then moves everything to R2 a little at a time, during visits.
 * Videos go first, they belong in R2. When ImageKit says "not now" (429) it waits, longer every time, and then asks with one file.
 */

/** since: ImageKit has refused files from then on. until: when its month starts again. */
export type Closed = { since: number; until: string; status: number } | null;
export const nextMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

/** Ask for a few tiny pictures. Closed only when every one of them is refused; a missing file or a network error proves nothing. */
export async function probe(had: Closed): Promise<Closed> {
  const x = gallery(), ik = ikClient();
  if (!x || !ik) return had;
  await x.g.places.sync(0);
  const some = x.g.places.all().filter(p => !/^c\d+_/.test(p.id) && !isPoolId(p.id) && !isR2(p.real) && mediaOf({ ...p.data, name: p.name }) === 'image');
  let paths = [0, 0.4, 0.8].map(n => some[Math.floor(n * some.length)]).filter(Boolean).map(p => `${p.folder}/${p.name}`);
  if (!paths.length) paths = (await x.g.raw.listFiles({ path: '/', type: 'file', fileType: 'image', limit: 3 } as never).catch(() => []) as { filePath?: string }[]).map(f => f.filePath ?? '').filter(Boolean);
  const answers = await Promise.all([...new Set(paths)].map(path =>
    // a new size every time, so an old copy near this server can't answer for ImageKit
    fetch(signedUrl(ik, path, [{ width: String(40 + Math.floor(Math.random() * 60)), quality: '30' }]), { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      .then(async r => { await r.body?.cancel(); return r.status; }, () => 0)));
  const said = answers.filter(s => s && s !== 404);
  if (!said.length) return had;
  if (said.some(s => s < 400)) return null;
  return { since: had?.since ?? Date.now(), until: nextMonth(), status: said[0] };
}

/* ---------------- moving by itself ---------------- */

export type Rescue = { state: 'idle' | 'on' | 'off'; left: number | null; moved: number; at: number; note: string; skip: string[]; day: string; wait?: number; tries?: number };
const NONE: Rescue = { state: 'idle', left: null, moved: 0, at: 0, note: '', skip: [], day: '' };
export const rescue = () => getSetting<Rescue>('rescue', NONE, true);
export async function setRescue(on: boolean): Promise<void> { await setSetting('rescue', { ...(await rescue()), state: on ? 'on' : 'off', at: 0, note: '', wait: 0, tries: 0, skip: [] }); }
/** ImageKit is over its free amount: start, unless an admin said no. */
export async function wantRescue(): Promise<void> {
  const r = await rescue();
  if (r.state === 'idle') await setSetting('rescue', { ...r, state: 'on' });
}

/** Only one server at a time. */
async function lease(ms: number): Promise<boolean> {
  const now = Date.now();
  await getSetting('rescue_lease', { until: 0 }); // makes the table on a new database
  const got = await q`
    INSERT INTO app_settings (key, value) VALUES ('rescue_lease', ${JSON.stringify({ until: now + ms })}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
     WHERE (app_settings.value->>'until')::bigint < ${now}::bigint RETURNING 1`;
  return got.length > 0;
}

/** 2, 10, 30 minutes, then an hour at a time. */
export const pauseFor = (tries: number): number => [2, 10, 30][tries - 1] * 60_000 || 3600_000;

let next = 0;
/** After a visit: carry on for about half a minute. */
export async function rescueStep(ms = 30_000): Promise<void> {
  if (!process.env.DATABASE_URL || !r2() || Date.now() < next) return;
  next = Date.now() + 15_000;
  const r = await rescue();
  // nothing was left last time: look again once an hour
  if (r.state !== 'on' || Date.now() < (r.wait ?? 0) || (r.left === 0 && Date.now() - r.at < 3600_000)) return;
  if ((await loadHold(0)).writes || !(await lease(75_000))) return;
  try {
    const { moveToR2, clearSources } = await import('./r2-store');
    const today = new Date().toISOString().slice(0, 10), skip = r.day === today ? r.skip : [];
    const d = await moveToR2('all', ms, { first: 'videos', skip: new Set(skip), gently: !!r.tries });
    if (!d.moved) await clearSources(10_000).catch(e => console.warn('[r2 originals]', errMsg(e)));
    const now = await rescue(), tries = d.busy && !d.moved ? (r.tries ?? 0) + 1 : d.busy ? 1 : 0;
    await setSetting('rescue', {
      ...now, left: d.left, moved: now.moved + d.moved, at: Date.now(), note: d.stop, day: today, tries, wait: d.busy ? Date.now() + Math.max(pauseFor(tries), Math.min(d.busy.after, 6 * 3600_000)) : 0, skip: [...skip, ...d.failed.map(f => f.id)].slice(-500)
    });
  } finally { await setSetting('rescue_lease', { until: 0 }); next = 0; }
}
