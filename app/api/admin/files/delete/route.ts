import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { ikClient, ikx, mediaOf, isTrashPath, errMsg, TRASH, type IKFile } from '@/lib/imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX = 200;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

export async function POST(req: NextRequest) {
  let actor = '';
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    actor = v.username;
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: 'Trash needs the database (DATABASE_URL)' }, { status: 500 });
  }
  const ik = ikClient();
  if (!ik) return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });
  const x = ikx(ik);

  const body = (await req.json().catch(() => null)) as { files?: unknown } | null;
  const raw: unknown[] = Array.isArray(body?.files) ? body.files : [];
  const endpoint = (process.env.IMAGEKIT_URL_ENDPOINT || '').replace(/\/+$/, '') + '/';

  const files = raw.slice(0, MAX)
    .map(f => {
      const o = (f || {}) as { id?: unknown; urls?: unknown };
      return {
        id: typeof o.id === 'string' ? o.id : '',
        urls: Array.isArray(o.urls)
          ? o.urls.filter((u): u is string => typeof u === 'string' && u.startsWith(endpoint)).slice(0, 3)
          : []
      };
    })
    .filter(f => ID_RE.test(f.id));

  if (!files.length) return NextResponse.json({ error: 'Nothing to delete' }, { status: 400 });

  await ensureSchema();
  await x.createFolder({ folderName: TRASH.slice(1), parentFolderPath: '/' }).catch(() => {});

  const deleted: string[] = [];
  const failed: { id: string; error: string }[] = [];

  await pool(files, 4, async f => {
    try {
      const d = (await x.getFileDetails(f.id)) as IKFile;
      if (!d?.filePath) throw new Error('file not found');
      if (isTrashPath(d.filePath)) throw new Error('already in trash');

      const cut = d.filePath.lastIndexOf('/');
      const from = cut > 0 ? d.filePath.slice(0, cut) : '/';
      // one folder per file, so two files with the same name never collide
      const dest = `${TRASH}/${f.id}`;

      await x.createFolder({ folderName: f.id, parentFolderPath: TRASH }).catch(() => {});
      await x.moveFile({ sourceFilePath: d.filePath, destinationPath: dest });

      await q`
        INSERT INTO trash (file_id, name, original_path, trash_path, media, deleted_by)
        VALUES (${f.id}, ${d.name}, ${from}, ${`${dest}/${d.name}`}, ${mediaOf(d)}, ${actor})
        ON CONFLICT (file_id) DO UPDATE
           SET name = EXCLUDED.name, original_path = EXCLUDED.original_path,
               trash_path = EXCLUDED.trash_path, media = EXCLUDED.media,
               deleted_by = EXCLUDED.deleted_by, deleted_at = now()`;
      deleted.push(f.id);
    } catch (e) {
      failed.push({ id: f.id, error: errMsg(e) });
    }
  });

  // old URLs should stop serving from the CDN
  const gone = new Set(deleted);
  const urls = files.filter(f => gone.has(f.id)).flatMap(f => f.urls);
  await Promise.allSettled(urls.map(u => x.purgeCache(u)));

  if (deleted.length) {
    await logEvent({
      actor,
      action: 'file_trash',
      target: `${deleted.length} file${deleted.length === 1 ? '' : 's'}`,
      ip: clientIp(req)
    });
  }

  // the gallery reads `deleted`; the name stays for compatibility
  return NextResponse.json({ deleted, failed }, { headers: { 'Cache-Control': 'private, no-store' } });
}