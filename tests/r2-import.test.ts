import { test } from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, { DATABASE_URL: '' });
const p = (id: string, folder: string, name: string, real: string, size: number) => ({ id, folder, name, real, settled: true, data: { fileType: 'image', size } });
test('downloaded files find their place', async () => {
  const { matchFiles } = await import('../lib/r2-import');
  const list = [p('a', '/Family', 'IMG_1.jpg', '/raw one.jpg', 10), p('b', '/x', 'same.jpg', '/x/same.jpg', 5), p('c', '/y', 'same.jpg', '/y/same.jpg', 5), p('d', '/z', 'loose.mp4', '', 7)];
  const g = (path: string, size: number) => ({ path, name: path.split('/').pop()!, size });
  assert.deepEqual(matchFiles(list, [g('zip/raw one.jpg', 10), g('zip/IMG_1.jpg', 10), g('zip/y/same.jpg', 5), g('zip/loose.mp4', 8), g('zip/loose (1).mp4', 7)]), ['a', null, 'c', null, 'd']);
  assert.deepEqual(matchFiles(list, [g('same.jpg', 5)]), [null], 'two fit: never guess');
});
test('it waits longer every time', async () => {
  const { pauseFor } = await import('../lib/rescue');
  assert.deepEqual([1, 2, 3, 4, 9].map(n => pauseFor(n) / 60_000), [2, 10, 30, 60, 60]);
});
