import { NextResponse } from 'next/server';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { clientIp } from '@/lib/ip';
import { q } from '@/lib/db';
import { ikClient, ikx, isInboxPath, type IKFile } from '@/lib/imagekit';
import { keyOk, ensureInboxTable } from '@/lib/inbox';
import { recordFiles } from '@/lib/recent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Short labels: tidied up. */
const clip = (v: unknown, n: number) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return s || null;
};
/** Prompts: kept exactly as written — spaces, tabs and line breaks included. */
const exact = (v: unknown, n: number) => {
  if (typeof v !== 'string') return null;
  const s = v.slice(0, n);
  return s.trim() ? s : null;
};

/** The Grok script reports a finished upload: { fileId, note?, source?, batch?, batchLabel?, prompt? }. */
export async function POST(req: Request) {
  try {
    const ipLimit = await takeRateLimit('inbox-done-ip', clientIp(req), 240, 60);
    if (!ipLimit.allowed) return limited(ipLimit.retryAfter);
    if (!(await keyOk(req))) return NextResponse.json({ error: 'Wrong or missing inbox key' }, { status: 401 });
    const quota = await takeRateLimit('inbox-done', 'active-key', 180, 60);
    if (!quota.allowed) return limited(quota.retryAfter);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return NextResponse.json({ error: 'Bad file' }, { status: 400 });

    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'ImageKit is not configured' }, { status: 500 });
    const d = (await ikx(ik).getFileDetails(fileId).catch(() => null)) as IKFile | null;
    if (!d?.filePath || d.fileId !== fileId || !isInboxPath(d.filePath)) return NextResponse.json({ error: 'Not an inbox file' }, { status: 400 });

    await ensureInboxTable();
    await q`
      INSERT INTO inbox_items (file_id, note, source, batch, batch_label, prompt)
      VALUES (${fileId}, ${clip(body?.note, 200)}, ${clip(body?.source, 500)},
              ${clip(body?.batch, 80)}, ${clip(body?.batchLabel, 60)}, ${exact(body?.prompt, 4000)})
      ON CONFLICT (file_id) DO UPDATE
         SET note = COALESCE(EXCLUDED.note, inbox_items.note),
             source = COALESCE(EXCLUDED.source, inbox_items.source),
             batch = COALESCE(EXCLUDED.batch, inbox_items.batch),
             prompt = COALESCE(EXCLUDED.prompt, inbox_items.prompt),
             batch_label = COALESCE(EXCLUDED.batch_label, inbox_items.batch_label)`;
    await recordFiles(ik, [fileId]).catch(() => {}); // shows in the inbox before ImageKit's list catches up
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[inbox done]', e);
    return NextResponse.json({ error: 'Could not record' }, { status: 500 });
  }
}