import { NextResponse, after, type NextRequest } from 'next/server';
import { maybeCaretake } from '@/lib/caretaker';
import { lastUsage, maybeCheckUsage } from '@/lib/guard';
import { rescueStep } from '@/lib/rescue';
import { getViewer } from '@/lib/users';
import { touchDevice } from '@/lib/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60; // for the work after the answer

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
      folders: v.folders ?? null,
      // ImageKit has used up its free month: pictures there come back on this day
      resting: (await lastUsage().catch(() => null))?.closed?.until ?? null
    }, { headers: noStore });

    // never let device bookkeeping break the access check
    try { await touchDevice(req, res, v.username); } catch (e) { console.warn('[device]', e); }
    // nightly job missed? this visit starts it, after the answer has been sent
    after(() => maybeCaretake().catch(e => console.warn('[caretaker]', e)));
    after(() => maybeCheckUsage().then(() => rescueStep()).catch(e => console.warn('[usage]', e)));
    return res;
  } catch (e) {
    console.error('[me]', e);
    return NextResponse.json({ error: 'Server error' }, { status: 500, headers: noStore });
  }
}