import { createHash, createHmac } from 'node:crypto';
import { envValue as val, r2Host } from './r2-host';

/*
 * Cloudflare R2, spoken to directly through its S3 address with signed links (AWS Signature V4).
 * The bucket stays private: every upload, picture and video goes through a link that runs out.
 *
 *   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
 *   R2_LIMIT_GB   (optional, 10: the gallery stops putting files there before it goes over)
 *   R2_ENDPOINT   (optional, only for a bucket with a jurisdiction, such as the EU)
 */

export type R2 = { host: string; bucket: string; key: string; secret: string; identity: string; limit: number };
type Env = Record<string, string | undefined>;

const NAMES = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const;

/** What is wrong with the settings; empty when R2 is ready. `null` when nobody started setting it up. */
export function r2Problems(env: Env = process.env): string[] | null {
  const missing = NAMES.filter(n => !val(env, n));
  if (missing.length === NAMES.length) return null;
  const out = missing.map(n => `${n} is missing`);
  if (val(env, 'R2_ACCOUNT_ID') && !r2Host(env)) out.push('R2_ACCOUNT_ID should be the 32 letters and digits from Cloudflare’s R2 page');
  if (val(env, 'R2_BUCKET') && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(val(env, 'R2_BUCKET'))) out.push('R2_BUCKET should be the bucket’s name only, in small letters');
  return out;
}

export function r2(env: Env = process.env): R2 | null {
  const wrong = r2Problems(env), host = r2Host(env);
  if (!wrong || wrong.length || !host) return null;
  const bucket = val(env, 'R2_BUCKET'), gb = Number(val(env, 'R2_LIMIT_GB'));
  return {
    host, bucket, key: val(env, 'R2_ACCESS_KEY_ID'), secret: val(env, 'R2_SECRET_ACCESS_KEY'),
    identity: createHash('sha256').update(`${host}/${bucket}`).digest('hex').slice(0, 24),
    limit: (Number.isFinite(gb) && gb > 0 ? gb : 10) * 1e9
  };
}

/* ---------------- where a file is, as kept in file_places.real_path ---------------- */

export const r2Real = (b: Pick<R2, 'identity'>, name: string) => `/__r2/${b.identity}/${name}`;
export const isR2 = (real: string | null | undefined): boolean => !!real && real.startsWith('/__r2/');
export function parseR2(real: string): { identity: string; name: string } | null {
  const m = /^\/__r2\/([a-f0-9]{24})\/(r2_[\w.-]+)$/.exec(real);
  return m ? { identity: m[1], name: m[2] } : null;
}
/** The bucket a file is in. Pointing the settings at another bucket must not quietly serve something else. */
export function bucketOf(real: string): { b: R2; name: string } {
  const at = parseR2(real), b = r2();
  if (!at || !b || b.identity !== at.identity) throw Object.assign(new Error('The R2 bucket this file is in is not set up here any more'), { status: 503 });
  return { b, name: at.name };
}

/** Our own smaller copies of a picture. R2 only stores; it can't resize or blur the way ImageKit does. */
export const COPIES = ['thumb', 'view', 'blur'] as const;
export type Copy = (typeof COPIES)[number];
export const copyName = (name: string, c: Copy) => `${name.replace(/\.[^.]*$/, '')}.${c}.webp`;

/* ---------------- signing ---------------- */

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const mac = (k: string | Buffer, s: string) => createHmac('sha256', k).update(s, 'utf8').digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

