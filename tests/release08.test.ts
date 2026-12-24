import {test} from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {visualHash,visualDistance} from '../lib/personal-visual';
import {BACKUP_GROUPS,validateBackupShape,type BackupPayload} from '../lib/backup-format';
test('visual fingerprint is stable for resizing of a simple image and rejects colour mismatch',async()=>{
 const rgb=Buffer.alloc(72*64*3);
 for(let y=0;y<64;y++)for(let x=0;x<72;x++){const i=(y*72+x)*3;rgb[i]=rgb[i+1]=rgb[i+2]=Math.round(x*255/71);}
 const a=await sharp(rgb,{raw:{width:72,height:64,channels:3}}).png().toBuffer();
 const b=await sharp(a).resize(144,128).png().toBuffer();
 const hash=await visualHash(a),resized=await visualHash(b);
 const ref={visual_hash:hash,width:72,height:64};
 assert.match(hash,/^v1:[a-f0-9]{22}$/);
 assert.equal(visualDistance(ref,{visual_hash:resized,width:144,height:128}),0);
 assert.equal(visualDistance(ref,{visual_hash:resized,width:144,height:64}),null);
 assert.equal(visualDistance(ref,{visual_hash:'v1:'+hash.slice(3,19)+'000000',width:72,height:64}),null);
 assert.equal(visualDistance(ref,{visual_hash:'invalid',width:72,height:64}),null);
});
test('different dHash bit patterns do not qualify as visual matches',()=>{
 const a={visual_hash:'v1:0000000000000000808080',width:100,height:100};
 const b={...a,visual_hash:'v1:ffffffffffffffff808080'};
 assert.equal(visualDistance(a,b),null);
});
test('backup v5 includes profiles while v4 still validates',()=>{
 const p:BackupPayload={app:'priv-gallery',format:5,createdAt:new Date().toISOString(),scope:'core',counts:{},tables:{},absent:BACKUP_GROUPS.core.filter(t=>t!=='file_places'&&t!=='gallery_folders'&&t!=='board_reactions'&&t!=='board_comments')};
 const sha256='a'.repeat(64);
 assert.equal(validateBackupShape({...p,sha256}),true);
 assert.equal(validateBackupShape({...p,format:4,sha256}),false);
 assert.equal(validateBackupShape({...p,format:4,absent:p.absent.filter(t=>t!=='board_profiles'),sha256}),true);
});
