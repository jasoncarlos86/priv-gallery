import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { canSee, getViewer, type Viewer } from '@/lib/users';
import { cleanPath, folderOf, ikClient, ikx, mediaOf, urlsFor, type IKFile } from '@/lib/imagekit';
import { arrivedSince, lastArrival } from '@/lib/arrivals';
import { batches, countOf, readMark, type Arrived } from '@/lib/arrival-rules';
import { hiddenIdsFor, lockShaper } from '@/lib/filelocks';
import { versionInfo } from '@/lib/versions';
import { ensureSeenTable, sinceFor } from '@/lib/seen';
import { pool } from '@/lib/walk';
import { hereNow } from '@/lib/presence';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
type IK = NonNullable<ReturnType<typeof ikClient>>;

/** Only what this person may know about: boards they can open, nothing hidden, one entry per set of versions. */
async function allowed(v: Viewer, rows: Arrived[]): Promise<Arrived[]> {
  const [hidden, vinfo] = await Promise.all([hiddenIdsFor(v), versionInfo()]);
  return rows.filter(r => canSee(v.folders ?? null, r.folder) && !hidden.has(r.fileId) && !vinfo.hidden.has(r.fileId));
}

/** Small pictures for a few of them, blurred where the file is locked for this person. */
async function thumbs(ik: IK, v: Viewer, ids: string[], files: Map<string, IKFile>) {
  const lockIt = await lockShaper(ik, v);
  const out = new Map<string, { id: string; thumb: string; media: string }>();
  await pool([...new Set(ids)], 6, async id => {
    const f = files.get(id) ?? ((await ikx(ik).getFileDetails(id).catch(() => null)) as IKFile | null);
    if (!f?.filePath || !canSee(v.folders ?? null, folderOf(f.filePath))) return;
    const media = mediaOf(f), u = urlsFor(ik, f.filePath, media);
    const it = lockIt({ id, name: f.name, media, thumb: u.thumb, view: '', original: '' }, f.filePath);
    out.set(id, { id, thumb: it.thumb, media });
  });
  return out;
}

const boardName = (path: string) => {
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  return path === root || path === '/' || !path ? 'Everything else' : (path.split('/').filter(Boolean).pop() || path).replace(/[-_]+/g, ' ');
};

/**
 * ?mark=<what this browser showed last>: what reached the boards since then. Asked every few seconds, so it stops at one tiny query when nothing did.
 * ?feed=1: the last 30 days, grouped, for the bell.
 */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401, ...noStore });
    const ik = ikClient(), sp = req.nextUrl.searchParams, feed = sp.get('feed') === '1';
    if (!ik || !process.env.DATABASE_URL) return NextResponse.json(feed ? { feed: [] } : { off: true }, noStore);

    if (feed) {
      const { rows, files } = await arrivedSince(ik, Date.now() - 30 * 86_400_000);
      const list = batches(await allowed(v, rows)).slice(0, 15);
      const pics = await thumbs(ik, v, list.flatMap(b => b.fileIds.slice(0, 4)), files);
      return NextResponse.json({
        feed: list.map(b => ({
          folder: b.folder, name: boardName(b.folder), at: new Date(b.at).toISOString(), counts: b.counts,
          thumbs: b.fileIds.slice(0, 4).flatMap(id => pics.get(id) ?? [])
        }))
      }, noStore);
    }

    if (v.role === 'admin') return NextResponse.json({ off: true }, noStore); // the one who added them
    if (!req.headers.has('x-view-as')) await hereNow(v.username).catch(() => {});
    const last = await lastArrival(), after = readMark(sp.get('mark'), v.username), mark = `${v.username}:${last}`;
    if (after !== null && last <= after) return NextResponse.json({ mark }, noStore);

    await ensureSchema();
    const since = await sinceFor(v.username);
    const { rows, files } = await arrivedSince(ik, since.getTime(), after ?? 0);
    let news = await allowed(v, rows);
    if (news.length) {
      await ensureSeenTable();
      const seen = new Set((await q<{ file_id: string }>`
        SELECT file_id FROM seen_items WHERE username = ${v.username} AND file_id = ANY(${news.map(r => r.fileId)}::text[])`).map(r => r.file_id));
      news = news.filter(r => !seen.has(r.fileId));
    }
    if (!news.length) return NextResponse.json({ mark }, noStore);
    const pics = await thumbs(ik, v, news.slice(0, 3).map(r => r.fileId), files);
    return NextResponse.json({
      mark,
      news: {
        counts: countOf(news), boards: [...new Set(news.map(r => boardName(r.folder)))], thumbs: news.slice(0, 3).flatMap(r => pics.get(r.fileId) ?? []),
        live: Date.now() - news[news.length - 1].at < 5 * 60_000
      }
    }, noStore);
  } catch (e) {
    console.error('[arrivals]', e);
    return NextResponse.json({ error: 'Could not check for new files' }, { status: 500, ...noStore });
  }
}
