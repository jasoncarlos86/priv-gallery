import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTags,suggestTags,literalLike,rootPlan} from '../lib/media-organise';
import {visualDistance} from '../lib/personal-visual';
import {validBoardMutation,mayReadBoard} from '../lib/board-policy';

test('tag normalization enforces limits and deduplicates Unicode/case variants',()=>{
 assert.deepEqual(normalizeTags(['  City   lights ','ＣＩＴＹ lights','Travel','travel']),['city lights','travel']);
 assert.equal(normalizeTags(['']),null);
 assert.equal(normalizeTags(['\u0000hi']),null);
 assert.equal(normalizeTags(['x'.repeat(41)]),null);
 assert.equal(normalizeTags(Array(21).fill('tag')),null);
 assert.equal(normalizeTags('travel'),null);
});
test('tag suggestions are based on filename and dimensions, not inferred content',()=>{
 assert.deepEqual(suggestTags('IMG-Mountain-2024.jpg','image',1920,1080),['image','landscape','mountain']);
 assert.deepEqual(suggestTags('video.mp4','video',null,null),['video']);
});
test('literal search escapes SQL LIKE wildcard characters',()=>{
 assert.equal(literalLike(' 50%_off\\tag '),'%50\\%\\_off\\\\tag%');
});
test('root plan is deterministic, case-safe, path-safe and keeps rollback separate',()=>{
 assert.equal(rootPlan('abc123','../../sun.JPG'),'/legacy-616263313233.jpg');
 assert.notEqual(rootPlan('abc123','a.jpg'),rootPlan('ABC123','a.jpg'));
 assert.throws(()=>rootPlan('../root','a.jpg'));
 assert.match(rootPlan('abcdef','strange'),/\.bin$/);
});
test('similar poster fingerprints are advisory and reject unrelated fingerprints',()=>{
 const first={visual_hash:'v1:0000000000000000808080',width:1920,height:1080};
 assert.equal(visualDistance(first,{...first,width:1280,height:720}),0);
 assert.equal(visualDistance(first,{...first,visual_hash:'v1:ffffffffffffffff808080'}),null);
});
test('community still requires an active member; cross-site metadata writes are rejected',()=>{
 const board={owner_key:'u:1',visibility:'community' as const,hidden:false};
 assert.equal(mayReadBoard(null,board),false);
 assert.equal(mayReadBoard({key:'u:2',username:'x',role:'user',writable:false},board),false);
 assert.equal(validBoardMutation(new Headers({'content-type':'application/json','sec-fetch-site':'cross-site'})),false);
 assert.equal(validBoardMutation(new Headers({'content-type':'application/json','sec-fetch-site':'same-origin'})),true);
});

import {frameDistance} from '../lib/video-sample-client';
test('three-frame comparator uses actual bit distance and independent colour distance',()=>{
 assert.deepEqual(frameDistance({bits:0b1010n,rgb:[100,100,100]},{bits:0b1111n,rgb:[100,140,80]}),{bits:2,colour:40});
});
