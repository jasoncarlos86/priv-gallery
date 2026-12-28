/*
 * The rules that keep the gallery inside the free plans. No database and no network here, so they can be tested.
 * The gallery stops at 95%, not 100%: the services count a little behind, and links already handed out keep working for a while.
 */

export const WATCH = 0.7, HIGH = 0.85, STOP = 0.95;
/** 0 fine, 1 keep an eye on it, 2 nearly full, 3 at the line where the gallery steps in. */
export type Level = 0 | 1 | 2 | 3;
export type Meter = {
  id: string; label: string; unit: 'bytes' | 'count'; used: number | null; limit: number;
  /** What the gallery does about it. */
  does: string;
};
export type Account = { id: string; name: string; kind: 'own' | 'r2' | 'friend'; meters: Meter[]; error?: string };

export const part = (m: Pick<Meter, 'used' | 'limit'>) => (m.used === null || m.limit <= 0 ? 0 : m.used / m.limit);
export const levelOf = (p: number): Level => (p >= STOP ? 3 : p >= HIGH ? 2 : p >= WATCH ? 1 : 0);
const LINE = [0, WATCH, HIGH, STOP];
/** A notice goes away again only when use has clearly dropped, so a number that wobbles around a line doesn't repeat it. */
export function noticeLevel(p: number, had: Level): Level {
  const now = levelOf(p);
  return now < had && p > LINE[had] - 0.05 ? had : now;
}

export const amount = (n: number, unit: Meter['unit']) =>
  unit === 'count' ? Math.round(n).toLocaleString('en-US')
  : n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 && n % 1e9 === 0 ? 0 : 1)} GB` : `${n && n < 1e6 ? '<1' : Math.round(n / 1e6)} MB`;

/* ---------------- Cloudflare's price list ---------------- */

const FREE = new Set(['DeleteObject', 'DeleteBucket', 'AbortMultipartUpload']);
const CLASS_B = new Set(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation', 'GetBucketCors', 'GetBucketLifecycleConfiguration']);
type Op = { sum: { requests: number }; dimensions: { actionType: string; responseStatusCode?: number } };
/** Writes (class A) and reads (class B). Requests Cloudflare turned away for a bad signature cost nothing. An unknown kind counts as the dearer one. */
export function countOps(rows: Op[]): { writes: number; reads: number } {
  let writes = 0, reads = 0;
  for (const { sum, dimensions: d } of rows) {
    if (FREE.has(d.actionType) || d.responseStatusCode === 401 || d.responseStatusCode === 403) continue;
    if (CLASS_B.has(d.actionType)) reads += sum.requests; else writes += sum.requests;
  }
  return { writes, reads };
}

type Stored = { max: { payloadSize: number; metadataSize?: number }; dimensions: { bucketName: string; datetime: string } };
/** The newest size of every bucket. The free 10 GB are for the whole Cloudflare account, not for one bucket. */
export function newestSizes(rows: Stored[]): Map<string, number> {
  const at = new Map<string, string>(), out = new Map<string, number>();
  for (const { max, dimensions: d } of rows) if (!at.has(d.bucketName) || d.datetime > at.get(d.bucketName)!) {
    at.set(d.bucketName, d.datetime);
    out.set(d.bucketName, max.payloadSize + (max.metadataSize ?? 0));
  }
  return out;
}

/* ---------------- what is switched off ---------------- */

export type Pause = 'none' | 'writes' | 'all';
export type Hold = { writes: string; reads: string };
/** Empty: allowed. Otherwise the reason. */
export function holdFrom(meters: Meter[], pause: Pause): Hold {
  const over = (id: string) => { const m = meters.find(x => x.id === id); return !!m && levelOf(part(m)) === 3; };
  const reads = pause === 'all' ? 'R2 is paused by an admin' : over('r2.reads') ? 'R2’s free views are nearly used up' : '';
  return {
    reads,
    writes: reads || (pause === 'writes' ? 'R2 is paused for new files by an admin' : over('r2.storage') ? 'R2’s free storage is nearly full' : over('r2.writes') ? 'R2’s free uploads are nearly used up' : '')
  };
}
