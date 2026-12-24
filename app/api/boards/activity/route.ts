import {NextResponse,type NextRequest} from 'next/server';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables,ownerActive,type Board} from '@/lib/boards';
import {q} from '@/lib/db';
import {validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-activity',a.key,40,60);if(!rate.allowed)return limited(rate.retryAfter);
  // Only events on own boards or currently valid invitations; no comment bodies or media URLs.
  const rows=await q<Board&{event:string;at:string;who:string;event_id:string;unread:boolean}>`
  WITH events AS (
   SELECT b.*, 'comment' AS event,c.created_at AS at,u.username AS who,c.id::text AS event_id
   FROM boards b JOIN board_comments c ON c.board_id=b.id JOIN gallery_users u ON 'u:'||u.id::text=c.actor_key
   WHERE b.owner_key=${a.key} AND c.actor_key<>${a.key} AND c.deleted_at IS NULL AND b.visibility='community'
     AND u.status='active' AND NOT u.restricted AND (u.expires_at IS NULL OR u.expires_at>now())
   UNION ALL
   SELECT b.*, 'like',r.created_at,u.username,r.actor_key||':'||b.id::text
   FROM boards b JOIN board_reactions r ON r.board_id=b.id JOIN gallery_users u ON 'u:'||u.id::text=r.actor_key
   WHERE b.owner_key=${a.key} AND r.actor_key<>${a.key} AND b.visibility='community'
     AND u.status='active' AND NOT u.restricted AND (u.expires_at IS NULL OR u.expires_at>now())
   UNION ALL
   SELECT b.*, 'invite',m.created_at,b.owner_name,m.member_key||':'||b.id::text
   FROM boards b JOIN board_members m ON m.board_id=b.id
   WHERE m.member_key=${a.key} AND b.visibility='shared'
  ) SELECT e.*,e.at>coalesce((SELECT activity_seen_at FROM board_profiles WHERE owner_key=${a.key}),'-infinity'::timestamptz) AS unread
  FROM events e WHERE NOT e.hidden AND e.deleted_at IS NULL AND e.at>now()-interval '90 days'
  ORDER BY e.at DESC,e.event_id LIMIT 60`;
  const allowed=await Promise.all(rows.map(async r=>r.owner_key===a.key||await ownerActive(r)?r:null));
  const events=allowed.filter((r):r is NonNullable<typeof r>=>!!r).map(r=>({id:r.event+':'+r.event_id,boardId:r.id,name:r.name,who:r.who,event:r.event,at:r.at,unread:r.unread}));
  const unread=events.filter(x=>x.unread).length;
  return json(req.nextUrl.searchParams.get('count')==='1'?{unread}:{events,unread});
 }catch(e){console.error('[board activity]',e);return json({error:'Could not load activity'},500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-activity-write',a.key,20,60);if(!rate.allowed)return limited(rate.retryAfter);
  await q`INSERT INTO board_profiles(owner_key,activity_seen_at) VALUES(${a.key},now()) ON CONFLICT(owner_key) DO UPDATE SET activity_seen_at=now()`;
  return json({ok:true});
 }catch(e){console.error('[board activity seen]',e);return json({error:'Could not mark activity read'},500);}
}
