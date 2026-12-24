import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables,assetDetails,type Asset} from '@/lib/boards';
import {q} from '@/lib/db';
import {ikClient} from '@/lib/imagekit';
import {FILE_ID,validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
import {digestOriginal,MAX_VERIFY_BYTES} from '@/lib/verify-duplicate';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('personal-video-review',a.key,40,60);if(!rate.allowed)return limited(rate.retryAfter);
  // Bound the candidate set; same size is only a hint, never proof of identity.
  const rows=await q<{left_id:string;right_id:string;left_name:string;right_name:string;size:string}>`
    WITH videos AS (SELECT file_id,name,size FROM board_assets WHERE owner_key=${a.key} AND media='video' AND NOT hidden ORDER BY created_at DESC,file_id LIMIT 500)
    SELECT a.file_id AS left_id,b.file_id AS right_id,a.name AS left_name,b.name AS right_name,a.size
    FROM videos a JOIN videos b ON a.file_id<b.file_id AND a.size=b.size ORDER BY a.size,a.file_id,b.file_id LIMIT 30`;
  return json({pairs:rows,maxBytes:MAX_VERIFY_BYTES});
 }catch(e){console.error('[video review]',e);return json({error:'Could not load video review'},500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('personal-video-verify',a.key,12,3600);if(!rate.allowed)return limited(rate.retryAfter);
  const d=await req.json() as Record<string,unknown>,left=d.left,right=d.right,kind=d.kind==='image'?'image':'video';
  if(typeof left!=='string'||typeof right!=='string'||left===right||!FILE_ID.test(left)||!FILE_ID.test(right))return json({error:'Invalid media'},400);
  const rows=await q<Asset>`SELECT * FROM board_assets WHERE owner_key=${a.key} AND media=${kind} AND NOT hidden AND file_id=ANY(${[left,right]}::text[])`;
  if(rows.length!==2)return json({error:'Media unavailable'},404);
  const ik=ikClient();if(!ik)return json({error:'Storage unavailable'},503);
  const [l,r]=await Promise.all(rows.map(row=>assetDetails(ik,row)));
  if(!l||!r||!l.size||!r.size)return json({error:'Provider files unavailable'},404);
  if(l.size!==r.size)return json({result:'different'});
  if(l.size>MAX_VERIFY_BYTES)return json({result:'too-large'});
  const [x,y]=await Promise.all([digestOriginal(ik,l),digestOriginal(ik,r)]);
  return json({result:x===y?'identical':'different'});
 }catch(e){console.error('[video verify]',e);return json({error:'Could not verify complete original bytes'},500);}
}
