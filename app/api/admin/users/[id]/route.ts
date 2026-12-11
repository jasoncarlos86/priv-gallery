import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { isAdminRequest, publicUser, type UserRow } from '@/lib/users';
import { hashPassword } from '@/lib/hash';
import { expiryFrom } from '@/lib/durations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function idFrom(ctx: Ctx): Promise<number | null> {
  const n = Number((await ctx.params).id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    if (!(await isAdminRequest(req))) return fail('forbidden', 403);
    const id = await idFrom(ctx);
    if (!id) return fail('Bad user id');

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    await ensureSchema();
    let rows: UserRow[];

    if (op === 'password') {
      const password = String(body?.password ?? '');
      if (password.length < 6 || password.length > 128) return fail('Password must be at least 6 characters');
      const { salt, hash } = await hashPassword(password);
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET salt = ${salt}, hash = ${hash}, session_version = session_version + 1
         WHERE id = ${id}
        RETURNING *`;
    } else if (op === 'suspend') {
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
         WHERE id = ${id}
        RETURNING *`;
    } else if (op === 'unsuspend' || op === 'expiry') {
      const exp = expiryFrom(String(body?.duration ?? 'never'));
      if (!exp.ok) return fail('Invalid duration');
      const action = body?.action === 'delete' ? 'delete' : 'suspend';
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET status = 'active', expires_at = ${exp.at}, expire_action = ${action}
         WHERE id = ${id}
        RETURNING *`;
    } else if (op === 'restrict') {
      const restricted = body?.restricted === true;
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET restricted = ${restricted}
         WHERE id = ${id}
        RETURNING *`;
    } else {
      return fail('Unknown operation');
    }

    if (!rows[0]) return fail('User not found', 404);
    return NextResponse.json({ user: publicUser(rows[0]) }, noStore);
  } catch (e) {
    console.error('[admin patch]', e);
    return fail('Database error', 500);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  try {
    if (!(await isAdminRequest(req))) return fail('forbidden', 403);
    const id = await idFrom(ctx);
    if (!id) return fail('Bad user id');
    await ensureSchema();
    const rows = await q<{ id: number }>`DELETE FROM gallery_users WHERE id = ${id} RETURNING id`;
    if (!rows[0]) return fail('User not found', 404);
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[admin delete]', e);
    return fail('Database error', 500);
  }
}