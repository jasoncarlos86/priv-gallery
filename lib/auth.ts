import { SignJWT, jwtVerify, decodeJwt } from 'jose';

export const COOKIE = 'gallery_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days
/** People who keep using the gallery get a fresh 30 days about once a day. */
export const REFRESH_AFTER = 60 * 60 * 24;

export type Role = 'admin' | 'user';
/** Even someone who visits daily signs in again after this long. */
const MAX_LOGIN_AGE = 60 * 60 * 24 * 180;
/** How long after typing a password someone may change account security without typing it again. */
export const RECENT_LOGIN = 15 * 60;

/**
 * k: admin only, a fingerprint of the password hash in USERS. Changing the password ends old admin sessions.
 * a: when the person last typed their password (seconds). Kept when the cookie is refreshed.
 */
export type Session = { u: string; r: Role; id?: number; v?: number; k?: string; a?: number };

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET is not set');
  return new TextEncoder().encode(s);
}

export async function createSession(s: Session): Promise<string> {
  return new SignJWT({ ...s })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
}

export async function readSession(token?: string): Promise<Session | null> {
  if (!token) return null;
  try {
    // Match the format used by createSession, not every HMAC JWT algorithm.
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ['HS256'],
      requiredClaims: ['iat', 'exp'],
      maxTokenAge: MAX_AGE,
      clockTolerance: 5
    });
    const { u, r, id, v, k, a } = payload as Record<string, unknown>;
    if (typeof u !== 'string' || !u.trim() || (r !== 'admin' && r !== 'user')) return null;
    if (r === 'user' && (
      typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 ||
      typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0
    )) return null;
    if (typeof a === 'number' && Date.now() / 1000 - a > MAX_LOGIN_AGE) return null;
    return {
      ...(typeof k === 'string' ? { k } : {}),
      ...(typeof a === 'number' ? { a } : {}),
      u,
      r,
      id: typeof id === 'number' ? id : undefined,
      v: typeof v === 'number' ? v : undefined
    };
  } catch {
    return null;
  }
}

/** A session that starts now, because the person just proved who they are. */
export const startSession = (s: Session) => createSession({ ...s, a: Math.floor(Date.now() / 1000) });

export const signedInRecently = (s: Session | null) =>
  !!s && typeof s.a === 'number' && Date.now() / 1000 - s.a < RECENT_LOGIN;

/** When a (already verified) token was issued, in seconds. */
export function issuedAt(token?: string): number | null {
  if (!token) return null;
  try {
    const p = decodeJwt(token);
    return typeof p.iat === 'number' ? p.iat : null;
  } catch {
    return null;
  }
}

export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: MAX_AGE
};