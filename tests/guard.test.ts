import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amount, countOps, holdFrom, levelOf, newestSizes, noticeLevel, type Meter } from '../lib/guard-rules';

const m = (id: string, used: number | null): Meter => ({ id, label: '', unit: 'count', used, limit: 100, does: '' });

test('the lines are at 70, 85 and 95%', () => assert.deepEqual([0.69, 0.7, 0.85, 0.949, 0.95, 2].map(levelOf), [0, 1, 2, 2, 3, 3]));
test('a number that wobbles around a line gives one notice', () => {
  assert.equal(noticeLevel(0.84, 2), 2);
  assert.equal(noticeLevel(0.79, 2), 1);
  assert.equal(noticeLevel(0.1, 3), 0);
  assert.equal(noticeLevel(0.96, 1), 3);
});
test('Cloudflare: deletes and refused requests are free, unknown kinds count as writes', () => {
  const op = (actionType: string, requests: number, responseStatusCode = 200) => ({ sum: { requests }, dimensions: { actionType, responseStatusCode } });
  assert.deepEqual(countOps([op('GetObject', 5), op('GetObject', 900, 403), op('HeadObject', 1), op('PutObject', 2), op('PutObject', 1, 412), op('DeleteObject', 50), op('Newthing', 4)]), { writes: 7, reads: 6 });
});
test('storage: the newest size of each bucket', () => {
  const s = (bucketName: string, datetime: string, payloadSize: number) => ({ max: { payloadSize }, dimensions: { bucketName, datetime } });
  assert.deepEqual([...newestSizes([s('a', '2026-12-28T01:00:00Z', 1), s('a', '2026-12-28T02:00:00Z', 9), s('b', '2026-12-27T00:00:00Z', 3)])], [['a', 9], ['b', 3]]);
});
test('the brake: storage and uploads stop new files, views stop everything, an unknown number stops nothing', () => {
  assert.deepEqual(holdFrom([m('r2.storage', 50), m('r2.writes', null), m('r2.reads', 94)], 'none'), { writes: '', reads: '' });
  assert.ok(holdFrom([m('r2.storage', 95)], 'none').writes && !holdFrom([m('r2.storage', 95)], 'none').reads);
  const all = holdFrom([m('r2.reads', 95)], 'none');
  assert.ok(all.reads && all.writes);
  assert.ok(holdFrom([], 'all').reads && !holdFrom([], 'writes').reads && holdFrom([], 'writes').writes);
});
test('amounts', () => assert.deepEqual([amount(2e10, 'bytes'), amount(2.79e9, 'bytes'), amount(5e5, 'bytes'), amount(0, 'bytes'), amount(1e6, 'count')], ['20 GB', '2.8 GB', '<1 MB', '0 MB', '1,000,000']));
