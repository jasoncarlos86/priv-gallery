import { NextResponse } from 'next/server';
import ImageKit from 'imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type IKFile = {
  fileId: string;
  name: string;
  filePath: string;
  fileType: string;
  type?: string;
  folderPath?: string;
};

function client() {
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!publicKey || !privateKey || !urlEndpoint) return null;
  return new ImageKit({ publicKey, privateKey, urlEndpoint });
}

const clean = (p: string) => {
  const t = (p || '').trim();
  if (!t || t === '/') return '';
  return '/' + t.replace(/^\/+|\/+$/g, '');
};

export async function GET(req: Request) {
  const ik = client();
  if (!ik) {
    return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });
  }

  const root = clean(process.env.IMAGEKIT_FOLDER || '/');
  const { searchParams } = new URL(req.url);

  /* ---- folder list ---- */
  if (searchParams.get('folders') === '1') {
    try {
      const raw = (await ik.listFiles({
        path: root || '/',
        type: 'folder',
        limit: 100,
        sort: 'ASC_NAME'
      } as never)) as unknown as IKFile[];

      const folders = raw
        .filter(f => f.type === 'folder')
        .map(f => ({ name: f.name, path: clean(f.folderPath || `${root}/${f.name}`) }));

      return NextResponse.json({ folders }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (e) {
      console.error('[imagekit folders]', e instanceof Error ? e.message : e);
      return NextResponse.json({ folders: [] });
    }
  }

    /* ---- total count for one folder ---- */
  if (searchParams.get('count') === '1') {
    const asked = clean(searchParams.get('folder') || '');
    const folder = asked && asked.startsWith(root) ? asked : root;
    try {
      let total = 0;
      let skip = 0;
      const page = 1000; // ImageKit's max per request
      // walk pages until a short one; folders this size are a handful of calls
      for (let i = 0; i < 50; i++) {
        const batch = (await ik.listFiles({
          skip,
          limit: page,
          type: 'file',
          includeFolder: true,
          path: folder || '/'
        } as never)) as unknown as IKFile[];
        const files = batch.filter(f => f.type !== 'folder');
        total += files.length;
        if (batch.length < page) break;
        skip += page;
      }
      return NextResponse.json({ total }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (e) {
      console.error('[imagekit count]', e instanceof Error ? e.message : e);
      return NextResponse.json({ total: null });
    }
  }

  /* ---- files in one folder, paginated ---- */
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '40', 10) || 40));

  const asked = clean(searchParams.get('folder') || '');
  const folder = asked && asked.startsWith(root) ? asked : root;

  // path + includeFolder walks subfolders; it takes a plain value so
  // folder names with spaces ("16 feb 2026") work fine.
  const opts: Record<string, unknown> = {
    skip,
    limit,
    sort: 'DESC_CREATED',
    type: 'file',
    includeFolder: true,
    path: folder || '/'
  };

  try {
    const files = (await ik.listFiles(opts as never)) as unknown as IKFile[];
    const media = files.filter(f => f.type !== 'folder');

    // UNSIGNED urls: identical every time, so the browser and ImageKit's CDN
    // both cache them. ImageKit does the resizing and caches each size — no
    // load on Vercel, and repeat views are instant.
    const items = media.map(f => {
      const isVideo = f.fileType !== 'image';
      return {
        id: f.fileId,
        name: f.name,
        isVideo,
        thumb: ik.url({
          path: isVideo ? `${f.filePath}/ik-thumbnail.jpg` : f.filePath,
          transformation: [{ width: '320', quality: '55' }]
        }),
        view: ik.url({
          path: f.filePath,
          transformation: isVideo ? [] : [{ width: '1600', quality: '80' }]
        }),
        original: ik.url({ path: f.filePath })
      };
    });

    return NextResponse.json(
      { items, nextSkip: files.length === limit ? skip + limit : null },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    console.error('[imagekit]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}