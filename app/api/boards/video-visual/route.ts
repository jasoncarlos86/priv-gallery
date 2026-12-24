import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables,assetDetails,boardMedia,type Asset} from '@/lib/boards';
import {q} from '@/lib/db';
import {ikClient} from '@/lib/imagekit';
import {validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
import {runBoardIndex} from '@/lib/board-index';
import {visualDistance} from '@/lib/personal-visual';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
type Row=Asset&{poster_hash:string};
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-video-visual',a.key,12,3600);if(!rate.allowed)return limited(rate.retryAfter);
  const ik=ikClient();if(!ik)return json({error:'Storage unavailable'},503);
  const scan=await runBoardIndex(ik,'video',a.key);
  const [stats]=await q<{total:number;indexed:number}>`SELECT count(*)::int total,count(poster_hash)::int indexed FROM board_assets WHERE owner_key=${a.key} AND media='video' AND NOT hidden`;
  const rows=await q<Row>`SELECT * FROM board_assets WHERE owner_key=${a.key} AND media='video' AND NOT hidden AND poster_hash IS NOT NULL ORDER BY created_at DESC,file_id LIMIT 300`;
  const pairs:{left:Row;right:Row;distance:number}[]=[];
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
   const l=rows[i],r=rows[j],distance=visualDistance({...l,visual_hash:l.poster_hash},{...r,visual_hash:r.poster_hash});
   if(distance!==null)pairs.push({left:l,right:r,distance});
  }
  pairs.sort((a,b)=>a.distance-b.distance);
  const matches=[];
  for(const p of pairs.slice(0,6)){
   const [l,r]=await Promise.all([assetDetails(ik,p.left),assetDetails(ik,p.right)]);
   if(l&&r)matches.push({left:boardMedia(ik,l,p.left.name,'personal'),right:boardMedia(ik,r,p.right.name,'personal'),distance:p.distance});
  }
  return json({...scan,...stats,compared:rows.length,matches});
 }catch(e){console.error('[video visual]',e);return json({error:'Video thumbnail scan failed'},500);}
}
