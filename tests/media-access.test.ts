import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaAccess } from '../lib/media-access';
import type { Viewer } from '../lib/users';
import type { IKFile } from '../lib/imagekit';

const file = (id: string, filePath: string): IKFile => ({
  fileId: id, filePath, name: filePath.split('/').pop() || '', fileType: 'image'
});
const user: Viewer = { username: 'test-user', role: 'user', folders: ['/photos'] };

test('a direct file lookup cannot bypass a file lock', async () => {
  let calls = 0;
  const access = createMediaAccess(user, new Set(['locked']), async id => {
    calls++;
    return file(id, '/photos/image.jpg');
  });
  assert.equal(await access.resolve('locked'), null);
  assert.equal(calls, 0);
  assert.equal((await access.resolve('open'))?.fileId, 'open');
});

test('lookup checks current folder and hidden paths rather than a stale stored path', async () => {
  const lookup = async (id: string) => file(id, id === 'moved' ? '/private/image.jpg' : '/_inbox/image.jpg');
  const access = createMediaAccess(user, new Set(), lookup);
  const all = createMediaAccess({ ...user, folders: null }, new Set(), lookup);
  assert.equal(await access.resolve('moved'), null);
  assert.equal(await all.resolve('inbox'), null);
});

test('missing, incorrect or failed provider lookups do not authorize media', async () => {
  const access = createMediaAccess(user, new Set(), async id => {
    if (id === 'missing') return null;
    if (id === 'error') throw new Error('provider unavailable');
    return file('unexpected', '/photos/image.jpg');
  });
  for (const id of ['missing', 'error', 'another']) assert.equal(await access.resolve(id), null);
});