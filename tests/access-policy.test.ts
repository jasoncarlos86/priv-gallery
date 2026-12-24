import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFolderAccess, isUnder, folderAllowed } from '../lib/access-policy';

test('only intentional empty database values mean unrestricted access', () => {
  assert.equal(parseFolderAccess(null), null);
  assert.equal(parseFolderAccess(''), null);
  for (const value of ['broken JSON', 'false', 'null', '{}', '["/photos", 1]', '["relative"]']) {
    assert.deepEqual(parseFolderAccess(value), [], value);
  }
  assert.deepEqual(parseFolderAccess('["/photos"]'), ['/photos']);
});

test('root allows descendants and sibling prefixes are not descendants', () => {
  assert.equal(isUnder('/photos/2026', '/'), true);
  assert.equal(isUnder('/photos', '/photos'), true);
  assert.equal(isUnder('/photos/2026', '/photos'), true);
  assert.equal(isUnder('/photos-private', '/photos'), false);
  assert.equal(isUnder('/photos/../private', '/photos'), false);
  assert.equal(isUnder('photos', '/'), false);
});

test('folder permissions are fail-closed for an empty list', () => {
  assert.equal(folderAllowed([], '/photos'), false);
  assert.equal(folderAllowed(['/photos'], '/photos/2026'), true);
  assert.equal(folderAllowed(['/photos'], '/photos-private'), false);
});

test('folder locks and schedules override both explicit and unrestricted access', () => {
  const all = Object.assign([] as string[], { all: true, deny: ['/photos/locked'] });
  const limited = Object.assign(['/photos'], { deny: ['/photos/locked'] });
  for (const access of [all, limited]) {
    assert.equal(folderAllowed(access, '/photos/open'), true);
    assert.equal(folderAllowed(access, '/photos/locked/child'), false);
    assert.equal(folderAllowed(access, '/photos/locked-other'), true);
  }
});