import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient, errMsg } from '@/lib/imagekit';
import { buildReport } from '@/lib/insight-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Everything Admin > Insights shows. Reading only. */
export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers });
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'Insights need the database' }, { status: 500, headers });
    const days = Number(new URL(req.url).searchParams.get('days'));
    return NextResponse.json(await buildReport(ikClient(), [7, 30, 90].includes(days) ? days : 30), { headers });
  } catch (e) {
    console.error('[report]', e);
    return NextResponse.json({ error: errMsg(e) }, { status: 500, headers });
  }
}
