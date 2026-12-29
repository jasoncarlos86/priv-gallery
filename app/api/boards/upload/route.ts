import { NextResponse, type NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { getViewer } from '@/lib/users';
import { q } from '@/lib/db';
import { ikClient, ikx, mediaOf, dim, type IKFile } from '@/lib/imagekit';
import { actorFor, ensureBoardTables, ownedBoard } from '@/lib/boards';
import { validBoardMutation, UUID, FILE_ID, prepareUpload } from '@/lib/board-policy';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { gallery } from '@/lib/imagekit';
import { baseOf, dirOf } from '@/lib/places';
import { r2 } from '@/lib/r2';
import { claimed, grantR2, r2FileId, r2Name, receiveR2, route } from '@/lib/r2-store';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(x:unknown,status=200)=>NextResponse.json(x,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>json({error},status);
type Reservation={id:string;owner_key:string;path:string;name:string;mime:string;media:string;bytes:number|string;file_id:string|null;board_id:string|null};
export async function POST(req:NextRequest){
  if(!validBoardMutation(req.headers))return fail('Invalid request origin or format',403);
  try{
    const v=await getViewer(req);if(!v)return fail('Sign in required',401);
    const actor=actorFor(v);if(!actor.writable)return fail('Uploads not allowed',403);
    const ik=ikClient();const privateKey=process.env.IMAGEKIT_PRIVATE_KEY,publicKey=process.env.IMAGEKIT_PUBLIC_KEY;
    if(!ik||!privateKey||!publicKey)return fail('Media storage unavailable',503);
    await ensureBoardTables();
    const body=await req.json().catch(()=>null) as Record<string,unknown>|null;if(!body)return fail('Invalid request');
    if(body.op==='prepare'){
      const limit=await takeRateLimit('personal-upload',actor.key,30,3600);if(!limit.allowed)return limited(limit.retryAfter);
      const digest=typeof body.sha256==='string'&&/^[a-f0-9]{64}$/.test(body.sha256)?body.sha256:null;
      const id=randomUUID(),mime=typeof body.mime==='string'?body.mime:'',bytes=Number(body.size);
      const upload=prepareUpload(id,mime,bytes);
      const name=typeof body.name==='string'?body.name.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,200):'';
      if(!upload||!name)return fail('Unsupported media format or size');
      if(body.allowDuplicate!==true){
        const [duplicate]=await q<{file_id:string;name:string}>`SELECT file_id,name FROM board_assets WHERE owner_key=${actor.key} AND NOT hidden AND size=${bytes} AND media=${upload.media} AND ((${digest}::text IS NOT NULL AND client_sha256=${digest}) OR lower(name)=lower(${name})) LIMIT 1`;
        if(duplicate)return json({duplicate:true,name:duplicate.name,fileId:duplicate.file_id},200);
      }
      const board=typeof body.boardId==='string'&&body.boardId?body.boardId:null;
      if(board&&(!UUID.test(board)||!(await ownedBoard(actor,board))))return fail('Board not found',404);
      // Atomic per-user storage reservation. No client may use an unbounded V1 signature.
      const [reserved]=await q<{id:string}>`WITH budget AS (
        INSERT INTO board_upload_usage(owner_key,owner_name,reserved_bytes)
        VALUES(${actor.key},${actor.username},${bytes})
        ON CONFLICT(owner_key) DO UPDATE SET reserved_bytes=board_upload_usage.reserved_bytes+EXCLUDED.reserved_bytes
        WHERE board_upload_usage.enabled AND board_upload_usage.reserved_bytes+EXCLUDED.reserved_bytes<=board_upload_usage.quota
        RETURNING owner_key
      )
      INSERT INTO board_upload_sessions(id,owner_key,path,name,mime,media,bytes,expires_at,board_id,client_sha256)
      SELECT ${id}::uuid,owner_key,${upload.path},${name},${mime},${upload.media},${bytes},now()+interval '24 hours',${board}::uuid,${digest} FROM budget
      RETURNING id::text`;
      if(!reserved)return fail('Uploads disabled or storage quota reached',403);
      const to=await route(bytes,mime);
      if(to.r2){const g=await grantR2(id,upload.path,mime,bytes);return json({id,url:g.url,headers:g.headers,fileId:r2FileId(id)});}
      if(to.only){ // a video, and R2 can't take it: give the reserved room back
        await q`WITH gone AS (DELETE FROM board_upload_sessions WHERE id=${id}::uuid AND file_id IS NULL RETURNING owner_key,bytes)
          UPDATE board_upload_usage u SET reserved_bytes=greatest(0,u.reserved_bytes-gone.bytes) FROM gone WHERE u.owner_key=gone.owner_key`;
        return fail('Videos can’t be uploaded right now. Pictures still work',507);
      }
      // ImageKit Upload V2 signs all non-file multipart fields. The browser cannot
      // change the path, private flag, overwrite policy or provider size/type checks.
      const token=await new SignJWT(upload.fields).setProtectedHeader({alg:'HS256',typ:'JWT',kid:publicKey})
        .setIssuedAt().setExpirationTime('50m').sign(new TextEncoder().encode(privateKey));
      return json({id,url:'https://upload.imagekit.io/api/v2/files/upload',fields:{...upload.fields,token}});
    }
    if(body.op==='refused'){
      // ImageKit turned the file down: the same reservation may go to R2 instead
      const id=typeof body.id==='string'&&UUID.test(body.id)?body.id:'';
      const [s]=id?await q<Reservation>`SELECT * FROM board_upload_sessions WHERE id=${id}::uuid AND owner_key=${actor.key} AND file_id IS NULL AND expires_at>now()`:[];
      if(!s)return fail('Upload reservation expired or unavailable',404);
      if(!(await route(Number(s.bytes),s.mime,true)).r2)return fail('No storage has room for this file',507);
      const g=await grantR2(id,s.path,s.mime,Number(s.bytes));
      return json({id,url:g.url,headers:g.headers,fileId:r2FileId(id)});
    }
    if(body.op!=='complete')return fail('Unknown operation');
    const id=typeof body.id==='string'?body.id:'',fileId=typeof body.fileId==='string'?body.fileId:'';
    if(!UUID.test(id)||!FILE_ID.test(fileId))return fail('Invalid upload');
    const [s]=await q<Reservation>`SELECT * FROM board_upload_sessions WHERE id=${id}::uuid AND owner_key=${actor.key} AND expires_at>now()`;
    if(!s)return fail('Upload reservation expired or unavailable',404);
    if(s.file_id)return s.file_id===fileId?json({ok:true,fileId}):fail('Upload already completed',409);
    if(fileId===r2FileId(id)){
      const g=gallery()?.g,b=r2();if(!g||!b)return fail('Media storage unavailable',503);
      await g.places.sync(0);
      if(!g.places.get(fileId)){
        const stored=r2Name(id,s.path,s.mime);
        const got=await receiveR2(stored,b.identity,Number(s.bytes),s.mime,{width:body.width,height:body.height});
        await g.places.put({id:fileId,folder:dirOf(s.path),name:baseOf(s.path),real:got.real,data:got.data,settled:true});
        await claimed(stored);
      }
    }
    // Never trust the client-provided response metadata or take ownership of an existing file.
    const f=await ikx(ik).getFileDetails(fileId) as IKFile;
    if(f.fileId!==fileId||f.filePath!==s.path||f.isPrivateFile!==true||Number(f.size)!==Number(s.bytes)||mediaOf(f)!==s.media)
      return fail('Provider validation failed. The file has not been added to your library.',409);
    const [done]=await q<{file_id:string}>`WITH claim AS (
      UPDATE board_upload_sessions SET file_id=${fileId} WHERE id=${id}::uuid AND owner_key=${actor.key} AND file_id IS NULL AND expires_at>now()
      RETURNING *
    ), created AS (
      INSERT INTO board_assets(file_id,owner_key,owner_name,path,name,media,size,width,height,client_sha256)
      SELECT file_id,owner_key,${actor.username},path,name,media,bytes,${dim(f.width)},${dim(f.height)},client_sha256 FROM claim RETURNING file_id
    ), attach AS (
      INSERT INTO board_items(board_id,file_id,source)
      SELECT b.id,c.file_id,'personal' FROM claim c JOIN boards b ON b.id=c.board_id AND b.owner_key=c.owner_key AND NOT b.hidden AND b.deleted_at IS NULL
      JOIN created a ON a.file_id=c.file_id ON CONFLICT DO NOTHING
    ) SELECT file_id FROM created`;
    if(!done){
      const [retry]=await q<Reservation>`SELECT * FROM board_upload_sessions WHERE id=${id}::uuid AND owner_key=${actor.key}`;
      if(retry?.file_id!==fileId)return fail('Could not complete upload',409);
    }
    return json({ok:true,fileId});
  }catch(e){console.error('[personal upload]',e);return fail('Upload could not be completed. Keep the reservation for administrator review.',500);}
}
