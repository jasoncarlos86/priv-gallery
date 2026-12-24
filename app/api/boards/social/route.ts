import {NextResponse,type NextRequest} from 'next/server';
import {getViewer,isEnvAdmin} from '@/lib/users';
import {q} from '@/lib/db';
import {ikClient} from '@/lib/imagekit';
import {actorFor,ensureBoardTables,publishedAsset,assetDetails,boardMedia,boardSummary,ownerActive,type Board,type Asset} from '@/lib/boards';
import {UUID,FILE_ID,validBoardMutation} from '@/lib/board-policy';
import {takeRateLimit,limited} from '@/lib/rate-limit';
import {pool} from '@/lib/walk';
import {mayContribute} from '@/lib/social-policy';
import {forYou} from '@/lib/recommend';
import {lockedIdsFor} from '@/lib/filelocks';
import {literalLike} from '@/lib/media-organise';
import {mediaAccessFor} from '@/lib/media-access';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>json({error},status);
const str=(v:unknown,n=100)=>typeof v==='string'?v.trim().slice(0,n):'';
type Published=Asset & {origin:string;owner_name:string;board_name:string;followed:boolean;saved:boolean;creator_rank:number|string;visual_rank:number|string};
async function member(name:string) {
  const [u]=await q<{id:number;username:string}>`SELECT id,username FROM gallery_users WHERE lower(username)=lower(${name}) AND status='active' AND NOT restricted AND (expires_at IS NULL OR expires_at>now())`;
  return u ? {key:'u:'+u.id,username:u.username}:isEnvAdmin(name)?{key:'a:'+name.toLowerCase(),username:name}:null;
}
export async function GET(req:NextRequest){
 try{
  const v=await getViewer(req);if(!v)return fail('Sign in required',401);
  const a=actorFor(v);if(!a.writable)return fail('Member access required',403);
  await ensureBoardTables();
  const rate=await takeRateLimit('social-read',a.key,90,60);if(!rate.allowed)return limited(rate.retryAfter);
  const p=req.nextUrl.searchParams,mode=p.get('mode')||'discover',skip=Math.max(0,Math.min(10000,parseInt(p.get('skip')||'0',10)||0)),term=literalLike(p.get('q')||'');
  if(mode==='targets'){
    const rows=await q<Board>`SELECT b.* FROM boards b WHERE NOT b.hidden AND b.deleted_at IS NULL AND (b.owner_key=${a.key} OR (b.visibility='shared' AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${a.key} AND m.editor))) ORDER BY b.updated_at DESC LIMIT 200`;
    const visible=(await Promise.all(rows.map(async b=>b.owner_key===a.key||await ownerActive(b)?b:null))).filter((b):b is Board=>!!b);
    return json({boards:visible.map(b=>boardSummary(b,a))});
  }
  if(mode==='profile'||mode==='myprofile'){
    const user=mode==='myprofile'?{key:a.key,username:a.username}:await member(str(p.get('user')));
    if(!user)return fail('Member unavailable',404);
    const key=user.key;
    const [follow]=await q`SELECT 1 FROM board_follows WHERE follower_key=${a.key} AND target_key=${key}`;
    const boards=await q<Board>`SELECT * FROM boards WHERE owner_key=${key} AND visibility='community' AND NOT hidden AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT 48 OFFSET ${skip}`;
    if(!boards.length&&skip===0&&a.key!==key)return fail('No published boards',404);
    const [profile]=await q<{display_name:string;bio:string}>`SELECT display_name,bio FROM board_profiles WHERE owner_key=${key}`;
    return json({profile:{username:user.username,displayName:profile?.display_name||user.username,bio:profile?.bio||'',following:!!follow,self:key===a.key},boards:boards.map(b=>boardSummary(b,a)),nextSkip:boards.length===48?skip+48:null});
  }
  if(!['discover','following','foryou'].includes(mode))return fail('Unknown feed');
  const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
  // A direct owner publication is required. Select one source per asset to avoid repetitive pins.
  // SQL filters inactive registered owners before pagination; environment admins are checked below.
  const pageSize=mode==='foryou'?12:24;
  const tag=str(p.get('tag'),40).toLowerCase();
  const kind=p.get('kind')==='video'?'video':p.get('kind')==='image'?'image':'all';
  const legacyWork=mode==='foryou'&&!tag?(async()=>{
    const locked=await lockedIdsFor(v);
    const picks=(await forYou(ik,v.username,v.folders??null,kind,locked,'board-discovery')).filter(p=>p.file.name.toLowerCase().includes(str(req.nextUrl.searchParams.get('q')).toLowerCase()));
    const access=await mediaAccessFor(v,ik);
    const page=picks.slice(skip,skip+pageSize);
    const result:(Record<string,unknown>|null)[]=page.map(()=>null);
    await pool(page.map((pick,i)=>({pick,i})),4,async ({pick,i})=>{const f=await access.resolve(pick.file.fileId);if(f)result[i]={...boardMedia(ik,f,f.name,'legacy'),reason:pick.reason};});
    return {items:result.filter(Boolean),more:skip+pageSize<picks.length};
  })().catch(e=>{console.error('[legacy discovery]',e);return {items:[],more:false};}):Promise.resolve({items:[],more:false});
  const rows=await q<Published>`
   WITH interests AS (SELECT DISTINCT unnest(tags) AS tag FROM (SELECT tags FROM board_assets WHERE owner_key=${a.key} AND NOT hidden ORDER BY created_at DESC,file_id LIMIT 200) mine), candidates AS (
      SELECT DISTINCT ON (a.file_id) a.*, b.id::text AS origin,b.name AS board_name,
        EXISTS(SELECT 1 FROM board_follows f WHERE f.follower_key=${a.key} AND (f.target_key=a.owner_key OR f.target_key='b:'||b.id::text)) AS followed,
        EXISTS(SELECT 1 FROM board_items si JOIN boards sb ON sb.id=si.board_id WHERE si.file_id=a.file_id AND sb.owner_key=${a.key} AND sb.deleted_at IS NULL AND NOT sb.hidden) AS saved,
        (SELECT count(*) FROM interests t WHERE t.tag=ANY(a.tags)) AS interest_matches
      FROM board_assets a JOIN board_items i ON i.file_id=a.file_id AND i.source='personal' AND i.origin_board_id IS NULL
      JOIN boards b ON b.id=i.board_id AND b.owner_key=a.owner_key
      WHERE a.audience='community' AND NOT a.hidden AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL
        AND (a.owner_key LIKE 'a:%' OR EXISTS(SELECT 1 FROM gallery_users u WHERE 'u:'||u.id::text=a.owner_key AND u.status='active' AND NOT u.restricted AND (u.expires_at IS NULL OR u.expires_at>now())))
        AND (${kind==='all'} OR a.media=${kind})
        AND (${tag===''} OR a.tags @> ARRAY[${tag}]::text[])
        AND (a.name ILIKE ${term} OR b.name ILIKE ${term} OR b.description ILIKE ${term} OR a.owner_name ILIKE ${term} OR a.caption ILIKE ${term} OR array_to_string(a.tags,' ') ILIKE ${term})
      ORDER BY a.file_id,followed DESC,i.added_at DESC,b.id
   ), ranked AS (
     SELECT *,row_number() OVER(PARTITION BY owner_key ORDER BY followed DESC,saved ASC,created_at DESC,file_id) AS creator_rank,
     row_number() OVER(PARTITION BY coalesce(visual_hash,file_id) ORDER BY followed DESC,saved ASC,created_at DESC,file_id) AS visual_rank
     FROM candidates WHERE (${mode!=='following'} OR followed)
   ) SELECT * FROM ranked
   ORDER BY CASE WHEN ${mode==='foryou'} THEN
     (CASE WHEN followed THEN 0 ELSE 3 END)+(CASE WHEN saved THEN 5 ELSE 0 END)+least(creator_rank,100)*2+least(visual_rank-1,100)*8-least(interest_matches,4)*2
     ELSE 0 END,created_at DESC,file_id LIMIT ${pageSize} OFFSET ${skip}`;
  const items:(Record<string,unknown>|null)[]=rows.map(()=>null);
  await pool(rows.map((r,i)=>({r,i})),4,async({r,i})=>{
    // Revalidate publication and provider state before signing a delivery URL.
    const original=await publishedAsset(r.file_id,r.origin);if(!original)return;
    const f=await assetDetails(ik,original);if(!f)return;
    items[i]={...boardMedia(ik,f,r.name,'personal',r.audience,Number(r.size)),tags:original.tags??[],caption:original.caption??'',originBoard:r.origin,creator:r.owner_name,boardName:r.board_name,reason:r.followed?'From a member or board you follow':r.saved?'Previously saved':'Community discovery'};
  });
  const legacy=await legacyWork;
  const community=items.filter(Boolean),mixed:unknown[]=[];
  for(let i=0;i<Math.max(community.length,legacy.items.length);i++){if(legacy.items[i])mixed.push(legacy.items[i]);if(community[i])mixed.push(community[i]);}
  return json({items:mixed,nextSkip:rows.length===pageSize||legacy.more?skip+pageSize:null});
 }catch(e){console.error('[social read]',e);return fail('Could not load community',500);}
}
export async function POST(req:NextRequest){
 if(!validBoardMutation(req.headers))return fail('Invalid request origin or format',403);
 try{
  const v=await getViewer(req);if(!v)return fail('Sign in required',401);
  const a=actorFor(v);if(!a.writable)return fail('Member access required',403);
  await ensureBoardTables();
  const rate=await takeRateLimit('social-write',a.key,90,60);if(!rate.allowed)return limited(rate.retryAfter);
  const b=await req.json() as Record<string,unknown>,op=str(b.op),id=str(b.id);
  if(op==='update_profile'){
    const displayName=str(b.displayName,60),bio=str(b.bio,300);
    await q`INSERT INTO board_profiles(owner_key,display_name,bio) VALUES(${a.key},${displayName},${bio}) ON CONFLICT(owner_key) DO UPDATE SET display_name=EXCLUDED.display_name,bio=EXCLUDED.bio,updated_at=now()`;
    return json({ok:true});
  }
  if(op==='follow'||op==='unfollow'){
    const u=await member(str(b.username));if(!u||u.key===a.key)return fail('Member unavailable',404);
    if(op==='follow'&&!(await q`SELECT 1 FROM boards WHERE owner_key=${u.key} AND visibility='community' AND NOT hidden AND deleted_at IS NULL LIMIT 1`)[0])return fail('Member has no published boards',404);
    if(op==='follow')await q`INSERT INTO board_follows(follower_key,target_key) VALUES(${a.key},${u.key}) ON CONFLICT DO NOTHING`;
    else await q`DELETE FROM board_follows WHERE follower_key=${a.key} AND target_key=${u.key}`;
    return json({ok:true});
  }
  if(!UUID.test(id))return fail('Board unavailable',404);
  if(op==='follow_board'||op==='unfollow_board'){
    const [target]=await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND visibility='community' AND NOT hidden AND deleted_at IS NULL`;
    if(op==='follow_board'){
      if(!target||target.owner_key===a.key||!await ownerActive(target))return fail('Board unavailable',404);
      await q`INSERT INTO board_follows(follower_key,target_key) VALUES(${a.key},${'b:'+id}) ON CONFLICT DO NOTHING`;
    }else await q`DELETE FROM board_follows WHERE follower_key=${a.key} AND target_key=${'b:'+id}`;
    return json({ok:true});
  }
  if(op==='repin'){
    const file=str(b.fileId),origin=str(b.originBoard);
    if(!FILE_ID.test(file)||!UUID.test(origin)||origin===id)return fail('Choose a different board');
    const asset=await publishedAsset(file,origin);if(!asset)return fail('Original publication unavailable',404);
    const [target]=await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND NOT hidden AND deleted_at IS NULL`;
    if(!target||!(await ownerActive(target)))return fail('Board unavailable',404);
    const editor=!!(await q`SELECT 1 FROM board_members WHERE board_id=${id}::uuid AND member_key=${a.key} AND editor`)[0];
    if(!mayContribute(a,target,editor))return fail('Board unavailable',404);
    // All authorization conditions are repeated in the write; collaborators can only repin direct community publications.
    const [saved]=await q`INSERT INTO board_items(board_id,file_id,source,origin_board_id,added_by)
      SELECT t.id,a.file_id,'personal',o.id,${a.key} FROM boards t CROSS JOIN board_assets a
      JOIN board_items i ON i.file_id=a.file_id AND i.source='personal' AND i.origin_board_id IS NULL
      JOIN boards o ON o.id=i.board_id AND o.owner_key=a.owner_key
      WHERE t.id=${id}::uuid AND NOT t.hidden AND t.deleted_at IS NULL AND a.file_id=${file}
        AND o.id=${origin}::uuid AND NOT o.hidden AND o.deleted_at IS NULL AND o.visibility='community' AND NOT a.hidden AND a.audience='community'
        AND (t.owner_key=${a.key} OR (t.visibility='shared' AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=t.id AND m.member_key=${a.key} AND m.editor)))
      ON CONFLICT DO NOTHING RETURNING board_id`;
    if(!saved)return fail('Already saved or access changed',409);
    await q`UPDATE boards SET updated_at=now() WHERE id=${id}::uuid`;
    return json({ok:true});
  }
  if(op==='remove_repin'){
    const file=str(b.fileId);if(!FILE_ID.test(file))return fail('Invalid media');
    const removed=await q`DELETE FROM board_items i USING boards b WHERE i.board_id=b.id AND b.id=${id}::uuid AND i.file_id=${file}
      AND i.origin_board_id IS NOT NULL AND NOT b.hidden AND b.deleted_at IS NULL
      AND (b.owner_key=${a.key} OR (i.added_by=${a.key} AND b.visibility='shared' AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${a.key} AND m.editor))) RETURNING i.file_id`;
    return removed.length?json({ok:true}):fail('Item unavailable',404);
  }
  if(op==='editor'&&typeof b.editor==='boolean'){
    const rows=await q`UPDATE board_members m SET editor=${b.editor} FROM boards b WHERE m.board_id=b.id AND b.id=${id}::uuid AND b.owner_key=${a.key} AND b.visibility='shared' AND NOT b.hidden AND b.deleted_at IS NULL AND m.member_key=${str(b.member)} RETURNING m.member_key`;
    return rows.length?json({ok:true}):fail('Invitation unavailable',404);
  }
  return fail('Unknown operation');
 }catch(e){console.error('[social write]',e);return fail('Could not update community',500);}
}
