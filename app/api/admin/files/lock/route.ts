import { isPoolId } from '@/lib/pool-config';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import {
  ikClient, ikx, folderOf, mediaOf, posterPath, isTrashPath, errMsg, type IKFile
} from '@/lib/imagekit';
import { ensureEngageTables, folderLabel } from '@/lib/engage';
import { ensureLockTables, hashCode } from '@/lib/locks';
import { invalidateCounts } from '@/lib/counts';
import { pool } from '@/lib/walk';
import { cornerOf, isCorner, CORNER } from '@/lib/corner';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Point every saved reference at the file's new path. */
async function followMove(fileId: string, newPath: string) {
  await q`UPDATE fav_items SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE reports SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE image_hashes SET file_path = ${newPath} WHERE file_id = ${fileId}`;
  await q`UPDATE file_meta SET file_path = ${newPath}, folder = ${folderLabel(newPath)} WHERE file_id = ${fileId}`;
  try { await q`UPDATE video_sums SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* no table yet */ }
  try { await q`UPDATE file_tags SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* no table yet */ }
}

/**
 * { ids, code? } — move files into their folder's locked corner.
 * A folder's first locked file needs a code; without one the answer is { needCode: true }.
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    if (!process.env.DATABASE_URL) return fail('Locking needs the database', 500);
    const x = ikx(ik);

    const body = (await req.json().catch(() => null)) as { ids?: unknown; code?: unknown } | null;
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 200);
    if (!ids.length) return fail('Nothing selected');
    const code = String(body?.code ?? '').trim();

    await ensureSchema();
    await ensureEngageTables();
    await ensureLockTables();

    const files: IKFile[] = [];
    const failed: { id: string; error: string }[] = [];
    await pool(ids, 5, async id => {
      try {
        const d = (await x.getFileDetails(id)) as IKFile;
        if (!d?.filePath || isTrashPath(d.filePath)) throw new Error('File not found');
        const folder = folderOf(d.filePath);
        if (folder === '/') throw new Error('Move it into a board first');
        if (isCorner(folder)) throw new Error('Already locked');
        files.push(d);
      } catch (e) {
        failed.push({ id, error: errMsg(e) });
      }
    });
    if (!files.length) return NextResponse.json({ moved: [], failed }, noStore);

    const corners = [...new Set(files.map(f => cornerOf(folderOf(f.filePath))))];
    const existing = new Set((await q<{ path: string }>`
      SELECT path FROM folder_locks WHERE path = ANY(${corners}::text[])`).map(r => r.path));
    const missing = corners.filter(c => !existing.has(c));

    if (missing.length) {
      if (!code) return NextResponse.json({ needCode: true, folders: missing.map(c => c.split('/').slice(-2, -1)[0]) }, noStore);
      if (code.length < 4 || code.length > 64) return fail('Use a code of 4 to 64 characters');
      for (const c of missing) {
        const { salt, hash } = hashCode(code);
        await q`
          INSERT INTO folder_locks (path, salt, hash, created_by) VALUES (${c}, ${salt}, ${hash}, ${v.username})
          ON CONFLICT (path) DO NOTHING`;
      }
    }

    for (const c of corners) {
      const parent = c.slice(0, -(CORNER.length + 1));
      await x.createFolder({ folderName: CORNER, parentFolderPath: parent }).catch(() => {});
    }

    const moved: string[] = [];
    await pool(files, 4, async d => {
      try {
        const corner = cornerOf(folderOf(d.filePath));
        await x.moveFile({ sourceFilePath: d.filePath, destinationPath: corner });
        const newPath = `${corner}/${d.name}`;
        await followMove(d.fileId, newPath);
        if (!isPoolId(d.fileId) && mediaOf(d) === 'video') {
          const newName = posterPath(newPath).split('/').pop() as string;
          await x.renameFile({ filePath: posterPath(d.filePath), newFileName: newName, purgeCache: false }).catch(() => {});
        }
        moved.push(d.fileId);
      } catch (e) {
        failed.push({ id: d.fileId, error: errMsg(e) });
      }
    });

    if (moved.length) {
      await invalidateCounts();
      await logEvent({
        actor: v.username, action: 'file_lock', ip: clientIp(req),
        target: `${moved.length} file${moved.length === 1 ? '' : 's'}`
      });
    }
    return NextResponse.json({ moved, failed }, noStore);
  } catch (e) {
    console.error('[files lock]', e);
    return fail(errMsg(e), 500);
  }
}