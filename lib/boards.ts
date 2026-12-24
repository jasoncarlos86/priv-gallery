import { q, ensureSchema } from './db';
import { isEnvAdmin, type Viewer } from './users';
import { type BoardActor, type BoardVisibility, type AssetAudience, isPersonalPath, mayReadBoardItem, DEFAULT_QUOTA } from './board-policy';
import { ikx, mediaOf, dim, type IKFile } from './imagekit';
import type ImageKit from 'imagekit';
import { mediaAccessFor } from './media-access';
import { pool } from './walk';
import {mayRepin} from './social-policy';

let schema: Promise<void> | null = null;
/** Additive tables; no destructive alteration to previous gallery tables. */
export function ensureBoardTables() {
  if (!schema) schema = (async () => {
    await ensureSchema();
    await q`CREATE TABLE IF NOT EXISTS boards (
      id UUID PRIMARY KEY, owner_key TEXT NOT NULL, owner_name TEXT NOT NULL,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'private'
      CHECK (visibility IN ('private','shared','community')), hidden BOOLEAN NOT NULL DEFAULT false,
      deleted_at TIMESTAMPTZ, legacy_list_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(owner_key,legacy_list_id))`;
    await q`ALTER TABLE boards ADD COLUMN IF NOT EXISTS cover_file_id TEXT`;
    await q`CREATE INDEX IF NOT EXISTS boards_owner_idx ON boards(owner_key,updated_at DESC)`;
    await q`CREATE INDEX IF NOT EXISTS boards_community_idx ON boards(visibility,updated_at DESC) WHERE NOT hidden`;
    await q`CREATE TABLE IF NOT EXISTS board_assets (
      file_id TEXT PRIMARY KEY, owner_key TEXT NOT NULL, owner_name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, media TEXT NOT NULL CHECK (media IN ('image','video')),
      size BIGINT NOT NULL, width INT, height INT, audience TEXT NOT NULL DEFAULT 'private'
      CHECK (audience IN ('private','shared','community')), hidden BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS client_sha256 TEXT`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS visual_hash TEXT`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS visual_checked_at TIMESTAMPTZ`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}'`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS caption TEXT NOT NULL DEFAULT ''`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS poster_hash TEXT`;
    await q`ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS poster_checked_at TIMESTAMPTZ`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_tags_idx ON board_assets USING GIN(tags)`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_pending_image_idx ON board_assets(visual_checked_at,created_at) WHERE media='image' AND NOT hidden AND visual_hash IS NULL`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_pending_video_idx ON board_assets(poster_checked_at,created_at) WHERE media='video' AND NOT hidden AND poster_hash IS NULL`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_visual_idx ON board_assets(owner_key,visual_checked_at) WHERE media='image' AND NOT hidden`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_digest_idx ON board_assets(owner_key,client_sha256) WHERE client_sha256 IS NOT NULL`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_owner_idx ON board_assets(owner_key,created_at DESC)`;
    await q`CREATE TABLE IF NOT EXISTS board_items (
      board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE, file_id TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('legacy','personal')), added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY(board_id,file_id))`;
    await q`ALTER TABLE board_items ADD COLUMN IF NOT EXISTS origin_board_id UUID REFERENCES boards(id) ON DELETE SET NULL`;
    await q`ALTER TABLE board_items ADD COLUMN IF NOT EXISTS added_by TEXT`;
    await q`ALTER TABLE board_items ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ`;
    await q`ALTER TABLE board_items ADD COLUMN IF NOT EXISTS manual_order BIGINT`;
    await q`CREATE INDEX IF NOT EXISTS board_items_manual_idx ON board_items(board_id,pinned_at DESC NULLS LAST,manual_order ASC NULLS FIRST,added_at DESC,file_id)`;
    await q`CREATE INDEX IF NOT EXISTS board_items_pin_idx ON board_items(board_id,pinned_at DESC NULLS LAST,added_at DESC,file_id)`;
    await q`CREATE INDEX IF NOT EXISTS board_items_file_idx ON board_items(file_id,board_id)`;
    await q`CREATE INDEX IF NOT EXISTS board_items_order_idx ON board_items(board_id,added_at DESC,file_id)`;
    await q`CREATE TABLE IF NOT EXISTS board_members (
      board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE, member_key TEXT NOT NULL, member_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(board_id,member_key))`;
    await q`ALTER TABLE board_members ADD COLUMN IF NOT EXISTS editor BOOLEAN NOT NULL DEFAULT false`;
    await q`CREATE TABLE IF NOT EXISTS board_reactions (
      board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE, actor_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(board_id,actor_key))`;
    await q`CREATE TABLE IF NOT EXISTS board_comments (
      id UUID PRIMARY KEY, board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      actor_key TEXT NOT NULL, actor_name TEXT NOT NULL, body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted_at TIMESTAMPTZ)`;
    await q`ALTER TABLE board_comments ADD COLUMN IF NOT EXISTS reported_at TIMESTAMPTZ`;
    await q`ALTER TABLE board_comments ADD COLUMN IF NOT EXISTS report_reason TEXT`;
    await q`CREATE INDEX IF NOT EXISTS board_comments_report_idx ON board_comments(reported_at DESC) WHERE reported_at IS NOT NULL AND deleted_at IS NULL`;
    await q`CREATE INDEX IF NOT EXISTS board_comments_order_idx ON board_comments(board_id,created_at DESC,id) WHERE deleted_at IS NULL`;
    await q`CREATE TABLE IF NOT EXISTS board_profiles (
      owner_key TEXT PRIMARY KEY, display_name TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await q`ALTER TABLE board_profiles ADD COLUMN IF NOT EXISTS activity_seen_at TIMESTAMPTZ`;
    await q`ALTER TABLE board_profiles ADD COLUMN IF NOT EXISTS saved_searches JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await q`CREATE INDEX IF NOT EXISTS board_reactions_recent_idx ON board_reactions(board_id,created_at DESC)`;
    await q`CREATE TABLE IF NOT EXISTS board_follows (
      follower_key TEXT NOT NULL, target_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY(follower_key,target_key), CHECK(follower_key<>target_key))`;
    await q`CREATE INDEX IF NOT EXISTS board_follows_target_idx ON board_follows(target_key)`;
    await q`CREATE INDEX IF NOT EXISTS board_members_member_idx ON board_members(member_key)`;
    await q`CREATE TABLE IF NOT EXISTS board_upload_usage (
      owner_key TEXT PRIMARY KEY, owner_name TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT true,
      quota BIGINT NOT NULL DEFAULT 1073741824, reserved_bytes BIGINT NOT NULL DEFAULT 0)`;
    await q`CREATE TABLE IF NOT EXISTS board_upload_sessions (
      id UUID PRIMARY KEY, owner_key TEXT NOT NULL, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      mime TEXT NOT NULL, media TEXT NOT NULL, bytes BIGINT NOT NULL, file_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, board_id UUID REFERENCES boards(id) ON DELETE SET NULL)`;
    await q`ALTER TABLE board_upload_sessions ADD COLUMN IF NOT EXISTS client_sha256 TEXT`;
    await q`CREATE INDEX IF NOT EXISTS board_upload_sessions_owner ON board_upload_sessions(owner_key,created_at DESC)`;
    await q`CREATE TABLE IF NOT EXISTS board_reports (
      id UUID PRIMARY KEY, board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      reporter_key TEXT NOT NULL, reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), resolved BOOLEAN NOT NULL DEFAULT false)`;
  })().catch(e => { schema = null; throw e; });
  return schema;
}
export const actorFor = (v: Viewer): BoardActor => ({
  key: v.role === 'admin' ? 'a:' + v.username.toLowerCase() : 'u:' + v.id,
  username: v.username, role: v.role, writable: !v.restricted && !v.pending && (v.role === 'admin' || Number.isSafeInteger(v.id))
});
export type Board = {id:string; owner_key:string; owner_name:string; name:string; description:string; visibility:BoardVisibility; hidden:boolean; updated_at:string;cover_file_id?:string|null};
export type Asset = {file_id:string; owner_key:string; path:string; name:string; media:'image'|'video'; size:number|string; width:number|null; height:number|null; audience:AssetAudience; hidden:boolean; created_at:string;tags?:string[];caption?:string};
export async function ownerActive(board: Board) {
  if (board.owner_key.startsWith('a:')) return isEnvAdmin(board.owner_name);
  const id = Number(board.owner_key.slice(2));
  if (!Number.isSafeInteger(id) || !board.owner_key.startsWith('u:')) return false;
  return !!(await q`SELECT 1 FROM gallery_users WHERE id = ${id} AND status='active' AND NOT restricted AND (expires_at IS NULL OR expires_at > now())`)[0];
}
export function boardSummary(board: Board, actor: BoardActor) {
  return { id: board.id, owner: board.owner_name, name: board.name, description: board.description, visibility: board.visibility, owned: board.owner_key === actor.key, updated: board.updated_at, ...(board.owner_key===actor.key?{coverFileId:board.cover_file_id??null}:{}) };
}
export async function ownedBoard(actor: BoardActor, id: string) {
  const [b] = await q<Board>`SELECT * FROM boards WHERE id=${id}::uuid AND owner_key=${actor.key} AND NOT hidden AND deleted_at IS NULL`;
  return b ?? null;
}
export async function usageFor(actor: BoardActor) {
  const [row] = await q<{enabled:boolean; quota:number|string; reserved_bytes:number|string}>`SELECT enabled,quota,reserved_bytes FROM board_upload_usage WHERE owner_key=${actor.key}`;
  return { enabled: actor.writable && (row?.enabled ?? true), quota: Number(row?.quota ?? DEFAULT_QUOTA), used: Number(row?.reserved_bytes ?? 0) };
}
export async function assetDetails(ik:ImageKit, row:Asset) {
  if (!isPersonalPath(row.path) || row.hidden) return null;
  const f = await ikx(ik).getFileDetails(row.file_id).catch(()=>null) as IKFile|null;
  if (!f || f.fileId !== row.file_id || f.filePath !== row.path || f.isPrivateFile !== true || mediaOf(f) !== row.media || Number(f.size) !== Number(row.size)) return null;
  return f;
}
/** Short bearer URL lifetime: prior URLs remain usable for at most five minutes. */
export function boardMedia(ik:ImageKit,f:IKFile,name:string,source:'legacy'|'personal',audience?:AssetAudience, size?:number) {
  const media = mediaOf(f);
  const url = (path:string, transformation?: Record<string,string>[]) => ik.url({path, signed:true, expireSeconds:300, ...(transformation ? {transformation}: {})} as never);
  return { id:f.fileId, name, source, audience, media, size:size ?? f.size ?? null, width:dim(f.width), height:dim(f.height),
    thumb: media === 'image' ? url(f.filePath,[{width:'480',quality:'65'}]) : media==='video'?url(f.filePath+'/ik-thumbnail.jpg',[{width:'480',quality:'65'}]):'', view:media === 'image' ? url(f.filePath,[{width:'2048',quality:'90',crop:'at_max'}]) : url(f.filePath,[{original:'true'}]) };
}
export type BoardItem = ReturnType<typeof boardMedia> & { originBoard?:string; creator?:string; ownAsset?:boolean; canRemove?:boolean; pinned?:boolean;tags?:string[];caption?:string };
/** Resolve only a direct publication by the asset owner. Reposts cannot form permission chains. */
export async function publishedAsset(fileId:string,origin:string) {
  const [r]=await q<Asset & {owner_name:string; origin_name:string}>`
    SELECT a.*,b.owner_name,b.name AS origin_name FROM board_assets a
    JOIN board_items i ON i.file_id=a.file_id AND i.source='personal' AND i.origin_board_id IS NULL
    JOIN boards b ON b.id=i.board_id AND b.owner_key=a.owner_key
    WHERE a.file_id=${fileId} AND b.id=${origin}::uuid AND a.audience='community'
      AND NOT a.hidden AND b.visibility='community' AND NOT b.hidden AND b.deleted_at IS NULL`;
  if(!r || !mayRepin(r,{owner_key:r.owner_key,visibility:'community',hidden:false},await ownerActive({owner_key:r.owner_key,owner_name:r.owner_name} as Board)))return null;
  return r;
}
export async function readBoardItems(ik:ImageKit,v:Viewer,actor:BoardActor,board:Board,skip:number,fileId?:string) {
  const rows = await q<Asset & {source:'legacy'|'personal';origin_board_id:string|null;added_by:string|null;owner_name:string;pinned_at:string|null}>`
    SELECT i.file_id,i.source,i.origin_board_id::text,i.added_by,i.pinned_at,a.owner_key,a.owner_name,a.path,a.name,a.media,a.size,a.width,a.height,a.audience,a.hidden,a.created_at,a.tags,a.caption
    FROM board_items i JOIN boards b ON b.id=i.board_id LEFT JOIN board_assets a ON a.file_id=i.file_id AND i.source='personal'
    WHERE NOT b.hidden AND b.deleted_at IS NULL AND i.board_id=${board.id}::uuid
    AND (${fileId??null}::text IS NULL OR i.file_id=${fileId??null})
    AND (${actor.key===board.owner_key} OR (i.source='personal' AND i.origin_board_id IS NOT NULL AND NOT a.hidden AND a.audience='community' AND (b.visibility='community' OR (b.visibility='shared' AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${actor.key})))) OR (i.source='personal' AND a.owner_key=${board.owner_key} AND NOT a.hidden
      AND ((b.visibility='community' AND a.audience='community') OR (b.visibility='shared' AND a.audience IN ('shared','community') AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${actor.key})))))
    ORDER BY i.pinned_at DESC NULLS LAST,i.manual_order ASC NULLS FIRST,i.added_at DESC,i.file_id LIMIT 24 OFFSET ${skip}`;
  const access = actor.key === board.owner_key && rows.some(r=>r.source==='legacy') ? await mediaAccessFor(v,ik) : null;
  const out: (BoardItem|null)[] = rows.map(()=>null);
  await pool(rows.map((r,index)=>({r,index})),4,async ({r,index})=>{
    if(r.origin_board_id) {
      const original=await publishedAsset(r.file_id,r.origin_board_id);
      if(!original)return;
      const f=await assetDetails(ik,original);
      if(f)out[index]={...boardMedia(ik,f,original.name,'personal',original.audience,Number(original.size)),originBoard:r.origin_board_id,creator:original.owner_name,tags:original.tags??[],caption:original.caption??'',ownAsset:actor.key===original.owner_key,canRemove:actor.key===board.owner_key||r.added_by===actor.key};
      return;
    }
    if (!mayReadBoardItem(actor,board,r)) return;
    if (r.source === 'legacy') {
      const f = await access?.resolve(r.file_id);
      if (f) out[index]=boardMedia(ik,f,f.name,'legacy');
    } else {
      const f = await assetDetails(ik,r);
      if(f) out[index]={...boardMedia(ik,f,r.name,'personal',r.audience,Number(r.size)),tags:r.tags??[],caption:r.caption??'',ownAsset:actor.key===r.owner_key,creator:r.owner_name,...(r.audience==='community'&&board.visibility==='community'?{originBoard:board.id}:{})};
    }
  });
  return {items:out.map((x,i)=>x?{...x,pinned:!!rows[i].pinned_at}:null).filter((x):x is BoardItem & {pinned:boolean}=>!!x),nextSkip:rows.length===24?skip+24:null};
}
