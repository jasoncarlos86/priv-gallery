import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, readSession, signedInRecently, startSession, RECENT_LOGIN } from '../lib/auth';
import { safeNext } from '../lib/safe-next';
import { pageCsp } from '../lib/csp';
import { ownRequest, publicApi, keyedApi } from '../lib/request-origin';
import { cronAllowed } from '../lib/cron';
import { decoyQuestions, QUESTIONS } from '../lib/questions';
import { takeLocalLimit } from '../lib/rate-limit';
import { dailyPick, mixRelated } from '../lib/related';
import type { IKFile } from '../lib/imagekit';

process.env.SESSION_SECRET ||= 'local-test-only-secret-not-a-production-key-0123456789';
const now = () => Math.floor(Date.now() / 1000);

test('a session remembers when the person signed in and which admin password was used', async () => {
  const s = await readSession(await startSession({ u: 'admin', r: 'admin', k: 'print' }));
  assert.equal(s?.k, 'print');
  assert.equal(signedInRecently(s), true);
  const old = await readSession(await createSession({ u: 'a', r: 'user', id: 1, v: 1, a: now() - RECENT_LOGIN - 60 }));
  assert.equal(signedInRecently(old), false);
  assert.equal(signedInRecently(null), false);
});

test('after signing in, only addresses inside this site are followed', () => {
  const o = 'https://gallery.example';
  assert.equal(safeNext('/gallery/boards?x=1', o), '/gallery/boards?x=1');
  for (const bad of ['//evil.com', '/\\evil.com', '/\t/evil.com', '/\n/evil.com', 'https://evil.com', 'javascript:alert(1)', '', null])
    assert.ok(new URL(safeNext(bad, o), o).origin === o, String(bad));
});

test('pages only run scripts carrying the one-time key', () => {
  const script = pageCsp('abc123', { admin: false, dev: false, https: true }).match(/script-src[^;]*/)?.[0] ?? '';
  assert.match(script, /'nonce-abc123'/);
  assert.doesNotMatch(script, /'unsafe-inline'|'unsafe-eval'/);
});

test('writes from another site are recognised', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(ownRequest(h({ origin: 'https://g.example' }), 'g.example'), true);
  assert.equal(ownRequest(h({ origin: 'https://evil.example' }), 'g.example'), false);
  assert.equal(ownRequest(h({ origin: 'null' }), 'g.example'), false);
  assert.equal(ownRequest(h({ 'sec-fetch-site': 'cross-site' }), 'g.example'), false);
});

test('private APIs are never treated as public', () => {
  assert.equal(publicApi('/api/auth/login'), true);
  for (const p of ['/api/images', '/api/account', '/api/admin/users', '/api/related', '/api/reel']) assert.equal(publicApi(p), false, p);
  assert.equal(keyedApi('/api/inbox/auth'), true);
  assert.equal(keyedApi('/api/inbox/authx'), false);
});

test('scheduled jobs need the exact secret, and stay shut without one', () => {
  assert.equal(cronAllowed('Bearer right', 'right'), true);
  assert.equal(cronAllowed('Bearer wrong', 'right'), false);
  assert.equal(cronAllowed(null, 'right'), false);
  assert.equal(cronAllowed('Bearer ', ''), false);
  assert.equal(cronAllowed('Bearer undefined', undefined), false);
});

test('an unknown username gets steady, ordinary-looking questions', () => {
  const a = decoyQuestions('nobody');
  assert.deepEqual(a, decoyQuestions('nobody'));
  assert.equal(new Set(a).size, 3);
  assert.ok(a.every(x => (QUESTIONS as readonly string[]).includes(x)));
});

test('the local limit stops at its maximum and opens again later', () => {
  const t = 1_800_000_000_000;
  const hits = Array.from({ length: 5 }, () => takeLocalLimit('t', 3, 60, t).allowed);
  assert.deepEqual(hits, [true, true, true, false, false]);
  assert.equal(takeLocalLimit('t', 3, 60, t + 120_000).allowed, true);
});

const file = (i: number) => ({ fileId: `f${i}`, filePath: `/A/${i}.jpg`, name: `${i}.jpg`, tags: [] }) as unknown as IKFile;

test('the daily reel is the same all day and prefers unseen pictures', () => {
  const files = Array.from({ length: 30 }, (_, i) => file(i));
  const seen = new Set(files.slice(0, 20).map(f => f.fileId));
  const a = dailyPick(files, seen, 'sana:2026-12-24', 10).map(f => f.fileId);
  assert.deepEqual(a, dailyPick(files, seen, 'sana:2026-12-24', 10).map(f => f.fileId));
  assert.ok(a.every(id => !seen.has(id)));
});

test('related pictures never repeat or include the picture itself', () => {
  const me = file(0);
  const ids = mixRelated(me, [file(1), me], [file(1), file(2)], [me, file(2), file(3)], 10).map(r => r.file.fileId);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.includes('f0'));
});
