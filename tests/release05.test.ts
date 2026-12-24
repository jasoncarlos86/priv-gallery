import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clusterDuplicates, pairKey } from '../lib/duplicate-clusters';
import { dailyJitter, diversify } from '../lib/discovery-ranking';
import { masonryLayout, columnsFor } from '../app/gallery/masonry-layout';

const candidate = (id: string, hash: string, width = 100, height = 100) => ({ id, hash, media: 'image', size: 100, width, height });
test('duplicate matching rejects transitive chains, ignored pairs and linked versions', () => {
  const files = [candidate('a','0000000000000000'),candidate('b','0000000000000003'),candidate('c','000000000000000f')];
  const groups = clusterDuplicates(files,2,new Set(),new Map());
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].members.map(m=>m.id),['a','b']);
  assert.equal(groups[0].maxD,2);
  assert.equal(clusterDuplicates(files.slice(0,2),2,new Set([pairKey('a','b')]),new Map()).length,0);
  assert.equal(clusterDuplicates(files.slice(0,2),2,new Set(),new Map([['a','v'],['b','v']])).length,0);
  assert.equal(clusterDuplicates([files[0],candidate('x',files[0].hash,100,300)],0,new Set(),new Map()).length,0);
  assert.equal(clusterDuplicates([files[0],candidate('x','invalid')],0,new Set(),new Map()).length,0);
});
test('masonry append does not move old tiles and never overlaps', () => {
  const a = masonryLayout([1,1.5,.5,2], 800,3,14);
  const b = masonryLayout([1,1.5,.5,2,1,2],800,3,14);
  assert.deepEqual(a.tiles,b.tiles.slice(0,4));
  b.tiles.forEach((x,i) => {
    assert.ok(x.x + x.width <= 800.00001);
    assert.ok(x.y + x.height <= b.height + .00001);
    b.tiles.slice(i+1).forEach(y => assert.ok(x.x+x.width <= y.x+.00001 || y.x+y.width <= x.x+.00001 || x.y+x.height <= y.y+.00001 || y.y+y.height <= x.y+.00001));
  });
  assert.equal(columnsFor(360,'balanced'),2);
});
test('discovery is deterministic, preserves every candidate and spaces repeated folders and hashes', () => {
  const items = Array.from({length:150},(_,i)=>({id:String(i),folder:i%3===0?'b':'a',media:'image',score:10-i/100,unseen:true,fingerprint:i%3===0?'unique'+i:'same'}));
  const a = diversify(items), b = diversify(items);
  assert.deepEqual(a,b);
  assert.equal(new Set(a.map(x=>x.id)).size,items.length);
  assert.notEqual(a[0].fingerprint,a[1].fingerprint);
  assert.equal(dailyJitter('member|day|file'),dailyJitter('member|day|file'));
});

test('byte verification compares complete original contents, rejects size mismatches and caps downloads', async () => {
  const { verifyDuplicate, MAX_VERIFY_BYTES } = await import('../lib/verify-duplicate');
  const file = (id: string) => ({ fileId: id, filePath: '/fixture/' + id, size: id === 'large' || id === 'large2' ? MAX_VERIFY_BYTES + 1 : id === 'short' ? 2 : 3 });
  const mock = {
    getFileDetails: async (id: string) => file(id),
    url: (options: { path: string; transformation: unknown }) => {
      assert.deepEqual(options.transformation, [{original:'true'}]);
      return 'https://fixture.invalid' + options.path;
    }
  } as unknown as Parameters<typeof verifyDuplicate>[0];
  const old = globalThis.fetch;
  globalThis.fetch = (async (url: string) => new Response(url.endsWith('different') ? 'xyz' : 'abc')) as typeof fetch;
  try {
    assert.equal(await verifyDuplicate(mock,'one','two'),'identical');
    assert.equal(await verifyDuplicate(mock,'one','different'),'different');
    assert.equal(await verifyDuplicate(mock,'one','short'),'different');
    assert.equal(await verifyDuplicate(mock,'large','large2'),'too-large');
    await assert.rejects(verifyDuplicate(mock,'one','two',['/different','/fixture/two']),/moved/);
  } finally { globalThis.fetch = old; }
});
