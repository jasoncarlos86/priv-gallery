import { takeRateLimit, limited } from '@/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { mediaAccessFor } from '@/lib/media-access';
import { ikClient, mediaOf } from '@/lib/imagekit';
import { ensureShareTable, newToken, SHARE_MINUTES } from '@/lib/shares';
import { canShareFile } from '@/lib/share-policy';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, ...noStore });

/** Make a 10-minute public link to one file. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (v.restricted) return fail('View-only accounts can’t share', 403);
    if (!process.env.DATABASE_URL) return fail('Sharing needs the database', 500);
    const quota = await takeRateLimit('share-create', v.username, 20, 600);
    if (!quota.allowed) return limited(quota.retryAfter);

    const body = (await req.json().catch(() => null)) as { fileId?: unknown; mode?: unknown } | null;
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return fail('Bad file');
    const mode = body?.mode === 'open' ? 'open' : 'once';

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const d = await (await mediaAccessFor(v, ik)).resolve(fileId);
    if (!d) return fail('File not found', 404);
    if (!(await canShareFile(d))) return fail('Locked or unavailable files cannot be shared', 403);

    await ensureShareTable();
    const token = newToken();
    const [row] = await q<{ expires_at: string | Date }>`
      INSERT INTO shares (token, file_id, file_path, media, name, mode, created_by, expires_at)
      VALUES (${token}, ${fileId}, ${d.filePath}, ${mediaOf(d)}, ${d.name}, ${mode}, ${v.username},
              now() + make_interval(mins => ${SHARE_MINUTES}::int))
      RETURNING expires_at`;
    await logEvent({
      actor: v.username, action: 'share_create', target: d.name, ip: clientIp(req),
      detail: mode === 'once' ? 'one person' : 'anyone, 10 minutes'
    });

    return NextResponse.json({
      url: `${new URL(req.url).origin}/s/${token}`,
      expiresAt: new Date(row.expires_at).toISOString(),
      mode
    }, noStore);
  } catch (e) {
    console.error('[share create]', e);
    return fail('Could not make a link', 500);
  }
}