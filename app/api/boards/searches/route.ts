import {NextResponse,type NextRequest} from 'next/server';
import {randomUUID} from 'node:crypto';
import {getViewer} from '@/lib/users';
import {actorFor,ensureBoardTables} from '@/lib/boards';
import {q} from '@/lib/db';
import {UUID,validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
export const runtime='nodejs',dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const [row]=await q<{saved_searches:unknown[]}>`SELECT saved_searches FROM board_profiles WHERE owner_key=${a.key}`;
  return json({searches:row?.saved_searches??[]});
 }catch{return json({error:'Saved searches unavailable'},500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return json({error:'Invalid request'},403);
 try{
  const v=await getViewer(req);if(!v)return json({error:'Sign in required'},401);
  const a=actorFor(v);if(!a.writable)return json({error:'Member access required'},403);
  await ensureBoardTables();
  const rate=await takeRateLimit('board-saved-search',a.key,30,60);if(!rate.allowed)return limited(rate.retryAfter);
  const d=await req.json();
  if(d.op==='remove'&&typeof d.id==='string'&&UUID.test(d.id)){
   await q`UPDATE board_profiles SET saved_searches=coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(saved_searches) x WHERE x->>'id'<>${d.id}),'[]'::jsonb) WHERE owner_key=${a.key}`;
   return json({ok:true});
  }
  if(d.op!=='create'||typeof d.name!=='string'||!d.name.trim()||d.name.length>60||typeof d.query!=='string'||d.query.length>100||typeof d.tag!=='string'||d.tag.length>40||!['uploads','discover','foryou','following'].includes(d.mode)||!['all','image','video'].includes(d.kind))return json({error:'Invalid saved filter'},400);
  const saved={id:randomUUID(),name:d.name.trim(),query:d.query.trim(),tag:d.tag.trim(),mode:d.mode,kind:d.kind};
  const rows=await q`INSERT INTO board_profiles(owner_key,saved_searches) VALUES(${a.key},${JSON.stringify([saved])}::jsonb)
    ON CONFLICT(owner_key) DO UPDATE SET saved_searches=board_profiles.saved_searches||EXCLUDED.saved_searches
    WHERE jsonb_array_length(board_profiles.saved_searches)<20 RETURNING owner_key`;
  return rows.length?json({ok:true}):json({error:'Maximum 20 saved filters'},409);
 }catch{return json({error:'Could not save filter'},500);}
}
