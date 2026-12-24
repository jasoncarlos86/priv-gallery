import {FILE_ID} from './board-policy';
/** A move contains only two distinct item IDs and a boolean placement. */
export function parseBoardMove(body:Record<string,unknown>){
 const {source,target,after}=body;
 if(typeof source!=='string'||typeof target!=='string'||!FILE_ID.test(source)||!FILE_ID.test(target)||source===target||typeof after!=='boolean')return null;
 return {source,target,after};
}
