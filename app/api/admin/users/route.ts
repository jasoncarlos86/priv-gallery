import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { isAdminRequest, sweep, publicUser, isEnvAdmin, type UserRow } from '@/lib/users';
import { hashPassword } from '@/lib/hash';
import { expiryFrom } from '@/lib/durations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NAME_RE = /^[a-z0-9._-]{3,32}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  try {
    if (!(await isAdminRequest(req))) return fail('forbidden', 403);
    await ensureSchema();
    await sweep();
    const rows = await q<UserRow>`SELECT * FROM gallery_users ORDER BY created_at DESC`;
    return NextResponse.json({ users: rows.map(publicUser) }, noStore);
  } catch (e) {
    console.error('[admin list]', e);
    return fail('Database error — is DATABASE_URL set?', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAdminRequest(req))) return fail('forbidden', 403);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const username = String(body?.username ?? '').trim().toLowerCase();
    const password = String(body?.password ?? '');
    const action = body?.action === 'delete' ? 'delete' : 'suspend';
    const restricted = body?.restricted === true;
    const exp = expiryFrom(String(body?.duration ?? 'never'));

    if (!NAME_RE.test(username)) return fail('Username: 3–32 characters, only a–z 0–9 . _ -');
    if (password.length < 6 || password.length > 128) return fail('Password must be at least 6 characters');
    if (!exp.ok) return fail('Invalid duration');
    if (isEnvAdmin(username)) return fail('That username is reserved', 409);

    await ensureSchema();
    const { salt, hash } = await hashPassword(password);
    const rows = await q<UserRow>`
      INSERT INTO gallery_users (username, salt, hash, expires_at, expire_action, restricted)
      VALUES (${username}, ${salt}, ${hash}, ${exp.at}, ${action}, ${restricted})
      RETURNING *`;
    return NextResponse.json({ user: publicUser(rows[0]) }, noStore);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return fail('That username already exists', 409);
    console.error('[admin create]', e);
    return fail('Database error', 500);
  }
}