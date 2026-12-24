import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.IMAGEKIT_PUBLIC_KEY ||= 'p';
process.env.IMAGEKIT_PRIVATE_KEY ||= 'k';
process.env.IMAGEKIT_URL_ENDPOINT ||= 'https://ik.imagekit.io/demo';

test('videos and originals are delivered as stored, not re-compressed', async () => {
  const { ikClient, urlsFor } = await import('../lib/imagekit');
  const ik = ikClient();
  assert.ok(ik);
  const v = urlsFor(ik, '/A/clip.mp4', 'video'), i = urlsFor(ik, '/A/pic.jpg', 'image');
  for (const url of [v.view, v.original, i.original]) assert.match(decodeURIComponent(url), /orig-true/);
  assert.match(decodeURIComponent(i.view), /w-2048/);
  assert.match(decodeURIComponent(i.view), /c-at_max/);
  assert.doesNotMatch(decodeURIComponent(i.view), /orig-true/);
});
