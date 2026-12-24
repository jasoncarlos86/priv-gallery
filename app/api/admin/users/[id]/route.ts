import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, publicUser, type UserRow } from '@/lib/users';
import { hashPassword } from '@/lib/hash';
import { passwordProblem } from '@/lib/account';
import { expiryFrom, DURATIONS } from '@/lib/durations';
import { parsePermissionInput } from '@/lib/permission-input';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

async function idFrom(ctx: Ctx): Promise<number | null> {
  const n = Number((await ctx.params).id);
  return Number.isInteger(n) && n > 0 ? n : null;
}



export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const id = await idFrom(ctx);
    if (!id) return fail('Bad user id');

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    await ensureSchema();

    let rows: UserRow[];
    let logAction = '';
    let logDetail: string | null = null;

    if (op === 'password') {
      const password = typeof body?.password === 'string' ? body.password : '';
      const [target] = await q<{ username: string }>`SELECT username FROM gallery_users WHERE id = ${id}`;
      if (!target) return fail('User not found', 404);
      const problem = passwordProblem(password, target.username);
      if (problem) return fail(problem);
      const { salt, hash } = await hashPassword(password);
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET salt = ${salt}, hash = ${hash}, session_version = session_version + 1
         WHERE id = ${id}
        RETURNING *`;
      logAction = 'user_password';
    } else if (op === 'revoke_sessions') {
      rows = await q<UserRow>`UPDATE gallery_users SET session_version = session_version + 1 WHERE id = ${id} RETURNING *`;
      logAction = 'user_revoke_sessions';
    } else if (op === 'suspend') {
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET status = 'suspended', expires_at = NULL, session_version = session_version + 1
         WHERE id = ${id}
        RETURNING *`;
      logAction = 'user_suspend';
    } else if (op === 'unsuspend' || op === 'expiry') {
      const durationKey = String(body?.duration ?? 'never');
      const exp = expiryFrom(durationKey);
      if (!exp.ok) return fail('Invalid duration');
      const action = body?.action === 'delete' ? 'delete' : 'suspend';
      rows = await q<UserRow>`
        UPDATE gallery_users
           SET status = CASE WHEN ${op} = 'unsuspend' AND status = 'suspended' THEN 'active' ELSE status END, expires_at = ${exp.at}, expire_action = ${action}
         WHERE id = ${id} AND status <> 'pending'
        RETURNING *`;
      const label = DURATIONS.find(d => d.key === durationKey)?.label ?? durationKey;
      logAction = op === 'unsuspend' ? 'user_unsuspend' : 'user_expiry';
      logDetail = label === 'Unlimited' ? 'no expiry' : `${label}, then ${action}`;
    } else if (op === 'restrict') {
      if (typeof body?.restricted !== 'boolean') return fail('Invalid view-only setting');
      const restricted = body.restricted;
      rows = await q<UserRow>`
        UPDATE gallery_users SET restricted = ${restricted}
         WHERE id = ${id}
        RETURNING *`;
      logAction = 'user_restrict';
      logDetail = restricted ? 'view-only on' : 'view-only off';
    } else if (op === 'folders') {
      const permission = parsePermissionInput(body?.folders);
      if (!permission.ok) return fail('Invalid folder permissions');
      const folders = permission.folders;
      rows = await q<UserRow>`
        UPDATE gallery_users SET allowed_folders = ${folders === null ? null : JSON.stringify(folders)}
         WHERE id = ${id}
        RETURNING *`;
      logAction = 'user_folders';
      logDetail = folders === null
        ? 'all folders'
        : folders.length === 0
          ? 'no folders'
          : folders.map(f => f.split('/').pop()).join(', ').slice(0, 200);
    } else {
      return fail('Unknown operation');
    }

    if (!rows[0]) return fail('User not found', 404);
    await logEvent({ actor: admin, action: logAction, target: rows[0].username, ip: clientIp(req), detail: logDetail });
    return NextResponse.json({ user: publicUser(rows[0]) }, noStore);
  } catch (e) {
    console.error('[admin patch]', e);
    return fail('Database error', 500);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const id = await idFrom(ctx);
    if (!id) return fail('Bad user id');
    await ensureSchema();
    const rows = await q<{ id: number; username: string }>`
      DELETE FROM gallery_users WHERE id = ${id} RETURNING id, username`;
    if (!rows[0]) return fail('User not found', 404);
    // Remove their collections; the username ledger prevents reuse.
    await q`DELETE FROM fav_lists WHERE owner = ${rows[0].username}`;
    await logEvent({ actor: admin, action: 'user_delete', target: rows[0].username, ip: clientIp(req) });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[admin delete]', e);
    return fail('Database error', 500);
  }
}