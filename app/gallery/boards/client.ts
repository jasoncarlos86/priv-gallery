export type Visibility='private'|'shared'|'community';
export type BoardInfo={id:string;owner:string;name:string;description:string;visibility:Visibility;owned:boolean;updated:string;cover?:string|null;following?:boolean;coverFileId?:string|null};
export type MediaItem={id:string;name:string;source:'legacy'|'personal';audience?:Visibility;media:string;size:number|null;width:number|null;height:number|null;thumb:string;view:string;originBoard?:string;creator?:string;boardName?:string;reason?:string;ownAsset?:boolean;canRemove?:boolean;pinned?:boolean;tags?:string[];caption?:string};
export type Usage={enabled:boolean;used:number;quota:number};
export const visibilityLabels:Record<Visibility,string>={private:'Only me',shared:'People you invite',community:'Community'};
export const visibilityNotes:Record<Visibility,string>={private:'Nobody else can open it',shared:'Members you pick by name',community:'Every active member'};
export async function request<T>(path:string,body?:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const r=await fetch(path,{cache:'no-store',signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||`Request failed (${r.status})`);
  return d as T;
}
export const boardPost=<T=Record<string,unknown>>(body:Record<string,unknown>)=>request<T>('/api/boards',body);
export const fmtBytes=(n:number)=>n>=1024**3?(n/1024**3).toFixed(1)+' GB':(n/1024**2).toFixed(1)+' MB';
