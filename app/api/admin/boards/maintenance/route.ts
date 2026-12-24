import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {q} from '@/lib/db';
import {ensureBoardTables} from '@/lib/boards';
import {ikClient,ikx,mediaOf,dim,folderOf,isTrashPath,type IKFile} from '@/lib/imagekit';
import {allFiles} from '@/lib/library';
import {UUID,FILE_ID,validBoardMutation,isPersonalPath,PERSONAL_ROOT} from '@/lib/board-policy';
import {logEvent} from '@/lib/log';
import {clientIp} from '@/lib/ip';
import {filesIn,pool} from '@/lib/walk';
import {canSee} from '@/lib/users';
import {rootPlan} from '@/lib/media-organise';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>json({error},status);
type Pending={id:string;owner_key:string;path:string;name:string;bytes:number|string;media:string;expires_at:string};
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(v?.role!=='admin')return fail('Forbidden',403);
  await ensureBoardTables();
  const p=req.nextUrl.searchParams,mode=p.get('mode');
  if(mode==='quota'){
    const rows=await q<{owner_key:string;owner_name:string;reserved_bytes:string;minimum:string}>`
      WITH sessions AS (SELECT owner_key,sum(bytes) AS bytes FROM board_upload_sessions GROUP BY owner_key),
      unmatched AS (SELECT a.owner_key,sum(a.size) AS bytes FROM board_assets a WHERE NOT EXISTS(SELECT 1 FROM board_upload_sessions s WHERE s.file_id=a.file_id AND s.owner_key=a.owner_key) GROUP BY a.owner_key)
      SELECT u.owner_key,u.owner_name,u.reserved_bytes,(coalesce(s.bytes,0)+coalesce(a.bytes,0)) AS minimum
      FROM board_upload_usage u LEFT JOIN sessions s USING(owner_key) LEFT JOIN unmatched a USING(owner_key)
      WHERE u.reserved_bytes<>coalesce(s.bytes,0)+coalesce(a.bytes,0) ORDER BY u.owner_key LIMIT 100`;
    return json({rows});
  }
  if(mode==='manifest'){
    const rate=await takeRateLimit('board-manifest',v.username,20,60);if(!rate.allowed)return limited(rate.retryAfter);
    const folder=p.get('folder')||'',skip=Math.min(100000,Math.max(0,parseInt(p.get('skip')||'0',10)||0));
    if(!folder.startsWith('/')||isTrashPath(folder)||!canSee(v.folders,folder))return fail('Folder unavailable',403);
    const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
    const page=await filesIn(ik,folder,{skip,limit:500});
    const items=page.files.filter(f=>folderOf(f.filePath)===folder).map(f=>({fileId:f.fileId,path:f.filePath,name:f.name,size:f.size??null,private:f.isPrivateFile??null,plannedBasename:f.name,proposedRootPath:rootPlan(f.fileId,f.name),logicalFolder:folder,rollbackPath:f.filePath}));
    return json({folder,skip,items,nextSkip:page.raw===500?skip+500:null,readOnly:true,note:'Page of provider inventory; does not authorise a move. Paths and IDs must remain stable until ACL and link migration is validated.'});
  }
  if(mode==='matches'){
    const rate=await takeRateLimit('board-reconcile-scan',v.username,8,60);if(!rate.allowed)return limited(rate.retryAfter);
    const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
    const skip=Math.min(100000,Math.max(0,parseInt(p.get('skip')||'0',10)||0));
    const pending=await q<Pending>`SELECT * FROM board_upload_sessions WHERE file_id IS NULL ORDER BY created_at DESC,id LIMIT 50 OFFSET ${skip}`;
    const byPath=new Map(pending.map(s=>[s.path,s])),matches:Record<string,string>={};
    let examined=0;
    for(let offset=0;offset<3000;offset+=1000){
      const batch=await ik.listFiles({path:PERSONAL_ROOT,type:'file',sort:'DESC_CREATED',skip:offset,limit:1000} as never) as unknown as IKFile[];
      examined+=batch.length;
      for(const f of batch){const s=byPath.get(f.filePath);if(s&&f.fileId&&Number(f.size)===Number(s.bytes)&&mediaOf(f)===s.media)matches[s.id]=f.fileId;}
      if(batch.length<1000||Object.keys(matches).length===pending.length)break;
    }
    return json({matches,examined,note:'Matched candidates only. Recovery rechecks actual provider details. Unmatched reservations are not released.'});
  }
  if(mode==='inventory'){
    const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
    // Read-only assessment. Existing folder ACLs still rely on paths, so this cannot move files.
    const files=await allFiles(ik),folders=new Map<string,number>(),names=new Map<string,number>();
    for(const f of files){const p=folderOf(f.filePath);folders.set(p,(folders.get(p)||0)+1);const name=f.name.toLowerCase();names.set(name,(names.get(name)||0)+1);}
    return json({count:files.length,collisions:[...names.values()].filter(n=>n>1).length,folders:[...folders].map(([path,count])=>({path,count})).sort((a,b)=>a.path.localeCompare(b.path)),note:'Read-only inventory of the existing cached library traversal. Not a complete migration manifest.'});
  }
  const skip=Math.max(0,Math.min(100000,parseInt(req.nextUrl.searchParams.get('skip')||'0',10)||0));
  const rows=await q<Pending>`SELECT id::text,owner_key,path,name,bytes,media,expires_at FROM board_upload_sessions WHERE file_id IS NULL ORDER BY created_at DESC,id LIMIT 51 OFFSET ${skip}`;
  return json({sessions:rows.slice(0,50),more:rows.length>50});
 }catch(e){console.error('[board maintenance]',e);return fail('Could not load maintenance',500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return fail('Invalid request',403);
 try{
  const v=await getViewer(req);if(v?.role!=='admin')return fail('Forbidden',403);
  await ensureBoardTables();
  const b=await req.json() as Record<string,unknown>,id=String(b.id),file=String(b.fileId);
  if(b.op==='validate_plan'){
    const rate=await takeRateLimit('board-migration-validate',v.username,8,60);if(!rate.allowed)return limited(rate.retryAfter);
    const input=b.items;
    if(!Array.isArray(input)||!input.length||input.length>10)return fail('Validate 1–10 manifest entries at a time');
    const parsed=input.map(x=>x&&typeof x==='object'?{fileId:x.fileId,path:x.path,proposedRootPath:x.proposedRootPath}:null);
    if(parsed.some(x=>!x||typeof x.fileId!=='string'||!FILE_ID.test(x.fileId)||typeof x.path!=='string'||!x.path.startsWith('/')||isTrashPath(x.path)||typeof x.proposedRootPath!=='string'))return fail('Invalid manifest entry');
    const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
    const results:{fileId:string;status:string;proposedRootPath:string}[]=[];
    await pool(parsed,3,async e=>{
      if(!e)return;
      const f=await ikx(ik).getFileDetails(e.fileId).catch(()=>null) as IKFile|null;
      if(!f||f.fileId!==e.fileId||f.filePath!==e.path||!canSee(v.folders,folderOf(f.filePath))){results.push({fileId:e.fileId,status:'changed-or-unavailable',proposedRootPath:e.proposedRootPath});return;}
      const expected=rootPlan(f.fileId,f.name);
      results.push({fileId:e.fileId,status:expected===e.proposedRootPath?'source-verified':'plan-mismatch',proposedRootPath:expected});
    });
    return json({results,readOnly:true,note:'Source identity only. Target conflicts, folder ACL remapping, shares and rollback are not certified. No moves authorised.'});
  }
  if(b.op==='repair_quota'){
    const owner=String(b.ownerKey||'');if(!/^(u:[0-9]+|a:[^\s]{1,100})$/.test(owner))return fail('Invalid account');
    // Increase-only: a concurrent reservation cannot be lost and unresolved sessions still count.
    const rows=await q`WITH minimum AS (
      SELECT coalesce((SELECT sum(bytes) FROM board_upload_sessions WHERE owner_key=${owner}),0)
      +coalesce((SELECT sum(a.size) FROM board_assets a WHERE a.owner_key=${owner} AND NOT EXISTS(SELECT 1 FROM board_upload_sessions s WHERE s.file_id=a.file_id AND s.owner_key=a.owner_key)),0) AS bytes
    ) UPDATE board_upload_usage u SET reserved_bytes=greatest(u.reserved_bytes,m.bytes) FROM minimum m WHERE u.owner_key=${owner} AND u.reserved_bytes<m.bytes RETURNING u.reserved_bytes`;
    await logEvent({actor:v.username,action:'board_quota_reconciled',target:owner,detail:'increase-only',ip:clientIp(req)});
    return json({ok:true,changed:rows.length});
  }
  if(b.op!=='recover'||!UUID.test(id)||!FILE_ID.test(file))return fail('Invalid recovery request');
  const [s]=await q<Pending>`SELECT * FROM board_upload_sessions WHERE id=${id}::uuid AND file_id IS NULL`;
  if(!s||!isPersonalPath(s.path))return fail('Reservation unavailable',404);
  const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
  const f=await ikx(ik).getFileDetails(file) as IKFile;
  if(f.fileId!==file||f.filePath!==s.path||f.isPrivateFile!==true||Number(f.size)!==Number(s.bytes)||mediaOf(f)!==s.media)return fail('Provider details do not match this reservation',409);
  // Recover an expired or interrupted registration, without uploading again or changing quota.
  const rows=await q`WITH claimed AS (
    UPDATE board_upload_sessions SET file_id=${file} WHERE id=${id}::uuid AND file_id IS NULL AND EXISTS(SELECT 1 FROM board_upload_usage u WHERE u.owner_key=board_upload_sessions.owner_key) RETURNING *
  ), asset AS (
    INSERT INTO board_assets(file_id,owner_key,owner_name,path,name,media,size,width,height,client_sha256)
    SELECT c.file_id,c.owner_key,u.owner_name,c.path,c.name,c.media,c.bytes,${dim(f.width)},${dim(f.height)},c.client_sha256
    FROM claimed c JOIN board_upload_usage u ON u.owner_key=c.owner_key RETURNING file_id
  ), attached AS (
    INSERT INTO board_items(board_id,file_id,source)
    SELECT b.id,c.file_id,'personal' FROM claimed c JOIN asset a ON a.file_id=c.file_id JOIN boards b ON b.id=c.board_id AND b.owner_key=c.owner_key AND NOT b.hidden AND b.deleted_at IS NULL ON CONFLICT DO NOTHING
  ) SELECT file_id FROM asset`;
  if(!rows.length)return fail('Reservation already processed or usage record unavailable',409);
  await logEvent({actor:v.username,action:'board_upload_recovered',target:id,detail:file,ip:clientIp(req)});
  return json({ok:true});
 }catch(e){console.error('[board recovery]',e);return fail('Recovery failed; reservation retained',500);}
}
