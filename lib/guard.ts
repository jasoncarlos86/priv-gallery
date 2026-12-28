import { q, ensureSchema } from './db';
import { accountsFromEnv } from './connected';
import { errMsg } from './imagekit';
import { envValue } from './r2-host';
import { amount, countOps, holdFrom, levelOf, newestSizes, noticeLevel, part, type Account, type Level, type Meter, type Pause } from './guard-rules';
import { poolEnabled, storageNodes } from './pool-config';
import { r2, type R2 } from './r2';
import { loadHold, saveHold } from './r2-hold';
import { r2Used } from './r2-store';
import { takeRateLimit } from './rate-limit';
import { probe, wantRescue, type Closed } from './rescue';
import { getSetting, setSetting } from './settings';

/*
 * Watches how much of every free plan is used: the gallery's ImageKit account, each friend's, and Cloudflare R2.
 * It runs after visits (at most every ten minutes) and every night, keeps one notice per number that gets high,
 * and switches R2 off before it could cost money.
 *
 *   CLOUDFLARE_ANALYTICS_TOKEN  a Cloudflare API token that may only read: Account, Account Analytics, Read.
 *                               Without it R2's storage is still counted and limited, but not its uploads and views.
 */

export const EVERY_MS = 10 * 60_000;
export type Snapshot = { at: number; accounts: Account[]; blind: string; closed: Closed };
const EMPTY: Snapshot = { at: 0, accounts: [], blind: '', closed: null };
export const lastUsage = () => getSetting<Snapshot>('guard', EMPTY, true);

const num = (name: string, or: number) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : or; };
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

/* ---------------- ImageKit ---------------- */

type IK = { bandwidthBytes?: number; mediaLibraryStorageBytes?: number; videoProcessingUnitsCount?: number; message?: string };
async function ask(key: string, from: number, to: number): Promise<IK> {
  const r = await fetch(`https://api.imagekit.io/v1/accounts/usage?startDate=${day(from)}&endDate=${day(to)}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` }, cache: 'no-store', signal: AbortSignal.timeout(8000)
  });
  const d = await r.json().catch(() => null) as IK | null;
  if (!r.ok || !d) throw Object.assign(new Error(d?.message || `ImageKit did not answer (HTTP ${r.status})`), { status: r.status });
  return d;
}
/** Up to and including today. The end date itself isn't counted, so tomorrow is asked for; today if that is refused. */
const usage = (key: string, from: number) => ask(key, from, Date.now() + DAY)
  .catch(e => { if ((e as { status?: number }).status !== 400 || day(from) === day(Date.now())) throw e; return ask(key, from, Date.now()); });

type Who = { slot: number; name: string; key: string; kind: 'own' | 'friend' };
export function imagekitAccounts(): Who[] {
  const own = process.env.IMAGEKIT_PRIVATE_KEY;
  const more = poolEnabled() ? storageNodes().filter(n => n.slot > 1).map(n => ({ slot: n.slot, name: n.name, key: n.privateKey }))
    : accountsFromEnv().filter(e => !e.problem).map(e => ({ slot: e.id, name: e.name, key: e.privateKey }));
  return [...(own ? [{ slot: 1, name: 'ImageKit (this gallery)', key: own, kind: 'own' as const }] : []),
    ...more.map(m => ({ ...m, name: `ImageKit: ${m.name}`, kind: 'friend' as const }))];
}

async function imagekit(w: Who, had?: Account): Promise<Account> {
  const own = w.kind === 'own', tail = own ? '' : `_${w.slot}`, withR2 = own && !!r2(), id = `ik${w.slot}`;
  const limit = (name: string, or: number) => num(name + tail, or);
  const meter = (key: string, label: string, unit: Meter['unit'], max: number, does: string): Meter =>
    ({ id: `${id}.${key}`, label, unit, limit: max, does, used: had?.meters.find(m => m.id === `${id}.${key}`)?.used ?? null });
  const theirs = 'Only shown here. The owner looks after this account';
  const a: Account = {
    id, name: w.name, kind: w.kind, meters: [
      meter('storage', 'Storage', 'bytes', limit('IMAGEKIT_LIMIT_GB', 3) * 1e9, own ? (withR2 ? 'At 95% new files go to R2' : 'When it is full, uploads fail') : theirs),
      meter('bandwidth', 'Bandwidth this month', 'bytes', limit('IMAGEKIT_BANDWIDTH_GB', 20) * 1e9, own ? (withR2 ? 'At 85% new files go to R2, where viewing uses no bandwidth allowance' : 'Starts again on the 1st') : theirs),
      meter('video', 'Video units this month', 'count', limit('IMAGEKIT_VIDEO_UNITS', 500), own ? 'Starts again on the 1st' : theirs)
    ]
  };
  try {
    const now = new Date(), month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const [m, s] = await Promise.all([usage(w.key, month), usage(w.key, Date.now() - DAY)]);
    const set = (i: number, v: unknown) => { if (typeof v === 'number') a.meters[i].used = v; };
    set(0, s.mediaLibraryStorageBytes); set(1, m.bandwidthBytes); set(2, m.videoProcessingUnitsCount);
  } catch (e) { a.error = errMsg(e); }
  return a;
}

