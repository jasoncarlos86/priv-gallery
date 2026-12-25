import { clusterDuplicates, pairKey, type DuplicateCandidate } from './duplicate-clusters';

export type ReviewData<T extends DuplicateCandidate> = { hashes: T[]; ignores: Set<string>; vg: Map<string,string> };
export type ReviewGroup<T extends DuplicateCandidate> = { key: string; members: T[]; maxD: number };
export type ReviewChange = { kind:'trash'; ids:string[] } | { kind:'ignore'; ids:string[] } | { kind:'link'; ids:string[]; primary:string };

/** Only confirmed mutations change the data; partial trash successes affect only returned IDs. */
export function applyReviewChange<T extends DuplicateCandidate>(data: ReviewData<T>, change: ReviewChange): ReviewData<T> {
  const ids = new Set(change.ids);
  if (change.kind === 'trash') return {...data,hashes:data.hashes.filter(h=>!ids.has(h.id))};
  if (change.kind === 'ignore') {
    const ignores=new Set(data.ignores);
    for (const a of ids) for (const b of ids) if (a!==b) ignores.add(pairKey(a,b));
    return {...data,ignores};
  }
  const vg=new Map(data.vg);
  const merged=new Set(change.ids.map(i=>vg.get(i)).filter((g):g is string=>!!g));
  vg.forEach((g,id)=>{if(merged.has(g))vg.set(id,change.primary);});
  ids.forEach(id=>vg.set(id,change.primary));
  return {...data,vg};
}

/** Recompute only affected, bounded groups immediately. A background full match then discovers new combinations. */
export function patchReviewGroups<T extends DuplicateCandidate>(groups: ReviewGroup<T>[], before: ReviewData<T>, after: ReviewData<T>, change: ReviewChange, maxD:number): ReviewGroup<T>[] {
  const touched=new Set(change.ids);
  if(change.kind==='link') after.vg.forEach((g,id)=>{if(g!==before.vg.get(id))touched.add(id);});
  const removed=change.kind==='trash'?new Set(change.ids):new Set<string>();
  return groups.flatMap(g=>g.members.some(m=>touched.has(m.id))
    ? clusterDuplicates(g.members.filter(m=>!removed.has(m.id)),maxD,after.ignores,after.vg)
    : [g]);
}
