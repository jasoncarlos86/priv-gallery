import { NextResponse,type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ensureBoardTables } from '@/lib/boards';
import { q } from '@/lib/db';
import { validBoardMutation, UUID, FILE_ID } from '@/lib/board-policy';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
export const runtime='nodejs';export const dynamic='force-dynamic';
const json=(x:unknown,status=200)=>NextResponse.json(x,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
  try{
    const v=await getViewer(req);if(v?.role!=='admin')return json({error:'Forbidden'},403);
    await ensureBoardTables();
    if(req.nextUrl.searchParams.get('mode')==='overview'){
      const [stats]=await q`SELECT
       (SELECT count(*)::int FROM boards WHERE deleted_at IS NULL AND NOT hidden) AS boards,
       (SELECT count(*)::int FROM boards WHERE deleted_at IS NULL AND NOT hidden AND visibility='community') AS community,
       (SELECT count(*)::int FROM board_assets WHERE NOT hidden) AS assets,
       (SELECT coalesce(sum(size),0) FROM board_assets) AS bytes,
       (SELECT count(*)::int FROM board_upload_sessions WHERE file_id IS NULL) AS pending,
       (SELECT count(*)::int FROM board_comments WHERE deleted_at IS NULL) AS comments,
       (SELECT count(*)::int FROM board_reactions) AS likes`;
      return json(stats);
    }
    const skip=Math.max(0,Math.min(100000,Number(req.nextUrl.searchParams.get('skip'))||0));
    const term=(req.nextUrl.searchParams.get('q')||'').slice(0,100),pattern='%'+term+'%';
    const tab=req.nextUrl.searchParams.get('tab');
    const [boards,assets,users,reports,comments]=await Promise.all([
      (!tab||tab==='boards')?q`SELECT id::text,name,owner_name,visibility,hidden,updated_at FROM boards WHERE deleted_at IS NULL AND (name ILIKE ${pattern} OR owner_name ILIKE ${pattern}) ORDER BY updated_at DESC LIMIT 50 OFFSET ${skip}`:Promise.resolve([]),
      (!tab||tab==='assets')?q`SELECT file_id,name,owner_name,media,size,audience,hidden FROM board_assets WHERE name ILIKE ${pattern} OR owner_name ILIKE ${pattern} ORDER BY created_at DESC LIMIT 50 OFFSET ${skip}`:Promise.resolve([]),
      (!tab||tab==='users')?q`SELECT u.id,u.username,coalesce(s.enabled,true) AS enabled,coalesce(s.quota,1073741824) AS quota,coalesce(s.reserved_bytes,0) AS used,
        (SELECT count(*)::int FROM board_upload_sessions t WHERE t.owner_key='u:'||u.id::text AND t.file_id IS NULL) AS unconfirmed
        FROM gallery_users u LEFT JOIN board_upload_usage s ON s.owner_key='u:'||u.id::text WHERE u.username ILIKE ${pattern} ORDER BY u.username LIMIT 50 OFFSET ${skip}`:Promise.resolve([]),
      (!tab||tab==='reports')?q`SELECT r.id::text,r.board_id::text,r.reason,r.created_at,b.name,b.owner_name FROM board_reports r JOIN boards b ON b.id=r.board_id WHERE NOT r.resolved ORDER BY r.created_at DESC LIMIT 50 OFFSET ${skip}`:Promise.resolve([]),
      (!tab||tab==='comments')?q`SELECT c.id::text,c.board_id::text,c.actor_name,c.body,c.report_reason,b.name FROM board_comments c JOIN boards b ON b.id=c.board_id WHERE c.reported_at IS NOT NULL AND c.deleted_at IS NULL ORDER BY c.reported_at DESC,c.id LIMIT 50 OFFSET ${skip}`:Promise.resolve([])
    ]);
    return json({boards,assets,users,reports,comments,more:[boards,assets,users,reports,comments].some(x=>x.length===50)});
  }catch(e){console.error('[board moderation]',e);return json({error:'Could not load boards'},500);}
}
export async function POST(req:NextRequest){
  if(!validBoardMutation(req.headers))return json({error:'Invalid request origin or format'},403);
  try{
    const v=await getViewer(req);if(v?.role!=='admin')return json({error:'Forbidden'},403);
    await ensureBoardTables();
    const b=await req.json() as Record<string,unknown>,op=String(b.op),id=String(b.id);
    if(op==='board'&&UUID.test(id)&&typeof b.hidden==='boolean')await q`UPDATE boards SET hidden=${b.hidden} WHERE id=${id}::uuid AND deleted_at IS NULL`;
    else if(op==='asset'&&FILE_ID.test(id)&&typeof b.hidden==='boolean')await q`UPDATE board_assets SET hidden=${b.hidden} WHERE file_id=${id}`;
    else if(op==='report'&&UUID.test(id))await q`UPDATE board_reports SET resolved=true WHERE id=${id}::uuid`;
    else if(op==='comment_dismiss'&&UUID.test(id))await q`UPDATE board_comments SET reported_at=NULL,report_reason=NULL WHERE id=${id}::uuid`;
    else if(op==='comment_remove'&&UUID.test(id))await q`UPDATE board_comments SET deleted_at=now() WHERE id=${id}::uuid AND deleted_at IS NULL`;
    else if(op==='quota'&&Number.isSafeInteger(Number(id))&&Number(id)>0&&typeof b.enabled==='boolean'&&Number.isSafeInteger(b.quota)&&Number(b.quota)>=0&&Number(b.quota)<=1024*1024*1024*100)
      await q`INSERT INTO board_upload_usage(owner_key,owner_name,enabled,quota)
      SELECT 'u:'||id::text,username,${b.enabled},${Number(b.quota)} FROM gallery_users WHERE id=${Number(id)}
      ON CONFLICT(owner_key) DO UPDATE SET enabled=EXCLUDED.enabled,quota=EXCLUDED.quota`;
    else return json({error:'Invalid operation'},400);
    await logEvent({actor:v.username,action:'board_moderation',target:id,detail:op,ip:clientIp(req)});
    return json({ok:true});
  }catch(e){console.error('[board moderation write]',e);return json({error:'Could not update'},500);}
}
