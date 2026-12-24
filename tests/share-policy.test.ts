import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newToken, TOKEN_RE, stateFor, type ShareRow } from '../lib/shares';
import { remainingShareSeconds, sharePathAllowed } from '../lib/share-policy';
import type { IKFile } from '../lib/imagekit';

test('new links use 20-character tokens and legacy links still validate', () => {
  const tokens = new Set(Array.from({ length: 100 }, () => newToken()));
  assert.equal(tokens.size, 100);
  for (const token of tokens) { assert.equal(token.length, 20); assert.match(token, TOKEN_RE); }
  assert.match('abcdefghij', TOKEN_RE);
});

test('share lifetime never rounds up or permits expired or malformed dates', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(remainingShareSeconds(new Date(now + 1599), now), 1);
  assert.equal(remainingShareSeconds(new Date(now + 999), now), 0);
  assert.equal(remainingShareSeconds(new Date(now - 500), now), 0);
  assert.equal(remainingShareSeconds('invalid', now), 0);
});

test('sharing rejects locked and hidden files and whole folder subtrees', () => {
  const previous = process.env.IMAGEKIT_FOLDER;
  process.env.IMAGEKIT_FOLDER = '/';
  try {
    const file = (filePath: string): IKFile => ({ fileId: 'abc123', filePath, name: ' image.jpg', fileType: 'image' });
    assert.equal(sharePathAllowed(file('/Gallery/a.jpg'), [], false), true);
    assert.equal(sharePathAllowed(file('/Gallery/a.jpg'), [], true), false);
    assert.equal(sharePathAllowed(file('/Gallery/sub/a.jpg'), ['/Gallery'], false), false);
    assert.equal(sharePathAllowed(file('/Gallery2/a.jpg'), ['/Gallery'], false), true);
    for (const path of ['/_trash/a.jpg','/_archive/a.jpg','/_posters/a.jpg','/_inbox/a.jpg']) {
      assert.equal(sharePathAllowed(file(path), [], false), false);
    }
  } finally {
    if (previous === undefined) delete process.env.IMAGEKIT_FOLDER;
    else process.env.IMAGEKIT_FOLDER = previous;
  }
});

test('one-device link state respects revocation and expiry', () => {
  const share: ShareRow = { token: 'abcdefghij', file_id: 'x', file_path: '/a.jpg', media: 'image', name: 'a', mode: 'once', created_by: 'owner', created_at: new Date(), expires_at: new Date(Date.now() + 60_000), opened_at: new Date(), opened_device: 'device', revoked_at: null, views: 1 };
  assert.equal(stateFor(share, 'device'), 'mine');
  assert.equal(stateFor(share, 'other'), 'used');
  assert.equal(stateFor({ ...share, revoked_at: new Date() }, 'device'), 'revoked');
  assert.equal(stateFor({ ...share, expires_at: new Date(0) }, 'device'), 'expired');
});