import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient, errMsg } from '@/lib/imagekit';
import { fingerprintLibrary } from '@/lib/autoclean';
import { checkInbox, keepBoth, reviewList } from '@/lib/inbox-dupes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, ...noStore });

/** The open questions and how many files were never checked. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik || !process.env.DATABASE_URL) return NextResponse.json({ dups: [], unchecked: 0, total: 0 }, noStore);
    return NextResponse.json(await reviewList(ik), noStore);
  } catch (e) {
    console.error('[inbox duplicates]', e);
    return fail(errMsg(e), 500);
  }
}

/** { op: 'library' } reads board files that were never read · { op: 'inbox' } checks a part of the inbox · { op: 'keep', ids } both stay. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    if (!process.env.DATABASE_URL) return fail('Checking for duplicates needs the database', 500);
    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown } | null;
    if (body?.op === 'library') return NextResponse.json(await fingerprintLibrary(ik, 20_000), noStore);
    if (body?.op === 'inbox') return NextResponse.json(await checkInbox(ik, 15_000), noStore);
    if (body?.op === 'keep') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(x)).slice(0, 500);
      return NextResponse.json({ kept: await keepBoth(ids) }, noStore);
    }
    return fail('Unknown operation');
  } catch (e) {
    console.error('[inbox duplicates]', e);
    return fail(errMsg(e), 500);
  }
}
