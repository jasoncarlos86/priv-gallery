import sharp from 'sharp';
import { q, ensureSchema } from './db';
import { gallery, ImageKitClient, isTrashPath, mediaOf, errMsg, type IKFile } from './imagekit';
import { dirOf, placeData, type Place, type PlaceData } from './places';
import { isPoolId, parsePoolReal, storageNodes } from './pool-config';
import { bucketOf, copyName, isR2, parseR2, putGrant, r2, r2Delete, r2Get, r2Head, r2Put, r2Real, type R2, partsGrant, partsJoin, partsDrop } from './r2';
import { getSetting, setSetting } from './settings';
import { invalidateLibraryCache } from './library';
import { bandwidthHigh, lastUsage } from './guard';
import { STOP } from './guard-rules';
import { loadHold } from './r2-hold';
import { isVideo, VIDEO_NEEDS_R2 } from './video-rule';

/*
 * What goes to Cloudflare R2, and everything the gallery has to do for it that ImageKit does by itself:
 * smaller copies for the grid, a blurred copy for locked files, and tidying up uploads that never finished.
 *
 * Videos always go to R2, never to ImageKit (lib/video-rule.ts). Other new files go to ImageKit first. R2 takes over when a file is too big for ImageKit, when ImageKit is full,
 * or when ImageKit turns a file down. Which file is where is one column in file_places; people never see it.
 */

const MB = 1024 * 1024;
export const R2_MAX = { video: 2048 * MB, audio: 2048 * MB, image: 60 * MB };
const FULL = 0.95, HIGH = 0.8, LOW = 0.7;
/** Formats browsers can't show. ImageKit converts them, R2 can't. */
const NEEDS_IMAGEKIT = /^image\/(hei[cf]|tiff|x-|vnd)/;

export type Mode = 'auto' | 'r2';
export const r2Mode = async (): Promise<Mode> => (await getSetting<{ mode: Mode }>('r2', { mode: 'auto' }, true)).mode;
export const setR2Mode = (mode: Mode) => setSetting('r2', { mode });

const gb = (name: string, or: number) => { const n = Number(process.env[name]); return (Number.isFinite(n) && n > 0 ? n : or) * 1e9; };
const sizeOf = (p: Place) => (p.data.size ?? 0) + (p.data.copies ?? 0);

/* ---------------- how full is everything ---------------- */

