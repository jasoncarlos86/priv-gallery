import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { ikClient, ikx, errMsg } from '@/lib/imagekit';
import { moveToTrash } from '@/lib/trash';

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

  const deleted: string[] = [];
  const failed: { id: string; error: string }[] = [];

  await pool(files, 4, async f => {
    try {
      await moveToTrash(ik, f.id, actor);
      deleted.push(f.id);
    } catch (e) {
      failed.push({ id: f.id, error: errMsg(e) });
    }
  });

  // old URLs should stop serving from the CDN
  const gone = new Set(deleted);
  const x = ikx(ik);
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

  return NextResponse.json({ deleted, failed }, { headers: { 'Cache-Control': 'private, no-store' } });
}