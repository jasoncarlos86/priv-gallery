import { createHmac } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { isPersonalPath } from './board-policy';
import { COOKIE, readSession } from './auth';
import { q, ensureSchema } from './db';
import { lockStateFor, type Waiting } from './locks';
import { signupSettings } from './settings';
import { parseFolderAccess, folderAllowed, isUnder } from './access-policy';
import { gallery } from './imagekit';

export type UserRow = {
  id: number;
  username: string;
  salt: string;
  hash: string;
  status: 'active' | 'suspended' | 'pending';
  expires_at: string | Date | null;
  expire_action: 'delete' | 'suspend';
  session_version: number;
  created_at: string | Date;
  last_login: string | Date | null;
  restricted: boolean;
  allowed_folders: string | null;
};

export type Viewer = {
  username: string;
  role: 'admin' | 'user';
  id?: number;
  expiresAt?: string | null;
  restricted?: boolean;
  /** Signed up and waiting for the admin: sees only the guest folders, view-only. */
  pending?: boolean;
  /** What this viewer may open right now — folder access minus locked/unopened folders. Pass to canSee(). */
  folders?: string[] | null;
  /** Set while an admin looks through someone's eyes: whose lock permissions count ('' = nobody's). */
  lockName?: string;
  /** Folder access as the admin set it, ignoring locks (null = all folders). */
  baseFolders?: string[] | null;
  /** Every locked folder. */
  lockPaths?: string[];
  /** Folders this viewer can't open right now. */
  lockedOut?: string[];
  /** Scheduled folders that haven't opened yet. */
  waiting?: Waiting[];
};

const toIso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString();

/* ---------- folder access ---------- */
export const parseFolders = parseFolderAccess;

/**
 * An access list that can also say "everything" and "except these".
 * Plain arrays and null keep working exactly as before.
 */
type Access = string[] & { all?: boolean; deny?: string[] };

function withDeny(base: string[] | null, deny: string[]): string[] {
  const a = (base ? [...base] : []) as Access;
  if (!base) a.all = true;
  a.deny = deny;
  return a;
}

export function canSee(folders: string[] | null | undefined, path: string): boolean {
  const p = path || '/';
  const root = process.env.IMAGEKIT_FOLDER || '/';
  return !isPersonalPath(p) && isUnder(p, root) && folderAllowed(folders, p);
}

/* ---------- the admin lives in the USERS env var, never in the DB ---------- */
type EnvUser = { username: string; salt: string; hash: string };

function envUsers(): EnvUser[] {
  return (process.env.USERS || '')
    .split(';')
    .map(r => r.trim())
    .filter(Boolean)
    .map(r => {
      const [username, salt, hash] = r.split(':');
      return { username: username || '', salt: salt || '', hash: hash || '' };
    })
    .filter(u => u.username);
}

export const findEnvAdmin = (name: string) => envUsers().find(u => u.username === name) || null;
export const isEnvAdmin = (name: string) =>
  envUsers().some(u => u.username.toLowerCase() === name.toLowerCase());

/** Ties an admin session to the password it was made with (never the hash itself). */
export function adminKey(name: string): string | null {
  const a = findEnvAdmin(name);
  if (!a || !a.hash) return null;
  return createHmac('sha256', process.env.SESSION_SECRET || '').update(`admin:${a.username}:${a.salt}:${a.hash}`).digest('hex').slice(0, 32);
}

/* ---------- expiry: applied lazily whenever a user is touched ---------- */
export async function settle(row: UserRow): Promise<UserRow | null> {
  if (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()) return row;
  if (row.expire_action === 'delete') {
    // Recheck expiry inside the write; an admin may have renewed this account since it was read.
    const removed = await q<{ username: string }>`
      DELETE FROM gallery_users WHERE id = ${row.id} AND expires_at <= now() AND expire_action = 'delete'
      RETURNING username`;
    if (removed.length) {
      await q`DELETE FROM fav_lists WHERE owner = ${removed[0].username}`;
      return null;
    }
  } else {
    const r = await q<UserRow>`
      UPDATE gallery_users SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
      WHERE id = ${row.id} AND expires_at <= now() AND expire_action = 'suspend' RETURNING *`;
    if (r.length) return r[0];
  }
  const [live] = await q<UserRow>`SELECT * FROM gallery_users WHERE id = ${row.id}`;
  // Fail closed on a concurrent change to a still-expired account.
  return live && (!live.expires_at || new Date(live.expires_at).getTime() > Date.now()) ? live : null;
}

