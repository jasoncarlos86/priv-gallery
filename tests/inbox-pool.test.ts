import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwtVerify } from 'jose';
import { parseInboxUpload, prepareInboxPool, verifyInboxPool } from '../lib/inbox-pool';

test('pool inbox accepts only media and finite size; exclusions use configured slot range',()=>{
  assert.deepEqual(parseInboxUpload({name:'video.mp4',mime:'video/mp4',bytes:40,excluded:[1,2,0,51,'3']}),{name:'video.mp4',mime:'video/mp4',bytes:40,excluded:[1,2]});
  for(const body of [{name:'../a.jpg',mime:'image/jpeg',bytes:10},{name:'a.js',mime:'text/javascript',bytes:10},{name:'a.jpg',mime:'image/jpeg',bytes:0},{name:'a.jpg',mime:'image/jpeg',bytes:Infinity}])
    assert.throws(()=>parseInboxUpload(body),/Invalid/);
});

test('inbox grant is root-only, private, size checked and bound to selected account and inbox key',async()=>{
  Object.assign(process.env,{DATABASE_URL:'postgresql://test.invalid/db',SESSION_SECRET:'test-only-session-secret-long-enough-123',
    IMAGEKIT_URL_ENDPOINT:'https://ik.imagekit.io/test-a',IMAGEKIT_PUBLIC_KEY:'public_a',IMAGEKIT_PRIVATE_KEY:'private_a',
    IMAGEKIT_URL_ENDPOINT_2:'https://ik.imagekit.io/test-b',IMAGEKIT_PUBLIC_KEY_2:'public_b',IMAGEKIT_PRIVATE_KEY_2:'private_b',
    IMAGEKIT_MAX_UPLOAD_BYTES:'10',IMAGEKIT_MAX_UPLOAD_BYTES_2:'1000'});
  const req=new Request('https://example.test/api/inbox/auth',{headers:{'x-inbox-key':'test-inbox'}});
  const r=await prepareInboxPool(req,{name:'a.jpg',mime:'image/jpeg',bytes:50});
  assert.equal(r.slot,2);
  assert.equal(r.fields.folder,'/');
  assert.equal(r.fields.isPrivateFile,'true');
  assert.equal(r.fields.overwriteFile,'false');
  assert.match(r.fields.fileName,/^pgpool_[\w-]+\.jpg$/);
  const {payload,protectedHeader}=await jwtVerify(r.fields.token,new TextEncoder().encode('private_b'));
  assert.equal(protectedHeader.kid,'public_b');assert.match(String(payload.checks),/50/);
  const wrong=new Request('https://example.test/api/inbox/done',{headers:{'x-inbox-key':'different-key'}});
  await assert.rejects(verifyInboxPool(wrong,r.ticket,'abc123'),/different inbox key/);
  await assert.rejects(prepareInboxPool(req,{name:'a.jpg',mime:'image/jpeg',bytes:50,excluded:[2]}),/No eligible/);
});
