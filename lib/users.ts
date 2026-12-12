import type { NextRequest } from 'next/server';
import { COOKIE, readSession } from './auth';
import { q, ensureSchema } from './db';

export type UserRow = {
  id: number;
  username: string;
  salt: string;
  hash: string;
  status: 'active' | 'suspended';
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
  folders?: string[] | null;
};

const toIso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString();

/* ---------- folder access ---------- */
export function parseFolders(v: unknown): string[] | null {
  if (v == null || v === '') return null;
  try {
    const a = JSON.parse(String(v));
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

export function canSee(folders: string[] | null | undefined, path: string): boolean {
  if (!folders) return true;
  const p = path || '/';
  return folders.some(f => p === f || p.startsWith(f + '/'));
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

/* ---------- expiry: applied lazily whenever a user is touched ---------- */
export async function settle(row: UserRow): Promise<UserRow | null> {
  if (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()) return row;
  if (row.expire_action === 'delete') {
    await q`DELETE FROM fav_lists WHERE owner = ${row.username}`;
    await q`DELETE FROM gallery_users WHERE id = ${row.id}`;
    return null;
  }
  const r = await q<UserRow>`
    UPDATE gallery_users
       SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
     WHERE id = ${row.id}
    RETURNING *`;
  return r[0] ?? null;
}

export async function sweep(): Promise<void> {
  await q`DELETE FROM fav_lists WHERE owner IN (
            SELECT username FROM gallery_users
             WHERE expires_at IS NOT NULL AND expires_at <= now() AND expire_action = 'delete')`;
  await q`DELETE FROM gallery_users
           WHERE expires_at IS NOT NULL AND expires_at <= now() AND expire_action = 'delete'`;
  await q`UPDATE gallery_users
             SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
           WHERE expires_at IS NOT NULL AND expires_at <= now() AND expire_action = 'suspend'`;
}

/* ---------- who is making this request ---------- */
export async function getViewer(req: NextRequest): Promise<Viewer | null> {
  const s = await readSession(req.cookies.get(COOKIE)?.value);
  if (!s) return null;

  if (s.r === 'admin') {
    return isEnvAdmin(s.u) ? { username: s.u, role: 'admin', restricted: false, folders: null } : null;
  }

  if (typeof s.id !== 'number') return null;
  await ensureSchema();
  const rows = await q<UserRow>`SELECT * FROM gallery_users WHERE id = ${s.id}`;
  if (!rows[0]) return null;

  const live = await settle(rows[0]);
  if (!live || live.status !== 'active') return null;
  if (live.session_version !== s.v) return null;

  return {
    username: live.username,
    role: 'user',
    id: live.id,
    expiresAt: toIso(live.expires_at),
    restricted: !!live.restricted,
    folders: parseFolders(live.allowed_folders)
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