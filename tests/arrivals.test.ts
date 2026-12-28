import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addUp, batches, boardsText, countOf, newsText, none, readMark, type Arrived } from '../lib/arrival-rules';

test('news in words', () => {
  assert.equal(newsText({ ...none(), image: 12, video: 1 }), '12 new pictures and 1 video');
  assert.equal(newsText({ image: 1, video: 2, audio: 1, other: 0 }, false), '1 picture, 2 videos and 1 sound');
  assert.equal(boardsText(['A']), 'A'); assert.equal(boardsText(['A', 'B']), 'A and B'); assert.equal(boardsText(['A', 'B', 'C']), 'A, B and 1 more board');
  assert.deepEqual(addUp(countOf([{ media: 'image' }]), countOf([{ media: 'image' }, { media: 'video' }])), { image: 2, video: 1, audio: 0, other: 0 });
});
test('the feed groups by board and time', () => {
  const m = 60_000, r = (id: number, folder: string, min: number): Arrived => ({ id, fileId: `f${id}`, folder, media: 'image', at: min * m });
  const b = batches([r(1, '/a', 0), r(2, '/a', 15), r(3, '/b', 16), r(4, '/a', 30), r(5, '/a', 90)]);
  assert.deepEqual(b.map(x => [x.folder, x.fileIds]), [['/a', ['f5']], ['/a', ['f4', 'f2', 'f1']], ['/b', ['f3']]]);
});
test('a mark only counts for the person it belongs to', () => {
  assert.equal(readMark('sana:12', 'sana'), 12); assert.equal(readMark('sana:12', 'bilal'), null);
  for (const x of ['', null, 'sana:', 'sana:-1', 'sana:1e9', '12']) assert.equal(readMark(x, 'sana'), null);
});
