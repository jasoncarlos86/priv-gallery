import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayReadBoard,mayReadBoardItem,prepareUpload,isPersonalPath,PERSONAL_ROOT,validBoardMutation,type BoardActor } from '../lib/board-policy';
import { isTrashPath } from '../lib/imagekit';
import { canSee } from '../lib/users';
import { createMediaAccess } from '../lib/media-access';
import { BACKUP_GROUPS,validateBackupShape,type BackupPayload } from '../lib/backup-format';
import { SignJWT,jwtVerify } from 'jose';

const a:BoardActor={key:'u:1',username:'one',role:'user',writable:true},b:BoardActor={key:'u:2',username:'two',role:'user',writable:true};
const board={owner_key:'u:1',visibility:'private' as const,hidden:false};
test('community is member-only and private or shared boards require ownership or invitation',()=>{
 assert.equal(mayReadBoard(null,{...board,visibility:'community'}),false);
 assert.equal(mayReadBoard(a,board),true);
 assert.equal(mayReadBoard(b,board,true),false);
 assert.equal(mayReadBoard(b,{...board,visibility:'shared'}),false);
 assert.equal(mayReadBoard(b,{...board,visibility:'shared'},true),true);
 assert.equal(mayReadBoard(b,{...board,visibility:'community'}),true);
 assert.equal(mayReadBoard({...b,writable:false},{...board,visibility:'community'}),false);
 assert.equal(mayReadBoard(a,{...board,hidden:true}),false);
});
test('sharing a board cannot widen legacy ACLs or publish another owner’s uploads',()=>{
 const community={...board,visibility:'community' as const};
 assert.equal(mayReadBoardItem(a,community,{source:'legacy'}),true);
 assert.equal(mayReadBoardItem(b,community,{source:'legacy'}),false);
 assert.equal(mayReadBoardItem(b,community,{source:'personal',owner_key:a.key,audience:'private'}),false);
 assert.equal(mayReadBoardItem(b,community,{source:'personal',owner_key:a.key,audience:'shared'}),false);
 assert.equal(mayReadBoardItem(b,community,{source:'personal',owner_key:a.key,audience:'community'}),true);
 assert.equal(mayReadBoardItem(b,community,{source:'personal',owner_key:b.key,audience:'community'}),false);
 assert.equal(mayReadBoardItem(b,community,{source:'personal',owner_key:a.key,audience:'community',hidden:true}),false);
});
test('personal flat storage is inaccessible through every legacy authorization check',async()=>{
 const path=PERSONAL_ROOT+'/asset.jpg';
 assert.equal(isPersonalPath(path),true);
 assert.equal(isTrashPath(path),true);
 assert.equal(canSee(null,PERSONAL_ROOT),false);
 assert.equal(isPersonalPath(PERSONAL_ROOT+'-other/photo.jpg'),false);
 const access=createMediaAccess({username:'one',role:'user',folders:null},new Set(),async id=>({fileId:id,filePath:path,name:'asset.jpg',fileType:'image'}));
 assert.equal(await access.resolve('file123'),null);
});
test('upload parameters pin path, privacy, overwrite, size and supported type',async()=>{
 const id='12345678-1234-4321-1234-123456789abc';
 const upload=prepareUpload(id,'image/jpeg',1024)!;
 assert.equal(upload.path,PERSONAL_ROOT+'/'+id+'.jpg');
 assert.equal(upload.fields.isPrivateFile,'true');assert.equal(upload.fields.overwriteFile,'false');assert.equal(upload.fields.useUniqueFileName,'false');
 assert.match(upload.fields.checks,/"file.size" <= 1024/);
 assert.equal(prepareUpload(id,'image/svg+xml',1),null);
 assert.equal(prepareUpload(id,'__proto__',1),null);
 assert.equal(prepareUpload(id,'video/mp4',101*1024**2),null);
 assert.equal(prepareUpload(id,'image/jpeg',0),null);
 assert.equal(prepareUpload('../other','image/jpeg',100),null);
 const secret=new TextEncoder().encode('fixture-only');
 const token=await new SignJWT(upload.fields).setProtectedHeader({alg:'HS256',kid:'fixture'}).setIssuedAt().setExpirationTime('5m').sign(secret);
 const decoded=await jwtVerify(token,secret);assert.equal(decoded.payload.folder,PERSONAL_ROOT);assert.equal(decoded.payload.isPrivateFile,'true');
});
test('reject browser cross-origin or non-JSON mutations',()=>{
 assert.equal(validBoardMutation(new Headers({'content-type':'application/json','sec-fetch-site':'cross-site'})),false);
 assert.equal(validBoardMutation(new Headers({'content-type':'text/plain','sec-fetch-site':'same-origin'})),false);
 assert.equal(validBoardMutation(new Headers({'content-type':'application/json','sec-fetch-site':'same-origin'})),true);
});
test('new backup format includes board tables and legacy version 2 backups remain valid',()=>{
 const old=BACKUP_GROUPS.core.filter(t=>!['boards','board_assets','board_items','board_members','board_upload_usage','board_upload_sessions','board_reports','board_follows','board_profiles','board_reactions','board_comments','file_places','gallery_folders'].includes(t));
 const payload:BackupPayload={app:'priv-gallery',format:2,createdAt:new Date().toISOString(),scope:'core',counts:{},tables:{},absent:[...old]};
 const sha256='a'.repeat(64);
 assert.equal(validateBackupShape({...payload,sha256}),true);
 assert.equal(validateBackupShape({...payload,format:3,sha256}),false);
 assert.equal(validateBackupShape({...payload,format:3,absent:BACKUP_GROUPS.core.filter(t=>t!=='file_places'&&t!=='gallery_folders'&&t!=='board_follows'&&t!=='board_profiles'&&t!=='board_reactions'&&t!=='board_comments'),sha256}),true);
});
