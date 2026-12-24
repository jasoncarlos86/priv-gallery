import { NextResponse, type NextRequest } from 'next/server';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, folderOf } from '@/lib/imagekit';
import { toItem } from '@/lib/library';
import { forYou } from '@/lib/recommend';
import { versionInfo } from '@/lib/versions';
import { lockShaper, lockedIdsFor } from '@/lib/filelocks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    if (!process.env.DATABASE_URL) return NextResponse.json({ items: [], nextSkip: null }, noStore);

    const sp = new URL(req.url).searchParams;
    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';
    const folders = v.folders ?? null;

    const locked = await lockedIdsFor(v);
    const feed = (sp.get('feed') || '').slice(0, 64);
    // checked again here: access may have changed since the list was worked out
    const picks = (await forYou(ik, v.username, folders, kind, locked, feed))
      .filter(p => !locked.has(p.file.fileId) && canSee(folders, folderOf(p.file.filePath)));

    if (sp.get('count') === '1') return NextResponse.json({ total: picks.length }, noStore);

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const vinfo = await versionInfo();
    const restricted = !!v.restricted;
    const lockIt = await lockShaper(ik, v);

    return NextResponse.json({
      items: picks.slice(skip, skip + limit).map(p => lockIt(toItem(ik, p.file, vinfo, restricted, p.reason), p.file.filePath)),
      nextSkip: skip + limit < picks.length ? skip + limit : null
    }, noStore);
  } catch (e) {
    console.error('[foryou]', e);
    return fail('Could not make your picks', 500);
  }
}