import { NextResponse } from 'next/server';
import ImageKit from 'imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPIRY = 600;

type IKFile = {
  fileId: string;
  name: string;
  filePath: string;
  fileType: string;
  type?: string;
};

function client() {
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!publicKey || !privateKey || !urlEndpoint) return null;
  return new ImageKit({ publicKey, privateKey, urlEndpoint });
}

export async function GET(req: Request) {
  const ik = client();
  if (!ik) {
    return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });
  }

  const raw = (process.env.IMAGEKIT_FOLDER || '/').trim();
  const root = raw === '/' ? '' : '/' + raw.replace(/^\/+|\/+$/g, '');

  const { searchParams } = new URL(req.url);
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(60, Math.max(1, parseInt(searchParams.get('limit') || '30', 10) || 30));
  const debug = searchParams.get('debug') === '1';

  const opts: Record<string, unknown> = {
    skip,
    limit,
    sort: 'DESC_CREATED',
    type: 'file',
    includeFolder: true
  };
  if (root) opts.searchQuery = `filePath : "${root}/*"`;

  try {
    const files = (await ik.listFiles(opts as never)) as unknown as IKFile[];

    if (debug) {
      return NextResponse.json({
        VERSION: 'recursive-v2',
        root: root || '(whole library)',
        query: opts.searchQuery ?? '(none)',
        count: files.length,
        samplePaths: files.slice(0, 10).map(f => ({
          path: f.filePath,
          fileType: f.fileType,
          type: f.type
        }))
      });
    }

    const media = files.filter(f => f.type !== 'folder');

    const items = media.map(f => ({
      id: f.fileId,
      name: f.name,
      type: f.fileType,
      thumb: ik.url({
        path: f.filePath,
        signed: true,
        expireSeconds: EXPIRY,
        transformation: [{ width: '400', quality: '75' }]
      }),
      full: ik.url({ path: f.filePath, signed: true, expireSeconds: EXPIRY })
    }));

    return NextResponse.json(
      { items, nextSkip: files.length === limit ? skip + limit : null },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    console.error('[imagekit]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}