import { NextResponse, type NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getViewer, canSee } from '@/lib/users';
import { q } from '@/lib/db';
import { ikClient, folderOf, isTrashPath, mediaOf } from '@/lib/imagekit';
import { filesIn } from '@/lib/walk';
import { mediaAccessFor } from '@/lib/media-access';
import { actorFor, ensureBoardTables, ownerActive, boardSummary, ownedBoard, readBoardItems, assetDetails, boardMedia, usageFor, type Board, type Asset } from '@/lib/boards';
import { validBoardMutation, UUID, FILE_ID, isVisibility, mayReadBoard, type BoardActor } from '@/lib/board-policy';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import {literalLike} from '@/lib/media-organise';
import {pool} from '@/lib/walk';
import {parseBoardMove} from '@/lib/board-organise';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(error:string,status=400)=>json({error},status);
const str=(x:unknown,n=100)=>typeof x==='string'?x.trim().slice(0,n):'';
const skipOf=(x:string|null)=>Math.min(100000,Math.max(0,parseInt(x||'0',10)||0));
async function readable(b:Board, a:BoardActor) {
  const invited = b.visibility==='shared' && !!(await q`SELECT 1 FROM board_members WHERE board_id=${b.id}::uuid AND member_key=${a.key}`)[0];
  return mayReadBoard(a,b,invited) && (b.owner_key===a.key || await ownerActive(b));
}
export async function GET(req:NextRequest) {
  try {
    const v=await getViewer(req); if(!v) return fail('Sign in required',401);
    const a=actorFor(v); if(!a.writable) return fail('Boards are available to active members with saving access.',403);
    await ensureBoardTables();
    const p=req.nextUrl.searchParams, mode=p.get('mode')||'mine', id=p.get('id')||'', skip=skipOf(p.get('skip'));
    if(mode==='uploads'||mode==='media'||id){const rate=await takeRateLimit('board-media-read',a.key,90,60);if(!rate.allowed)return limited(rate.retryAfter);}
    const fileId=p.get('fileId')||'';
    if(fileId&&!FILE_ID.test(fileId))return fail('Media unavailable',404);
    if(mode==='media'&&!id){
      if(!fileId)return fail('Media unavailable',404);
      const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
      const [asset]=await q<Asset>`SELECT * FROM board_assets WHERE file_id=${fileId} AND owner_key=${a.key} AND NOT hidden`;
      const f=asset?await assetDetails(ik,asset):await (await mediaAccessFor(v,ik)).resolve(fileId);
      return f?json({items:[boardMedia(ik,f,asset?.name||f.name,asset?'personal':'legacy',asset?.audience,asset?Number(asset.size):undefined)],nextSkip:null}):fail('Media unavailable',404);
    }
    if(mode==='uploads'){
      const ik=ikClient(); if(!ik)return fail('Media storage unavailable',503);
      const term=literalLike(p.get('q')||''),tag=str(p.get('tag'),40).toLowerCase(),kind=p.get('kind')||'all';
      const rows=await q<Asset>`SELECT * FROM board_assets WHERE owner_key=${a.key} AND NOT hidden
        AND (${kind==='all'} OR media=${kind}) AND (${tag==='' } OR tags @> ARRAY[${tag}]::text[])
        AND (name ILIKE ${term} OR caption ILIKE ${term} OR array_to_string(tags,' ') ILIKE ${term}) ORDER BY created_at DESC,file_id LIMIT 24 OFFSET ${skip}`;
      const out:(ReturnType<typeof boardMedia>&{tags:string[];caption:string}|null)[]=rows.map(()=>null);
      await pool(rows.map((r,i)=>({r,i})),4,async({r,i})=>{const f=await assetDetails(ik,r);if(f)out[i]={...boardMedia(ik,f,r.name,'personal',r.audience,Number(r.size)),tags:r.tags??[],caption:r.caption??''};});
      const items=out.filter(Boolean);
      return json({items,nextSkip:rows.length===24?skip+24:null,usage:await usageFor(a)});
    }
    if(id){
      if(!UUID.test(id))return fail('Board not found',404);
      const [b]=await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND deleted_at IS NULL`;
      if(!b||!(await readable(b,a)))return fail('Board not found',404);
      const ik=ikClient(); if(!ik)return fail('Media storage unavailable',503);
      const members=b.owner_key===a.key?await q`SELECT member_key AS key,member_name AS name,editor FROM board_members WHERE board_id=${id}::uuid ORDER BY member_name`:[];
      const following=b.visibility==='community'&&!!(await q`SELECT 1 FROM board_follows WHERE follower_key=${a.key} AND target_key=${'b:'+id}`)[0];
      return json({board:{...boardSummary(b,a),following},members,...await readBoardItems(ik,v,a,b,fileId?0:skip,fileId||undefined)});
    }
    let list:Board[];
    if(mode==='community') list=await q<Board>`
      SELECT b.* FROM boards b WHERE b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL
      AND (b.name ILIKE ${'%'+str(p.get('q'),100)+'%'} OR b.description ILIKE ${'%'+str(p.get('q'),100)+'%'})
      ORDER BY b.updated_at DESC,b.id LIMIT 48 OFFSET ${skip}`;
    else if(mode==='shared')list=await q<Board>`SELECT b.* FROM boards b JOIN board_members m ON m.board_id=b.id WHERE m.member_key=${a.key} AND b.visibility='shared' AND NOT b.hidden AND b.deleted_at IS NULL ORDER BY b.updated_at DESC,b.id LIMIT 48 OFFSET ${skip}`;
    else list=await q<Board>`SELECT * FROM boards WHERE owner_key=${a.key} AND NOT hidden AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT 48 OFFSET ${skip}`;
    const visible=(await Promise.all(list.map(async b=>await readable(b,a)?b:null))).filter((b):b is Board=>!!b);
    const covers=new Map<string,string>();
    const ik=p.get('compact')==='1'?null:ikClient();
    if(ik&&visible.length){
      const first=visible.slice(0,12);
      const preview=await q<Asset & {board_id:string;source:'personal'|'legacy';board_owner:string;visibility:Board['visibility']}>`
        SELECT DISTINCT ON (i.board_id) i.board_id::text,i.source,i.file_id,b.owner_key AS board_owner,b.visibility,
          a.owner_key,a.path,a.name,a.media,a.size,a.width,a.height,a.audience,a.hidden,a.created_at
        FROM board_items i JOIN boards b ON b.id=i.board_id LEFT JOIN board_assets a ON a.file_id=i.file_id AND i.source='personal'
        WHERE i.origin_board_id IS NULL AND i.board_id=ANY(${first.map(b=>b.id)}::uuid[]) AND NOT b.hidden AND b.deleted_at IS NULL
        AND ((i.source='legacy' AND b.owner_key=${a.key}) OR (i.source='personal' AND a.media='image' AND NOT a.hidden AND a.owner_key=b.owner_key
          AND (b.owner_key=${a.key} OR (b.visibility='community' AND a.audience='community') OR (b.visibility='shared' AND a.audience IN ('shared','community') AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${a.key})))))
        ORDER BY i.board_id,(i.file_id=b.cover_file_id) DESC NULLS LAST,i.pinned_at DESC NULLS LAST,i.added_at DESC,i.file_id`;
      const legacy=preview.some(r=>r.source==='legacy')?await mediaAccessFor(v,ik):null;
      await Promise.all(preview.map(async r=>{
        const f=r.source==='legacy'?await legacy?.resolve(r.file_id):await assetDetails(ik,r);
        if(f&&mediaOf(f)==='image')covers.set(r.board_id,boardMedia(ik,f,f.name,r.source).thumb);
      }));
    }
    return json({boards:visible.map(b=>({...boardSummary(b,a),cover:covers.get(b.id)||null})),nextSkip:list.length===48?skip+48:null,usage:await usageFor(a)});
  } catch(e){console.error('[boards read]',e);return fail('Could not load boards',500);}
}
export async function POST(req:NextRequest){
  if(!validBoardMutation(req.headers))return fail('Invalid request origin or format',403);
  try{
    const v=await getViewer(req);if(!v)return fail('Sign in required',401);
    const a=actorFor(v);if(!a.writable)return fail('Saving access required',403);
    await ensureBoardTables();
    const rate=await takeRateLimit('boards-write',a.key,100,60);if(!rate.allowed)return limited(rate.retryAfter);
    const body=await req.json().catch(()=>null) as Record<string,unknown>|null;if(!body)return fail('Invalid request');
    const op=str(body.op),id=str(body.id),name=str(body.name),description=str(body.description,1000);
    if(op==='create'){
      if(!name||!isVisibility(body.visibility))return fail('Name and visibility required');
      const bid=randomUUID();
      const [b]=await q<Board>`INSERT INTO boards(id,owner_key,owner_name,name,description,visibility)
        SELECT ${bid}::uuid,${a.key},${a.username},${name},${description},${body.visibility}
        WHERE (SELECT count(*) FROM boards WHERE owner_key=${a.key} AND deleted_at IS NULL)<200 RETURNING *`;
      return b?json({board:boardSummary(b,a)}):fail('Board limit reached',409);
    }
    if(op==='import_collections'){
      // Atomic idempotent private snapshot: never delete or change existing collections.
      const rows=await q<{id:string}>`WITH made AS (
        INSERT INTO boards(id,owner_key,owner_name,name,visibility,legacy_list_id)
        SELECT gen_random_uuid(),${a.key},${a.username},left(name,100),'private',id::text FROM fav_lists WHERE owner=${v.username}
        ON CONFLICT(owner_key,legacy_list_id) DO NOTHING RETURNING id,legacy_list_id
      ), saved AS (
        INSERT INTO board_items(board_id,file_id,source)
        SELECT m.id,i.file_id,'legacy' FROM made m JOIN fav_items i ON i.list_id::text=m.legacy_list_id
        ON CONFLICT DO NOTHING RETURNING board_id
      ) SELECT id::text FROM made`;
      return json({imported:rows.length});
    }
    if(op==='import_folder'){
      const folder=str(body.folder,1000);
      if(!folder.startsWith('/')||isTrashPath(folder)||!canSee(v.folders,folder))return fail('Folder not accessible',403);
      const ik=ikClient();if(!ik)return fail('Media storage unavailable',503);
      const access=await mediaAccessFor(v,ik);
      // Repeated imports return the same private snapshot. Never update a board
      // the owner has since edited, published, or deleted.
      const key='folder:'+folder;
      const [existing]=await q<Board & {deleted_at:string|null}>`SELECT * FROM boards WHERE owner_key=${a.key} AND legacy_list_id=${key}`;
      if(existing)return !existing.hidden&&!existing.deleted_at?json({board:boardSummary(existing,a),existing:true}):fail('Imported board is no longer available',409);
      const files:string[]=[];
      for(let offset=0;offset<=10000;offset+=1000){
        const page=await filesIn(ik,folder,{skip:offset,limit:1000});
        for(const f of page.files)if(folderOf(f.filePath)===folder&&access.allows(f))files.push(f.fileId);
        if(page.raw<1000)break;
        if(offset===10000)return fail('Folder is too large for a single import');
      }
      const bid=randomUUID(),label=folder.split('/').filter(Boolean).pop()||'Library';
      const [b]=await q<Board>`WITH made AS (
        INSERT INTO boards(id,owner_key,owner_name,name,visibility,legacy_list_id)
        SELECT ${bid}::uuid,${a.key},${a.username},${label.slice(0,100)},'private',${key}
        WHERE (SELECT count(*) FROM boards WHERE owner_key=${a.key} AND deleted_at IS NULL)<200
        ON CONFLICT(owner_key,legacy_list_id) DO NOTHING RETURNING *
      ), saved AS (
        INSERT INTO board_items(board_id,file_id,source)
        SELECT made.id,x,'legacy' FROM made CROSS JOIN unnest(${files}::text[]) x ON CONFLICT DO NOTHING
      ) SELECT * FROM made`;
      if(b)return json({board:boardSummary(b,a)});
      const [again]=await q<Board>`SELECT * FROM boards WHERE owner_key=${a.key} AND legacy_list_id=${key} AND NOT hidden AND deleted_at IS NULL`;
      return again?json({board:boardSummary(again,a),existing:true}):fail('Board limit reached or imported board unavailable',409);
    }
    if(op==='asset_audience'){
      const fileId=str(body.fileId);if(!FILE_ID.test(fileId)||!isVisibility(body.audience))return fail('Invalid media or visibility');
      const r=await q`UPDATE board_assets SET audience=${body.audience} WHERE file_id=${fileId} AND owner_key=${a.key} AND NOT hidden RETURNING file_id`;
      return r.length?json({ok:true}):fail('Media not found',404);
    }
    if(!UUID.test(id))return fail('Board not found',404);
    if(op==='report'){
      const [b]=await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND deleted_at IS NULL`;
      if(!b||!(await readable(b,a)))return fail('Board not found',404);
      const reason=str(body.reason,500);if(!reason)return fail('Enter a reason');
      await q`INSERT INTO board_reports(id,board_id,reporter_key,reason) VALUES(${randomUUID()}::uuid,${id}::uuid,${a.key},${reason})`;return json({ok:true});
    }
    if(!await ownedBoard(a,id))return fail('Board not found',404);
    if(op==='reorder'){
      const move=parseBoardMove(body);if(!move)return fail('Invalid reorder request');
      // Rank all unpinned rows, including inaccessible references; never disclose them or change ACLs.
      // Preserve pinned rows and use a single atomic SQL statement.
      const rows=await q`WITH ranked AS (
        SELECT i.file_id,row_number() OVER(ORDER BY i.manual_order ASC NULLS FIRST,i.added_at DESC,i.file_id) AS pos
        FROM board_items i JOIN boards b ON b.id=i.board_id WHERE b.id=${id}::uuid AND b.owner_key=${a.key} AND NOT b.hidden AND b.deleted_at IS NULL AND i.pinned_at IS NULL
      ), target AS (
        SELECT pos FROM ranked WHERE file_id=${move.target} AND EXISTS(SELECT 1 FROM ranked WHERE file_id=${move.source})
      ), reordered AS (
        SELECT r.file_id,row_number() OVER(ORDER BY CASE WHEN r.file_id=${move.source} THEN t.pos::numeric+CASE WHEN ${move.after} THEN 0.5 ELSE -0.5 END ELSE r.pos::numeric END,r.file_id) AS pos
        FROM ranked r CROSS JOIN target t
      ), updated AS (UPDATE board_items i SET manual_order=r.pos FROM reordered r,boards b
        WHERE i.board_id=b.id AND b.id=${id}::uuid AND b.owner_key=${a.key} AND NOT b.hidden AND b.deleted_at IS NULL AND i.file_id=r.file_id AND i.pinned_at IS NULL RETURNING 1) SELECT 1 FROM updated LIMIT 1`;
      return rows.length?json({ok:true}):fail('Items unavailable or pinned',409);
    }
    if(op==='cover'||op==='pin_item'){
      const fileId=str(body.fileId);
      if(op==='cover'&&body.fileId===null){
        await q`UPDATE boards SET cover_file_id=NULL,updated_at=now() WHERE id=${id}::uuid AND owner_key=${a.key} AND NOT hidden AND deleted_at IS NULL`;
        return json({ok:true});
      }
      if(!FILE_ID.test(fileId))return fail('Invalid media');
      if(op==='pin_item'){
        if(typeof body.pinned!=='boolean')return fail('Invalid pin status');
        const r=await q`UPDATE board_items i SET pinned_at=CASE WHEN ${body.pinned} THEN now() ELSE NULL END FROM boards b WHERE b.id=i.board_id AND b.id=${id}::uuid AND b.owner_key=${a.key} AND NOT b.hidden AND b.deleted_at IS NULL AND i.file_id=${fileId} RETURNING i.file_id`;
        return r.length?json({ok:true}):fail('Item unavailable',404);
      }
      const [item]=await q<{source:'personal'|'legacy'}>`SELECT source FROM board_items WHERE board_id=${id}::uuid AND file_id=${fileId} AND origin_board_id IS NULL`;
      if(!item)return fail('Only original board items can be covers',404);
      const ik=ikClient();if(!ik)return fail('Storage unavailable',503);
      const [asset]=item.source==='personal'?await q<Asset>`SELECT * FROM board_assets WHERE file_id=${fileId} AND owner_key=${a.key} AND NOT hidden`:[];
      const f=item.source==='personal'?(asset?await assetDetails(ik,asset):null):await (await mediaAccessFor(v,ik)).resolve(fileId);
      if(!f||mediaOf(f)!=='image')return fail('Select an accessible image',403);
      await q`UPDATE boards b SET cover_file_id=${fileId},updated_at=now() WHERE b.id=${id}::uuid AND b.owner_key=${a.key} AND NOT b.hidden AND b.deleted_at IS NULL AND EXISTS(SELECT 1 FROM board_items i WHERE i.board_id=b.id AND i.file_id=${fileId} AND i.origin_board_id IS NULL)`;
      return json({ok:true});
    }
    if(op==='update'){
      if(!name||!isVisibility(body.visibility))return fail('Name and visibility required');
      await q`UPDATE boards SET name=${name},description=${description},visibility=${body.visibility},updated_at=now() WHERE id=${id}::uuid AND owner_key=${a.key} AND NOT hidden AND deleted_at IS NULL`;
    }else if(op==='delete'){
      await q`UPDATE boards SET deleted_at=now(),updated_at=now() WHERE id=${id}::uuid AND owner_key=${a.key} AND NOT hidden AND deleted_at IS NULL`;
    }else if(op==='add'||op==='remove'){
      const fileId=str(body.fileId);if(!FILE_ID.test(fileId))return fail('Invalid media');
      if(op==='remove'){
        await q`DELETE FROM board_items WHERE board_id=${id}::uuid AND file_id=${fileId}`;
        await q`UPDATE boards SET cover_file_id=NULL WHERE id=${id}::uuid AND owner_key=${a.key} AND cover_file_id=${fileId}`;
      }
      else {
        let source:'personal'|'legacy'='legacy';
        const [asset]=await q<Asset>`SELECT * FROM board_assets WHERE file_id=${fileId} AND owner_key=${a.key} AND NOT hidden`;
        if(asset)source='personal';
        else if(!(await (await mediaAccessFor(v)).resolve(fileId)))return fail('Media not accessible',403);
        await q`INSERT INTO board_items(board_id,file_id,source)
          SELECT id,${fileId},${source} FROM boards WHERE id=${id}::uuid AND owner_key=${a.key} AND NOT hidden AND deleted_at IS NULL ON CONFLICT DO NOTHING`;
      }
      await q`UPDATE boards SET updated_at=now() WHERE id=${id}::uuid AND owner_key=${a.key}`;
    }else if(op==='invite'){
      const user=str(body.username);
      const [member]=await q<{id:number;username:string}>`SELECT id,username FROM gallery_users WHERE lower(username)=lower(${user}) AND status='active' AND NOT restricted AND (expires_at IS NULL OR expires_at>now())`;
      if(!member||'u:'+member.id===a.key)return fail('Active member not found',404);
      await q`INSERT INTO board_members(board_id,member_key,member_name) VALUES(${id}::uuid,${'u:'+member.id},${member.username}) ON CONFLICT DO NOTHING`;
    }else if(op==='uninvite'){
      await q`DELETE FROM board_members WHERE board_id=${id}::uuid AND member_key=${str(body.member)}`;
    }else return fail('Unknown operation');
    return json({ok:true});
  }catch(e){console.error('[boards write]',e);return fail('Could not update board',500);}
}
