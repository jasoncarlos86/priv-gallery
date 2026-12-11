import { NextResponse } from 'next/server';
import ImageKit from 'imagekit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPIRY = 600; // signed links die after 10 minutes

type IKFile = {
  fileId: string;
  name: string;
  filePath: string;
  fileType: string;
  width?: number;
  height?: number;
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
    return NextResponse.json(
      { error: 'ImageKit keys are not configured on the server' },
      { status: 500 }
    );
  }

  const root = process.env.IMAGEKIT_FOLDER || '/';
  const { searchParams } = new URL(req.url);
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(60, Math.max(1, parseInt(searchParams.get('limit') || '30', 10) || 30));

  // a caller-supplied folder must stay inside the configured root
  const asked = searchParams.get('folder') || root;
  const folder = asked.startsWith(root) ? asked : root;

  try {
    const files = (await ik.listFiles({
      path: folder,
      skip,
      limit,
      sort: 'DESC_CREATED'
    })) as unknown as IKFile[];

    const items = files.map(f => ({
      id: f.fileId,
      name: f.name,
      type: f.fileType,
      width: f.width ?? null,
      height: f.height ?? null,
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