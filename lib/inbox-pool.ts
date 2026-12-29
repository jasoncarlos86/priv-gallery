import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { ImageKitClient, INBOX, mediaOf, type IKFile } from './imagekit';
import { candidates, POOL_PREFIX, poolFileId, poolReal, storageNodes } from './pool-config';
import { baseOf, tagged } from './places';
import { isVideo } from './video-rule';

const AUDIENCE = 'priv-gallery-inbox-pool-v2';
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const fail = (message: string, status: number) => Object.assign(new Error(message), { status });
const secret = () => {
  const value = process.env.SESSION_SECRET || '';
  if (value.length < 32) throw fail('Pool signing secret not configured', 503);
  return new TextEncoder().encode(value);
};
const keyId = (req: Request) => createHash('sha256').update(req.headers.get('x-inbox-key') || '').digest('hex');
type Ticket = { identity: string; slot: number; name: string; storedName: string; bytes: number; mime: string; keyId: string };

export function parseInboxUpload(body: Record<string, unknown>) {
  const bytes = Number(body.bytes), mime = String(body.mime || ''), name = String(body.name || '').trim();
  if (!Number.isSafeInteger(bytes) || bytes < 1 || !/^(image|video)\/[\w.+-]+$/.test(mime) ||
      !name || name.length > 200 || name !== baseOf(name) || /[\\\x00-\x1f\x7f]/.test(name)) {
    throw fail('Invalid image or video upload', 400);
  }
  const excluded = Array.isArray(body.excluded) ? body.excluded.filter((x): x is number => Number.isInteger(x) && Number(x) >= 1 && Number(x) <= 50).slice(0, 50) : [];
  return { bytes, mime, name, excluded };
}

/** Call only after the inbox key and both existing rate limits have been checked. */
export async function prepareInboxPool(req: Request, body: Record<string, unknown>) {
  if (!process.env.DATABASE_URL) throw fail('Storage database unavailable', 503);
  const {bytes, mime, name, excluded} = parseInboxUpload(body);
  if (isVideo(mime, name)) throw fail('Videos no longer go to ImageKit. Install the newest version of the script', 409);
  const node = candidates(storageNodes(), bytes, excluded)[0];
  if (!node) throw fail('No eligible storage account remains', 503);
  const storedName = POOL_PREFIX + randomUUID() + (/\.[a-zA-Z0-9]{1,12}$/.exec(name)?.[0] || '');
  const t: Ticket = {identity:node.identity,slot:node.slot,name,storedName,bytes,mime,keyId:keyId(req)};
  const fields = {folder:'/',fileName:storedName,useUniqueFileName:'false',overwriteFile:'false',
    isPrivateFile:'true',checks:`"file.mime" IN ["${mime}"] AND "file.size" <= ${bytes}`};
  const token = await new SignJWT(fields).setProtectedHeader({alg:'HS256',typ:'JWT',kid:node.publicKey})
    .setIssuedAt().setExpirationTime('50m').sign(new TextEncoder().encode(node.privateKey));
  const ticket = await new SignJWT(t).setProtectedHeader({alg:'HS256',typ:'JWT'})
    .setIssuer('priv-gallery').setAudience(AUDIENCE).setIssuedAt().setExpirationTime('24h').sign(secret());
  return {protocol:2,poolEnabled:true,slot:node.slot,url:'https://upload.imagekit.io/api/v2/files/upload',fields:{...fields,token},ticket};
}

/** A ticket is not an admin session and cannot be reused with a new inbox key. */
export async function verifyInboxPool(req: Request, ticket: string, rawId: string) {
  if (!ID.test(rawId) || ticket.length > 8192) throw fail('Invalid completion',400);
  const {payload} = await jwtVerify(ticket,secret(),{algorithms:['HS256'],issuer:'priv-gallery',audience:AUDIENCE})
    .catch(()=>{throw fail('Invalid or expired upload ticket',403);});
  const t = payload as unknown as Ticket;
  if (t.keyId!==keyId(req)) throw fail('Upload ticket belongs to a different inbox key',403);
  const node = storageNodes().find(n=>n.slot===t.slot && n.identity===t.identity);
  if (!node) throw fail('Original storage account unavailable',503);
  const id = poolFileId(node.slot,rawId);
  if (!ID.test(id)) throw fail('Provider file ID exceeds gallery limit',409);
  const f = await new ImageKitClient(node.privateKey,node.endpoint).getFileDetails(rawId) as IKFile;
  if (f.fileId!==rawId || f.filePath!=='/'+t.storedName || Number(f.size)!==t.bytes || f.isPrivateFile!==true ||
      mediaOf(f)!==t.mime.split('/')[0]) throw fail('Provider validation failed; file not registered',409);
  // Distinct logical names prevent multi-client upload collisions; admin filing can rename as usual.
  return {id,folder:INBOX,name:tagged(t.name,t.storedName.slice(7,43)),real:poolReal(node,t.storedName),file:f};
}
