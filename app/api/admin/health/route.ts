import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { q } from '@/lib/db';
import { lastCare, runCaretaker } from '@/lib/caretaker';
import { ikClient, cleanPath } from '@/lib/imagekit';
import { ensureInboxTable } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function probe(name: string, run: () => Promise<unknown>) {
  const start = Date.now();
  try {
    const value = await run();
    return { name, ok: true, ms: Date.now() - start, value };
  } catch (e) {
    console.warn('[system health]', name, (e as { code?: string; status?: number })?.code || (e as { status?: number })?.status || 'unavailable');
    return { name, ok: false, ms: Date.now() - start, value: null };
  }
}

export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    if ((await getViewer(req))?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers });
    const checks = await Promise.all([
      probe('Database', async () => {
        const [row] = await q<{ n: number }>`SELECT 1::int AS n`;
        if (row?.n !== 1) throw new Error();
        return 'Connected';
      }),
      probe('ImageKit', async () => {
        const ik = ikClient();
        if (!ik) throw new Error();
        await ik.listFiles({ path: cleanPath(process.env.IMAGEKIT_FOLDER || '/') || '/', limit: 1 } as never);
        return 'Connected';
      }),
      probe('Inbox records', async () => {
        await ensureInboxTable();
        const [row] = await q<{ n: number }>`SELECT count(*)::int AS n FROM inbox_items`;
        return row?.n ?? 0;
      })
    ]);
    const secret = process.env.SESSION_SECRET || '';
    const advice = [
      secret.length < 32 && 'SESSION_SECRET is shorter than 32 characters. Use a longer random value (everyone signs in again once).',
      !process.env.CRON_SECRET && 'CRON_SECRET is not set, so the nightly job cannot run. Housekeeping still happens on the first visit of the day.',
      (process.env.IMAGEKIT_URL_ENDPOINT || '').startsWith('http://') && 'IMAGEKIT_URL_ENDPOINT should start with https://.'
    ].filter(Boolean);
    const care = await lastCare().catch(() => null);
    return NextResponse.json({ checkedAt: new Date().toISOString(), checks, advice, care: care?.at ? care : null }, { headers });
  } catch {
    return NextResponse.json({ error: 'Could not check system status' }, { status: 503, headers });
  }
}

/** Run the housekeeping now. */
export async function POST(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    if ((await getViewer(req))?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers });
    return NextResponse.json({ care: await runCaretaker(ikClient(), 'admin') }, { headers });
  } catch (e) {
    console.error('[caretaker]', e);
    return NextResponse.json({ error: 'Housekeeping could not finish' }, { status: 500, headers });
  }
}
