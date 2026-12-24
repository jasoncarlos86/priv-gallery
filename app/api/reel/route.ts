import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, folderOf } from '@/lib/imagekit';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { lockedIdsFor } from '@/lib/filelocks';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { dailyPick } from '@/lib/related';
import { folderLabel } from '@/lib/engage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const SIZE = 10;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

/** Today's reel: ten pictures this person has never opened. Changes once a day, by itself. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401, ...noStore });
    const ik = ikClient();
    if (!ik) return NextResponse.json({ items: [] }, noStore);
    const quota = await takeRateLimit('reel', v.username, 60, 60);
    if (!quota.allowed) return limited(quota.retryAfter);

    const [locked, vinfo, library] = await Promise.all([lockedIdsFor(v), versionInfo(), allFiles(ik)]);
    const mine = library.filter(f => mediaOf(f) === 'image' && !vinfo.hidden.has(f.fileId) &&
      !locked.has(f.fileId) && canSee(v.folders ?? null, folderOf(f.filePath)));

    const opened = new Set<string>();
    if (process.env.DATABASE_URL) {
      const rows = await q<{ file_id: string }>`
        SELECT DISTINCT file_id FROM file_views WHERE username = ${v.username} AND viewed_at::date < now()::date`.catch(() => []);
      rows.forEach(r => opened.add(r.file_id));
      const no = await q<{ file_id: string }>`SELECT file_id FROM dislikes WHERE username = ${v.username}`.catch(() => []);
      no.forEach(r => opened.add(r.file_id));
    }

    const day = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.GALLERY_TZ || 'UTC' }).format(new Date());
    const items = dailyPick(mine, opened, `${v.username}|${day}`, SIZE)
      .map(f => toItem(ik, f, vinfo, !!v.restricted, folderLabel(f.filePath)));
    return NextResponse.json({ day, items }, noStore);
  } catch (e) {
    console.error('[reel]', e);
    return NextResponse.json({ items: [] }, noStore);
  }
}
