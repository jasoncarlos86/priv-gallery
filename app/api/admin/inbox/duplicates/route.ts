import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, isInboxPath, isTrashPath, errMsg, type IKFile } from '@/lib/imagekit';
import { fingerprintLibrary } from '@/lib/autoclean';
import { checkInbox, reviewList, settled } from '@/lib/inbox-dupes';
import { lockLike, takePlace } from '@/lib/take-place';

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

/**
 * { op: 'library' } reads board files that were never read · { op: 'inbox' } checks a part of the inbox
 * { op: 'like', from, ids } the ids get the lock of the board files · { op: 'inherit', from, to } and what people attached to them
 * { op: 'settled', ids, gone } the answer: ids stay, gone went
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    if (!process.env.DATABASE_URL) return fail('Checking for duplicates needs the database', 500);
    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown; gone?: unknown; from?: unknown; to?: unknown } | null;
    const list = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).filter((i): i is string => typeof i === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(i)))].slice(0, 200);
    if (body?.op === 'library') return NextResponse.json(await fingerprintLibrary(ik, 20_000), noStore);
    if (body?.op === 'inbox') return NextResponse.json(await checkInbox(ik, 15_000), noStore);
    if (body?.op === 'settled') { await settled(list(body.ids), list(body.gone)); return NextResponse.json({ ok: true }, noStore); }
    if (body?.op === 'like') return NextResponse.json({ locked: await lockLike(list(body.from), list(body.ids), v.username) }, noStore);
    if (body?.op === 'inherit') {
      const [to] = list([body.to]), d = to ? (await ikx(ik).getFileDetails(to).catch(() => null)) as IKFile | null : null;
      if (!d?.filePath || (isTrashPath(d.filePath) && !isInboxPath(d.filePath))) return fail('File not found', 404);
      await takePlace(list(body.from), d);
      return NextResponse.json({ ok: true }, noStore);
    }
    return fail('Unknown operation');
  } catch (e) {
    console.error('[inbox duplicates]', e);
    return fail(errMsg(e), 500);
  }
}
