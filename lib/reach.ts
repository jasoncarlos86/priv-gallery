import { q, ensureSchema } from './db';
import { gallery, ikClient, mediaOf, urlsFor, type IKFile } from './imagekit';
import { isR2 } from './r2';
import { pool } from './walk';

/*
 * Pictures that can't be shown just now: their storage account used up its free amount, or is down, or lost the file.
 * A browser that can't load one says so, the server looks for itself, and only then is it left out of the feed.
 * They are looked at again every few minutes and come back by themselves.
 */

let ready = false;
async function ensureReach() {
  if (ready) return;
  await ensureSchema();
  await q`CREATE TABLE IF NOT EXISTS unreachable (key TEXT PRIMARY KEY, account TEXT NOT NULL, since TIMESTAMPTZ NOT NULL DEFAULT now(), checked TIMESTAMPTZ NOT NULL DEFAULT now())`;
  ready = true;
}

/** The storage account a file is in: main, c3 (a friend's), p2 (the pool), r2. */
export function accountOf(id: string): string {
  const place = gallery()?.g.places.get(id);
  if (place && isR2(place.real)) return 'r2';
  return /^([cp]\d+)_/.exec(id)?.[1] ?? 'main';
}
const ACCOUNT = 'account:';

export type Down = { files: Set<string>; accounts: Set<string> };
let kept: { at: number; down: Down } | null = null;
export async function whatIsDown(maxAge = 15_000): Promise<Down> {
  if (kept && Date.now() - kept.at < maxAge) return kept.down;
  const down: Down = { files: new Set(), accounts: new Set() };
  if (!process.env.DATABASE_URL) return down;
  await ensureReach();
  for (const r of await q<{ key: string }>`SELECT key FROM unreachable`) {
    if (r.key.startsWith(ACCOUNT)) down.accounts.add(r.key.slice(ACCOUNT.length)); else down.files.add(r.key);
  }
  kept = { at: Date.now(), down };
  return down;
}
export const isDown = (d: Down, id: string) => d.files.has(id) || (d.accounts.size > 0 && d.accounts.has(accountOf(id)));

/** Does the storage hand it out? 0 = no answer at all. */
async function ask(file: IKFile): Promise<number> {
  const media = mediaOf(file), u = urlsFor(ikClient()!, file.filePath, media), url = media === 'image' ? u.thumb : u.view;
  if (!url) return 503; // R2 is resting: it gives no links
  try {
    const r = await fetch(url, { headers: media === 'image' ? {} : { Range: 'bytes=0-0' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    void r.body?.cancel().catch(() => {});
    return r.status;
  } catch { return 0; }
}
const fine = (s: number) => s >= 200 && s < 400;
/** One file being gone says nothing about its account. */
const aboutAccount = (s: number) => !fine(s) && s !== 404 && s !== 400;

/** These could not be shown in someone's browser. Only what we can't get either is remembered. Gives the ones that are really down. */
export async function reportBroken(files: IKFile[]): Promise<string[]> {
  if (!process.env.DATABASE_URL || !files.length) return [];
  await ensureReach();
  const known = await whatIsDown(0), bad: { id: string; status: number }[] = [], good = new Set<string>();
  await pool(files.filter(f => !isDown(known, f.fileId)), 6, async f => {
    const s = await ask(f);
    if (fine(s)) good.add(accountOf(f.fileId)); else bad.push({ id: f.fileId, status: s });
  });
  if (bad.length) {
    const ids = bad.map(b => b.id), accounts = ids.map(accountOf);
    await q`INSERT INTO unreachable (key, account) SELECT * FROM unnest(${ids}::text[], ${accounts}::text[]) ON CONFLICT (key) DO UPDATE SET checked = now()`;
    // several from one account and not a single good one: it is the account
    for (const a of new Set(accounts)) if (!good.has(a) && bad.filter(b => accountOf(b.id) === a && aboutAccount(b.status)).length >= 3) {
      await q`INSERT INTO unreachable (key, account) VALUES (${ACCOUNT + a}, ${a}) ON CONFLICT (key) DO NOTHING`;
      console.warn('[reach] storage account does not answer:', a);
    }
    kept = null;
  }
  return files.filter(f => ids(bad).has(f.fileId) || isDown(known, f.fileId)).map(f => f.fileId);
}
const ids = (l: { id: string }[]) => new Set(l.map(x => x.id));

/** Look again at a few that were down. Called after answers, so nobody waits for it. */
export async function lookAgain(library: () => Promise<IKFile[]>): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const down = await whatIsDown();
  if (!down.files.size && !down.accounts.size) return;
  // taking the rows by moving their time keeps other servers from asking the same
  const accounts = await q<{ key: string; account: string }>`UPDATE unreachable SET checked = now() WHERE key LIKE ${ACCOUNT + '%'} AND checked < now() - interval '3 minutes' RETURNING key, account`;
  const files = await q<{ key: string; account: string }>`
    UPDATE unreachable SET checked = now() WHERE key IN (
      SELECT key FROM unreachable u WHERE key NOT LIKE ${ACCOUNT + '%'} AND checked < now() - interval '10 minutes'
         AND NOT EXISTS (SELECT 1 FROM unreachable a WHERE a.key = ${ACCOUNT} || u.account) ORDER BY checked LIMIT 12) RETURNING key, account`;
  if (!accounts.length && !files.length) return;
  const byId = new Map((await library()).map(f => [f.fileId, f]));
  for (const a of accounts) {
    const some = await q<{ key: string }>`SELECT key FROM unreachable WHERE account = ${a.account} AND key <> ${a.key} ORDER BY since DESC LIMIT 20`;
    const tries = some.flatMap(r => byId.get(r.key) ?? []).slice(0, 3), sample = tries.length ? tries : [...byId.values()].filter(f => accountOf(f.fileId) === a.account).slice(0, 3);
    let open = !sample.length;
    for (const f of sample) if (fine(await ask(f))) { open = true; break; }
    // all of its files are free again; one that is still broken is reported anew
    if (open) await q`DELETE FROM unreachable WHERE account = ${a.account}`;
  }
  await pool(files, 4, async r => {
    const f = byId.get(r.key);
    if (!f || fine(await ask(f))) await q`DELETE FROM unreachable WHERE key = ${r.key}`;
  });
  kept = null;
}
