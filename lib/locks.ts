import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { q, ensureSchema } from './db';

export const MAX_FAILS = 5;
export const FAIL_WINDOW_MIN = 15;

/** A folder that opens to users at a set time. hidden: not even listed until then. */
export type Waiting = { path: string; opensAt: string; hidden: boolean };

let ready = false;

/** Locked folders, who may open them, wrong-code attempts, and scheduled openings. */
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
  await q`
    CREATE TABLE IF NOT EXISTS folder_schedules (
      path       TEXT PRIMARY KEY,
      opens_at   TIMESTAMPTZ NOT NULL,
      hidden     BOOLEAN NOT NULL DEFAULT false,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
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

/** Scheduled folders that haven't opened yet. */
export async function upcoming(): Promise<Waiting[]> {
  await ensureLockTables();
  const rows = await q<{ path: string; opens_at: string | Date; hidden: boolean }>`
    SELECT path, opens_at, hidden FROM folder_schedules WHERE opens_at > now()`;
  return rows.map(r => ({ path: r.path, opensAt: new Date(r.opens_at).toISOString(), hidden: !!r.hidden }));
}

/**
 * Every locked folder, the folders this user can't open right now
 * (locked without access, or not open yet), and the ones still waiting to open.
 */
export async function lockStateFor(username: string): Promise<{ lockPaths: string[]; lockedOut: string[]; waiting: Waiting[] }> {
  await ensureLockTables();
  const rows = await q<{ path: string; granted: boolean }>`
    SELECT l.path, (g.username IS NOT NULL) AS granted
      FROM folder_locks l
      LEFT JOIN folder_grants g ON g.path = l.path AND g.username = ${username}`;
  const waiting = await upcoming();
  const out = new Set(rows.filter(r => !r.granted).map(r => r.path));
  waiting.forEach(w => out.add(w.path));
  return { lockPaths: rows.map(r => r.path), lockedOut: [...out], waiting };
}

export async function allLocks(): Promise<string[]> {
  await ensureLockTables();
  return (await q<{ path: string }>`SELECT path FROM folder_locks`).map(r => r.path);
}