/* ---------------- Cloudflare ---------------- */

const token = () => envValue(process.env, 'CLOUDFLARE_ANALYTICS_TOKEN');
async function graph<T>(query: string, variables: Record<string, string>): Promise<T> {
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }), cache: 'no-store', signal: AbortSignal.timeout(10_000)
  });
  const d = await r.json().catch(() => null) as { data?: { viewer?: { accounts?: T[] } }; errors?: { message?: string }[] } | null;
  if (r.status === 401 || r.status === 403) throw new Error('Cloudflare did not accept CLOUDFLARE_ANALYTICS_TOKEN');
  if (!r.ok || d?.errors?.length) throw new Error(`Cloudflare: ${d?.errors?.[0]?.message || `HTTP ${r.status}`}`);
  const a = d?.data?.viewer?.accounts?.[0];
  if (!a) throw new Error('CLOUDFLARE_ANALYTICS_TOKEN can’t see the account in R2_ACCOUNT_ID');
  return a;
}

/** Cloudflare's own count for the whole account. */
async function cloudflare(b: R2) {
  const now = Date.now(), account = b.host.split('.')[0], iso = (ms: number) => new Date(ms).toISOString();
  // Thirty-one days back is never less than the current billing month, whichever day that began on
  const [ops, size] = await Promise.all([
    graph<{ r2OperationsAdaptiveGroups: Parameters<typeof countOps>[0] }>(`query ($a: string!, $s: Time, $e: Time) { viewer { accounts(filter: { accountTag: $a }) {
      r2OperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $s, datetime_leq: $e }) { sum { requests } dimensions { actionType responseStatusCode } } } } }`,
      { a: account, s: iso(now - 31 * DAY + 60_000), e: iso(now) }),
    graph<{ r2StorageAdaptiveGroups: Parameters<typeof newestSizes>[0] }>(`query ($a: string!, $s: Time, $e: Time) { viewer { accounts(filter: { accountTag: $a }) {
      r2StorageAdaptiveGroups(limit: 10000, filter: { datetime_geq: $s, datetime_leq: $e }, orderBy: [datetime_DESC]) { max { payloadSize metadataSize } dimensions { bucketName datetime } } } } }`,
      { a: account, s: iso(now - 2 * DAY), e: iso(now) })
  ]);
  return { ...countOps(ops.r2OperationsAdaptiveGroups), sizes: newestSizes(size.r2StorageAdaptiveGroups) };
}

async function r2Account(b: R2, had?: Account): Promise<{ account: Account; blind: string }> {
  const old = (key: string) => had?.meters.find(m => m.id === `r2.${key}`)?.used ?? null;
  const mine = (await r2Used()).bytes;
  let writes: number | null = null, reads: number | null = null, storage = mine, blind = '';
  if (!token()) blind = 'R2 uploads and views aren’t counted yet: this version of the site was published without CLOUDFLARE_ANALYTICS_TOKEN. Add it in Vercel for Production. If it is there already, redeploy, because Vercel only gives new variables to a new deployment';
  else try {
    const c = await cloudflare(b);
    ({ writes, reads } = c);
    // a bucket with a jurisdiction is called eu_name there
    const isOurs = (n: string) => n === b.bucket || n.endsWith(`_${b.bucket}`);
    let ours = 0, others = 0;
    for (const [n, bytes] of c.sizes) if (isOurs(n)) ours = Math.max(ours, bytes); else others += bytes;
    storage = Math.max(ours, mine) + others;
    await setSetting('r2_extra', { bytes: Math.max(0, storage - mine) });
  } catch (e) { blind = `R2 uploads and views can’t be counted right now. ${errMsg(e)}`; writes = old('writes'); reads = old('reads'); storage = Math.max(mine, old('storage') ?? 0); }
  return {
    blind,
    account: {
      id: 'r2', name: `Cloudflare R2 (${b.bucket})`, kind: 'r2', ...(blind && { error: blind }), meters: [
        { id: 'r2.storage', label: 'Storage', unit: 'bytes', used: storage, limit: b.limit, does: 'At 95% no new files go to R2' },
        { id: 'r2.writes', label: 'Uploads, last 31 days', unit: 'count', used: writes, limit: num('R2_WRITES_LIMIT', 1e6), does: 'At 95% no new files go to R2' },
        { id: 'r2.reads', label: 'Views, last 31 days', unit: 'count', used: reads, limit: num('R2_READS_LIMIT', 1e7), does: 'At 95% files in R2 stop opening until the number drops' }
      ]
    }
  };
}

/* ---------------- notices ---------------- */

