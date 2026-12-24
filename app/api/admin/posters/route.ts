import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient, mediaOf, posterPath, cleanPath, errMsg, POSTERS, type IKFile, originalUrl } from '@/lib/imagekit';
import { allFolders, filesIn } from '@/lib/walk';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Every video, and which ones still have no thumbnail in /_posters. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    // thumbnails that already exist
    const have = new Set<string>();
    try {
      for (let skip = 0; skip < 50_000; skip += 1000) {
        const batch = (await ik.listFiles({ path: POSTERS, type: 'file', skip, limit: 1000 } as never)) as unknown as IKFile[];
        batch.forEach(f => have.add(f.name));
        if (batch.length < 1000) break;
      }
    } catch {
      // folder doesn't exist yet — nothing made so far
    }

    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const folders = await allFolders(ik, root, true);
    const videos: IKFile[] = [];
    for (const folder of folders) {
      for (let skip = 0; skip < 50_000; skip += 1000) {
        const { files, raw } = await filesIn(ik, folder, { skip, limit: 1000 });
        videos.push(...files.filter(f => mediaOf(f) === 'video'));
        if (raw < 1000) break;
      }
    }

    const missing = videos
      .filter(f => !have.has(posterPath(f.filePath).split('/').pop() as string))
      .slice(0, 1000)
      .map(f => ({ id: f.fileId, name: f.name, path: f.filePath, src: originalUrl(ik, f.filePath) }));

    return NextResponse.json({ total: videos.length, missingCount: videos.length - (videos.length - missing.length), missing }, noStore);
  } catch (e) {
    console.error('[posters list]', e);
    return fail(errMsg(e), 500);
  }
}