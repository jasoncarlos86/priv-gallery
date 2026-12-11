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
  size?: number;
  createdAt?: string;
};

// whitelist: never pass a raw query value through to ImageKit
const SORTS: Record<string, string> = {
  newest: 'DESC_CREATED',
  oldest: 'ASC_CREATED',
  name_az: 'ASC_NAME',
  name_za: 'DESC_NAME',
  largest: 'DESC_SIZE',
  smallest: 'ASC_SIZE'
};
const KINDS: Record<string, string> = {
  all: 'all',
  image: 'image',
  video: 'non-image'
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
  const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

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

      return NextResponse.json({ folders }, noStore);
    } catch (e) {
      console.error('[imagekit folders]', e instanceof Error ? e.message : e);
      return NextResponse.json({ folders: [] });
    }
  }

  /* ---- shared: folder + kind ---- */
  const asked = clean(searchParams.get('folder') || '');
  const folder = asked && asked.startsWith(root) ? asked : root;
  const fileType = KINDS[searchParams.get('kind') || 'all'] || 'all';

  /* ---- total count (respects the kind filter) ---- */
  if (searchParams.get('count') === '1') {
    try {
      let total = 0;
      let skip = 0;
      const page = 1000;
      for (let i = 0; i < 50; i++) {
        const batch = (await ik.listFiles({
          skip,
          limit: page,
          type: 'file',
          fileType,
          includeFolder: true,
          path: folder || '/'
        } as never)) as unknown as IKFile[];
        total += batch.filter(f => f.type !== 'folder').length;
        if (batch.length < page) break;
        skip += page;
      }
      return NextResponse.json({ total }, noStore);
    } catch (e) {
      console.error('[imagekit count]', e instanceof Error ? e.message : e);
      return NextResponse.json({ total: null });
    }
  }

  /* ---- one page of files ---- */
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '40', 10) || 40));
  const sort = SORTS[searchParams.get('sort') || 'newest'] || 'DESC_CREATED';

  try {
    const files = (await ik.listFiles({
      skip,
      limit,
      sort,
      type: 'file',
      fileType,
      includeFolder: true,
      path: folder || '/'
    } as never)) as unknown as IKFile[];

    const items = files
      .filter(f => f.type !== 'folder')
      .map(f => {
        const isVideo = f.fileType !== 'image';
        return {
          id: f.fileId,
          name: f.name,
          isVideo,
          size: f.size ?? null,
          created: f.createdAt ?? null,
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
      noStore
    );
  } catch (e) {
    console.error('[imagekit]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}