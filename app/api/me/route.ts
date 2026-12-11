import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    return NextResponse.json(
      {
        username: v.username,
        role: v.role,
        expiresAt: v.expiresAt ?? null,
        restricted: !!v.restricted
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    console.error('[me]', e);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}