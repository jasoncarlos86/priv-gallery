import {NextResponse,type NextRequest} from 'next/server';
import {randomUUID} from 'node:crypto';
import {getViewer,isEnvAdmin} from '@/lib/users';
import {actorFor,ensureBoardTables,ownerActive,type Board} from '@/lib/boards';
import {q} from '@/lib/db';
import {UUID,validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic';
const json=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'private, no-store'}});
async function communityBoard(id:string){
 if(!UUID.test(id))return null;
 const [b]=await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND visibility='community' AND NOT hidden AND deleted_at IS NULL`;
 return b&&await ownerActive(b)?b:null;
}
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-discussion-read',a.key,90,60);if(!rate.allowed)return limited(rate.retryAfter);
  const id=req.nextUrl.searchParams.get('id')||'',skip=Math.max(0,Math.min(10000,parseInt(req.nextUrl.searchParams.get('skip')||'0',10)||0));
  const b=await communityBoard(id);if(!b)return json({error:'Board unavailable'},404);
  const [counts,rows]=await Promise.all([
   q<{likes:number;liked:boolean}>`SELECT count(*)::int AS likes,coalesce(bool_or(r.actor_key=${a.key}),false) AS liked FROM board_reactions r JOIN boards b ON b.id=r.board_id WHERE b.id=${id}::uuid AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL`,
   q<{id:string;actor_key:string;actor_name:string;body:string;created_at:string}>`SELECT c.id::text,c.actor_key,c.actor_name,c.body,c.created_at FROM board_comments c JOIN boards b ON b.id=c.board_id WHERE b.id=${id}::uuid AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL AND c.deleted_at IS NULL
   AND (c.actor_key LIKE 'a:%' OR EXISTS(SELECT 1 FROM gallery_users u WHERE 'u:'||u.id::text=c.actor_key AND u.status='active' AND NOT u.restricted AND (u.expires_at IS NULL OR u.expires_at>now()))) ORDER BY c.created_at DESC,c.id LIMIT 30 OFFSET ${skip}`
  ]);
  const comments=rows.filter(c=>!c.actor_key.startsWith('a:')||isEnvAdmin(c.actor_name)).map(c=>({id:c.id,author:c.actor_name,body:c.body,created:c.created_at,canRemove:c.actor_key===a.key||b.owner_key===a.key||a.role==='admin'}));
  return json({...counts[0],comments,nextSkip:rows.length===30?skip+30:null});
 }catch(e){console.error('[discussion read]',e);return json({error:'Could not load discussion'},500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-discussion-write',a.key,25,60);if(!rate.allowed)return limited(rate.retryAfter);
  const d=await req.json() as Record<string,unknown>,id=typeof d.id==='string'?d.id:'';
  const b=await communityBoard(id);if(!b)return json({error:'Board unavailable'},404);
  if(d.op==='like'&&typeof d.liked==='boolean'){
   if(d.liked)await q`INSERT INTO board_reactions(board_id,actor_key) SELECT id,${a.key} FROM boards WHERE id=${id}::uuid AND visibility='community' AND NOT hidden AND deleted_at IS NULL ON CONFLICT DO NOTHING`;
   else await q`DELETE FROM board_reactions WHERE board_id=${id}::uuid AND actor_key=${a.key}`;
  }else if(d.op==='comment'){
   const body=typeof d.body==='string'?d.body.trim():'';
   if(!body||body.length>1000)return json({error:'Comment must be 1–1000 characters'},400);
   const rows=await q`INSERT INTO board_comments(id,board_id,actor_key,actor_name,body) SELECT ${randomUUID()}::uuid,id,${a.key},${a.username},${body} FROM boards WHERE id=${id}::uuid AND visibility='community' AND NOT hidden AND deleted_at IS NULL RETURNING id`;
   if(!rows.length)return json({error:'Board unavailable'},409);
  }else if(d.op==='report_comment'){
   const comment=typeof d.commentId==='string'?d.commentId:'',reason=typeof d.reason==='string'?d.reason.trim():'';
   if(!UUID.test(comment)||!reason||reason.length>300)return json({error:'Enter a report reason of up to 300 characters'},400);
   const rows=await q`UPDATE board_comments c SET reported_at=coalesce(c.reported_at,now()),report_reason=coalesce(c.report_reason,${reason}) FROM boards b
   WHERE c.board_id=b.id AND b.id=${id}::uuid AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL AND c.id=${comment}::uuid AND c.deleted_at IS NULL AND c.actor_key<>${a.key} RETURNING c.id`;
   if(!rows.length)return json({error:'Comment unavailable'},404);
  }else if(d.op==='remove_comment'){
   const comment=typeof d.commentId==='string'?d.commentId:'';
   if(!UUID.test(comment))return json({error:'Invalid comment'},400);
   const rows=await q`UPDATE board_comments c SET deleted_at=now() FROM boards b WHERE c.board_id=b.id AND b.id=${id}::uuid AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL AND c.id=${comment}::uuid AND c.deleted_at IS NULL AND (c.actor_key=${a.key} OR b.owner_key=${a.key} OR ${a.role==='admin'}) RETURNING c.id`;
   if(!rows.length)return json({error:'Comment unavailable'},404);
  }else return json({error:'Invalid operation'},400);
  return json({ok:true});
 }catch(e){console.error('[discussion write]',e);return json({error:'Could not update discussion'},500);}
}
