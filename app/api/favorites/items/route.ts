import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, urlsFor, folderOf, dim, type Media } from '@/lib/imagekit';
import { versionInfo } from '@/lib/versions';
import { hiddenIdsFor, lockShaper } from '@/lib/filelocks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Row = {
  file_id: string;
  file_name: string | null;
  file_path: string;
  media: string | null;
  width: number | null;
  height: number | null;
};

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Collections need the database', 500);
    await ensureSchema();

    const sp = new URL(req.url).searchParams;
    const listId = sp.get('list') || '';
    if (!/^\d+$/.test(listId)) return fail('Bad collection');

    const own = await q`SELECT 1 FROM fav_lists WHERE id = ${listId}::bigint AND owner = ${v.username}`;
    if (!own.length) return fail('Collection not found', 404);

    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';
    const folders = v.folders ?? null;
    const secret = await hiddenIdsFor(v);

    if (sp.get('count') === '1') {
      const rows = await q<{ file_id: string; file_path: string }>`
        SELECT i.file_id, i.file_path
          FROM fav_items i
          LEFT JOIN trash t ON t.file_id = i.file_id
         WHERE i.list_id = ${listId}::bigint AND t.file_id IS NULL
           AND (${kind}::text = 'all' OR i.media = ${kind}::text)`;
      const total = rows.filter(r => !secret.has(r.file_id) && canSee(folders, folderOf(r.file_path))).length;
      return NextResponse.json({ total }, noStore);
    }

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const sort = sp.get('sort') || 'newest';

    const rows = await q<Row>`
      SELECT i.file_id, i.file_name, i.file_path, i.media, i.width, i.height
        FROM fav_items i
        LEFT JOIN trash t ON t.file_id = i.file_id
       WHERE i.list_id = ${listId}::bigint AND t.file_id IS NULL
         AND (${kind}::text = 'all' OR i.media = ${kind}::text)
       ORDER BY
         CASE WHEN ${sort}::text = 'oldest'  THEN i.added_at END ASC,
         CASE WHEN ${sort}::text = 'name_az' THEN i.file_name END ASC,
         CASE WHEN ${sort}::text = 'name_za' THEN i.file_name END DESC,
         i.added_at DESC
       LIMIT ${limit}::int OFFSET ${skip}::int`;

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const restricted = !!v.restricted;
    const vinfo = await versionInfo();
    const lockIt = await lockShaper(ik, v);

    const items = rows
      .filter(r => !secret.has(r.file_id) && canSee(folders, folderOf(r.file_path)))
      .map(r => {
        const media = (['image', 'video', 'audio', 'other'].includes(r.media || '') ? r.media : 'other') as Media;
        const u = urlsFor(ik, r.file_path, media);
        return lockIt({
          id: r.file_id,
          name: r.file_name || r.file_path.split('/').pop() || r.file_id,
          media,
          size: null,
          created: null,
          width: dim(r.width),
          height: dim(r.height),
          versions: vinfo.sizes.get(r.file_id) ?? null,
          thumb: u.thumb,
          view: u.view,
          original: restricted ? '' : u.original
        }, r.file_path);
      });

    return NextResponse.json(
      { items, nextSkip: rows.length === limit ? skip + rows.length : null },
      noStore
    );
  } catch (e) {
    console.error('[favorites items]', e);
    return fail('Could not load collection', 500);
  }
}