import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

test('a stored name is readable and can’t meet another file’s name', async () => {
  const { storedName } = await import('../lib/flatten');
  const a = storedName('IMG 1 (copy).JPG', '64f0aa11bb22cc33dd44ee55'), b = storedName('IMG 1 (copy).JPG', '64f0aa11bb22cc33dd44ee56');
  assert.equal(a, 'IMG_1_copy__33dd44ee55.JPG');
  assert.notEqual(a, b);
  assert.equal(storedName(a, '64f0aa11bb22cc33dd44ee55'), a, 'running twice changes nothing');
  assert.match(storedName('تصویر.jpg', '64f0aa11bb22cc33dd44ee55'), /^[A-Za-z0-9._-]+\.jpg$/);
  assert.match(storedName('noextension', '64f0aa11bb22cc33dd44ee55'), /^noextension_33dd44ee55$/);
});

test('a backup says which file is on which board', async () => {
  const { BACKUP_GROUPS, backupDigestInput, validateBackupShape } = await import('../lib/backup-format');
  assert.ok(BACKUP_GROUPS.core.includes('file_places'));
  const p = { app: 'priv-gallery' as const, format: 7 as const, createdAt: new Date().toISOString(), scope: 'core', counts: {}, tables: {}, absent: [...BACKUP_GROUPS.core] as string[] };
  const sha256 = createHash('sha256').update(backupDigestInput(p)).digest('hex');
  assert.equal(validateBackupShape({ ...p, sha256 }), true);
  assert.equal(validateBackupShape({ ...p, absent: p.absent.filter(t => t !== 'file_places'), sha256 }), false);
});
