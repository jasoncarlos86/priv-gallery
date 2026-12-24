import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { cleanPath, isTrashPath, errMsg } from '@/lib/imagekit';
import { ensureLockTables, hashCode } from '@/lib/locks';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Locks need the database', 500);
    await ensureLockTables();

    const locks = await q<{ path: string; changed_at: string | Date }>`
      SELECT path, changed_at FROM folder_locks ORDER BY path`;
    const grants = await q<{ path: string; username: string; via: string; at: string | Date }>`
      SELECT path, username, via, at FROM folder_grants ORDER BY username`;
    const users = await q<{ username: string }>`SELECT username FROM gallery_users ORDER BY username`;

    return NextResponse.json({
      locks: locks.map(l => ({
        path: l.path,
        changedAt: new Date(l.changed_at).toISOString(),
        grants: grants
          .filter(g => g.path === l.path)
          .map(g => ({ username: g.username, via: g.via, at: new Date(g.at).toISOString() }))
      })),
      users: users.map(u => u.username)
    }, noStore);
  } catch (e) {
    console.error('[locks list]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Locks need the database', 500);
    await ensureLockTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const path = cleanPath(String(body?.path ?? ''));
    if (!path || !isUnder(path, root) || isTrashPath(path)) return fail('Bad folder');
    const name = path.split('/').pop() || path;
    const ip = clientIp(req);

    /* lock, or change the code — people who got in with the old code are locked out again */
    if (op === 'set') {
      const code = String(body?.code ?? '').trim();
      if (code.length < 4 || code.length > 64) return fail('Use a code of 4 to 64 characters');
      const { salt, hash } = hashCode(code);
      const existed = (await q`SELECT 1 FROM folder_locks WHERE path = ${path}`).length > 0;
      await q`
        INSERT INTO folder_locks (path, salt, hash, created_by)
        VALUES (${path}, ${salt}, ${hash}, ${admin})
        ON CONFLICT (path) DO UPDATE SET salt = EXCLUDED.salt, hash = EXCLUDED.hash, changed_at = now()`;
      await q`DELETE FROM folder_grants WHERE path = ${path} AND via = 'code'`;
      await invalidateCounts();
      await logEvent({ actor: admin, action: existed ? 'folder_code_change' : 'folder_lock', target: name, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'remove') {
      await q`DELETE FROM folder_locks WHERE path = ${path}`;
      await q`DELETE FROM folder_grants WHERE path = ${path}`;
      await invalidateCounts();
      await logEvent({ actor: admin, action: 'folder_lock_remove', target: name, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    /* the people the admin lets in without a code (replaces the previous list) */
    if (op === 'grants') {
      const usernames = [...new Set((Array.isArray(body?.usernames) ? body!.usernames : [])
        .filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80))];
      await q`
        DELETE FROM folder_grants
         WHERE path = ${path} AND via = 'admin' AND NOT (username = ANY(${usernames}::text[]))`;
      if (usernames.length) {
        await q`
          INSERT INTO folder_grants (path, username, via, granted_by)
          SELECT ${path}, u, 'admin', ${admin} FROM unnest(${usernames}::text[]) AS u
          ON CONFLICT (path, username) DO UPDATE SET via = 'admin', granted_by = EXCLUDED.granted_by`;
      }
      await logEvent({ actor: admin, action: 'folder_grants', target: name, ip, detail: `${usernames.length} without code` });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'revoke') {
      const username = String(body?.username ?? '');
      await q`DELETE FROM folder_grants WHERE path = ${path} AND username = ${username}`;
      await logEvent({ actor: admin, action: 'folder_grants', target: name, ip, detail: `removed ${username}` });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[locks action]', e);
    return fail(errMsg(e), 500);
  }
}