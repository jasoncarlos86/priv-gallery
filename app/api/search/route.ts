import { NextResponse, type NextRequest } from 'next/server';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, urlsFor, cleanPath, folderOf, dim, type IKFile } from '@/lib/imagekit';
import { allFolders, filesIn, pool } from '@/lib/walk';
import { versionInfo, type VersionInfo } from '@/lib/versions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CACHE_MS = 2 * 60_000;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type IK = NonNullable<ReturnType<typeof ikClient>>;

/** Every file in the library, newest first — shared by everyone, kept for 2 minutes. */
let library: { at: number; files: IKFile[] } | null = null;
let loading: Promise<IKFile[]> | null = null;

async function allFiles(ik: IK): Promise<IKFile[]> {
  if (library && Date.now() - library.at < CACHE_MS) return library.files;
  if (loading) return loading;
  loading = (async () => {
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const folders = await allFolders(ik, root);
    const out: IKFile[] = [];
    await pool(folders, 4, async path => {
      for (let skip = 0; skip < 50_000; skip += 1000) {
        const { files, raw } = await filesIn(ik, path, { sort: 'DESC_CREATED', skip, limit: 1000 });
        out.push(...files);
        if (raw < 1000) break;
      }
    });
    out.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
    library = { at: Date.now(), files: out };
    return out;
  })().finally(() => { loading = null; });
  return loading;
}

function toItem(ik: IK, f: IKFile, vinfo: VersionInfo, restricted: boolean) {
  const media = mediaOf(f);
  const u = urlsFor(ik, f.filePath, media);
  return {
    id: f.fileId,
    name: f.name,
    media,
    size: f.size ?? null,
    created: f.createdAt ?? null,
    width: dim(f.width),
    height: dim(f.height),
    versions: vinfo.sizes.get(f.fileId) ?? null,
    thumb: u.thumb,
    view: u.view,
    original: restricted ? '' : u.original
  };
}

/** Files whose name or folder contains every word of the query, in folders this viewer may open. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const sp = new URL(req.url).searchParams;
    const words = (sp.get('q') || '').toLowerCase().trim().slice(0, 80).split(/\s+/).filter(Boolean);
    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';

    if (!words.length || words.join('').length < 2) {
      return NextResponse.json(sp.get('count') === '1' ? { total: 0 } : { items: [], nextSkip: null }, noStore);
    }

    const folders = v.folders ?? null;
    const vinfo = await versionInfo();
    const files = await allFiles(ik);

    const hits = files.filter(f => {
      if (vinfo.hidden.has(f.fileId)) return false;
      if (!canSee(folders, folderOf(f.filePath))) return false;
      if (kind !== 'all' && mediaOf(f) !== kind) return false;
      const hay = `${f.name} ${folderOf(f.filePath)}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });

    if (sp.get('count') === '1') return NextResponse.json({ total: hits.length }, noStore);

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const restricted = !!v.restricted;
    return NextResponse.json({
      items: hits.slice(skip, skip + limit).map(f => toItem(ik, f, vinfo, restricted)),
      nextSkip: skip + limit < hits.length ? skip + limit : null
    }, noStore);
  } catch (e) {
    console.error('[search]', e);
    return fail('Search failed', 500);
  }
}