import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, urlsFor, folderOf, isTrashPath, dim, type Media } from '@/lib/imagekit';
import { ensureTagTables } from '@/lib/tags';
import { ensureArchiveTables } from '@/lib/archive';
import { versionInfo } from '@/lib/versions';
import { lockShaper, lockedIdsFor } from '@/lib/filelocks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Row = {
  file_id: string; file_name: string | null; file_path: string; media: string | null;
  width: number | null; height: number | null; size: string | number | null; created: string | Date | null;
};

/** Files with one tag, newest first, in folders this viewer may open. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Tags need the database', 500);
    await ensureTagTables();
    await ensureArchiveTables();

    const sp = new URL(req.url).searchParams;
    const tag = sp.get('tag') || '';
    if (!/^\d+$/.test(tag)) return fail('Bad tag');
    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';

    const rows = await q<Row>`
      SELECT ft.file_id, ft.file_name, ft.file_path, ft.media, ft.width, ft.height, ft.size, ft.created
        FROM file_tags ft
        LEFT JOIN trash t ON t.file_id = ft.file_id
        LEFT JOIN archive a ON a.file_id = ft.file_id
       WHERE ft.tag_id = ${tag}::bigint AND t.file_id IS NULL AND a.file_id IS NULL
         AND (${kind}::text = 'all' OR ft.media = ${kind}::text)
       ORDER BY ft.created DESC NULLS LAST, ft.added_at DESC
       LIMIT 5000`;

    const folders = v.folders ?? null;
    const locked = await lockedIdsFor(v); // a tag would give away what a locked file shows
    const vinfo = await versionInfo();
    const visible = rows.filter(r =>
      !isTrashPath(r.file_path) && canSee(folders, folderOf(r.file_path)) && !vinfo.hidden.has(r.file_id) && !locked.has(r.file_id)
    );

    if (sp.get('count') === '1') return NextResponse.json({ total: visible.length }, noStore);

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const restricted = !!v.restricted;
    const lockIt = await lockShaper(ik, v);

    const items = visible.slice(skip, skip + limit).map(r => {
      const media = (['image', 'video', 'audio', 'other'].includes(r.media || '') ? r.media : 'other') as Media;
      const u = urlsFor(ik, r.file_path, media);
      return lockIt({
        id: r.file_id,
        name: r.file_name || r.file_path.split('/').pop() || r.file_id,
        media,
        size: r.size == null ? null : Number(r.size),
        created: r.created ? new Date(r.created).toISOString() : null,
        width: dim(r.width),
        height: dim(r.height),
        versions: vinfo.sizes.get(r.file_id) ?? null,
        thumb: u.thumb,
        view: u.view,
        original: restricted ? '' : u.original
      }, r.file_path);
    });

    return NextResponse.json({ items, nextSkip: skip + limit < visible.length ? skip + limit : null }, noStore);
  } catch (e) {
    console.error('[tag items]', e);
    return fail('Could not load this tag', 500);
  }
}