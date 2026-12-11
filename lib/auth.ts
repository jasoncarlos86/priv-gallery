import { SignJWT, jwtVerify } from 'jose';

export const COOKIE = 'gallery_session';
const MAX_AGE = 60 * 60 * 8; // 8 hours

export type Role = 'admin' | 'user';
export type Session = { u: string; r: Role; id?: number; v?: number };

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
    const { payload } = await jwtVerify(token, secret());
    const { u, r, id, v } = payload as Record<string, unknown>;
    if (typeof u !== 'string' || (r !== 'admin' && r !== 'user')) return null;
    return {
      u,
      r,
      id: typeof id === 'number' ? id : undefined,
      v: typeof v === 'number' ? v : undefined
    };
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