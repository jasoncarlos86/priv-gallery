/** User-approved tags are searchable; suggestions never publish automatically. */
export function normalizeTags(value:unknown):string[]|null {
 if(!Array.isArray(value)||value.length>20||value.some(t=>typeof t!=='string'))return null;
 const tags=new Set<string>();
 for(const valueTag of value){const t=valueTag.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
  if(!t||t.length>40||!/[\p{L}\p{N}]/u.test(t)||/[\p{C}]/u.test(t))return null;
  tags.add(t);
 }
 return [...tags];
}
export function suggestTags(name:string,media:string,w:number|null,h:number|null){
 const words=name.replace(/\.[^.]+$/,'').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)
 .filter(s=>s.length>=3&&s.length<=32&&!/^\d+$/.test(s)&&!['img','image','video','dsc','screenshot','copy','download','file'].includes(s));
 return [...new Set([media,...(w&&h?[w/h>1.15?'landscape':h/w>1.15?'portrait':'square']:[]),...words])].slice(0,10);
}
/** Literal substring search; SQL wildcard metacharacters cannot broaden the query. */
export const literalLike=(s:string)=>'%'+s.trim().slice(0,100).replace(/[\\%_]/g,'\\$&')+'%';
/** Deterministic root filename, unique even for case-sensitive IDs. Never move files. */
export function rootPlan(id:string,name:string){
 if(!/^[A-Za-z0-9_-]{6,64}$/.test(id))throw new Error('Invalid file ID');
 const ext=name.match(/\.([A-Za-z0-9]{1,12})$/)?.[1]?.toLowerCase()||'bin';
 return '/legacy-'+Array.from(id).map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')+'.'+ext;
}