type Usage = { at: number; used: number | null; error?: string };
/** ImageKit's own count of stored bytes, asked for at most every ten minutes. */
export async function imagekitUsage(fresh = false): Promise<Usage & { limit: number }> {
  const limit = gb('IMAGEKIT_LIMIT_GB', 3);
  const had = await getSetting<Usage>('ik_usage', { at: 0, used: null }, true);
  if (!fresh && Date.now() - had.at < 10 * 60_000) return { ...had, limit };
  const now = new Date(), day = (d: Date) => d.toISOString().slice(0, 10);
  const start = new Date(now.getTime() - 86_400_000);
  let next: Usage;
  try {
    const r = await fetch(`https://api.imagekit.io/v1/accounts/usage?startDate=${day(start)}&endDate=${day(now)}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${process.env.IMAGEKIT_PRIVATE_KEY}:`).toString('base64')}` }, cache: 'no-store', signal: AbortSignal.timeout(8000)
    });
    const d = await r.json().catch(() => null) as { mediaLibraryStorageBytes?: number; message?: string } | null;
    if (!r.ok || typeof d?.mediaLibraryStorageBytes !== 'number') throw new Error(d?.message || `ImageKit usage: HTTP ${r.status}`);
    next = { at: Date.now(), used: d.mediaLibraryStorageBytes };
  } catch (e) {
    next = { at: Date.now(), used: had.used, error: errMsg(e) }; // keep the last number; a refusal still sends files to R2
  }
  await setSetting('ik_usage', next).catch(() => {});
  return { ...next, limit };
}

export async function r2Used(): Promise<{ files: number; bytes: number }> {
  const g = gallery()?.g;
  await g?.places.sync(0);
  const mine = (g?.places.all() ?? []).filter(p => isR2(p.real));
  return { files: mine.length, bytes: mine.reduce((n, p) => n + sizeOf(p), 0) };
}
/** What may not be used again: our files, uploads on their way, and anything else in the Cloudflare account. */
async function r2Taken(): Promise<number> {
  await ensureR2Tables();
  const [w] = await q<{ n: string }>`SELECT coalesce(sum(bytes), 0)::text AS n FROM r2_jobs WHERE kind = 'upload' AND at > now() - interval '6 hours'`;
  return (await r2Used()).bytes + Number(w.n) + (await getSetting<{ bytes: number }>('r2_extra', { bytes: 0 }, true)).bytes;
}

/** Bytes that may still go into R2 before the free limit gets near. */
export async function roomLeft(): Promise<number> { const b = r2(); return b ? b.limit * STOP - await r2Taken() : 0; }

/** Too big for one ImageKit upload? The free plan's limits, unless IMAGEKIT_MAX_UPLOAD_BYTES says otherwise. */
export function tooBigForImageKit(bytes: number, mime: string): boolean {
  const own = Number(process.env.IMAGEKIT_MAX_UPLOAD_BYTES);
  return bytes > (Number.isSafeInteger(own) && own > 0 ? own : mime.startsWith('video/') ? 100 * MB : 20 * MB);
}

/** only: R2 or nowhere. With r2 false, `why` is the reason to give the person. */
export type Route = { r2: boolean; why: string; only?: true };
/** Where should this file go? `refused`: ImageKit has just turned it down. */
export async function route(bytes: number, mime: string, refused = false, inParts = false): Promise<Route> {
  if (!isVideo(mime)) return choose(bytes, mime, refused, inParts);
  const to = await choose(bytes, mime, refused, inParts);
  return to.r2 ? { ...to, only: true } : { r2: false, only: true, why: `${VIDEO_NEEDS_R2}. ${to.why}` };
}
async function choose(bytes: number, mime: string, refused: boolean, inParts: boolean): Promise<Route> {
  const b = r2(), kind = mime.split('/')[0] as keyof typeof R2_MAX;
  if (!b || !process.env.DATABASE_URL) return { r2: false, why: 'R2 is not set up' };
  if (!R2_MAX[kind]) return { r2: false, why: 'R2 takes pictures, videos and audio' };
  if (NEEDS_IMAGEKIT.test(mime)) return { r2: false, why: 'This picture format has to be converted by ImageKit' };
  if (bytes > R2_MAX[kind]) return { r2: false, why: `Too big: ${kind === 'image' ? '60 MB' : '2 GB'} is the most` };
  const wants = isVideo(mime) ? 'Videos always go to R2'
    : refused ? 'ImageKit turned it down'
    : inParts ? 'Big files travel in parts, which ImageKit doesn’t take'
    : tooBigForImageKit(bytes, mime) ? 'Too big for ImageKit'
    : (await r2Mode()) === 'r2' ? 'Set to always use R2'
    : await bandwidthHigh() ? 'ImageKit’s bandwidth is nearly used up'
    : await imagekitUsage().then(u => (u.used !== null && (u.used >= u.limit * FULL || u.used + bytes > u.limit) ? 'ImageKit is full' : ''));
  if (!wants) return { r2: false, why: 'ImageKit has room' };
  const held = (await loadHold(5000)).writes;
  if (held) return { r2: false, why: held };
  if (await r2Taken() + bytes * 1.05 > b.limit * STOP) return { r2: false, why: `R2 has reached the limit of ${Math.round(b.limit / 1e8) / 10} GB` };
  return { r2: true, why: wants };
}

/* ---------------- jobs: things to tidy later ---------------- */

let ready: Promise<void> | null = null;
export function ensureR2Tables(): Promise<void> {
  ready ??= (async () => {
    await ensureSchema();
    // upload: a place was handed out, the file may never arrive.  source: a file was copied to R2, its ImageKit original can go.
    await q`
      CREATE TABLE IF NOT EXISTS r2_jobs (
        id   TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('upload','source')),
        info TEXT NOT NULL,
        at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await q`ALTER TABLE r2_jobs ADD COLUMN IF NOT EXISTS bytes BIGINT NOT NULL DEFAULT 0`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

/* ---------------- uploading ---------------- */

const EXT: Record<string, string> = { jpeg: 'jpg', quicktime: 'mov', mpeg: 'mp3', 'x-m4a': 'm4a', 'svg+xml': 'svg' };
export const r2FileId = (uuid: string) => `p0_${uuid.replace(/-/g, '')}`;
export function r2Name(uuid: string, name: string, mime: string): string {
  const ext = /\.([a-zA-Z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? EXT[mime.split('/')[1]] ?? mime.split('/')[1].replace(/[^a-z0-9]/gi, '').slice(0, 8);
  return `r2_${uuid.replace(/-/g, '')}.${ext}`;
}

/** Hand out one place in the bucket. It is written down first, so a file that arrives and is never claimed gets removed. */
export async function grantR2(uuid: string, name: string, mime: string, bytes: number) {
  const b = r2();
  if (!b) throw new Error('R2 is not set up');
  await ensureR2Tables();
  const stored = r2Name(uuid, name, mime);
  await q`INSERT INTO r2_jobs (id, kind, info, bytes) VALUES (${stored}, 'upload', ${b.identity}, ${bytes}) ON CONFLICT (id) DO NOTHING`;
  return { stored, identity: b.identity, ...putGrant(b, stored, mime) };
}
/** The same for a big file: a link for every part. */
export async function grantParts(uuid: string, name: string, mime: string, bytes: number) {
  const b = r2();
  if (!b) throw new Error('R2 is not set up');
  await ensureR2Tables();
  const stored = r2Name(uuid, name, mime);
  await q`INSERT INTO r2_jobs (id, kind, info, bytes) VALUES (${stored}, 'upload', ${b.identity}, ${bytes}) ON CONFLICT (id) DO NOTHING`;
  return { stored, identity: b.identity, ...await partsGrant(b, stored, mime, bytes) };
}
export async function joinParts(stored: string, uploadId: string, bytes: number): Promise<boolean> {
  const b = r2();
  if (!b) throw Object.assign(new Error('The R2 settings changed during this upload'), { status: 503 });
  return partsJoin(b, stored, uploadId, bytes);
}
export async function dropParts(stored: string, uploadId: string): Promise<void> { const b = r2(); if (b) await partsDrop(b, stored, uploadId); }

/** Make the smaller copies of a picture. Null: it can't be read as a picture, so the original is shown as it is. */
async function copies(b: R2, name: string, body: Buffer): Promise<{ bytes: number; width?: number; height?: number } | null> {
  try {
    const open = () => sharp(body, { failOn: 'error', sequentialRead: true }).rotate();
    const meta = await sharp(body).metadata(), turned = (meta.orientation ?? 1) >= 5;
    const made = {
      thumb: await open().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer(),
      view: await open().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer(),
      // for people without the code: small first, so nothing can be sharpened back out of it
      blur: await open().resize(24, 24, { fit: 'inside' }).blur(2).resize(200, 200, { fit: 'inside' }).webp({ quality: 40 }).toBuffer()
    };
    for (const [k, v] of Object.entries(made)) await r2Put(b, copyName(name, k as keyof typeof made), v, 'image/webp');
    return { bytes: made.thumb.length + made.view.length + made.blur.length, width: turned ? meta.height : meta.width, height: turned ? meta.width : meta.height };
  } catch (e) {
    console.warn('[r2 copies]', name, errMsg(e));
    return null;
  }
}

/** The browser says the file is there. Look for ourselves, then make what the gallery needs to show it. */
export async function receiveR2(stored: string, identity: string, bytes: number, mime: string, size?: { width?: unknown; height?: unknown }): Promise<{ real: string; data: PlaceData }> {
  const b = r2();
  if (!b || b.identity !== identity) throw Object.assign(new Error('The R2 settings changed during this upload'), { status: 503 });
  const head = await r2Head(b, stored);
  if (!head) throw Object.assign(new Error('The file did not arrive in R2'), { status: 409 });
  if (head.size !== bytes || head.mime !== mime) {
    await r2Delete(b, stored).catch(() => {});
    throw Object.assign(new Error('The file in R2 is not the one that was announced'), { status: 409 });
  }
  const n = (v: unknown) => (Number.isInteger(v) && Number(v) > 0 && Number(v) < 20_000 ? Number(v) : undefined);
  const data: PlaceData = {
    fileType: mime.startsWith('image/') ? 'image' : 'non-image', mime, size: bytes, width: n(size?.width), height: n(size?.height),
    createdAt: new Date().toISOString(), isPrivateFile: true
  };
  if (mime.startsWith('image/')) {
    const c = await copies(b, stored, await r2Get(b, stored));
    if (c) Object.assign(data, { copies: c.bytes, width: c.width, height: c.height });
  }
  return { real: r2Real(b, stored), data };
}
/** The file has its row now, so the tidy-up job must leave it alone. */
export const claimed = async (stored: string) => { await q`DELETE FROM r2_jobs WHERE id = ${stored} AND kind = 'upload'`; };

/* ---------------- moving files over from ImageKit ---------------- */

/** Friends' files are theirs, hidden files are in use by other parts, and a few formats need ImageKit. */
function movable(f: { id: string; path: string; real: string; data: PlaceData; name: string }): boolean {
  const size = f.data.size ?? 0;
  return !/^c\d+_/.test(f.id) && !isR2(f.real) && !isTrashPath(f.path) && size > 0 && size <= 150 * MB
    && mediaOf(f.data) !== 'other' && !NEEDS_IMAGEKIT.test(f.data.mime ?? '') && !/\.(hei[cf]|tiff?)$/i.test(f.name) && !(f.data.fileType === 'image' && size > R2_MAX.image);
}
export type Which = 'videos' | 'big' | 'all';
const wanted = (what: Which, f: { data: PlaceData; name: string }) =>
  what === 'all' || (what === 'videos' ? mediaOf({ ...f.data, name: f.name }) === 'video' : (f.data.size ?? 0) >= 10 * MB);

/** Everything that could move, biggest first. */
export async function candidatesFor(what: Which): Promise<Place[]> {
  const x = gallery();
  if (!x) return [];
  await x.g.places.sync(0);
  const out = new Map<string, Place>(x.g.places.all().map(p => [p.id, p]));
  const { allFiles } = await import('./library');
  const { ikClient } = await import('./imagekit');
  for (const f of await allFiles(ikClient()!)) if (!out.has(f.fileId)) {
    out.set(f.fileId, { id: f.fileId, folder: dirOf(f.filePath), name: f.name, real: '', data: placeData(f), settled: true });
  }
  return [...out.values()].filter(p => movable({ ...p, path: `${p.folder}/${p.name}` }) && wanted(what, p)).sort((a, b) => (b.data.size ?? 0) - (a.data.size ?? 0));
}

/** The account a file is in now, and its id there. */
function origin(p: Stored): { client: ImageKitClient; id: string; slot: number } | null {
  const at = parsePoolReal(p.real);
  if (at) {
    const node = storageNodes().find(n => n.identity === at.identity);
    return node ? { client: new ImageKitClient(node.privateKey, node.endpoint), id: p.id.replace(/^p\d+_/, ''), slot: node.slot } : null;
  }
  return isPoolId(p.id) ? null : { client: gallery()!.g.raw, id: p.id, slot: 1 };
}
type Stored = { id: string; real: string };
export const heldBy = (p?: Pick<Place, 'real'>) => !!p && isR2(p.real);
export const typeOf = (p: Place) => p.data.mime || (p.data.fileType === 'image' ? 'image/jpeg' : 'video/mp4');

/** ImageKit says "not now" (429). That is about the account, not about this one file. */
export class Busy extends Error { constructor(public said: string, public after: number) { super(`ImageKit is not handing out files right now (HTTP 429${said ? `: ${said}` : ''})`); } }
const askedToWait = (h: Headers) => { const n = Number(h.get('retry-after') ?? NaN), ms = Number(h.get('x-ratelimit-reset') ?? NaN); return Number.isFinite(n) ? n * 1000 : Number.isFinite(ms) ? ms : 0; };

/**
 * Copy one file to R2 and point the gallery at the copy. The file keeps its id, so likes, tags, boards and locks
 * stay. The original waits in ImageKit until links that were already handed out have run out; see tidyR2().
 */
async function bringOver(b: R2, p: Place): Promise<void> {
  const g = gallery()!.g, from = origin(p);
  if (!from) throw new Error('The account this file is in is not set up here');
  const d = await from.client.getFileDetails(from.id) as IKFile;
  const mime = d.mime || (d.fileType === 'image' ? 'image/jpeg' : 'video/mp4');
  const r = await fetch(from.client.url({ path: d.filePath, transformation: [{ original: 'true' }], signed: true, expireSeconds: 300 }), { cache: 'no-store', signal: AbortSignal.timeout(50_000) });
  if (r.status === 429) {
    const text = (await r.text().catch(() => '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    throw new Busy((r.headers.get('ik-error') || /"message"\s*:\s*"([^"]+)/.exec(text)?.[1] || text).slice(0, 160), askedToWait(r.headers));
  }
  if (!r.ok) { await r.body?.cancel(); throw Object.assign(new Error(`ImageKit did not hand over the file (HTTP ${r.status})`), { status: r.status }); }
  const body = Buffer.from(await r.arrayBuffer());
  if (body.length !== Number(d.size)) throw new Error('ImageKit handed over a different size, so it was left where it is');

  const uuid = crypto.randomUUID(), stored = r2Name(uuid, d.name, mime);
  await q`INSERT INTO r2_jobs (id, kind, info) VALUES (${stored}, 'upload', ${b.identity})`;
  await r2Put(b, stored, body, mime);
  if ((await r2Head(b, stored))?.size !== body.length) throw new Error('The copy in R2 is not complete');
  const c = d.fileType === 'image' ? await copies(b, stored, body) : null;
  if (d.fileType === 'image' && !c) { await r2Delete(b, stored); throw new Error('This picture can’t be read, so it was left in ImageKit'); }

  await adopt(b, { ...p, folder: dirOf(d.filePath), name: d.name }, stored, { ...placeData(d), mime, copies: c?.bytes });
}

/** The copy in R2 is complete: the gallery uses that one from now on, and the original may go later. */
export async function adopt(b: R2, p: Place, stored: string, data: PlaceData): Promise<void> {
  const g = gallery()!.g, from = origin(p);
  if (!from) throw new Error('The account this file is in is not set up here');
  await g.places.sync(0);
  const now = g.places.get(p.id);
  if (now && isR2(now.real)) { await r2Delete(b, stored); await claimed(stored); return; } // another window was faster
  const base = now ?? p;
  if (isTrashPath(`${base.folder}/${base.name}`)) { await r2Delete(b, stored); return; }
  // the note about the original first: without it, it would never be cleared away
  await q`INSERT INTO r2_jobs (id, kind, info) VALUES (${p.id}, 'source', ${JSON.stringify({ slot: from.slot, id: from.id, bytes: data.size ?? 0 })})
          ON CONFLICT (id) DO UPDATE SET info = EXCLUDED.info, at = now()`;
  await g.places.put({ ...base, real: r2Real(b, stored), settled: true, data });
  await claimed(stored);
}

type How = { enough?: number; first?: 'big' | 'videos'; skip?: Set<string>; gently?: boolean };
/** Move as many as fit in the time: small files a few at once, big ones alone. */
export async function moveToR2(what: Which, ms: number, { enough = Infinity, first = 'big', skip, gently = false }: How = {}) {
  const b = r2(), until = Date.now() + ms;
  if (!b || !process.env.DATABASE_URL) throw new Error('R2 is not set up');
  const none = (stop: string) => ({ moved: 0, bytes: 0, left: 0, failed: [] as { id: string; name: string; error: string }[], stop, busy: null as Busy | null });
  await ensureR2Tables();
  const held = (await loadHold(0)).writes, closed = (await lastUsage()).closed;
  if (held) return none(held);
  invalidateLibraryCache(); // files uploaded a minute ago count too
  const rank = (p: Place) => (p.data.fileType === 'image' ? 1 : 0);
  const list = (await candidatesFor(what)).filter(p => !skip?.has(p.id));
  if (first === 'videos') list.sort((x, y) => rank(x) - rank(y) || (y.data.size ?? 0) - (x.data.size ?? 0));
  if (closed && list.length) return { ...none(`ImageKit isn’t handing out files until ${closed.until.slice(0, 10)}`), left: list.length };
  let room = await roomLeft(), moved = 0, bytes = 0, stop = '', busy: Busy | null = null;
  const failed: { id: string; name: string; error: string }[] = [];
  for (let at = 0; at < list.length && Date.now() < until && bytes < enough && !stop;) {
    const batch: Place[] = [];
    for (let sum = 0; at < list.length && batch.length < (gently ? 1 : 4); at++) {
      const size = list[at].data.size ?? 0;
      if (batch.length && sum + size > 30 * MB) break;
      if (size * 1.05 > room) { stop = 'R2 has reached its limit'; break; }
      sum += size; room -= size * 1.05;
      batch.push(list[at]);
    }
    await Promise.all(batch.map(async p => {
      try { await bringOver(b, p); moved++; bytes += p.data.size ?? 0; }
      catch (e) {
        if (e instanceof Busy || (e as { status?: number }).status === 429) { busy = e instanceof Busy ? e : new Busy('', 0); stop = busy.message; return; }
        failed.push({ id: p.id, name: p.name, error: errMsg(e) });
        if (failed.length >= 4 || (e as { status?: number }).status === 403) stop = errMsg(e);
      }
    }));
  }
  if (moved) { gallery()!.g.forget(); invalidateLibraryCache(); }
  return { moved, bytes, left: list.length - moved, failed, stop, busy };
}

/* ---------------- tidying ---------------- */

const SOURCE_HOURS = Math.max(12, 2 * Math.min(24, Math.max(1, Number(process.env.LINK_HOURS) || 2)) + 1);

/** Remove a moved file's ImageKit original now, because the file itself is being deleted. */
export async function dropSource(id: string): Promise<void> {
  await ensureR2Tables();
  const [j] = await q<{ info: string }>`SELECT info FROM r2_jobs WHERE id = ${id} AND kind = 'source'`;
  if (j) await removeSource(id, j.info);
}
async function removeSource(id: string, info: string): Promise<void> {
  const s = JSON.parse(info) as { slot: number; id: string };
  const node = s.slot === 1 ? null : storageNodes().find(n => n.slot === s.slot);
  const client = s.slot === 1 ? gallery()?.g.raw : node && new ImageKitClient(node.privateKey, node.endpoint);
  if (!client) throw new Error('The account of the original is not set up here');
  await client.deleteFile(s.id).catch(e => { if ((e as { status?: number }).status !== 404) throw e; });
  await q`DELETE FROM r2_jobs WHERE id = ${id} AND kind = 'source'`;
}

export async function waiting(): Promise<{ files: number; bytes: number }> {
  await ensureR2Tables();
  const rows = await q<{ info: string }>`SELECT info FROM r2_jobs WHERE kind = 'source'`;
  return { files: rows.length, bytes: rows.reduce((n, r) => n + (Number((JSON.parse(r.info) as { bytes?: number }).bytes) || 0), 0) };
}

/** Originals in ImageKit whose copy in R2 is complete, once older links to them have run out. */
export async function clearSources(ms: number): Promise<number> {
  const b = r2(), g = gallery()?.g, until = Date.now() + ms;
  if (!b || !g) return 0;
  await g.places.sync(0);
  let cleared = 0;
  for (const j of await q<{ id: string; info: string }>`
    SELECT id, info FROM r2_jobs WHERE kind = 'source' AND at < now() - make_interval(hours => ${SOURCE_HOURS}::int) ORDER BY at LIMIT 400`) {
    if (Date.now() > until) break;
    const p = g.places.get(j.id), at = p && parseR2(p.real);
    // only with the copy really there; otherwise the original is the only one left
    if (!at || at.identity !== b.identity || (await r2Head(b, at.name))?.size !== p.data.size) continue;
    await removeSource(j.id, j.info);
    cleared++;
  }
  return cleared;
}

/** Every night: clear originals of moved files, uploads nobody finished, and make room in a nearly full ImageKit. */
export async function tidyR2(): Promise<string | undefined> {
  const b = r2(), g = gallery()?.g;
  if (!b || !g) return;
  if ((await loadHold(0)).reads) return 'waiting, R2 is paused';
  await ensureR2Tables();
  await g.places.sync(0);
  const notes: string[] = [];

  const cleared = await clearSources(15_000);
  if (cleared) notes.push(`${cleared} original${cleared === 1 ? '' : 's'} cleared from ImageKit`);

  const used = new Set(g.places.all().map(p => parseR2(p.real)?.name).filter(Boolean));
  let lost = 0;
  for (const j of await q<{ id: string }>`SELECT id FROM r2_jobs WHERE kind = 'upload' AND info = ${b.identity} AND at < now() - interval '2 days' LIMIT 200`) {
    if (!used.has(j.id)) { await r2Delete(b, j.id); lost++; }
    await claimed(j.id);
  }
  if (lost) notes.push(`${lost} unfinished upload${lost === 1 ? '' : 's'} removed`);

  const u = await imagekitUsage(true), soon = (await waiting()).bytes;
  if (u.used !== null && !u.error && u.used - soon > u.limit * HIGH) {
    const r = await moveToR2('all', 15_000, { enough: u.used - soon - u.limit * LOW });
    if (r.moved) notes.push(`${r.moved} moved to R2 to make room`);
  }
  return notes.join(', ') || undefined;
}

/** For good: the file, its copies, and an original that was still waiting in ImageKit. */
export async function deleteR2(p: Place): Promise<void> {
  const { b, name } = bucketOf(p.real);
  await dropSource(p.id);
  await r2Delete(b, name);
}
