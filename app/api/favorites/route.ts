import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, ikx, mediaOf, isTrashPath, folderOf, urlsFor, dim, errMsg, type IKFile, type Media } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_LISTS = 50;
const MAX_ITEMS = 5000;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type ListRow = { id: string; name: string; n: number; has: boolean | null; cover: unknown };

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ lists: [], ids: [] }, noStore);
    await ensureSchema();

    const sp = new URL(req.url).searchParams;

    /* every file id this person has saved anywhere — drives the ★ on tiles */
    if (sp.get('ids') === '1') {
      const rows = await q<{ file_id: string }>`
        SELECT DISTINCT i.file_id
          FROM fav_items i
          JOIN fav_lists l ON l.id = i.list_id
         WHERE l.owner = ${v.username}`;
      return NextResponse.json({ ids: rows.map(r => r.file_id) }, noStore);
    }

    const fileId = sp.get('fileId') || '';
    const rows = await q<ListRow>`
      SELECT l.id::text AS id, l.name,
             count(i.file_id) FILTER (WHERE t.file_id IS NULL)::int AS n,
             bool_or(i.file_id = ${fileId}) AS has,
             (SELECT json_build_object('p', i2.file_path, 'm', i2.media)
                FROM fav_items i2
                LEFT JOIN trash t2 ON t2.file_id = i2.file_id
               WHERE i2.list_id = l.id AND t2.file_id IS NULL
               ORDER BY i2.added_at DESC
               LIMIT 1) AS cover
        FROM fav_lists l
        LEFT JOIN fav_items i ON i.list_id = l.id
        LEFT JOIN trash t ON t.file_id = i.file_id
       WHERE l.owner = ${v.username}
       GROUP BY l.id
       ORDER BY l.created_at`;

    const ik = ikClient();
    const lists = rows.map(r => {
      const c = (typeof r.cover === 'string' ? JSON.parse(r.cover) : r.cover) as { p?: string; m?: string } | null;
      const thumb = ik && c?.p ? urlsFor(ik, c.p, ((c.m as Media) || 'image')).thumb : '';
      return { id: r.id, name: r.name, n: r.n, has: !!r.has, thumb };
    });

    return NextResponse.json({ lists }, noStore);
  } catch (e) {
    console.error('[favorites list]', e);
    return fail('Could not load collections', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return fail('Collections need the database', 500);
    await ensureSchema();
    const owner = v.username;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const listId = String(body?.listId ?? '');
    const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);

    const ownList = async (id: string) => {
      if (!/^\d+$/.test(id)) return false;
      const r = await q`SELECT 1 FROM fav_lists WHERE id = ${id}::bigint AND owner = ${owner}`;
      return r.length > 0;
    };

    if (op === 'create') {
      if (!name) return fail('Give the collection a name');
      const c = await q<{ n: number }>`SELECT count(*)::int AS n FROM fav_lists WHERE owner = ${owner}`;
      if ((c[0]?.n ?? 0) >= MAX_LISTS) return fail(`You can have up to ${MAX_LISTS} collections`);
      try {
        const r = await q<{ id: string; name: string }>`
          INSERT INTO fav_lists (owner, name) VALUES (${owner}, ${name}) RETURNING id::text AS id, name`;
        return NextResponse.json({ list: r[0] }, noStore);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') return fail('You already have a collection with that name', 409);
        throw e;
      }
    }

    if (op === 'rename') {
      if (!(await ownList(listId))) return fail('Collection not found', 404);
      if (!name) return fail('Give the collection a name');
      try {
        await q`UPDATE fav_lists SET name = ${name} WHERE id = ${listId}::bigint AND owner = ${owner}`;
      } catch (e) {
        if ((e as { code?: string }).code === '23505') return fail('You already have a collection with that name', 409);
        throw e;
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'delete') {
      if (!(await ownList(listId))) return fail('Collection not found', 404);
      await q`DELETE FROM fav_lists WHERE id = ${listId}::bigint AND owner = ${owner}`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'add' || op === 'remove') {
      if (!(await ownList(listId))) return fail('Collection not found', 404);
      const fileId = String(body?.fileId ?? '');
      if (!ID_RE.test(fileId)) return fail('Bad file');

      if (op === 'remove') {
        await q`DELETE FROM fav_items WHERE list_id = ${listId}::bigint AND file_id = ${fileId}`;
        return NextResponse.json({ ok: true }, noStore);
      }

      const c = await q<{ n: number }>`SELECT count(*)::int AS n FROM fav_items WHERE list_id = ${listId}::bigint`;
      if ((c[0]?.n ?? 0) >= MAX_ITEMS) return fail(`A collection can hold up to ${MAX_ITEMS} files`);

      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      let d: IKFile;
      try {
        d = (await ikx(ik).getFileDetails(fileId)) as IKFile;
      } catch (e) {
        return fail(`File not found (${errMsg(e)})`, 404);
      }
      if (!d?.filePath || isTrashPath(d.filePath) || !canSee(v.folders ?? null, folderOf(d.filePath))) {
        return fail('File not found', 404);
      }

      await q`
        INSERT INTO fav_items (list_id, file_id, file_name, file_path, media, width, height)
        VALUES (${listId}::bigint, ${fileId}, ${d.name}, ${d.filePath}, ${mediaOf(d)},
                ${dim(d.width)}, ${dim(d.height)})
        ON CONFLICT (list_id, file_id) DO NOTHING`;
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[favorites action]', e);
    return fail('Could not update collection', 500);
  }
}