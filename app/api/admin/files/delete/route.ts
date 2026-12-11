import { NextResponse, type NextRequest } from 'next/server';
import ImageKit from 'imagekit';
import { isAdminRequest } from '@/lib/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX = 200;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function client() {
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!publicKey || !privateKey || !urlEndpoint) return null;
  return new ImageKit({ publicKey, privateKey, urlEndpoint });
}

/** run fn over items with at most n in flight, so we don't hammer ImageKit */
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

export async function POST(req: NextRequest) {
  try {
    if (!(await isAdminRequest(req))) {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }

  const ik = client();
  if (!ik) return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });

  const body = (await req.json().catch(() => null)) as { files?: unknown } | null;
  const raw: unknown[] = Array.isArray(body?.files) ? body.files : [];

  // only purge URLs on our own ImageKit endpoint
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

  await pool(files, 5, async f => {
    try {
      await ik.deleteFile(f.id);
      deleted.push(f.id);
    } catch (e) {
      failed.push({ id: f.id, error: e instanceof Error ? e.message : 'failed' });
    }
  });

  // best-effort: drop cached copies so old links stop working sooner
  const gone = new Set(deleted);
  const urls = files.filter(f => gone.has(f.id)).flatMap(f => f.urls);
  await Promise.allSettled(urls.map(u => ik.purgeCache(u)));

  return NextResponse.json(
    { deleted, failed },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}