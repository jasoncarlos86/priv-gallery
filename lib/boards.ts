import { q, ensureSchema } from './db';
import { isEnvAdmin, type Viewer } from './users';
import { type BoardActor, type BoardVisibility, type AssetAudience, isPersonalPath, mayReadBoardItem, DEFAULT_QUOTA } from './board-policy';
import { ikx, mediaOf, dim, type IKFile } from './imagekit';
import type ImageKit from 'imagekit';
import { mediaAccessFor } from './media-access';
import { pool } from './walk';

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
    await q`CREATE INDEX IF NOT EXISTS boards_owner_idx ON boards(owner_key,updated_at DESC)`;
    await q`CREATE INDEX IF NOT EXISTS boards_community_idx ON boards(visibility,updated_at DESC) WHERE NOT hidden`;
    await q`CREATE TABLE IF NOT EXISTS board_assets (
      file_id TEXT PRIMARY KEY, owner_key TEXT NOT NULL, owner_name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, media TEXT NOT NULL CHECK (media IN ('image','video')),
      size BIGINT NOT NULL, width INT, height INT, audience TEXT NOT NULL DEFAULT 'private'
      CHECK (audience IN ('private','shared','community')), hidden BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await q`CREATE INDEX IF NOT EXISTS board_assets_owner_idx ON board_assets(owner_key,created_at DESC)`;
    await q`CREATE TABLE IF NOT EXISTS board_items (
      board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE, file_id TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('legacy','personal')), added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY(board_id,file_id))`;
    await q`CREATE INDEX IF NOT EXISTS board_items_order_idx ON board_items(board_id,added_at DESC,file_id)`;
    await q`CREATE TABLE IF NOT EXISTS board_members (
      board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE, member_key TEXT NOT NULL, member_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(board_id,member_key))`;
    await q`CREATE INDEX IF NOT EXISTS board_members_member_idx ON board_members(member_key)`;
    await q`CREATE TABLE IF NOT EXISTS board_upload_usage (
      owner_key TEXT PRIMARY KEY, owner_name TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT true,
      quota BIGINT NOT NULL DEFAULT 1073741824, reserved_bytes BIGINT NOT NULL DEFAULT 0)`;
    await q`CREATE TABLE IF NOT EXISTS board_upload_sessions (
      id UUID PRIMARY KEY, owner_key TEXT NOT NULL, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      mime TEXT NOT NULL, media TEXT NOT NULL, bytes BIGINT NOT NULL, file_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, board_id UUID REFERENCES boards(id) ON DELETE SET NULL)`;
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
export type Board = {id:string; owner_key:string; owner_name:string; name:string; description:string; visibility:BoardVisibility; hidden:boolean; updated_at:string};
export type Asset = {file_id:string; owner_key:string; path:string; name:string; media:'image'|'video'; size:number|string; width:number|null; height:number|null; audience:AssetAudience; hidden:boolean; created_at:string};
export async function ownerActive(board: Board) {
  if (board.owner_key.startsWith('a:')) return isEnvAdmin(board.owner_name);
  const id = Number(board.owner_key.slice(2));
  if (!Number.isSafeInteger(id) || !board.owner_key.startsWith('u:')) return false;
  return !!(await q`SELECT 1 FROM gallery_users WHERE id = ${id} AND status='active' AND NOT restricted AND (expires_at IS NULL OR expires_at > now())`)[0];
}
export function boardSummary(board: Board, actor: BoardActor) {
  return { id: board.id, owner: board.owner_name, name: board.name, description: board.description, visibility: board.visibility, owned: board.owner_key === actor.key, updated: board.updated_at };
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
    thumb: media === 'image' ? url(f.filePath,[{width:'480',quality:'65'}]) : '', view:media === 'image' ? url(f.filePath,[{width:'1600',quality:'80'}]) : url(f.filePath) };
}
export type BoardItem = ReturnType<typeof boardMedia>;
export async function readBoardItems(ik:ImageKit,v:Viewer,actor:BoardActor,board:Board,skip:number) {
  const rows = await q<Asset & {source:'legacy'|'personal'}>`
    SELECT i.file_id,i.source,a.owner_key,a.path,a.name,a.media,a.size,a.width,a.height,a.audience,a.hidden,a.created_at
    FROM board_items i JOIN boards b ON b.id=i.board_id LEFT JOIN board_assets a ON a.file_id=i.file_id AND i.source='personal'
    WHERE NOT b.hidden AND b.deleted_at IS NULL AND i.board_id=${board.id}::uuid
    AND (${actor.key===board.owner_key} OR (i.source='personal' AND a.owner_key=${board.owner_key} AND NOT a.hidden
      AND ((b.visibility='community' AND a.audience='community') OR (b.visibility='shared' AND a.audience IN ('shared','community') AND EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.member_key=${actor.key})))))
    ORDER BY i.added_at DESC,i.file_id LIMIT 24 OFFSET ${skip}`;
  const access = actor.key === board.owner_key && rows.some(r=>r.source==='legacy') ? await mediaAccessFor(v,ik) : null;
  const out: (BoardItem|null)[] = rows.map(()=>null);
  await pool(rows.map((r,index)=>({r,index})),4,async ({r,index})=>{
    if (!mayReadBoardItem(actor,board,r)) return;
    if (r.source === 'legacy') {
      const f = await access?.resolve(r.file_id);
      if (f) out[index]=boardMedia(ik,f,f.name,'legacy');
    } else {
      const f = await assetDetails(ik,r);
      if(f) out[index]=boardMedia(ik,f,r.name,'personal',r.audience,Number(r.size));
    }
  });
  return {items:out.filter((x):x is BoardItem=>!!x),nextSkip:rows.length===24?skip+24:null};
}
