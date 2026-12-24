import type ImageKit from 'imagekit';
import {q} from './db';
import {assetDetails,type Asset} from './boards';
import {hashThumbnail} from './personal-visual';
import {thumbUrlFor} from './fingerprint';
import {pool} from './walk';
/** Atomic claim via UPDATE + SKIP LOCKED; a failed/stale claim retries after one hour.
 * Indexes only private provider-verified registered assets, no original video downloads. */
export async function runBoardIndex(ik:ImageKit,kind:'image'|'video',owner:string|null,limit=6){
 const rows=kind==='image'?await q<Asset>`
 WITH picked AS (SELECT file_id FROM board_assets WHERE media='image' AND NOT hidden AND visual_hash IS NULL
 AND (visual_checked_at IS NULL OR visual_checked_at<now()-interval '1 hour') AND (${owner}::text IS NULL OR owner_key=${owner})
 ORDER BY visual_checked_at NULLS FIRST,created_at,file_id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
 UPDATE board_assets a SET visual_checked_at=now() FROM picked p WHERE a.file_id=p.file_id RETURNING a.*`:
 await q<Asset>`
 WITH picked AS (SELECT file_id FROM board_assets WHERE media='video' AND NOT hidden AND poster_hash IS NULL
 AND (poster_checked_at IS NULL OR poster_checked_at<now()-interval '1 hour') AND (${owner}::text IS NULL OR owner_key=${owner})
 ORDER BY poster_checked_at NULLS FIRST,created_at,file_id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
 UPDATE board_assets a SET poster_checked_at=now() FROM picked p WHERE a.file_id=p.file_id RETURNING a.*`;
 let processed=0,failed=0;
 await pool(rows,3,async r=>{
  try{
   const f=await assetDetails(ik,r);if(!f)throw new Error('Unavailable');
   const url=kind==='image'?ik.url({path:f.filePath,signed:true,expireSeconds:120,transformation:[{width:'144',quality:'80'}]} as never):thumbUrlFor(ik,f.filePath,'video');
   const hash=await hashThumbnail(url);
   const saved=kind==='image'?await q`UPDATE board_assets SET visual_hash=${hash} WHERE file_id=${r.file_id} AND owner_key=${r.owner_key} AND path=${r.path} AND NOT hidden RETURNING file_id`:
   await q`UPDATE board_assets SET poster_hash=${hash} WHERE file_id=${r.file_id} AND owner_key=${r.owner_key} AND path=${r.path} AND NOT hidden RETURNING file_id`;
   if(saved.length)processed++;else failed++;
  }catch{failed++;}
 });
 return {claimed:rows.length,processed,failed};
}
