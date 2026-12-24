import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables} from '@/lib/boards';
import {FILE_ID,validBoardMutation} from '@/lib/board-policy';
import {normalizeTags} from '@/lib/media-organise';
import {q} from '@/lib/db';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-metadata',a.key,60,60);if(!rate.allowed)return limited(rate.retryAfter);
  const d=await req.json() as Record<string,unknown>;
  const tags=normalizeTags(d.tags),caption=typeof d.caption==='string'?d.caption.trim():null;
  if(typeof d.fileId!=='string'||!FILE_ID.test(d.fileId)||!tags||caption===null||caption.length>1000)return json({error:'Enter up to 20 tags (40 characters each) and a caption of up to 1000 characters'},400);
  const [row]=await q`UPDATE board_assets SET tags=${tags}::text[],caption=${caption} WHERE file_id=${d.fileId} AND owner_key=${a.key} AND NOT hidden RETURNING file_id`;
  return row?json({ok:true,tags,caption}):json({error:'Media unavailable'},404);
 }catch(e){console.error('[board metadata]',e);return json({error:'Could not save media details'},500);}
}
