import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, sweep, publicUser, isEnvAdmin, type UserRow } from '@/lib/users';
import { hashPassword } from '@/lib/hash';
import { passwordProblem } from '@/lib/account';
import { expiryFrom, DURATIONS } from '@/lib/durations';
import { cleanPath } from '@/lib/imagekit';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NAME_RE = /^[a-z0-9._-]{3,32}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

/** null = every folder; otherwise a clean, de-duplicated list */
function normFolders(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return [...new Set(
    v.filter((x): x is string => typeof x === 'string').map(cleanPath).filter(Boolean)
  )].slice(0, 200);
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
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
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const username = String(body?.username ?? '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const action = body?.action === 'delete' ? 'delete' : 'suspend';
    const restricted = body?.restricted === true;
    const folders = normFolders(body?.folders);
    const durationKey = String(body?.duration ?? 'never');
    const exp = expiryFrom(durationKey);

    if (!NAME_RE.test(username)) return fail('Username: 3–32 characters, only a–z 0–9 . _ -');
    const problem = passwordProblem(password, username);
    if (problem) return fail(problem);
    if (!exp.ok) return fail('Invalid duration');
    if (isEnvAdmin(username)) return fail('That username is reserved', 409);

    await ensureSchema();
    const { salt, hash } = await hashPassword(password);
    const rows = await q<UserRow>`
      INSERT INTO gallery_users (username, salt, hash, expires_at, expire_action, restricted, allowed_folders)
      VALUES (${username}, ${salt}, ${hash}, ${exp.at}, ${action}, ${restricted},
              ${folders === null ? null : JSON.stringify(folders)})
      RETURNING *`;

    const label = DURATIONS.find(d => d.key === durationKey)?.label ?? durationKey;
    await logEvent({
      actor: admin,
      action: 'user_create',
      target: username,
      ip: clientIp(req),
      detail: [
        label === 'Unlimited' ? 'no expiry' : `${label}, then ${action}`,
        restricted ? 'view-only' : '',
        folders === null ? 'all folders' : `${folders.length} folder${folders.length === 1 ? '' : 's'}`
      ].filter(Boolean).join(' · ')
    });

    return NextResponse.json({ user: publicUser(rows[0]) }, noStore);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return fail('That username already exists', 409);
    console.error('[admin create]', e);
    return fail('Database error', 500);
  }
}