type Sign = {
  method: 'GET' | 'PUT' | 'POST' | 'HEAD' | 'DELETE'; host: string; path: string; key: string; secret: string;
  expires: number; at: Date; region?: string; headers?: Record<string, string>; query?: Record<string, string>;
};
/** An S3 link that carries its own signature. Any header named here must be sent exactly as given. */
export function presign(o: Sign): string {
  const region = o.region ?? 'auto';
  const stamp = o.at.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const headers = Object.fromEntries(Object.entries({ ...o.headers, host: o.host }).map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const names = Object.keys(headers).sort(), signed = names.join(';');
  const path = o.path.split('/').map(enc).join('/');
  const query = Object.entries({
    ...o.query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${o.key}/${scope}`, 'X-Amz-Date': stamp,
    'X-Amz-Expires': String(o.expires), 'X-Amz-SignedHeaders': signed
  }).map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(p => p.join('=')).join('&');
  const request = [o.method, path, query, ...names.map(n => `${n}:${headers[n]}`), '', signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const text = ['AWS4-HMAC-SHA256', stamp, scope, sha(request)].join('\n');
  const signature = createHmac('sha256', mac(mac(mac(mac(`AWS4${o.secret}`, day), region), 's3'), 'aws4_request')).update(text).digest('hex');
  return `https://${o.host}${path}?${query}&X-Amz-Signature=${signature}`;
}

const DAY = 86_400;
/**
 * A link to look at a file. It counts from midnight, so the same link comes back until it runs out
 * and the browser can keep the picture instead of fetching it again on every visit.
 */
export function lookUrl(b: R2, name: string, seconds: number, now = Date.now()): string {
  const t = Math.floor(now / 1000), start = Math.floor(t / DAY) * DAY;
  return presign({ method: 'GET', host: b.host, path: `/${b.bucket}/${name}`, key: b.key, secret: b.secret, at: new Date(start * 1000), expires: Math.min(7 * DAY, t - start + Math.max(60, Math.round(seconds))) });
}

/** A one-time place to upload to: this name, this type, and never over a file that is already there. */
export function putGrant(b: R2, name: string, mime: string, expires = 900) {
  const headers = { 'content-type': mime, 'if-none-match': '*' };
  return { url: presign({ method: 'PUT', host: b.host, path: `/${b.bucket}/${name}`, key: b.key, secret: b.secret, at: new Date(), expires, headers }), headers };
}

/* ---------------- the server's own calls ---------------- */

async function call(b: R2, method: Sign['method'], name: string, o: { headers?: Record<string, string>; body?: Uint8Array; ms?: number; query?: Record<string, string> } = {}): Promise<Response> {
  const url = presign({ method, host: b.host, path: `/${b.bucket}/${name}`, key: b.key, secret: b.secret, at: new Date(), expires: 300, headers: o.headers, query: o.query });
  for (let n = 0; ; n++) {
    const r = await fetch(url, { method, headers: o.headers, body: o.body as BodyInit | undefined, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(o.ms ?? 15_000) });
    if ((r.status === 429 || r.status >= 500) && n < 2) { await new Promise(x => setTimeout(x, 500 * (n + 1))); continue; }
    if (r.ok) return r;
    const text = method === 'HEAD' ? '' : (await r.text().catch(() => '')).slice(0, 600);
    const code = /<Code>(\w+)<\/Code>/.exec(text)?.[1] ?? '';
    throw Object.assign(new Error(explain(r.status, code)), { status: r.status, code });
  }
}
function explain(status: number, code: string): string {
  if (code === 'SignatureDoesNotMatch') return 'Cloudflare did not accept R2_SECRET_ACCESS_KEY';
  if (code === 'InvalidAccessKeyId' || status === 401) return 'Cloudflare does not know R2_ACCESS_KEY_ID';
  if (code === 'NoSuchBucket') return 'There is no bucket with the name in R2_BUCKET';
  if (status === 403) return 'This R2 key may not use this bucket. It needs “Object Read & Write”';
  if (status === 404) return 'Not found in R2';
  return `Cloudflare R2 error ${status}${code ? ` (${code})` : ''}`;
}
const missing = (e: unknown) => (e as { status?: number })?.status === 404 && (e as { code?: string }).code !== 'NoSuchBucket';

/* ---------------- big files in parts ----------------
 * One very big request from a userscript can hang in the browser without a word. Parts of 8 MB show progress, and a lost one is
 * sent again by itself. R2 clears uploads that nobody finished after 7 days. */

export const PART = 8 * 1024 * 1024;
export async function partsGrant(b: R2, name: string, mime: string, bytes: number, expires = 6 * 3600): Promise<{ uploadId: string; urls: string[] }> {
  const xml = await (await call(b, 'POST', name, { headers: { 'content-type': mime }, query: { uploads: '' } })).text();
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(xml)?.[1];
  if (!uploadId) throw new Error('Cloudflare R2 did not start the upload');
  const at = new Date(), urls = Array.from({ length: Math.ceil(bytes / PART) }, (_, i) =>
    presign({ method: 'PUT', host: b.host, path: `/${b.bucket}/${name}`, key: b.key, secret: b.secret, at, expires, query: { partNumber: String(i + 1), uploadId } }));
  return { uploadId, urls };
}
/** Put the parts together. False: some are missing. R2 says itself what it has, so a lost answer doesn't matter. */
export async function partsJoin(b: R2, name: string, uploadId: string, bytes: number): Promise<boolean> {
  if (await r2Head(b, name)) return true; // joined before
  const xml = await call(b, 'GET', name, { query: { uploadId, 'max-parts': '1000' } }).then(r => r.text()).catch(e => { if (missing(e)) return ''; throw e; });
  const parts = [...xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map(m => ({
    n: Number(/<PartNumber>(\d+)</.exec(m[1])?.[1]), size: Number(/<Size>(\d+)</.exec(m[1])?.[1]), tag: (/<ETag>([^<]+)</.exec(m[1])?.[1] ?? '').replace(/&quot;|"/g, '')
  })).sort((x, y) => x.n - y.n);
  if (parts.length !== Math.ceil(bytes / PART) || parts.reduce((s, p) => s + p.size, 0) !== bytes) return false;
  const body = `<CompleteMultipartUpload>${parts.map(p => `<Part><PartNumber>${p.n}</PartNumber><ETag>&quot;${p.tag}&quot;</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
  const answer = await (await call(b, 'POST', name, { query: { uploadId }, headers: { 'content-type': 'application/xml' }, body: new TextEncoder().encode(body), ms: 45_000 })).text();
  if (/<Error>/.test(answer)) throw new Error('Cloudflare R2 could not put the parts together');
  return true;
}
export const partsDrop = (b: R2, name: string, uploadId: string) => call(b, 'DELETE', name, { query: { uploadId } }).then(() => {}).catch(() => {});

export async function r2Head(b: R2, name: string): Promise<{ size: number; mime: string } | null> {
  const r = await call(b, 'HEAD', name).catch(e => { if (missing(e)) return null; throw e; });
  return r && { size: Number(r.headers.get('content-length')), mime: r.headers.get('content-type') ?? '' };
}
export const r2Get = async (b: R2, name: string, ms = 30_000) => Buffer.from(await (await call(b, 'GET', name, { ms })).arrayBuffer());
export const r2Put = async (b: R2, name: string, body: Uint8Array, mime: string) => { await call(b, 'PUT', name, { headers: { 'content-type': mime }, body, ms: 50_000 }); };
/** Remove a file with its smaller copies. One that is already gone is fine. */
export async function r2Delete(b: R2, name: string): Promise<void> {
  for (const n of [name, ...COPIES.map(c => copyName(name, c))]) await call(b, 'DELETE', n).catch(e => { if (!missing(e)) throw e; });
}
