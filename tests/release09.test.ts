import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBoardMove} from '../lib/board-organise';
import {BACKUP_GROUPS,validateBackupShape,type BackupPayload} from '../lib/backup-format';

test('board reorder accepts distinct valid IDs and explicit direction only',()=>{
 const good={source:'asset_123',target:'asset_456',after:false};
 assert.deepEqual(parseBoardMove(good),good);
 assert.deepEqual(parseBoardMove({...good,after:true}),{...good,after:true});
 for(const bad of [{...good,source:good.target},{...good,target:'!invalid'},{...good,after:'false'},{...good,after:undefined},{...good,source:null}])
   assert.equal(parseBoardMove(bad),null);
});

test('backup format 6 requires both discussion tables and retains format 5 validation',()=>{
 const p:BackupPayload={app:'priv-gallery',format:6,createdAt:new Date().toISOString(),scope:'core',counts:{},tables:{},absent:BACKUP_GROUPS.core.filter(t=>t!=='file_places'&&t!=='gallery_folders')};
 const sha256='a'.repeat(64);
 const old=p.absent.filter(t=>t!=='board_comments'&&t!=='board_reactions');
 assert.equal(validateBackupShape({...p,sha256}),true);
 assert.equal(validateBackupShape({...p,absent:old,sha256}),false);
 assert.equal(validateBackupShape({...p,format:5,absent:old,sha256}),true);
});

test('editorial theme meets 4.5:1 contrast for major foreground and background pairs',()=>{
 const luminance=(hex:string)=>{
  const [r,g,b]=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b;
 };
 for(const [fg,bg] of [['f3f5f7','101318'],['b4becb','171c23'],['a0acbb','252d37'],['8fe2bf','203b32'],['102c22','8fe2bf']]){
  const a=luminance(fg),b=luminance(bg);
  assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,fg+' on '+bg);
 }
});
