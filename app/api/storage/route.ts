import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { connectedAccounts } from '@/lib/imagekit';
import { invalidateCounts } from '@/lib/counts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const isAdmin = async (req: NextRequest) => (await getViewer(req))?.role === 'admin';

/** Admin: the friends' accounts set in the environment, and whether each one works. Never the keys. */
export async function GET(req: NextRequest) {
  try {
    if (!(await isAdmin(req))) return NextResponse.json({ error: 'forbidden' }, { status: 403, ...noStore });
    const all = connectedAccounts();
    const accounts = await Promise.all((all?.entries ?? []).map(async e => {
      const s = e.problem ? null : await all?.stats(e.id);
      return { id: e.id, name: e.name, endpoint: e.endpoint, base: e.base, files: s?.files ?? null, bytes: s?.bytes ?? null, error: e.problem ?? s?.error ?? null };
    }));
    return NextResponse.json({ accounts }, noStore);
  } catch (e) {
    console.error('[storage]', e);
    return NextResponse.json({ error: 'Could not load the accounts' }, { status: 500, ...noStore });
  }
}

/** Admin: look for new files now instead of within two minutes. */
export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'forbidden' }, { status: 403, ...noStore });
  connectedAccounts()?.refresh();
  await invalidateCounts();
  return NextResponse.json({ ok: true }, noStore);
}
