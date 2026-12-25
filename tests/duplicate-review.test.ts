import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clusterDuplicates } from '../lib/duplicate-clusters';
import { applyReviewChange, patchReviewGroups, type ReviewData } from '../lib/duplicate-review';
const file=(id:string,hash='0000000000000000',size=100)=>({id,media:'image',hash,size,width:100,height:100});
const data=():ReviewData<ReturnType<typeof file>>=>({hashes:[file('a'),file('b'),file('c'),file('d','ffffffffffffffff'),file('e','ffffffffffffffff')],ignores:new Set(),vg:new Map()});
test('trash success updates only confirmed IDs, keeps unaffected group reference intact',()=>{
 const before=data(),groups=clusterDuplicates(before.hashes,0,before.ignores,before.vg);
 const change={kind:'trash',ids:['b']} as const;
 const op={kind:change.kind,ids:[...change.ids]};
 const after=applyReviewChange(before,op),next=patchReviewGroups(groups,before,after,op,0);
 assert.equal(after.hashes.length,4);
 assert.deepEqual(next[0].members.map(x=>x.id),['a','c']);
 assert.equal(next[1],groups[1]);
 assert.equal(before.hashes.length,5);
});
test('linked versions merge existing groups, and unresolved pairs stay visible',()=>{
 const before=data();before.vg.set('b','old');before.vg.set('d','old');
 const groups=clusterDuplicates(before.hashes,0,before.ignores,before.vg);
 const op={kind:'link' as const,ids:['a','b'],primary:'a'};
 const after=applyReviewChange(before,op),next=patchReviewGroups(groups,before,after,op,0);
 assert.equal(after.vg.get('d'),'a');assert.equal(after.vg.get('b'),'a');
 assert.ok(next.every(g=>!(g.members.some(m=>m.id==='a')&&g.members.some(m=>m.id==='b'))));
 assert.ok(next.some(g=>g.members.some(m=>m.id==='c')));
});
test('ignored group disappears without replacing untouched group',()=>{
 const before=data(),groups=clusterDuplicates(before.hashes,0,before.ignores,before.vg);
 const op={kind:'ignore' as const,ids:['a','b','c']};
 const after=applyReviewChange(before,op),next=patchReviewGroups(groups,before,after,op,0);
 assert.equal(next.length,1);assert.equal(next[0],groups[1]);assert.equal(after.ignores.size,3);
});
