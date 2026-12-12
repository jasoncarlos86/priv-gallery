import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, ikx, mediaOf, isTrashPath, folderOf, type IKFile } from '@/lib/imagekit';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REASONS = ['broken', 'duplicate', 'wrong_folder', 'remove', 'other'];
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const DAILY_LIMIT = 50;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Reports need the database', 500);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const fileId = String(body?.fileId ?? '');
    const reason = String(body?.reason ?? '');
    const note = String(body?.note ?? '').trim().slice(0, 300);

    if (!ID_RE.test(fileId)) return fail('Bad file');
    if (!REASONS.includes(reason)) return fail('Pick a reason');

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    // the file must exist and sit in a folder this person can actually see
    let d: IKFile;
    try {
      d = (await ikx(ik).getFileDetails(fileId)) as IKFile;
    } catch {
      return fail('File not found', 404);
    }
    if (!d?.filePath || isTrashPath(d.filePath) || !canSee(viewer.folders ?? null, folderOf(d.filePath))) {
      return fail('File not found', 404);
    }

    await ensureSchema();
    const recent = await q<{ n: number }>`
      SELECT count(*)::int AS n FROM reports
       WHERE reporter = ${viewer.username} AND created_at > now() - interval '1 day'`;
    if ((recent[0]?.n ?? 0) >= DAILY_LIMIT) return fail('Too many reports today — try again tomorrow', 429);

    const ins = await q<{ id: string }>`
      INSERT INTO reports (file_id, file_name, file_path, media, reporter, reason, note)
      VALUES (${fileId}, ${d.name}, ${d.filePath}, ${mediaOf(d)}, ${viewer.username}, ${reason}, ${note || null})
      ON CONFLICT (file_id, reporter) WHERE status = 'open' DO NOTHING
      RETURNING id`;

    if (!ins.length) return NextResponse.json({ ok: true, already: true }, noStore);

    await logEvent({ actor: viewer.username, action: 'report_create', target: d.name, ip: clientIp(req), detail: reason });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[report]', e);
    return fail('Could not send report', 500);
  }
}