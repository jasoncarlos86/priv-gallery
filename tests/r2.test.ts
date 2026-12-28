import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketOf, copyName, isR2, lookUrl, parseR2, presign, putGrant, r2, r2Problems, r2Real } from '../lib/r2';
import { r2Source } from '../lib/r2-host';
import { pageCsp } from '../lib/csp';
import { noRoom } from '../lib/pool-upload-client';

const id = 'a'.repeat(32);
const env = { R2_ACCOUNT_ID: id, R2_BUCKET: 'pics', R2_ACCESS_KEY_ID: 'AK', R2_SECRET_ACCESS_KEY: 'SK' };

test('links are signed the way Amazon documents it', () => {
  const url = presign({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', key: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1', expires: 86400, at: new Date('2013-05-24T00:00:00Z')
  });
  assert.equal(new URL(url).searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
});

test('an upload link fits one name and one type, and never replaces a file', () => {
  const g = putGrant(r2(env)!, 'r2_x.jpg', 'image/jpeg');
  assert.equal(new URL(g.url).searchParams.get('X-Amz-SignedHeaders'), 'content-type;host;if-none-match');
  assert.deepEqual(g.headers, { 'content-type': 'image/jpeg', 'if-none-match': '*' });
  assert.ok(!g.url.includes('SK'));
});

test('a viewing link stays the same within a day, and still ends on time', () => {
  const b = r2(env)!, noon = Date.parse('2026-12-28T12:00:00Z'), end = noon / 1000 + 7200;
  const a = lookUrl(b, 'r2_x.jpg', 7200, noon), later = lookUrl(b, 'r2_x.jpg', 7200 - 600, noon + 600_000);
  assert.equal(a, later);
  const q = new URL(a).searchParams;
  assert.equal(Date.parse('2026-12-28T00:00:00Z') / 1000 + Number(q.get('X-Amz-Expires')), end);
});

test('settings: not started, half done, wrong, ready', () => {
  assert.equal(r2Problems({}), null);
  assert.deepEqual(r2Problems({ R2_BUCKET: 'pics' })?.length, 3);
  assert.equal(r2({ ...env, R2_ACCOUNT_ID: 'evil.example/' }), null);
  assert.equal(r2({ ...env, R2_ENDPOINT: 'https://evil.example' }), null);
  assert.equal(r2({ ...env, R2_ENDPOINT: `https://${id}.eu.r2.cloudflarestorage.com` })?.host, `${id}.eu.r2.cloudflarestorage.com`);
  assert.deepEqual(r2Problems(env), []);
  assert.equal(r2(env)!.limit, 10e9);
});

test('a file belongs to one bucket; another one is never read by mistake', () => {
  const b = r2(env)!, real = r2Real(b, 'r2_x.jpg');
  assert.ok(isR2(real));
  assert.deepEqual(parseR2(real), { identity: b.identity, name: 'r2_x.jpg' });
  assert.equal(parseR2('/__r2/../../x'), null);
  assert.throws(() => bucketOf(real), /not set up/);
  assert.equal(copyName('r2_x.jpg', 'blur'), 'r2_x.blur.webp');
});

test('pages may talk to this bucket only', () => {
  const csp = pageCsp('n', { admin: false, dev: false, https: true, r2: r2Source(env) });
  assert.match(csp, new RegExp(`img-src [^;]*https://${id}\\.r2\\.cloudflarestorage\\.com/pics/`));
  assert.ok(!pageCsp('n', { admin: true, dev: false, https: true, r2: r2Source({}) }).includes('r2.'));
});

test('only a "no room" answer sends a file to the other storage', () => {
  const e = (status: number, message: string) => Object.assign(new Error(message), { status });
  assert.ok(noRoom(e(400, 'Your account storage limit has been exceeded')));
  assert.ok(noRoom(e(413, '')));
  assert.ok(!noRoom(e(401, 'storage limit')) && !noRoom(e(429, 'Rate limit exceeded')) && !noRoom(e(400, 'A file with the same name already exists')) && !noRoom(e(0, 'limit')));
});
