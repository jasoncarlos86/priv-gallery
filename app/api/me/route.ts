import { NextResponse, after, type NextRequest } from 'next/server';
import { maybeCaretake } from '@/lib/caretaker';
import { maybeCheckUsage } from '@/lib/guard';
import { getViewer } from '@/lib/users';
import { touchDevice } from '@/lib/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });

    const res = NextResponse.json({
      username: v.username,
      role: v.role,
      expiresAt: v.expiresAt ?? null,
      restricted: !!v.restricted,
      folders: v.folders ?? null
    }, { headers: noStore });

    // never let device bookkeeping break the access check
    try { await touchDevice(req, res, v.username); } catch (e) { console.warn('[device]', e); }
    // nightly job missed? this visit starts it, after the answer has been sent
    after(() => maybeCaretake().catch(e => console.warn('[caretaker]', e)));
    after(() => maybeCheckUsage().catch(e => console.warn('[usage]', e)));
    return res;
  } catch (e) {
    console.error('[me]', e);
    return NextResponse.json({ error: 'Server error' }, { status: 500, headers: noStore });
  }
}