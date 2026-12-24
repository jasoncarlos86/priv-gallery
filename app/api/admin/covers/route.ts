import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, mediaOf, posterPath, cleanPath, isTrashPath, errMsg, type IKFile } from '@/lib/imagekit';
import { ensureCoverTable } from '@/lib/covers';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** The folder card a file belongs to (the top-level folder under the gallery root). */
function topFolder(filePath: string, root: string): string | null {
  if (root && !filePath.startsWith(root + '/')) return null;
  const parts = filePath.slice(root.length).split('/').filter(Boolean);
  return parts.length >= 2 ? `${root}/${parts[0]}` : null;
}

async function lookup(fileId: string) {
  const ik = ikClient();
  if (!ik) throw new Error('ImageKit keys are not configured');
  const d = (await ikx(ik).getFileDetails(fileId)) as IKFile;
  if (!d?.filePath || isTrashPath(d.filePath)) return null;
  const media = mediaOf(d);
  if (media !== 'image' && media !== 'video') return null;
  const top = topFolder(d.filePath, cleanPath(process.env.IMAGEKIT_FOLDER || '/'));
  if (!top) return null;
  return { top, coverPath: media === 'video' ? posterPath(d.filePath) : d.filePath };
}

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return NextResponse.json({ folder: null }, noStore);
    const fileId = new URL(req.url).searchParams.get('fileId') || '';
    if (!ID_RE.test(fileId)) return fail('Bad file');
    await ensureCoverTable();

    const f = await lookup(fileId);
    if (!f) return NextResponse.json({ folder: null }, noStore);
    const [row] = await q<{ file_path: string | null; pinned: boolean }>`
      SELECT file_path, pinned FROM folder_covers WHERE path = ${f.top}`;
    return NextResponse.json({
      folder: f.top.split('/').pop(),
      pinned: !!row?.pinned && row.file_path === f.coverPath
    }, noStore);
  } catch (e) {
    console.error('[cover get]', e);
    return fail(errMsg(e), 500);
  }
}

/** { op: 'pin' | 'unpin', fileId } */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Covers need the database', 500);
    await ensureCoverTable();

    const body = (await req.json().catch(() => null)) as { op?: unknown; fileId?: unknown } | null;
    const fileId = String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return fail('Bad file');
    const f = await lookup(fileId);
    if (!f) return fail('This file is not inside a folder', 400);
    const name = f.top.split('/').pop() || f.top;

    if (body?.op === 'pin') {
      await q`
        INSERT INTO folder_covers (path, file_path, file_id, pinned, at) VALUES (${f.top}, ${f.coverPath}, ${fileId}, true, now())
        ON CONFLICT (path) DO UPDATE SET file_path = EXCLUDED.file_path, file_id = EXCLUDED.file_id, pinned = true, at = now()`;
      await logEvent({ actor: v.username, action: 'folder_cover', target: name, ip: clientIp(req), detail: 'chosen' });
      return NextResponse.json({ ok: true, pinned: true }, noStore);
    }

    if (body?.op === 'unpin') {
      // back to automatic: mark it old so a fresh random cover is picked next time
      await q`
        UPDATE folder_covers SET pinned = false, at = now() - interval '2 days' WHERE path = ${f.top}`;
      await logEvent({ actor: v.username, action: 'folder_cover', target: name, ip: clientIp(req), detail: 'automatic' });
      return NextResponse.json({ ok: true, pinned: false }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[cover set]', e);
    return fail(errMsg(e), 500);
  }
}