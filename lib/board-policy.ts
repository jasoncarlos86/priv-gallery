/** Boards never widen legacy folder authorization. Uploaded media require independent consent. */
export const PERSONAL_ROOT = '/_privgallery_member_assets_v1';
export type BoardVisibility = 'private' | 'shared' | 'community';
export type AssetAudience = BoardVisibility;
export type BoardActor = { key: string; username: string; role: 'admin' | 'user'; writable: boolean };
export function isPersonalPath(path: string | null | undefined): boolean {
  return !!path && (path === PERSONAL_ROOT || path.startsWith(PERSONAL_ROOT + '/'));
}
export const isVisibility = (v: unknown): v is BoardVisibility => v === 'private' || v === 'shared' || v === 'community';
export function mayReadBoard(actor: BoardActor | null, board: { owner_key: string; visibility: BoardVisibility; hidden: boolean }, invited = false): boolean {
  if (!actor || board.hidden) return false;
  if (actor.key === board.owner_key) return true;
  return actor.writable && (board.visibility === 'community' || (board.visibility === 'shared' && invited));
}
export function mayReadBoardItem(actor: BoardActor, board: { owner_key: string; visibility: BoardVisibility }, item: { source: 'legacy' | 'personal'; owner_key?: string | null; audience?: AssetAudience | null; hidden?: boolean }): boolean {
  if (item.source === 'legacy') return actor.key === board.owner_key; // caller must ALSO resolve current legacy ACL
  if (item.hidden || item.owner_key !== board.owner_key) return false;
  if (actor.key === board.owner_key) return true;
  return actor.writable && (board.visibility === 'shared' ? item.audience === 'shared' || item.audience === 'community' : board.visibility === 'community' && item.audience === 'community');
}
export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const FILE_ID = /^[A-Za-z0-9_-]{6,64}$/;
export const UPLOAD_TYPES: Record<string,{ ext: string; media: 'image' | 'video'; max: number }> = {
  'image/jpeg': {ext:'jpg',media:'image',max:25*1024*1024}, 'image/png': {ext:'png',media:'image',max:25*1024*1024},
  'image/webp': {ext:'webp',media:'image',max:25*1024*1024}, 'image/gif': {ext:'gif',media:'image',max:25*1024*1024},
  'video/mp4': {ext:'mp4',media:'video',max:100*1024*1024}, 'video/webm': {ext:'webm',media:'video',max:100*1024*1024},
  'video/quicktime': {ext:'mov',media:'video',max:100*1024*1024}
};
export const DEFAULT_QUOTA = 1024*1024*1024;
export function prepareUpload(id: string, mime: string, size: number) {
  const type = UPLOAD_TYPES[mime];
  if (!UUID.test(id) || !Object.hasOwn(UPLOAD_TYPES, mime) || !type || !Number.isSafeInteger(size) || size < 1 || size > type.max) return null;
  return {
    path: PERSONAL_ROOT + '/' + id + '.' + type.ext,
    media: type.media,
    fields: {
      folder: PERSONAL_ROOT, fileName: id + '.' + type.ext, useUniqueFileName: 'false',
      overwriteFile: 'false', isPrivateFile: 'true',
      checks: `"file.mime" IN ["${mime}"] AND "file.size" <= ${size}`
    }
  };
}

export function validBoardMutation(headers: Pick<Headers,'get'>): boolean {
  const site = headers.get('sec-fetch-site');
  return site !== 'cross-site' && site !== 'same-site' && (headers.get('content-type') || '').toLowerCase().startsWith('application/json');
}
