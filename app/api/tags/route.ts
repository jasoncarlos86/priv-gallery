import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { mediaAccessFor } from '@/lib/media-access';
import { lockedIdsFor } from '@/lib/filelocks';
import { ikClient, ikx, mediaOf, folderOf, isTrashPath, dim, errMsg, type IKFile } from '@/lib/imagekit';
import { ensureTagTables, cleanTag } from '@/lib/tags';
import { ensureArchiveTables } from '@/lib/archive';
import { pool } from '@/lib/walk';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ tags: [] }, noStore);
    await ensureTagTables();
    await ensureArchiveTables();

    const sp = new URL(req.url).searchParams;

    /* the tags on one file */
    const fileId = sp.get('fileId') || '';
    if (fileId) {
      if (!ID_RE.test(fileId)) return fail('Bad file');
      if (!(await (await mediaAccessFor(v)).resolve(fileId))) return fail('File not found', 404);
      const rows = await q<{ id: string; name: string; source: string }>`
        SELECT t.id::text AS id, t.name, ft.source
          FROM file_tags ft JOIN tags t ON t.id = ft.tag_id
         WHERE ft.file_id = ${fileId}
         ORDER BY ft.source DESC, t.name`;
      return NextResponse.json({ tags: rows }, noStore);
    }

    /* every tag, counted over the files this viewer may open */
    const rows = await q<{ id: string; name: string; file_path: string | null; file_id: string | null }>`
      SELECT t.id::text AS id, t.name, ft.file_path, ft.file_id
        FROM tags t
        LEFT JOIN file_tags ft ON ft.tag_id = t.id
        LEFT JOIN trash tr ON tr.file_id = ft.file_id
        LEFT JOIN archive a ON a.file_id = ft.file_id
       WHERE tr.file_id IS NULL AND a.file_id IS NULL
       ORDER BY t.name`;
    const folders = v.folders ?? null;
    const locked = await lockedIdsFor(v);
    const byId = new Map<string, { id: string; name: string; n: number }>();
    for (const r of rows) {
      const t = byId.get(r.id) ?? { id: r.id, name: r.name, n: 0 };
      if (r.file_id && !locked.has(r.file_id) && r.file_path && !isTrashPath(r.file_path) && canSee(folders, folderOf(r.file_path))) t.n++;
      byId.set(r.id, t);
    }
    const tags = [...byId.values()].filter(t => v.role === 'admin' || t.n > 0);
    return NextResponse.json({ tags }, noStore);
  } catch (e) {
    console.error('[tags list]', e);
    return fail('Could not load tags', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Tags need the database', 500);
    await ensureTagTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const fileIds = [...new Set((Array.isArray(body?.fileIds) ? body!.fileIds : [])
      .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 200);
    const tagId = String(body?.tagId ?? '');

    /* put tags (new or existing) on files — a person's choice always counts as manual */
    if (op === 'add') {
      const names = [...new Set((Array.isArray(body?.names) ? body!.names : [])
        .map(n => cleanTag(String(n))).filter(Boolean))].slice(0, 10);
      if (!names.length) return fail('Give a tag name');
      if (!fileIds.length) return fail('Nothing selected');
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);

      const tags: { id: string; name: string }[] = [];
      for (const n of names) {
        const [t] = await q<{ id: string; name: string }>`
          INSERT INTO tags (name) VALUES (${n})
          ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
          RETURNING id::text AS id, name`;
        tags.push(t);
      }

      const files: IKFile[] = [];
      await pool(fileIds, 4, async id => {
        try {
          const d = (await ikx(ik).getFileDetails(id)) as IKFile;
          if (d?.filePath && !isTrashPath(d.filePath)) files.push(d);
        } catch { /* gone */ }
      });
      if (!files.length) return fail('Those files could not be found', 404);

      for (const t of tags) {
        await q`
          INSERT INTO file_tags (tag_id, file_id, file_path, file_name, media, width, height, size, created, source)
          SELECT ${t.id}::bigint, f.id, f.p, f.n, f.m, f.w, f.h, f.s, f.c, 'manual'
            FROM unnest(
              ${files.map(f => f.fileId)}::text[],
              ${files.map(f => f.filePath)}::text[],
              ${files.map(f => f.name)}::text[],
              ${files.map(f => mediaOf(f))}::text[],
              ${files.map(f => dim(f.width))}::int[],
              ${files.map(f => dim(f.height))}::int[],
              ${files.map(f => (typeof f.size === 'number' ? f.size : null))}::bigint[],
              ${files.map(f => f.createdAt ?? null)}::timestamptz[]
            ) AS f(id, p, n, m, w, h, s, c)
          ON CONFLICT (tag_id, file_id) DO UPDATE
             SET file_path = EXCLUDED.file_path, file_name = EXCLUDED.file_name, source = 'manual'`;
        await q`
          DELETE FROM autotag_rejects
           WHERE tag_id = ${t.id}::bigint AND file_id = ANY(${files.map(f => f.fileId)}::text[])`;
      }
      await logEvent({
        actor: v.username, action: 'tag_add', target: names.map(n => `#${n}`).join(' '),
        ip: clientIp(req), detail: `${files.length} file${files.length === 1 ? '' : 's'}`
      });
      return NextResponse.json({ ok: true, tags }, noStore);
    }

    /* take a tag off — if the auto-tagger put it there, it won't put it back */
    if (op === 'remove') {
      if (!/^\d+$/.test(tagId) || !fileIds.length) return fail('Bad request');
      await q`
        INSERT INTO autotag_rejects (file_id, tag_id)
        SELECT file_id, tag_id FROM file_tags
         WHERE tag_id = ${tagId}::bigint AND file_id = ANY(${fileIds}::text[]) AND source = 'auto'
        ON CONFLICT DO NOTHING`;
      await q`DELETE FROM file_tags WHERE tag_id = ${tagId}::bigint AND file_id = ANY(${fileIds}::text[])`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'delete_tag') {
      if (!/^\d+$/.test(tagId)) return fail('Bad tag');
      const [t] = await q<{ name: string }>`DELETE FROM tags WHERE id = ${tagId}::bigint RETURNING name`;
      if (t) await logEvent({ actor: v.username, action: 'tag_delete', target: `#${t.name}`, ip: clientIp(req) });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'rename_tag') {
      if (!/^\d+$/.test(tagId)) return fail('Bad tag');
      const name = cleanTag(String(body?.name ?? ''));
      if (!name) return fail('Give a name');
      try {
        await q`UPDATE tags SET name = ${name} WHERE id = ${tagId}::bigint`;
      } catch {
        return fail('A tag with that name already exists');
      }
      return NextResponse.json({ ok: true, name }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[tags action]', e);
    return fail(errMsg(e), 500);
  }
}