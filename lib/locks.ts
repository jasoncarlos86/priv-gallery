import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { q, ensureSchema } from './db';

export const MAX_FAILS = 5;
export const FAIL_WINDOW_MIN = 15;

let ready = false;

/** Locked folders, who may open them, and wrong-code attempts. */
export async function ensureLockTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS folder_locks (
      path       TEXT PRIMARY KEY,
      salt       TEXT NOT NULL,
      hash       TEXT NOT NULL,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // via = 'admin' (given by the admin) or 'code' (opened with the code)
  await q`
    CREATE TABLE IF NOT EXISTS folder_grants (
      path       TEXT NOT NULL,
      username   TEXT NOT NULL,
      via        TEXT NOT NULL DEFAULT 'admin',
      granted_by TEXT,
      at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (path, username)
    )`;
  await q`
    CREATE TABLE IF NOT EXISTS lock_attempts (
      id       BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL,
      path     TEXT,
      ok       BOOLEAN NOT NULL,
      at       TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS lock_attempts_user_at ON lock_attempts (username, at)`;
  ready = true;
}

export function hashCode(code: string): { salt: string; hash: string } {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(code, salt, 32).toString('hex') };
}

export function codeMatches(code: string, salt: string, hash: string): boolean {
  const got = scryptSync(code, salt, 32);
  const want = Buffer.from(hash, 'hex');
  return want.length === got.length && timingSafeEqual(got, want);
}

export const under = (p: string, base: string) => p === base || p.startsWith(base + '/');

/** Every locked folder, and the ones this user hasn't been let into. */
export async function lockStateFor(username: string): Promise<{ lockPaths: string[]; lockedOut: string[] }> {
  await ensureLockTables();
  const rows = await q<{ path: string; granted: boolean }>`
    SELECT l.path, (g.username IS NOT NULL) AS granted
      FROM folder_locks l
      LEFT JOIN folder_grants g ON g.path = l.path AND g.username = ${username}`;
  return {
    lockPaths: rows.map(r => r.path),
    lockedOut: rows.filter(r => !r.granted).map(r => r.path)
  };
}

export async function allLocks(): Promise<string[]> {
  await ensureLockTables();
  return (await q<{ path: string }>`SELECT path FROM folder_locks`).map(r => r.path);
}