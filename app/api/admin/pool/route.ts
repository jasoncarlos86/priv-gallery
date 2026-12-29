import { NextResponse, type NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { getViewer } from '@/lib/users';
import { gallery, ImageKitClient, isTrashPath, cleanPath, type IKFile } from '@/lib/imagekit';
import { isValidFolderPath } from '@/lib/folder-names';
import { baseOf, placeData, tagged } from '@/lib/places';
import { candidates, poolEnabled, poolFileId, poolReal, storageNodes, POOL_PREFIX, isPoolId } from '@/lib/pool-config';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { r2 } from '@/lib/r2';
import { isVideo } from '@/lib/video-rule';
import { claimed, grantR2, r2FileId, receiveR2, route, R2_MAX, type Route } from '@/lib/r2-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const json = (body: unknown, status=200) => NextResponse.json(body, {status, headers:{'Cache-Control':'private, no-store'}});
const fail = (error: string,status=400) => json({error},status);
const secret = () => {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  return new TextEncoder().encode(s);
};
const uploadUrl = 'https://upload.imagekit.io/api/v2/files/upload';
const ID = /^[A-Za-z0-9_-]{6,64}$/;
type Ticket = { node: string; slot: number; name: string; storedName: string; folder: string; bytes: number; mime: string; actor: string; poster: boolean; uuid?: string; why?: string };

export async function GET(req: NextRequest) {
  if ((await getViewer(req))?.role !== 'admin') return fail('Forbidden',403);
  const g = gallery()?.g;
  await g?.places.sync(0);
  const probe = req.nextUrl.searchParams.get('probe') === '1';
  const nodes = await Promise.all(storageNodes().map(async n=>({
    slot:n.slot,name:n.name,maxUploadBytes:n.maxBytes === Number.MAX_SAFE_INTEGER ? null : n.maxBytes,
    registeredAssets:g?.places.all().filter(p=>isPoolId(p.id) && p.real.startsWith('/__pgpool/'+n.identity+'/')).length ?? 0,
    ...(probe ? {readable: await new ImageKitClient(n.privateKey,n.endpoint).listFiles({path:'/',limit:1}).then(()=>true,()=>false)} : {})
  })));
  return json({ enabled:poolEnabled(), r2:r2() && process.env.DATABASE_URL ? R2_MAX : null, nodes });
}

export async function POST(req: NextRequest) {
  const viewer = await getViewer(req);
  if (viewer?.role !== 'admin' || ['cross-site','same-site'].includes(req.headers.get('sec-fetch-site') || '') || !(req.headers.get('content-type') || '').startsWith('application/json')) return fail('Forbidden',403);
  if (!process.env.DATABASE_URL) return fail('Managed storage pool is disabled or missing database',503);
  const g = gallery()?.g;
  if (!g) return fail('Primary storage is not configured',503);
  try {
    const body = await req.json();
    const nodes = storageNodes();
    if (body.op === 'prepare') {
      const bytes = Number(body.bytes), mime = String(body.mime || ''), name = String(body.name || '').trim();
      const folder = cleanPath(String(body.folder || ''));
      const poster = body.kind === 'poster';
      if (!Number.isSafeInteger(bytes) || bytes < 1 || !/^[\w.+-]+\/[\w.+-]+$/.test(mime) || !/^(image|video|audio)\//.test(mime) || !name || name.length>200 || name!==baseOf(name) || /[\\\x00-\x1f\x7f]/.test(name)) return fail('Invalid upload');
      if (poster ? folder !== '/_posters' || !/^[a-f0-9]{16}\.jpg$/.test(name) || mime !== 'image/jpeg' : !isValidFolderPath(folder) || isTrashPath(folder) || folder.split('/').some(x=>x.startsWith('@'))) return fail('Invalid upload destination');
      await g.places.sync(0);
      const existing = g.places.at(folder+'/'+name);
      if (poster && existing) return json({existing:true});
      if (existing) return fail('A file with that name already exists',409);
      const excluded: number[] = Array.isArray(body.excluded) ? body.excluded.filter((x:unknown)=>Number.isInteger(x)) : [];
      // R2 comes right after the gallery's own ImageKit account
      const to: Route = excluded.includes(0) ? {r2:false,why:'R2 did not take this file'} : await route(bytes,mime,excluded.includes(1));
      if (to.r2) {
        const uuid = randomUUID(), g2 = await grantR2(uuid,name,mime,bytes);
        const t: Ticket = {node:g2.identity,slot:0,name,storedName:g2.stored,folder,bytes,mime,actor:viewer.username,poster,uuid,why:to.why};
        const ticket = await new SignJWT(t).setProtectedHeader({alg:'HS256',typ:'JWT'}).setAudience('priv-gallery-pool')
          .setIssuedAt().setExpirationTime('24h').sign(secret());
        return json({slot:0,url:g2.url,headers:g2.headers,fileId:r2FileId(uuid),ticket});
      }
      if (to.only || isVideo(mime,name)) return fail(to.why,507); // R2 or nowhere
      // without the pool, ImageKit uploads keep using the way they always had
      if (!poolEnabled() || mime.startsWith('audio/')) return excluded.includes(1) ? fail(to.why || 'No storage has room for this file',507) : json({imagekit:true});
      const eligible = candidates(nodes,bytes,excluded);
      const node = eligible[0];
      if (!node) return fail('No eligible storage account remains',503);
      const ext = /\.[a-zA-Z0-9]{1,12}$/.exec(name)?.[0] || '';
      const storedName = POOL_PREFIX + randomUUID() + ext;
      const t: Ticket = {node:node.identity,slot:node.slot,name,storedName,folder,bytes,mime,actor:viewer.username,poster};
      const fields = {folder:'/',fileName:storedName,useUniqueFileName:'false',overwriteFile:'false',
        isPrivateFile:'true',checks:`"file.mime" IN ["${mime}"] AND "file.size" <= ${bytes}`};
      const token = await new SignJWT(fields).setProtectedHeader({alg:'HS256',typ:'JWT',kid:node.publicKey})
        .setIssuedAt().setExpirationTime('50m').sign(new TextEncoder().encode(node.privateKey));
      const ticket = await new SignJWT(t).setProtectedHeader({alg:'HS256',typ:'JWT'}).setAudience('priv-gallery-pool')
        .setIssuedAt().setExpirationTime('24h').sign(secret());
      return json({slot:node.slot,url:uploadUrl,fields:{...fields,token},ticket});
    }
    if (body.op !== 'complete' || typeof body.ticket !== 'string' || typeof body.fileId !== 'string' || !ID.test(body.fileId)) return fail('Invalid completion');
    const {payload} = await jwtVerify(body.ticket,secret(),{algorithms:['HS256'],audience:'priv-gallery-pool'});
    const t = payload as unknown as Ticket;
    if (t.actor!==viewer.username) return fail('Wrong upload owner',403);
    if (t.slot === 0 && t.uuid) {
      const id = r2FileId(t.uuid);
      if (body.fileId !== id) return fail('Invalid completion');
      await g.places.sync(0);
      const done = g.places.get(id);
      if (done) return json({fileId:id,filePath:done.folder+'/'+done.name,name:done.name});
      const got = await receiveR2(t.storedName,t.node,t.bytes,t.mime,{width:body.width,height:body.height});
      if (t.poster && g.places.at(t.folder+'/'+t.name)) return json({fileId:id,filePath:t.folder+'/'+t.name,name:t.name}); // made twice: the first stays, the tidy-up removes this one
      const name = g.places.at(t.folder+'/'+t.name) ? tagged(t.name,t.uuid.slice(0,8)) : t.name;
      await g.places.put({id,folder:t.folder,name,real:got.real,data:got.data,settled:true});
      await claimed(t.storedName);
      g.forget();
      await invalidateCounts().catch(()=>{});
      if (!t.poster) await logEvent({actor:viewer.username,action:'r2_upload',target:name,detail:t.why}).catch(()=>{});
      return json({fileId:id,filePath:t.folder+'/'+name,name});
    }
    const node = nodes.find(n=>n.slot===t.slot && n.identity===t.node);
    if (!node) return fail('Original storage account unavailable',503);
    const fileId = poolFileId(node.slot,body.fileId);
    if (!ID.test(fileId)) return fail('Provider file ID exceeds the gallery limit',409);
    const real = poolReal(node,t.storedName);
    const f = await new ImageKitClient(node.privateKey,node.endpoint).getFileDetails(body.fileId) as IKFile;
    if (f.fileId!==body.fileId || f.filePath!=='/'+t.storedName || Number(f.size)!==t.bytes || f.isPrivateFile!==true) return fail('Provider validation failed; asset not registered',409);
    await g.places.sync(0);
    const prior = g.places.get(fileId);
    if (prior) {
      if (prior.real!==real) return fail('File ID collision',409);
      return json({fileId,filePath:prior.folder+'/'+prior.name,name:prior.name});
    }
    let name = t.name;
    const existing = g.places.at(t.folder+'/'+name);
    if (existing) {
      if (t.poster) return fail('Poster already registered. New asset retained for review.',409);
      name = tagged(name,body.fileId.slice(-10));
    }
    await g.places.put({id:fileId,folder:t.folder,name,real,data:placeData(f),settled:true});
    g.forget();
    await invalidateCounts().catch(()=>{});
    return json({fileId,filePath:t.folder+'/'+name,name});
  } catch (e) {
    console.error('[managed pool]', (e as {status?:number}).status || '', (e as Error).message);
    if ([409,503].includes((e as {status?:number}).status ?? 0) && /R2|name/.test((e as Error).message)) return fail((e as Error).message,(e as {status:number}).status);
    return fail('Storage operation failed. If an upload was accepted, retain its completion ticket and do not re-upload automatically.',503);
  }
}
