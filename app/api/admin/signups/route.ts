import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { parsePermissionInput } from '@/lib/permission-input';
import { isUnder } from '@/lib/access-policy';
import { getViewer } from '@/lib/users';
import { cleanPath, isTrashPath } from '@/lib/imagekit';
import { signupSettings, setSetting, ensureSignupSchema } from '@/lib/settings';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return NextResponse.json({ enabled: false, guestFolders: [], pending: [] }, noStore);
    await ensureSignupSchema();

    const rows = await q<{ id: number; username: string; signup_note: string | null; created_at: string | Date }>`
      SELECT id, username, signup_note, created_at FROM gallery_users
       WHERE status = 'pending' ORDER BY created_at DESC`;
    if (new URL(req.url).searchParams.get('count') === '1') {
      return NextResponse.json({ pending: rows.length }, noStore);
    }
    const sg = await signupSettings();
    return NextResponse.json({
      enabled: sg.enabled,
      guestFolders: sg.guestFolders,
      pending: rows.map(r => ({
        id: r.id, username: r.username, note: r.signup_note, at: new Date(r.created_at).toISOString()
      }))
    }, noStore);
  } catch (e) {
    console.error('[signups get]', e);
    return fail('Could not load', 500);
  }
}

/**
 * { op: 'config', enabled, guestFolders }
 * { op: 'approve', id, folders: string[] | null, restricted }
 * { op: 'reject', id }
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureSignupSchema();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const validFolders = (value: unknown) => {
      const parsed = parsePermissionInput(value);
      if (!parsed.ok || parsed.folders?.some(p => !isUnder(p, root || '/') || isTrashPath(p))) return { ok: false } as const;
      return parsed;
    };

    if (op === 'config') {
      if (typeof body?.enabled !== 'boolean') return fail('Invalid signup setting');
      const enabled = body.enabled;
      const parsed = validFolders(body.guestFolders);
      if (!parsed.ok || parsed.folders === null) return fail('Invalid guest folder list');
      const guestFolders = parsed.folders;
      await setSetting('signups', { enabled, guestFolders });
      await invalidateCounts();
      await logEvent({
        actor: v.username, action: 'signups_config', ip,
        detail: `${enabled ? 'open' : 'closed'} · ${guestFolders.length} guest folder${guestFolders.length === 1 ? '' : 's'}`
      });
      return NextResponse.json({ ok: true }, noStore);
    }

    const id = Number(body?.id);
    if (!Number.isInteger(id)) return fail('Bad user');
    const [u] = await q<{ username: string }>`SELECT username FROM gallery_users WHERE id = ${id} AND status = 'pending'`;
    if (!u) return fail('That request is gone', 404);

    if (op === 'approve') {
      const parsed = validFolders(body?.folders);
      if (!parsed.ok || typeof body?.restricted !== 'boolean') return fail('Invalid account permissions');
      const folders = parsed.folders;
      const restricted = body.restricted;
      const changed = await q`
        UPDATE gallery_users
           SET status = 'active',
               allowed_folders = ${folders === null ? null : JSON.stringify(folders)},
               restricted = ${restricted},
               approved_at = now(),
               approved_seen_at = NULL
         WHERE id = ${id} AND status = 'pending' RETURNING id`;
      if (!changed.length) return fail('That request is gone', 409);
      await invalidateCounts();
      await logEvent({
        actor: v.username, action: 'signup_approve', target: u.username, ip,
        detail: `${folders === null ? 'all folders' : `${folders.length} folder${folders.length === 1 ? '' : 's'}`}${restricted ? ' · view-only' : ''}`
      });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'reject') {
      const removed = await q`DELETE FROM gallery_users WHERE id = ${id} AND status = 'pending' RETURNING id`;
      if (!removed.length) return fail('That request is gone', 409);
      await q`DELETE FROM fav_lists WHERE owner = ${u.username}`;
      await logEvent({ actor: v.username, action: 'signup_reject', target: u.username, ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[signups post]', e);
    return fail('Could not save', 500);
  }
}