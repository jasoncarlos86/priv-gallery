import { NextResponse } from 'next/server';
import ImageKit from 'imagekit';

export const runtime = 'nodejs';

const ik = new ImageKit({
  publicKey: process.env.IMAGEKIT_PUBLIC_KEY!,
  privateKey: process.env.IMAGEKIT_PRIVATE_KEY!,
  urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT!
});

const ROOT = process.env.IMAGEKIT_FOLDER || '/';
const EXPIRY = 600; // signed links die after 10 minutes

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10));
  const limit = Math.min(60, parseInt(searchParams.get('limit') || '30', 10));

  // a caller-supplied folder must stay inside ROOT
  const asked = searchParams.get('folder') || ROOT;
  const folder = asked.startsWith(ROOT) ? asked : ROOT;

  try {
    const files = await ik.listFiles({ path: folder, skip, limit, sort: 'DESC_CREATED' });

    const items = files.map((f: any) => ({
      id: f.fileId,
      name: f.name,
      type: f.fileType,
      width: f.width,
      height: f.height,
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
  } catch (e: any) {
    console.error('[imagekit]', e?.message);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}