import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ensureInboxTable } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

/** Admin: ?ids=a,b,c → { prompts: { id: text } } — filed files and ones still in the inbox. */
export async function GET(req: NextRequest) {
  const v = await getViewer(req);
  if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ prompts: {} }, noStore);

  const ids = [...new Set((new URL(req.url).searchParams.get('ids') || '').split(',').filter(i => ID_RE.test(i)))].slice(0, 100);
  if (!ids.length) return NextResponse.json({ prompts: {} }, noStore);

  try {
    await ensureInboxTable();
    const rows = await q<{ file_id: string; prompt: string }>`
      SELECT file_id, prompt FROM file_prompts WHERE file_id = ANY(${ids}::text[])
      UNION ALL
      SELECT file_id, prompt FROM inbox_items WHERE file_id = ANY(${ids}::text[]) AND prompt IS NOT NULL`;
    const prompts: Record<string, string> = {};
    for (const r of rows) if (!prompts[r.file_id]) prompts[r.file_id] = r.prompt;
    return NextResponse.json({ prompts }, noStore);
  } catch (e) {
    console.error('[prompts]', e);
    return NextResponse.json({ error: 'Could not load prompts' }, { status: 500 });
  }
}