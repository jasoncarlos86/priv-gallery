import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {q} from '@/lib/db';
import {ensureBoardTables} from '@/lib/boards';
import {ikClient,ikx,mediaOf,dim,folderOf,type IKFile} from '@/lib/imagekit';
import {allFiles} from '@/lib/library';
import {UUID,FILE_ID,validBoardMutation,isPersonalPath} from '@/lib/board-policy';
import {logEvent} from '@/lib/log';
import {clientIp} from '@/lib/ip';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>json({error},status);
type Pending={id:string;owner_key:string;path:string;name:string;bytes:number|string;media:string;expires_at:string};
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(v?.role!=='admin')return fail('Forbidden',403);
  await ensureBoardTables();
  if(req.nextUrl.searchParams.get('mode')==='inventory'){
    const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
    // Read-only assessment. Existing folder ACLs still rely on paths, so this cannot move files.
    const files=await allFiles(ik),folders=new Map<string,number>();
    for(const f of files){const p=folderOf(f.filePath);folders.set(p,(folders.get(p)||0)+1);}
    return json({count:files.length,folders:[...folders].map(([path,count])=>({path,count})).sort((a,b)=>a.path.localeCompare(b.path)),note:'Read-only inventory of the existing cached library traversal. Not a complete migration manifest.'});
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