export type Notice = { key: string; level: Level; text: string; at: string; seen: boolean };
let ready: Promise<void> | null = null;
function ensureNotices(): Promise<void> {
  ready ??= (async () => {
    await ensureSchema();
    await q`
      CREATE TABLE IF NOT EXISTS usage_notices (
        key   TEXT PRIMARY KEY,
        level INT  NOT NULL,
        text  TEXT NOT NULL,
        seen  BOOLEAN NOT NULL DEFAULT false,
        at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}
export async function notices(): Promise<Notice[]> {
  if (!process.env.DATABASE_URL) return [];
  await ensureNotices();
  return q<Notice>`SELECT key, level, text, at::text AS at, seen FROM usage_notices ORDER BY level DESC, at DESC`;
}
export async function markSeen(): Promise<void> { await ensureNotices(); await q`UPDATE usage_notices SET seen = true WHERE NOT seen`; }

async function notify(accounts: Account[], blind: string, closed: Closed): Promise<void> {
  const had = new Map((await notices()).map(n => [n.key, n])), keep: string[] = [];
  const put = async (key: string, level: Level, text: string) => {
    keep.push(key);
    // a higher level is news again; the same or a lower one isn't
    await q`INSERT INTO usage_notices (key, level, text) VALUES (${key}, ${level}, ${text})
            ON CONFLICT (key) DO UPDATE SET text = EXCLUDED.text, level = EXCLUDED.level,
              seen = usage_notices.seen AND EXCLUDED.level <= usage_notices.level,
              at = CASE WHEN EXCLUDED.level > usage_notices.level THEN now() ELSE usage_notices.at END`;
  };
  for (const a of accounts) for (const m of a.meters) {
    if (m.used === null) { if (had.has(m.id)) keep.push(m.id); continue; }
    const p = part(m), level = noticeLevel(p, had.get(m.id)?.level ?? 0);
    if (level) await put(m.id, level, `${a.name}, ${m.label.toLowerCase()}: ${amount(m.used, m.unit)} of ${amount(m.limit, m.unit)} (${Math.round(p * 100)}%). ${m.does}.`);
  }
  if (closed) await put('ik1.closed', 3, `ImageKit has stopped showing files, because this month’s free amount is used up. It opens again on ${closed.until.slice(0, 10)}. Nothing is lost.`);
  if (blind) await put('r2.blind', 1, `${blind}.`);
  await q`DELETE FROM usage_notices WHERE NOT (key = ANY(${keep}::text[]))`;
}

/* ---------------- the check itself ---------------- */

export async function checkUsage(): Promise<Snapshot> {
  const old = await lastUsage(), b = r2(), before = (id: string) => old.accounts.find(a => a.id === id);
  const [ik, cf] = await Promise.all([Promise.all(imagekitAccounts().map(w => imagekit(w, before(`ik${w.slot}`)))), b ? r2Account(b, before('r2')) : null]);
  const accounts = [...ik.filter(a => a.kind === 'own'), ...(cf ? [cf.account] : []), ...ik.filter(a => a.kind === 'friend')];
  // used up, or refused last time: see whether ImageKit still hands out files
  const mine = accounts.find(a => a.id === 'ik1')?.meters ?? [], full = (key: string) => { const m = mine.find(x => x.id === `ik1.${key}`); return !!m && levelOf(part(m)) === 3; };
  const closed = old.closed || full('bandwidth') ? await probe(old.closed).catch(() => old.closed) : null;
  if (b && (closed || full('bandwidth') || full('storage'))) await wantRescue();
  const snap: Snapshot = { at: Date.now(), accounts, blind: cf?.blind ?? '', closed };
  // first the brake, then the news
  const { pause } = await loadHold(0);
  await saveHold({ ...holdFrom(cf?.account.meters ?? [], pause), pause });
  await setSetting('guard', snap);
  await notify(accounts, snap.blind, closed);
  return snap;
}

export async function setPause(pause: Pause): Promise<void> {
  const snap = await lastUsage();
  await saveHold({ ...holdFrom(snap.accounts.find(a => a.id === 'r2')?.meters ?? [], pause), pause });
}

/** ImageKit's bandwidth is running out: new files are better off in R2. */
export async function bandwidthHigh(): Promise<boolean> {
  const m = (await lastUsage()).accounts.find(a => a.id === 'ik1')?.meters.find(x => x.id === 'ik1.bandwidth');
  return !!m && levelOf(part(m)) >= 2;
}

let looked = 0;
/** Cheap to call on any visit: one check every ten minutes for the whole gallery. */
export async function maybeCheckUsage(): Promise<void> {
  if (!process.env.DATABASE_URL || Date.now() - looked < 60_000) return;
  looked = Date.now();
  if (Date.now() - (await lastUsage()).at < EVERY_MS) return;
  if (!(await takeRateLimit('usage-check', 'all', 1, 120)).allowed) return;
  await checkUsage();
}
