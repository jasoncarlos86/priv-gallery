import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidates, poolEnabled, poolFileId, poolReal, parsePoolReal, storageNodes, isPoolId } from '../lib/pool-config';
import { canTryAnotherNode } from '../lib/pool-upload-policy';
const env = {
  IMAGEKIT_URL_ENDPOINT:'https://ik.imagekit.io/a',IMAGEKIT_PUBLIC_KEY:'a',IMAGEKIT_PRIVATE_KEY:'private_a',
  IMAGEKIT_URL_ENDPOINT_2:'https://ik.imagekit.io/b',IMAGEKIT_PUBLIC_KEY_2:'b',IMAGEKIT_PRIVATE_KEY_2:'private_b',
  IMAGEKIT_MAX_UPLOAD_BYTES:'100', IMAGEKIT_MAX_UPLOAD_BYTES_2:'200',
  IMAGEKIT_URL_ENDPOINT_4:'https://ik.imagekit.io/a',IMAGEKIT_PUBLIC_KEY_4:'c',IMAGEKIT_PRIVATE_KEY_4:'private_c'
};
test('pool requires explicit enablement, skips duplicate account and supports limit-aware selection',()=>{
  assert.equal(poolEnabled(env),false);
  const nodes=storageNodes(env);
  assert.deepEqual(nodes.map(n=>n.slot),[1,2]);
  assert.deepEqual(candidates(nodes,150,[]).map(n=>n.slot),[2]);
  assert.deepEqual(candidates(nodes,50,[1]).map(n=>n.slot),[2]);
  assert.deepEqual(candidates(nodes,201,[]),[]);
});
test('locator is bound to endpoint and public key; namespaced IDs are distinct',()=>{
  const nodes=storageNodes(env);
  assert.notEqual(poolFileId(1,'abc123'),poolFileId(2,'abc123'));
  assert.ok(isPoolId(poolFileId(2,'abc123')));
  const real=poolReal(nodes[1],'pgpool_abcdef.jpg');
  assert.deepEqual(parsePoolReal(real),{identity:nodes[1].identity,name:'pgpool_abcdef.jpg'});
  assert.equal(parsePoolReal('/__pgpool/../../secret'),null);
  const changed=storageNodes({...env,IMAGEKIT_URL_ENDPOINT_2:'https://ik.imagekit.io/z'});
  assert.notEqual(changed[1].identity,nodes[1].identity);
});
test('only definite capacity rejection retries; ambiguous outcomes cannot create duplicates',()=>{
  assert.equal(canTryAnotherNode(413),true);
  assert.equal(canTryAnotherNode(507),true);
  assert.equal(canTryAnotherNode(403,'Storage quota exceeded'),true);
  for(const status of [0,401,403,409,429,500,502,503,504])assert.equal(canTryAnotherNode(status,'unavailable'),false);
});
