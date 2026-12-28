import { isPoolId } from '@/lib/pool-config';
import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import {
  ikClient, ikx, cleanPath, isTrashPath, folderOf, mediaOf, posterPath, errMsg, type IKFile, isInboxPath } from '@/lib/imagekit';
import { announce } from '@/lib/arrivals';
import { isValidFolderPath } from '@/lib/folder-names';
import { ensureEngageTables, folderLabel } from '@/lib/engage';
import { invalidateCounts } from '@/lib/counts';
import { pool } from '@/lib/walk';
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
  try { await q`UPDATE video_sums SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* table may not exist yet */ }
  try { await q`UPDATE file_tags SET file_path = ${newPath} WHERE file_id = ${fileId}`; } catch { /* table may not exist yet */ }
  // groups belong to a folder — a file that leaves the folder leaves its group
  try { await q`DELETE FROM file_group_items WHERE file_id = ${fileId}`; } catch { /* no table yet */ }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const x = ikx(ik);

    const body = (await req.json().catch(() => null)) as { ids?: unknown; to?: unknown } | null;
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const to = cleanPath(String(body?.to ?? ''));
    if (!to || !isUnder(to, root) || isTrashPath(to) || !isValidFolderPath(to)) {
      return fail('Pick a board with a plain name (letters, numbers, "-" and "_")');
    }
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 200);
    if (!ids.length) return fail('Nothing selected');

    if (process.env.DATABASE_URL) { await ensureSchema(); await ensureEngageTables(); }

    const moved: string[] = [];
    const failed: { id: string; error: string }[] = [];

    await pool(ids, 4, async id => {
      try {
        const d = (await x.getFileDetails(id)) as IKFile;
        if (!d?.filePath || isTrashPath(d.filePath)) throw new Error('File not found');
        if (folderOf(d.filePath) === to) { moved.push(id); return; }
        await x.moveFile({ sourceFilePath: d.filePath, destinationPath: to });
        const newPath = `${to}/${d.name}`;
        if (process.env.DATABASE_URL) await followMove(id, newPath);

        // the video's thumbnail is named after its path, so give it the new name
        if (!isPoolId(d.fileId) && mediaOf(d) === 'video') {
          const newName = posterPath(newPath).split('/').pop() as string;
          await x.renameFile({ filePath: posterPath(d.filePath), newFileName: newName, purgeCache: false }).catch(() => {});
        }
        if (isInboxPath(d.filePath)) await announce([{ id, path: newPath, media: mediaOf(d) }]); // new to everybody else
        moved.push(id);
      } catch (e) {
        failed.push({ id, error: errMsg(e) });
      }
    });

    if (moved.length) {
      await invalidateCounts();
      await logEvent({
        actor: v.username,
        action: 'file_move',
        target: `${moved.length} file${moved.length === 1 ? '' : 's'}`,
        ip: clientIp(req),
        detail: `to ${to.split('/').pop()}`
      });
    }
    return NextResponse.json({ moved, failed }, noStore);
  } catch (e) {
    console.error('[files move]', e);
    return fail(errMsg(e), 500);
  }
}