import { NextResponse, type NextRequest } from 'next/server';
import ImageKit from 'imagekit';
import { getViewer } from '@/lib/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type IKFile = {
  fileId: string;
  name: string;
  filePath: string;
  fileType: string;
  mime?: string;
  type?: string;
  folderPath?: string;
  size?: number;
  createdAt?: string;
};
type Kind = 'all' | 'image' | 'video' | 'audio';
type Media = 'image' | 'video' | 'audio' | 'other';

const SORTS: Record<string, string> = {
  newest: 'DESC_CREATED',
  oldest: 'ASC_CREATED',
  name_az: 'ASC_NAME',
  name_za: 'DESC_NAME',
  largest: 'DESC_SIZE',
  smallest: 'ASC_SIZE'
};

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|ogv)$/i;

// ImageKit calls everything that isn't an image "non-image", so we tell them apart ourselves
function mediaOf(f: IKFile): Media {
  if (f.fileType === 'image') return 'image';
  const mime = (f.mime || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const n = f.name || f.filePath || '';
  if (AUDIO_EXT.test(n)) return 'audio';
  if (VIDEO_EXT.test(n)) return 'video';
  return 'other';
}

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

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

const matches = (f: IKFile, kind: Kind) =>
  f.type !== 'folder' && (kind === 'all' || mediaOf(f) === kind);

export async function GET(req: NextRequest) {
  let restricted = false;
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    restricted = !!viewer.restricted;
  } catch (e) {
    console.error('[images auth]', e);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }

  const ik = client();
  if (!ik) return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });

  const root = clean(process.env.IMAGEKIT_FOLDER || '/');
  const { searchParams } = new URL(req.url);

  /* ---- folder list ---- */
  if (searchParams.get('folders') === '1') {
    try {
      const raw = (await ik.listFiles({
        path: root || '/', type: 'folder', limit: 100, sort: 'ASC_NAME'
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

  const asked = clean(searchParams.get('folder') || '');
  const folder = asked && asked.startsWith(root) ? asked : root;
  const k = searchParams.get('kind');
  const kind: Kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';
  const base = { type: 'file', includeFolder: true, path: folder || '/' };

  /* ---- total count ---- */
  if (searchParams.get('count') === '1') {
    try {
      let total = 0;
      let skip = 0;
      const page = 1000;
      for (let i = 0; i < 50; i++) {
        const batch = (await ik.listFiles({ ...base, skip, limit: page } as never)) as unknown as IKFile[];
        total += batch.filter(f => matches(f, kind)).length;
        if (batch.length < page) break;
        skip += page;
      }
      return NextResponse.json({ total }, noStore);
    } catch (e) {
      console.error('[imagekit count]', e instanceof Error ? e.message : e);
      return NextResponse.json({ total: null });
    }
  }

  /* ---- one page ---- */
  const cursor = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '40', 10) || 40));
  const sort = SORTS[searchParams.get('sort') || 'newest'] || 'DESC_CREATED';

  try {
    const CHUNK = 100;
    const out: IKFile[] = [];
    let raw = cursor;
    let exhausted = false;

    for (let guard = 0; guard < 20 && out.length < limit; guard++) {
      const batch = (await ik.listFiles({ ...base, sort, skip: raw, limit: CHUNK } as never)) as unknown as IKFile[];
      let used = 0;
      for (const f of batch) {
        used++;
        if (matches(f, kind)) {
          out.push(f);
          if (out.length === limit) break;
        }
      }
      raw += used;
      if (batch.length < CHUNK && used === batch.length) { exhausted = true; break; }
    }

    const items = out.map(f => {
      const media = mediaOf(f);
      return {
        id: f.fileId,
        name: f.name,
        media,
        size: f.size ?? null,
        created: f.createdAt ?? null,
        thumb:
          media === 'image'
            ? ik.url({ path: f.filePath, transformation: [{ width: '320', quality: '55' }] })
            : media === 'video'
              ? ik.url({ path: `${f.filePath}/ik-thumbnail.jpg`, transformation: [{ width: '320', quality: '55' }] })
              : '',
        view:
          media === 'image'
            ? ik.url({ path: f.filePath, transformation: [{ width: '1600', quality: '80' }] })
            : ik.url({ path: f.filePath }),
        // view-only users never receive the full-size original
        original: restricted ? '' : ik.url({ path: f.filePath })
      };
    });

    return NextResponse.json({ items, nextSkip: exhausted ? null : raw }, noStore);
  } catch (e) {
    console.error('[imagekit]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}