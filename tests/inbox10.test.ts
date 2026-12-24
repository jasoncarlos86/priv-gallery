import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* The inbox once showed up only while something was waiting, so an empty or stale one looked deleted. */
test('the admin always has a way into the inbox, also when it is empty', () => {
  const rail = readFileSync('app/components/Rail.tsx', 'utf8'), bar = readFileSync('app/gallery/FolderBar.tsx', 'utf8');
  assert.match(rail, /\{admin && \(\s*<Tip tip="Inbox">/);
  assert.match(bar, /inboxCount !== undefined &&/);
});
