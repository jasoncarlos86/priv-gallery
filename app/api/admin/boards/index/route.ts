import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {ensureBoardTables} from '@/lib/boards';
import {q} from '@/lib/db';
import {ikClient} from '@/lib/imagekit';
import {runBoardIndex} from '@/lib/board-index';
import {validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 try{
  if((await getViewer(req))?.role!=='admin')return json({error:'Forbidden'},403);
  await ensureBoardTables();
  const rows=await q`SELECT media,count(*)::int total,count(CASE WHEN media='image' THEN visual_hash ELSE poster_hash END)::int indexed,
  count(*) FILTER (WHERE CASE WHEN media='image' THEN visual_hash IS NULL AND visual_checked_at>now()-interval '1 hour' ELSE poster_hash IS NULL AND poster_checked_at>now()-interval '1 hour' END)::int retrying
  FROM board_assets WHERE NOT hidden GROUP BY media ORDER BY media`;
  return json({rows,checkedAt:new Date().toISOString()});
 }catch{return json({error:'Index status unavailable'},503);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(v?.role!=='admin')return json({error:'Forbidden'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('admin-board-index',v.username,8,60);if(!rate.allowed)return limited(rate.retryAfter);
  const d=await req.json();if(d.kind!=='image'&&d.kind!=='video')return json({error:'Invalid media type'},400);
  const ik=ikClient();if(!ik)return json({error:'Storage unavailable'},503);
  return json(await runBoardIndex(ik,d.kind,null));
 }catch{return json({error:'Index batch failed'},500);}
}
