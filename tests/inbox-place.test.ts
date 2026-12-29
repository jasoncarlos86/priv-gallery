import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwtVerify } from 'jose';

const env = { DATABASE_URL: '', SESSION_SECRET: 'test-only-session-secret-long-enough-123', IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/test-a', IMAGEKIT_PUBLIC_KEY: 'public_a', IMAGEKIT_PRIVATE_KEY: 'private_a' };
Object.assign(process.env, env);
const req = (key: string) => new Request('https://example.test/api/inbox/auth', { headers: { 'x-inbox-key': key } });

test('the gallery picks the best version that fits', async () => {
  const { chooseVersion } = await import('../lib/inbox-place');
  const mb = 1024 * 1024;
  assert.deepEqual(await chooseVersion({ mime: 'image/jpeg', versions: [64 * mb, 17 * mb, 2 * mb] }), { pick: 1 });
  await assert.rejects(chooseVersion({ mime: 'image/jpeg', versions: [900 * mb, 500 * mb] }), /Too big/);
  await assert.rejects(chooseVersion({ mime: 'text/html', versions: [1] }), /Invalid/);
});

test('an order hides which storage it is, signs every rule, and belongs to one key', async () => {
  const { placeFile, refusedFile, arrivedFile } = await import('../lib/inbox-place');
  process.env.DATABASE_URL = 'x'; // only checked for being there: without R2 nothing is asked of it
  const o = await placeFile(req('gk_a'), { name: 'a.jpg', mime: 'image/jpeg', bytes: 50 });
  const f = (o.send as { fields: Record<string, string> }).fields;
  assert.deepEqual(Object.keys(o).sort(), ['protocol', 'send', 'ticket']);
  assert.equal(f.folder, '/_inbox'); assert.equal(f.isPrivateFile, 'true'); assert.match(f.fileName, /^a_[a-f0-9]{8}\.jpg$/);
  const { payload } = await jwtVerify(f.token, new TextEncoder().encode('private_a'));
  assert.match(String(payload.checks), /50/); assert.equal(payload.fileName, f.fileName);
  await assert.rejects(arrivedFile(req('gk_b'), o.ticket), /another inbox key/);
  await assert.rejects(refusedFile(req('gk_b'), { ticket: o.ticket }), /another inbox key/);
  await assert.rejects(refusedFile(req('gk_a'), { ticket: o.ticket, status: 403, message: 'storage limit' }), /storage limit/);
  await assert.rejects(arrivedFile(req('gk_a'), 'nonsense'), (e: { missing?: boolean }) => e.missing === true);
});
