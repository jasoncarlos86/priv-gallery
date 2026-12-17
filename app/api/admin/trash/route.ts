import { NextResponse, type NextRequest } from 'next/server';
import type ImageKit from 'imagekit';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { ikClient, ikx, urlsFor, errMsg, TRASH, type Media } from '@/lib/imagekit';
import { isValidFolderPath } from '@/lib/folder-names';
import { invalidateCounts } from '@/lib/counts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RETENTION_DAYS = 30;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type TrashRow = {
  file_id: string;
  name: string;
  original_path: string;
  trash_path: string;
  media: string | null;
  deleted_by: string | null;
  deleted_at: string | Date;
};

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

async function purgeOne(ik: ImageKit, row: TrashRow): Promise<void> {
  const x = ikx(ik);
  try {
    await x.deleteFolder(`${TRASH}/${row.file_id}/`);
  } catch (e1) {
    try { await x.deleteFile(row.file_id); }
    catch { throw new Error(errMsg(e1)); }
  }
  await q`DELETE FROM trash WHERE file_id = ${row.file_id}`;
  await q`DELETE FROM fav_items WHERE file_id = ${row.file_id}`; // gone for good: drop it from collections
  try { await q`DELETE FROM file_tags WHERE file_id = ${row.file_id}`; } catch { /* no tags table yet */ }
}

async function restoreOne(ik: ImageKit, row: TrashRow): Promise<void> {
  const x = ikx(ik);
  const dest = row.original_path || '/';

  if (dest !== '/' && !isValidFolderPath(dest)) {
    const nm = dest.split('/').filter(Boolean).pop() || dest;
    throw new Error(`"${nm}" has spaces or symbols ImageKit won't accept — rename it in Settings → Folders, then restore`);
  }

  if (dest !== '/') {
    const cut = dest.lastIndexOf('/');
    await x.createFolder({ folderName: dest.slice(cut + 1), parentFolderPath: dest.slice(0, cut) || '/' }).catch(() => {});
  }

  await x.moveFile({ sourceFilePath: row.trash_path, destinationPath: dest });
  await x.deleteFolder(`${TRASH}/${row.file_id}/`).catch(() => {});
  await q`DELETE FROM trash WHERE file_id = ${row.file_id}`;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    await ensureSchema();

    const expired = await q<TrashRow>`
      SELECT * FROM trash WHERE deleted_at < now() - make_interval(days => ${RETENTION_DAYS}::int)`;
    for (const r of expired) {
      try { await purgeOne(ik, r); } catch (e) { console.warn('[trash autopurge]', errMsg(e)); }
    }

    const rows = await q<TrashRow>`SELECT * FROM trash ORDER BY deleted_at DESC`;
    const now = Date.now();
    const items = rows.map(r => {
      const media = (['image', 'video', 'audio', 'other'].includes(r.media || '') ? r.media : 'other') as Media;
      const u = urlsFor(ik, r.trash_path, media);
      const ageDays = (now - new Date(r.deleted_at).getTime()) / 86_400_000;
      return {
        id: r.file_id,
        name: r.name,
        from: r.original_path,
        media,
        thumb: u.thumb,
        view: u.view,
        deletedAt: new Date(r.deleted_at).toISOString(),
        deletedBy: r.deleted_by,
        daysLeft: Math.max(0, Math.ceil(RETENTION_DAYS - ageDays)),
        restorable: (r.original_path || '/') === '/' || isValidFolderPath(r.original_path)
      };
    });

    return NextResponse.json({ items, retentionDays: RETENTION_DAYS }, noStore);
  } catch (e) {
    console.error('[trash list]', e);
    return fail('Could not load trash', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    await ensureSchema();

    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown } | null;
    const op = String(body?.op ?? '');
    if (op !== 'restore' && op !== 'purge' && op !== 'empty') return fail('Unknown operation');

    const all = await q<TrashRow>`SELECT * FROM trash`;
    let rows: TrashRow[];
    if (op === 'empty') {
      rows = all;
    } else {
      const ids = new Set(
        (Array.isArray(body?.ids) ? body.ids : []).filter((v): v is string => typeof v === 'string' && ID_RE.test(v))
      );
      rows = all.filter(r => ids.has(r.file_id));
    }
    if (!rows.length) return fail('Nothing selected');

    const done: string[] = [];
    const failed: { id: string; error: string }[] = [];

    await pool(rows, 4, async r => {
      try {
        if (op === 'restore') await restoreOne(ik, r);
        else await purgeOne(ik, r);
        done.push(r.file_id);
      } catch (e) {
        failed.push({ id: r.file_id, error: errMsg(e) });
      }
    });

    if (done.length) {
      if (op === 'restore') await invalidateCounts();
      await logEvent({
        actor: admin,
        action: op === 'restore' ? 'file_restore' : op === 'empty' ? 'trash_empty' : 'file_purge',
        target: `${done.length} file${done.length === 1 ? '' : 's'}`,
        ip: clientIp(req)
      });
    }

    return NextResponse.json({ done, failed }, noStore);
  } catch (e) {
    console.error('[trash action]', e);
    return fail('Trash action failed', 500);
  }
}