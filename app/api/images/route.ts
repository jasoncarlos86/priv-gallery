import { NextResponse } from 'next/server';
import ImageKit from 'imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPIRY = 1800; // 30 min, so a long browse doesn't expire mid-scroll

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
  const t = p.trim();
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
        .map(f => ({
          name: f.name,
          path: clean(f.folderPath || `${root}/${f.name}`)
        }));

      return NextResponse.json({ folders }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (e) {
      console.error('[imagekit folders]', e instanceof Error ? e.message : e);
      return NextResponse.json({ folders: [] });
    }
  }

  /* ---- files ---- */
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '40', 10) || 40));

  const asked = clean(searchParams.get('folder') || '');
  // a caller-supplied folder must stay inside the configured root
  const folder = asked && asked.startsWith(root) ? asked : root;

  const opts: Record<string, unknown> = {
    skip,
    limit,
    sort: 'DESC_CREATED',
    type: 'file',
    includeFolder: true
  };
  if (folder) opts.searchQuery = `filePath : "${folder}/*"`;

  try {
    const files = (await ik.listFiles(opts as never)) as unknown as IKFile[];
    const media = files.filter(f => f.type !== 'folder');

    const items = media.map(f => {
      const isVideo = f.fileType !== 'image';
      return {
        id: f.fileId,
        name: f.name,
        isVideo,
        // small, compressed grid thumb — the main speed win
        thumb: ik.url({
          path: isVideo ? `${f.filePath}/ik-thumbnail.jpg` : f.filePath,
          signed: true,
          expireSeconds: EXPIRY,
          transformation: [{ width: '320', quality: '60' }]
        }),
        // capped full view: a 4K original is wasted on a phone screen
        view: ik.url({
          path: f.filePath,
          signed: true,
          expireSeconds: EXPIRY,
          transformation: isVideo ? [] : [{ width: '1600', quality: '82' }]
        }),
        original: ik.url({ path: f.filePath, signed: true, expireSeconds: EXPIRY })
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