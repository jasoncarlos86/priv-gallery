import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { gallery, ImageKitClient, INBOX, mediaOf, type IKFile } from './imagekit';
import { parseInboxUpload } from './inbox-pool';
import { placeData, tagged, type PlaceData } from './places';
import { candidates, POOL_PREFIX, poolEnabled, poolFileId, poolReal, storageNodes } from './pool-config';
import { PART } from './r2';
import { isVideo } from './video-rule';
import { claimed, dropParts, grantParts, grantR2, joinParts, r2FileId, receiveR2, route, tooBigForImageKit, type Route } from './r2-store';

/*
 * Inbox protocol 3. The gallery alone decides where a file goes. The Grok and X script says what it has, gets one
 * order ("send it like this"), carries it out and reports back. It never learns which storage that was, and new
 * storages need no new script.
 *
 *   choose  { mime, versions: [bytes, ...] }   which version of a video fits, best first   -> { pick }
 *   place   { name, mime, bytes }              -> { ticket, send: { method, url, headers?, fields? } }
 *           can: ['parts']                 this script can send a big file in parts   -> send: { method: 'PARTS', size, urls }
 *           A video only ever gets an order for R2, or 507 with the reason.
 *   refused { ticket, status, message }        the storage said no                          -> another order, or why not
 *   done    (/api/inbox/done) { ticket, … }    the gallery looks for the file itself; 404 + missing: it never arrived
 */

const AUDIENCE = 'priv-gallery-inbox-v3';
export const oops = (message: string, status: number, missing = false) => Object.assign(new Error(message), { status, missing });
const secret = () => {
  const v = process.env.SESSION_SECRET || '';
  if (v.length < 32) throw oops('SESSION_SECRET is missing or too short', 503);
  return new TextEncoder().encode(v);
};
const keyId = (req: Request) => createHash('sha256').update(req.headers.get('x-inbox-key') || '').digest('hex');

/** slot 0 is R2, 1 the gallery's own ImageKit, more only with the pool on. */
type Ticket = { slot: number; identity: string; name: string; stored: string; bytes: number; mime: string; uuid: string; keyId: string; not: number[]; can?: string[]; up?: string };
/** From here on one request from a userscript is not safe any more. */
const BIG = 12 * 1024 * 1024;

/** The best version some storage will take. */
export async function chooseVersion(body: Record<string, unknown>): Promise<{ pick: number }> {
  const mime = String(body.mime || ''), sizes = Array.isArray(body.versions) ? body.versions.slice(0, 20).map(Number) : [];
  if (!/^(image|video)\/[\w.+-]+$/.test(mime) || !sizes.length || sizes.some(n => !Number.isFinite(n) || n < 0)) throw oops('Invalid versions', 400);
  let why = '';
  for (const [i, n] of sizes.entries()) {
    const to = await route(Math.max(1, Math.round(n)), mime);
    if (to.r2 || (!to.only && !tooBigForImageKit(n, mime))) return { pick: i };
    why = to.why;
  }
  throw isVideo(mime) ? oops(why, 507) : oops(`Too big for the gallery in every quality. ${why}`, 413);
}

/** One order for one file. `not`: storages that already refused it. */
async function order(req: Request, f: { name: string; mime: string; bytes: number }, not: number[], can: string[] = []) {
  // scripts before 12.4 offer the address of a video for ImageKit to fetch. No: they send the file itself then
  if (can.includes('url') && isVideo(f.mime, f.name)) throw oops('Videos go to R2, so send the file itself', 409);
  const uuid = randomUUID(), base = { ...f, uuid, keyId: keyId(req), not, ...(can.length ? { can } : {}) }, parts = can.includes('parts') && f.bytes > BIG;
  const give = async (t: Omit<Ticket, keyof typeof base>, send: object) => ({
    protocol: 3, send, ticket: await new SignJWT({ ...base, ...t }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('priv-gallery').setAudience(AUDIENCE).setIssuedAt().setExpirationTime('24h').sign(secret())
  });
  const to: Route = not.includes(0) ? { r2: false, why: 'R2 did not take this file' } : await route(f.bytes, f.mime, not.includes(1), parts && !can.includes('url'));
  if (to.r2 && parts) {
    const g = await grantParts(uuid, f.name, f.mime, f.bytes);
    return give({ slot: 0, identity: g.identity, stored: g.stored, up: g.uploadId }, { method: 'PARTS', size: PART, urls: g.urls });
  }
  if (to.r2) {
    const g = await grantR2(uuid, f.name, f.mime, f.bytes);
    return give({ slot: 0, identity: g.identity, stored: g.stored }, { method: 'PUT', url: g.url, headers: g.headers });
  }
  if (to.only || isVideo(f.mime, f.name)) throw oops(to.why, 507); // R2 or nowhere
  const nodes = storageNodes().filter(n => poolEnabled() || n.slot === 1), node = candidates(nodes, f.bytes, not)[0];
  if (!node) throw oops(to.why || 'No storage has room for this file', 507);
  const pooled = poolEnabled(), stored = pooled ? POOL_PREFIX + uuid + (/\.[a-zA-Z0-9]{1,12}$/.exec(f.name)?.[0] || '') : tagged(f.name, uuid.slice(0, 8));
  const fields = {
    folder: pooled ? '/' : INBOX, fileName: stored, useUniqueFileName: 'false', overwriteFile: 'false', isPrivateFile: 'true',
    checks: `"file.mime" IN ["${f.mime}"] AND "file.size" <= ${f.bytes}`
  };
  const token = await new SignJWT(fields).setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: node.publicKey }).setIssuedAt().setExpirationTime('50m').sign(new TextEncoder().encode(node.privateKey));
  return give({ slot: node.slot, identity: node.identity, stored }, { method: 'POST', url: 'https://upload.imagekit.io/api/v2/files/upload', fields: { ...fields, token } });
}

