import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, ikx, mediaOf, urlsFor, isTrashPath, isInboxPath, folderOf, dim, errMsg, type IKFile } from '@/lib/imagekit';
import { detachVersion, setPrimary } from '@/lib/versions';
import { invalidateCounts } from '@/lib/counts';
import { lockShaper } from '@/lib/filelocks';
import { mediaAccessFor } from '@/lib/media-access';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** All versions of a file that this viewer may see, main one first. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ items: [] }, noStore);

    const fileId = new URL(req.url).searchParams.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');
    const waiting = (p?: string) => v.role === 'admin' && isInboxPath(p); // the admin can link files that are still in the inbox
    if (!(await (await mediaAccessFor(v)).resolve(fileId))) {
      const f = v.role === 'admin' && ikClient() ? (await ikx(ikClient()!).getFileDetails(fileId).catch(() => null)) as IKFile | null : null;
      if (!waiting(f?.filePath)) return fail('File not found', 404);
    }
    await ensureSchema();

    const g = await q<{ group_id: string }>`SELECT group_id FROM versions WHERE file_id = ${fileId}`;
    if (!g[0]) return NextResponse.json({ items: [] }, noStore);

    const members = await q<{ file_id: string; is_primary: boolean }>`
      SELECT file_id, is_primary FROM versions
       WHERE group_id = ${g[0].group_id}
       ORDER BY is_primary DESC, linked_at, file_id
       LIMIT 60`;

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const x = ikx(ik);

    const details = await Promise.all(
      members.map(m => x.getFileDetails(m.file_id).then(d => d as IKFile).catch(() => null))
    );

    const restricted = !!v.restricted;
    const folders = v.folders ?? null;
    const lockIt = await lockShaper(ik, v);
    const items = members
      .map((m, k) => {
        const d = details[k];
        if (!d?.filePath || (isTrashPath(d.filePath) && !waiting(d.filePath)) || !canSee(folders, folderOf(d.filePath))) return null;
        const media = mediaOf(d);
        const u = urlsFor(ik, d.filePath, media);
        return lockIt({
          id: d.fileId,
          name: d.name,
          media,
          size: d.size ?? null,
          created: d.createdAt ?? null,
          width: dim(d.width),
          height: dim(d.height),
          versions: members.length,
          primary: m.is_primary,
          thumb: u.thumb,
          view: u.view,
          original: restricted ? '' : u.original
        }, d.filePath);
      })
      // a locked version simply isn't offered in the strip
      .filter((it): it is NonNullable<typeof it> => !!it && !it.locked);

    return NextResponse.json({ items }, noStore);
  } catch (e) {
    console.error('[versions list]', e);
    return fail('Could not load versions', 500);
  }
}

/** Admin: make a version the main one, or unlink it from its group. */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return fail('Bad file');

    if (op === 'primary') await setPrimary(fileId);
    else if (op === 'unlink') await detachVersion(fileId);
    else return fail('Unknown operation');

    await invalidateCounts();
    await logEvent({
      actor: v.username,
      action: op === 'primary' ? 'file_version_main' : 'file_version_unlink',
      target: fileId,
      ip: clientIp(req)
    });
    return NextResponse.json({ ok: true }, noStore);
  } catch (e) {
    console.error('[versions action]', e);
    return fail(errMsg(e), 500);
  }
}