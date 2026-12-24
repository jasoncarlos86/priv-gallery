import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, folderOf } from '@/lib/imagekit';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { ensureEmbedTable, currentModel } from '@/lib/embeds';
import { lockShaper, lockedIdsFor } from '@/lib/filelocks';
import { mediaAccessFor } from '@/lib/media-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MIN_ALIKE = 0.6;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Pictures closest in look and meaning to one picture, in folders this viewer may open. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureEmbedTable();

    const sp = new URL(req.url).searchParams;
    const fileId = sp.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');
    if (!(await (await mediaAccessFor(v, ik)).resolve(fileId))) return fail('File not found', 404);
    const model = await currentModel();

    const rows = await q<{ file_id: string; sim: number | string }>`
      WITH t AS (SELECT vec FROM image_embeds WHERE file_id = ${fileId} AND model = ${model})
      SELECT e.file_id, 1 - (e.vec <=> t.vec) AS sim
        FROM image_embeds e, t
       WHERE e.model = ${model} AND e.file_id <> ${fileId}
       ORDER BY e.vec <=> t.vec
       LIMIT 300`;

    if (!rows.length) {
      const [has] = await q`SELECT 1 FROM image_embeds WHERE file_id = ${fileId} AND model = ${model}`;
      const empty = sp.get('count') === '1' ? { total: 0 } : { items: [], nextSkip: null };
      return NextResponse.json({ ...empty, notIndexed: !has }, noStore);
    }

    const folders = v.folders ?? null;
    const locked = await lockedIdsFor(v); // what a locked picture shows is secret too
    const vinfo = await versionInfo();
    const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
    const hits = rows
      .map(r => ({ f: byId.get(r.file_id), sim: Number(r.sim) }))
      .filter((h): h is { f: NonNullable<typeof h.f>; sim: number } =>
        !!h.f && h.sim >= MIN_ALIKE && (mediaOf(h.f) === 'image' || mediaOf(h.f) === 'video') &&
        !vinfo.hidden.has(h.f.fileId) && !locked.has(h.f.fileId) && canSee(folders, folderOf(h.f.filePath))
      );

    if (sp.get('count') === '1') return NextResponse.json({ total: hits.length }, noStore);

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const restricted = !!v.restricted;
    const lockIt = await lockShaper(ik, v);
    return NextResponse.json({
      items: hits.slice(skip, skip + limit).map(h =>
        lockIt(toItem(ik, h.f, vinfo, restricted, `${Math.round(h.sim * 100)}% alike`), h.f.filePath)),
      nextSkip: skip + limit < hits.length ? skip + limit : null
    }, noStore);
  } catch (e) {
    console.error('[similar]', e);
    return fail('Could not find similar pictures', 500);
  }
}