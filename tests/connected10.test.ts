import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.IMAGEKIT_PUBLIC_KEY ||= 'p';
process.env.IMAGEKIT_PRIVATE_KEY ||= 'k';
process.env.IMAGEKIT_URL_ENDPOINT ||= 'https://ik.imagekit.io/demo';

test('friends’ accounts come from numbered variables, and one mistake switches off only that account', async () => {
  const { accountsFromEnv } = await import('../lib/connected');
  const list = accountsFromEnv({
    IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/mine',
    IMAGEKIT_NAME_2: 'ali', IMAGEKIT_URL_ENDPOINT_2: 'https://ik.imagekit.io/ali/', IMAGEKIT_PRIVATE_KEY_2: ' "private_a" ',
    IMAGEKIT_NAME_4: 'Bilal Khan', IMAGEKIT_URL_ENDPOINT_4: 'https://ik.imagekit.io/bilal', IMAGEKIT_PRIVATE_KEY_4: 'private_b', IMAGEKIT_FOLDER_4: 'Show/',
    IMAGEKIT_URL_ENDPOINT_5: 'https://ik.imagekit.io/nokey',
    IMAGEKIT_URL_ENDPOINT_6: 'https://evil.example/x', IMAGEKIT_PRIVATE_KEY_6: 'private_c',
    IMAGEKIT_URL_ENDPOINT_7: 'https://ik.imagekit.io/mine', IMAGEKIT_PRIVATE_KEY_7: 'private_d',
    IMAGEKIT_URL_ENDPOINT_8: 'https://ik.imagekit.io/ALI', IMAGEKIT_PRIVATE_KEY_8: 'private_e',
    IMAGEKIT_NAME_9: 'Ali', IMAGEKIT_URL_ENDPOINT_9: 'https://ik.imagekit.io/other', IMAGEKIT_PRIVATE_KEY_9: 'private_f'
  });
  assert.deepEqual(list.filter(e => !e.problem).map(e => [e.id, e.name, e.endpoint, e.base, e.privateKey]), [
    [2, 'ali', 'https://ik.imagekit.io/ali', '', 'private_a'],
    [4, 'Bilal-Khan', 'https://ik.imagekit.io/bilal', '/Show', 'private_b']
  ]);
  assert.deepEqual(list.filter(e => e.problem).map(e => e.id), [5, 6, 7, 8, 9]);
  assert.ok(list.every(e => !e.problem?.includes('private_') || e.id !== 2));
  assert.deepEqual(accountsFromEnv({}), []);
});

test('only what the owner shares is shown', async () => {
  const { sharedPath } = await import('../lib/connected');
  assert.equal(sharedPath({ filePath: '/Trips/a.jpg' }, ''), '/Trips/a.jpg');
  assert.equal(sharedPath({ filePath: '/For/Trips/a.jpg' }, '/For'), '/Trips/a.jpg');
  assert.equal(sharedPath({ filePath: '/Forest/a.jpg' }, '/For'), null);
  assert.equal(sharedPath({ filePath: '/Other/a.jpg' }, '/For'), null);
  assert.equal(sharedPath({ filePath: '/_inbox/a.jpg' }, ''), null);
  assert.equal(sharedPath({ filePath: '/Trips/_trash/x/a.jpg' }, ''), null);
  assert.equal(sharedPath({ filePath: '/Trips/a.jpg', isPrivateFile: true }, ''), null);
});

test('nothing in a friend’s account can be changed from here', async () => {
  const { ikClient, ikx } = await import('../lib/imagekit');
  const x = ikx(ikClient()!);
  const no = /only its owner/;
  await assert.rejects(x.moveFile({ sourceFilePath: '/@ali/a.jpg', destinationPath: '/_trash/c1_x' }), no);
  await assert.rejects(x.moveFile({ sourceFilePath: '/Mine/a.jpg', destinationPath: '/@ali' }), no);
  await assert.rejects(x.renameFile({ filePath: '/@ali/a.jpg', newFileName: 'b.jpg' }), no);
  await assert.rejects(x.createFolder({ folderName: 'New', parentFolderPath: '/@ali' }), no);
  await assert.rejects(x.deleteFolder('/@ali/'), no);
  await assert.rejects(x.deleteFile('c1_abcdef123456'), no);
});

test('a connected folder can never be an upload or move target', async () => {
  const { isValidFolderPath, isConnectedPath, connectedFolder } = await import('../lib/folder-names');
  assert.equal(isValidFolderPath(`/${connectedFolder('ali')}`), false);
  assert.equal(isConnectedPath('/@ali/Trips'), true);
  assert.equal(isConnectedPath('/Trips'), false);
});
