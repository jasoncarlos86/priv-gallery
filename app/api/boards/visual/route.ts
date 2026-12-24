import {NextResponse,type NextRequest} from 'next/server';
import {q} from '@/lib/db';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables,assetDetails,boardMedia,type Asset} from '@/lib/boards';
import {ikClient} from '@/lib/imagekit';
import {hashThumbnail,visualDistance,type Visual} from '@/lib/personal-visual';
import {validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
import {pool} from '@/lib/walk';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'private, no-store'}});
type Row=Asset&Visual;
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-visual',a.key,12,3600);if(!rate.allowed)return limited(rate.retryAfter);
  const ik=ikClient();if(!ik)return json({error:'Storage unavailable'},503);
  const rows=await q<Row>`SELECT * FROM board_assets WHERE owner_key=${a.key} AND media='image' AND NOT hidden AND visual_hash IS NULL AND (visual_checked_at IS NULL OR visual_checked_at<now()-interval '1 hour') ORDER BY created_at DESC,file_id LIMIT 6`;
  let processed=0,failed=0;
  await pool(rows,3,async r=>{
    try{
      const f=await assetDetails(ik,r);if(!f)throw new Error('Asset unavailable');
      const url=ik.url({path:f.filePath,signed:true,expireSeconds:120,transformation:[{width:'144',quality:'80'}]} as never);
      const hash=await hashThumbnail(url);
      await q`UPDATE board_assets SET visual_hash=${hash},visual_checked_at=now() WHERE file_id=${r.file_id} AND owner_key=${a.key} AND NOT hidden AND path=${r.path}`;processed++;
    }catch{failed++;await q`UPDATE board_assets SET visual_checked_at=now() WHERE file_id=${r.file_id} AND owner_key=${a.key}`;}
  });
  const [stats]=await q<{total:number;indexed:number}>`SELECT count(*)::int AS total,count(visual_hash)::int AS indexed FROM board_assets WHERE owner_key=${a.key} AND media='image' AND NOT hidden`;
  const indexed=await q<Row>`SELECT * FROM board_assets WHERE owner_key=${a.key} AND media='image' AND NOT hidden AND visual_hash IS NOT NULL ORDER BY created_at DESC,file_id LIMIT 300`;
  const candidates:{left:Row;right:Row;distance:number}[]=[];
  for(let i=0;i<indexed.length;i++)for(let j=i+1;j<indexed.length;j++){const distance=visualDistance(indexed[i],indexed[j]);if(distance!==null)candidates.push({left:indexed[i],right:indexed[j],distance});}
  candidates.sort((a,b)=>a.distance-b.distance||a.left.file_id.localeCompare(b.left.file_id)||a.right.file_id.localeCompare(b.right.file_id));
  const matches=[];
  for(const pair of candidates.slice(0,8)){
    const [l,r]=await Promise.all([assetDetails(ik,pair.left),assetDetails(ik,pair.right)]);
    if(l&&r)matches.push({left:boardMedia(ik,l,pair.left.name,'personal'),right:boardMedia(ik,r,pair.right.name,'personal'),distance:pair.distance});
  }
  return json({processed,failed,total:stats.total,indexed:stats.indexed,compared:indexed.length,matches});
 }catch(e){console.error('[board visual]',e);return json({error:'Visual scan failed'},500);}
}
