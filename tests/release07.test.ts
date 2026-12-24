import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mayContribute,mayRepin,possibleDuplicate} from '../lib/social-policy';
import {BACKUP_GROUPS,validateBackupShape,type BackupPayload} from '../lib/backup-format';
const owner={key:'u:1',username:'owner',role:'user' as const,writable:true};
const editor={...owner,key:'u:2',username:'editor'};
const board={owner_key:owner.key,visibility:'shared' as const,hidden:false};
test('only invited editors can contribute to shared boards',()=>{
 assert.equal(mayContribute(owner,board,false),true);
 assert.equal(mayContribute(editor,board,false),false);
 assert.equal(mayContribute(editor,board,true),true);
 assert.equal(mayContribute(editor,{...board,visibility:'private'},true),false);
 assert.equal(mayContribute(editor,{...board,visibility:'community'},true),false);
 assert.equal(mayContribute({...editor,writable:false},board,true),false);
 assert.equal(mayContribute(editor,{...board,hidden:true},true),false);
});
test('community repins require a direct active owner publication and independent audience consent',()=>{
 const asset={owner_key:owner.key,audience:'community',hidden:false};
 const origin={...board,visibility:'community'};
 assert.equal(mayRepin(asset,origin,true),true);
 assert.equal(mayRepin(asset,origin,false),false);
 assert.equal(mayRepin({...asset,audience:'private'},origin,true),false);
 assert.equal(mayRepin({...asset,audience:'shared'},origin,true),false);
 assert.equal(mayRepin({...asset,hidden:true},origin,true),false);
 assert.equal(mayRepin(asset,{...origin,hidden:true},true),false);
 assert.equal(mayRepin(asset,{...origin,deleted_at:new Date()},true),false);
 assert.equal(mayRepin(asset,{...origin,visibility:'private'},true),false);
 assert.equal(mayRepin(asset,{...origin,owner_key:editor.key},true),false);
});
test('metadata duplicate hints are not proof of content identity',()=>{
 assert.equal(possibleDuplicate({size:200,name:'Photo.JPG',media:'image'},{size:'200',name:'photo.jpg',media:'image'}),true);
 assert.equal(possibleDuplicate({size:200,name:'Photo.JPG',media:'image'},{size:201,name:'photo.jpg',media:'image'}),false);
});
test('backup format 4 includes follows while v3 remains valid',()=>{
 const p:BackupPayload={app:'priv-gallery',format:4,createdAt:new Date().toISOString(),scope:'core',counts:{},tables:{},absent:BACKUP_GROUPS.core.filter(t=>t!=='file_places'&&t!=='gallery_folders'&&t!=='board_profiles'&&t!=='board_reactions'&&t!=='board_comments')};
 const sha256='a'.repeat(64);
 assert.equal(validateBackupShape({...p,sha256}),true);
 assert.equal(validateBackupShape({...p,format:3,sha256}),false);
 assert.equal(validateBackupShape({...p,format:3,absent:p.absent.filter(x=>x!=='board_follows'),sha256}),true);
 assert.equal(validateBackupShape({...p,absent:p.absent.filter(x=>x!=='board_follows'),sha256}),false);
});
