import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, folderOf } from '@/lib/imagekit';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { ensureEmbedTable, currentModel, decodeQuery } from '@/lib/embeds';
import { lockShaper, lockedIdsFor } from '@/lib/filelocks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// keep results close to the best match — far below it, the model is guessing
const BAND = 0.07;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Pictures that match a described scene. The browser turns the words into a direction (v). */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    const sp = new URL(req.url).searchParams;

    if (sp.get('model') === '1') return NextResponse.json({ model: await currentModel() }, noStore);

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const vec = decodeQuery(sp.get('v') || '');
    if (!vec) return fail('Bad search');
    await ensureEmbedTable();
    const model = await currentModel();

    const rows = await q<{ file_id: string; sim: number | string }>`
      SELECT file_id, 1 - (vec <=> ${vec}::vector) AS sim
        FROM image_embeds
       WHERE model = ${model}
       ORDER BY vec <=> ${vec}::vector
       LIMIT 400`;

    if (!rows.length) {
      const empty = sp.get('count') === '1' ? { total: 0 } : { items: [], nextSkip: null };
      return NextResponse.json({ ...empty, notIndexed: true }, noStore);
    }

    const best = Number(rows[0].sim);
    const folders = v.folders ?? null;
    const locked = await lockedIdsFor(v); // what a locked picture shows is secret too
    const vinfo = await versionInfo();
    const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
    const hits = rows
      .filter(r => Number(r.sim) >= best - BAND)
      .map(r => byId.get(r.file_id))
      .filter((f): f is NonNullable<typeof f> =>
        !!f && (mediaOf(f) === 'image' || mediaOf(f) === 'video') &&
        !vinfo.hidden.has(f.fileId) && !locked.has(f.fileId) && canSee(folders, folderOf(f.filePath))
      );

    if (sp.get('count') === '1') return NextResponse.json({ total: hits.length }, noStore);

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const restricted = !!v.restricted;
    const lockIt = await lockShaper(ik, v);
    return NextResponse.json({
      items: hits.slice(skip, skip + limit).map(f => lockIt(toItem(ik, f, vinfo, restricted), f.filePath)),
      nextSkip: skip + limit < hits.length ? skip + limit : null
    }, noStore);
  } catch (e) {
    console.error('[smartsearch]', e);
    return fail('Smart search failed', 500);
  }
}