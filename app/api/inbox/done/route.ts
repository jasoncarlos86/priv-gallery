import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { ikClient, ikx, isInboxPath, type IKFile } from '@/lib/imagekit';
import { keyOk, ensureInboxTable } from '@/lib/inbox';
import { recordFiles } from '@/lib/recent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** The Grok script reports a finished upload: { fileId, note?, source? }. */
export async function POST(req: Request) {
  try {
    if (!(await keyOk(req))) return NextResponse.json({ error: 'Wrong or missing inbox key' }, { status: 401 });
    const body = (await req.json().catch(() => null)) as { fileId?: unknown; note?: unknown; source?: unknown } | null;
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return NextResponse.json({ error: 'Bad file' }, { status: 400 });

    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'ImageKit is not configured' }, { status: 500 });
    const d = (await ikx(ik).getFileDetails(fileId).catch(() => null)) as IKFile | null;
    if (!d?.filePath || !isInboxPath(d.filePath)) return NextResponse.json({ error: 'Not an inbox file' }, { status: 400 });

    await ensureInboxTable();
    await q`
      INSERT INTO inbox_items (file_id, note, source)
      VALUES (${fileId}, ${String(body?.note ?? '').slice(0, 200) || null}, ${String(body?.source ?? '').slice(0, 500) || null})
      ON CONFLICT (file_id) DO NOTHING`;
    await recordFiles(ik, [fileId]).catch(() => {}); // shows in the inbox before ImageKit's list catches up
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[inbox done]', e);
    return NextResponse.json({ error: 'Could not record' }, { status: 500 });
  }
}