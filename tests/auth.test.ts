import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { createSession, readSession, issuedAt } from '../lib/auth';
import { passwordProblem } from '../lib/account';

// Test-only secret. This does not read or replace any production environment setting.
process.env.SESSION_SECRET = 'local-test-only-secret-not-a-production-key-0123456789';
const key = new TextEncoder().encode(process.env.SESSION_SECRET);

test('valid existing-format user and admin sessions are accepted', async () => {
  const user = { u: 'example', r: 'user', id: 10, v: 1 } as const;
  const admin = { u: 'admin', r: 'admin' } as const;
  const u = await createSession(user);
  const a = await createSession(admin);
  assert.deepEqual(await readSession(u), user);
  assert.equal((await readSession(a))?.r, 'admin');
  assert.ok(issuedAt(u));
});

test('expired, malformed and incorrectly signed sessions are rejected', async () => {
  const expired = await new SignJWT({ u: 'admin', r: 'admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt(Math.floor(Date.now() / 1000) - 120)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(key);
  const invalid = await new SignJWT({ u: 'admin', r: 'admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode('a-different-test-only-secret-1234567890'));
  for (const token of [expired, invalid, 'broken']) {
    assert.equal(await readSession(token), null);
  }
});

test('a signed token still needs the expected algorithm, time claims and user identity', async () => {
  const claims = { u: 'example', r: 'user' };
  const sign = (jwt: SignJWT, alg = 'HS256') => jwt.setProtectedHeader({ alg }).sign(key);
  const noExpiry = await sign(new SignJWT({ u: 'admin', r: 'admin' }).setIssuedAt());
  const noIssuedAt = await sign(new SignJWT({ u: 'admin', r: 'admin' }).setExpirationTime('1h'));
  const wrongAlgorithm = await sign(new SignJWT({ u: 'admin', r: 'admin' }).setIssuedAt().setExpirationTime('1h'), 'HS384');
  const missingIdentity = await sign(new SignJWT(claims).setIssuedAt().setExpirationTime('1h'));
  const invalidVersion = await sign(new SignJWT({ ...claims, id: 1, v: 0 }).setIssuedAt().setExpirationTime('1h'));
  for (const token of [noExpiry, noIssuedAt, wrongAlgorithm, missingIdentity, invalidVersion]) {
    assert.equal(await readSession(token), null);
  }
});

test('new passwords use the same minimum across account workflows', () => {
  assert.ok(passwordProblem('123456', 'example'));
  assert.ok(passwordProblem('        ', 'example'));
  assert.ok(passwordProblem('example-user', 'example-user'));
  assert.equal(passwordProblem('a-longer-password', 'example'), null);
});