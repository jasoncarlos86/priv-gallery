import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, folderOf, type IKFile } from '@/lib/imagekit';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { lockedIdsFor } from '@/lib/filelocks';
import { mediaAccessFor } from '@/lib/media-access';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { mixRelated } from '@/lib/related';
import { currentModel } from '@/lib/embeds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, ...noStore });

/**
 * "More like this" under an open picture. Uses the picture index when there is one, then shared tags,
 * then neighbours in the same folder, then the rest, so there is always somewhere to go next.
 * Locked files are left out completely.
 */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const fileId = new URL(req.url).searchParams.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');
    const quota = await takeRateLimit('related', v.username, 120, 60);
    if (!quota.allowed) return limited(quota.retryAfter);

    const file = await (await mediaAccessFor(v, ik)).resolve(fileId);
    if (!file) return fail('File not found', 404);

    const [locked, vinfo, library] = await Promise.all([lockedIdsFor(v), versionInfo(), allFiles(ik)]);
    const pool = library.filter(f => {
      const m = mediaOf(f);
      return f.fileId !== fileId && (m === 'image' || m === 'video') && !vinfo.hidden.has(f.fileId) &&
        !locked.has(f.fileId) && canSee(v.folders ?? null, folderOf(f.filePath));
    });
    const byId = new Map(pool.map(f => [f.fileId, f]));
    const pick = (rows: { file_id: string }[]) => rows.map(r => byId.get(r.file_id)).filter((f): f is IKFile => !!f);

    // both tables are made by optional features, so either may be missing
    const model = await currentModel();
    const [alike, tagged] = process.env.DATABASE_URL ? await Promise.all([
      q<{ file_id: string }>`
        WITH t AS (SELECT vec FROM image_embeds WHERE file_id = ${fileId} AND model = ${model})
        SELECT e.file_id FROM image_embeds e, t
         WHERE e.model = ${model} AND e.file_id <> ${fileId} AND 1 - (e.vec <=> t.vec) >= 0.6
         ORDER BY e.vec <=> t.vec LIMIT 60`.catch(() => []),
      q<{ file_id: string }>`
        SELECT o.file_id FROM file_tags mine JOIN file_tags o ON o.tag_id = mine.tag_id AND o.file_id <> mine.file_id
         WHERE mine.file_id = ${fileId} GROUP BY o.file_id ORDER BY count(*) DESC, o.file_id LIMIT 60`.catch(() => [])
    ]) : [[], []];

    const items = mixRelated(file, pick(alike), pick(tagged), pool, 36)
      .map(r => toItem(ik, r.file, vinfo, !!v.restricted, r.reason));
    return NextResponse.json({ items }, noStore);
  } catch (e) {
    console.error('[related]', e);
    return fail('Could not find related pictures', 500);
  }
}
