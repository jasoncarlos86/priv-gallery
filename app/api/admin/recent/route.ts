import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient } from '@/lib/imagekit';
import { announceIds } from '@/lib/arrivals';
import { recordFiles } from '@/lib/recent';
import { invalidateCounts } from '@/lib/counts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** The upload window reports what it just uploaded, so it shows before ImageKit's list catches up. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });

    const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 500);

    const n = await recordFiles(ik, ids);
    await announceIds(ik, ids);
    await invalidateCounts();
    return NextResponse.json({ ok: true, recorded: n });
  } catch (e) {
    console.error('[recent]', e);
    return NextResponse.json({ error: 'Could not record' }, { status: 500 });
  }
}