export async function sweep(): Promise<void> {
  await q`
    WITH removed AS (
      DELETE FROM gallery_users WHERE expires_at IS NOT NULL AND expires_at <= now()
        AND expire_action = 'delete' RETURNING username
    )
    DELETE FROM fav_lists WHERE owner IN (SELECT username FROM removed)`;
  await q`UPDATE gallery_users
             SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
           WHERE expires_at IS NOT NULL AND expires_at <= now() AND expire_action = 'suspend'`;
}

/* ---------- an admin looking through someone else's eyes ---------- */

/** Only lists of files. Anything private to a person (collections, comments, notices) stays out of it. */
const PREVIEWED = /^\/api\/(images|arrivals|foryou|search|smartsearch|similar|related|reel|versions|tags(\/items)?)$/;

/** What this person may see, worked out by the same rules. '*': someone new, with every board and no codes. */
async function seenBy(name: string): Promise<Viewer | null> {
  await ensureSchema();
  const who = name === '*' ? null : (await q<UserRow>`SELECT * FROM gallery_users WHERE username = ${decodeURIComponent(name)}`)[0];
  if (name !== '*' && !who) return null;
  const base = who ? parseFolders(who.allowed_folders) : null, lockName = who?.username ?? '';
  const locks = await lockStateFor(lockName);
  return {
    username: `~as ${lockName}`, lockName, role: 'user', restricted: !!who?.restricted, // not their own name: their likes and history are theirs
    folders: locks.lockedOut.length ? withDeny(base, locks.lockedOut) : base, baseFolders: base,
    lockPaths: locks.lockPaths, lockedOut: locks.lockedOut, waiting: locks.waiting
  };
}

/* ---------- who is making this request ---------- */
export async function getViewer(req: NextRequest): Promise<Viewer | null> {
  const s = await readSession(req.cookies.get(COOKIE)?.value);
  if (!s) return null;
  await gallery()?.g.places.sync(); // links can be built from stored paths from here on

  if (s.r === 'admin') {
    // a session made with an older admin password is no longer good
    const key = adminKey(s.u), as = req.headers.get('x-view-as');
    if (key && s.k === key && as !== null && req.method === 'GET' && PREVIEWED.test(req.nextUrl.pathname)) return seenBy(as);
    return key && s.k === key
      ? { username: s.u, role: 'admin', restricted: false, folders: null, baseFolders: null, lockedOut: [], waiting: [] }
      : null;
  }

  if (typeof s.id !== 'number') return null;
  await ensureSchema();
  const rows = await q<UserRow>`SELECT * FROM gallery_users WHERE id = ${s.id}`;
  if (!rows[0]) return null;

  const live = await settle(rows[0]);
  if (!live) return null;
  const pending = live.status === 'pending';
  if (live.status !== 'active' && !pending) return null;
  if (live.session_version !== s.v) return null;

  let base = parseFolders(live.allowed_folders);
  if (pending) {
    // waiting for approval: only the guest folders, and only while sign-ups are on
    const sg = await signupSettings();
    if (!sg.enabled || !sg.guestFolders.length) return null;
    base = sg.guestFolders;
  }
  const locks = await lockStateFor(live.username);

  return {
    username: live.username,
    role: 'user',
    id: live.id,
    expiresAt: toIso(live.expires_at),
    restricted: pending || !!live.restricted,
    pending,
    folders: locks.lockedOut.length ? withDeny(base, locks.lockedOut) : base,
    baseFolders: base,
    lockPaths: locks.lockPaths,
    lockedOut: locks.lockedOut,
    waiting: locks.waiting
  };
}

export async function isAdminRequest(req: NextRequest): Promise<boolean> {
  const v = await getViewer(req);
  return v?.role === 'admin';
}

export function publicUser(r: UserRow) {
  return {
    id: r.id,
    username: r.username,
    status: r.status,
    expiresAt: toIso(r.expires_at),
    expireAction: r.expire_action,
    createdAt: toIso(r.created_at),
    lastLogin: toIso(r.last_login),
    restricted: !!r.restricted,
    folders: parseFolders(r.allowed_folders)
  };
}