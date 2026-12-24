import type {BoardActor, BoardVisibility} from './board-policy';

/** Editors are explicitly invited to shared boards. They can only save published media. */
export function mayContribute(actor:BoardActor, board:{owner_key:string;visibility:BoardVisibility;hidden:boolean}, editor:boolean) {
  return actor.writable && !board.hidden && (actor.key===board.owner_key || (board.visibility==='shared' && editor));
}
/** A repin never transfers ownership or grants access to private/shared media. */
export function mayRepin(asset:{owner_key:string;audience:string;hidden:boolean}, origin:{owner_key:string;visibility:string;hidden:boolean;deleted_at?:unknown}, ownerIsActive:boolean) {
  return ownerIsActive && !asset.hidden && !origin.hidden && !origin.deleted_at && asset.audience==='community' && origin.visibility==='community' && asset.owner_key===origin.owner_key;
}
export function possibleDuplicate(a:{size:number|string;name:string;media:string}, b:{size:number|string;name:string;media:string}) {
  return Number(a.size)===Number(b.size) && a.media===b.media && a.name.normalize('NFKC').trim().toLowerCase()===b.name.normalize('NFKC').trim().toLowerCase();
}