export async function placeFile(req: Request, body: Record<string, unknown>) {
  if (!process.env.DATABASE_URL) throw oops('Storage database unavailable', 503);
  const { name, mime, bytes } = parseInboxUpload(body);
  const can = (Array.isArray(body.can) ? body.can : []).filter((x): x is string => x === 'parts' || x === 'url');
  return order(req, { name, mime, bytes }, [], can);
}

async function open(req: Request, ticket: unknown): Promise<Ticket> {
  if (typeof ticket !== 'string' || ticket.length > 8192) throw oops('Invalid ticket', 400);
  const { payload } = await jwtVerify(ticket, secret(), { algorithms: ['HS256'], issuer: 'priv-gallery', audience: AUDIENCE })
    .catch(() => { throw oops('This upload took too long. Send the file again', 404, true); });
  const t = payload as unknown as Ticket;
  if (t.keyId !== keyId(req)) throw oops('This upload belongs to another inbox key', 403);
  return t;
}

/** The storage turned the file down: try the next one. */
export async function refusedFile(req: Request, body: Record<string, unknown>) {
  const t = await open(req, body.ticket), said = String(body.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
  console.warn('[inbox] storage', t.slot, 'refused', t.bytes, 'bytes:', Number(body.status) || 0, said);
  if (t.slot === 0) { if (t.up) await dropParts(t.stored, t.up); await claimed(t.stored); }
  return order(req, { name: t.name, mime: t.mime, bytes: t.bytes }, [...t.not, t.slot], t.can)
    .catch(e => { throw (e as { status?: number }).status === 507 && said ? oops(`${(e as Error).message}. The last storage said: ${said}`, 507) : e; });
}

export type Arrived = { id: string; name: string; real: string | null; data: PlaceData; after: () => Promise<void> };
/** Look for the file where it was sent. real null: it is in ImageKit's own inbox folder and needs no row. */
export async function arrivedFile(req: Request, ticket: unknown): Promise<Arrived> {
  const t = await open(req, ticket), name = tagged(t.name, t.uuid.slice(0, 8)), never = () => oops('The file did not arrive', 404, true);
  const nothing = async () => {};
  if (t.slot === 0) {
    const id = r2FileId(t.uuid), had = gallery()?.g.places;
    await had?.sync(0);
    const row = had?.get(id);
    if (row) return { id, name: row.name, real: row.real, data: row.data, after: nothing };
    if (t.up && !(await joinParts(t.stored, t.up, t.bytes))) throw never();
    const got = await receiveR2(t.stored, t.identity, t.bytes, t.mime).catch(e => { throw (e as { status?: number }).status === 409 ? never() : e; });
    return { id, name, ...got, after: () => claimed(t.stored) };
  }
  const node = storageNodes().find(n => n.slot === t.slot && n.identity === t.identity);
  if (!node) throw oops('The storage of this file is not set up any more', 503);
  const pooled = t.stored.startsWith(POOL_PREFIX), folder = pooled ? '/' : INBOX;
  const hits = await new ImageKitClient(node.privateKey, node.endpoint).listFiles({ path: folder, type: 'file', searchQuery: `name = "${t.stored}"`, limit: 5 } as never) as IKFile[];
  const f = hits.find(x => x.name === t.stored && x.filePath === `${pooled ? '' : INBOX}/${t.stored}`);
  if (!f) throw never();
  if (Number(f.size) !== t.bytes || mediaOf(f) !== t.mime.split('/')[0]) throw oops('The storage has a different file under this name', 409);
  return { id: pooled ? poolFileId(node.slot, f.fileId) : f.fileId, name, real: pooled ? poolReal(node, t.stored) : null, data: placeData(f), after: nothing };
}
