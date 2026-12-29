import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVideo, videoTypeOf } from '../lib/video-rule';
import { pieceOf, PIECE } from '../lib/pieces';
import { aboutBytes } from '../lib/poster-client';

Object.assign(process.env, { DATABASE_URL: '', SESSION_SECRET: 'test-only-session-secret-long-enough-123', IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/test-a', IMAGEKIT_PUBLIC_KEY: 'public_a', IMAGEKIT_PRIVATE_KEY: 'private_a' });
const req = () => new Request('https://example.test/api/inbox/auth', { headers: { 'x-inbox-key': 'gk_a' } });
const no = (status: number) => (e: { status?: number; message: string }) => e.status === status && /R2/.test(e.message);

test('what counts as a video', () => {
  for (const [m, n] of [['video/mp4', ''], ['VIDEO/MP4', 'a.jpg'], ['', 'a.MOV'], ['application/octet-stream', 'x.mkv']]) assert.equal(isVideo(m, n), true, m + n);
  for (const [m, n] of [['image/jpeg', 'a.mp4'], ['audio/mp4', 'a.mp4'], ['', 'a.jpg'], ['', 'mp4']]) assert.equal(isVideo(m, n), false, m + n);
  assert.equal(videoTypeOf('clip.m4v'), 'video/mp4');
});

test('without R2 a video is refused, never sent to ImageKit', async () => {
  const { route } = await import('../lib/r2-store');
  const { placeFile, chooseVersion } = await import('../lib/inbox-place');
  const { prepareInboxPool } = await import('../lib/inbox-pool');
  const to = await route(5000, 'video/mp4');
  assert.equal(to.r2, false); assert.equal(to.only, true); assert.match(to.why, /never in ImageKit/);
  assert.equal((await route(5000, 'image/jpeg')).only, undefined);
  process.env.DATABASE_URL = 'x';
  const v = { name: 'a.mp4', mime: 'video/mp4', bytes: 5000 };
  await assert.rejects(placeFile(req(), v), no(507));
  await assert.rejects(placeFile(req(), { ...v, can: ['parts', 'url'] }), no(409));
  await assert.rejects(chooseVersion({ mime: 'video/mp4', versions: [10] }), no(507));
  await assert.rejects(prepareInboxPool(req(), v), (e: { status?: number }) => e.status === 409);
});

test('pieces of a video', () => {
  assert.deepEqual(pieceOf('bytes=0-'), { from: 0, to: PIECE - 1 });
  assert.deepEqual(pieceOf('bytes=10-20'), { from: 10, to: 20 });
  assert.deepEqual(pieceOf(`bytes=5-${PIECE * 9}`), { from: 5, to: 5 + PIECE - 1 });
  assert.equal(pieceOf('bytes=9-3'), null); assert.equal(pieceOf('bytes=-500'), null); assert.equal(pieceOf('bytes=0-1,4-5'), null);
});

test('the reason comes from the bytes', () => {
  const b = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
  assert.match(aboutBytes(b('')), /empty/); assert.match(aboutBytes(b('<!doctype html>')), /web page/);
  assert.match(aboutBytes(b('\0\0\0\x20ftypisom....hvc1')), /HEVC/); assert.match(aboutBytes(b('hello hello')), /not look like/);
  assert.equal(aboutBytes(b('\0\0\0\x20ftypisom....avc1')), ''); assert.equal(aboutBytes(b('\x1aE\xdf\xa3webm')), '');
});
