import type ImageKit from 'imagekit';
import { cleanPath, mediaOf, urlsFor, dim, type IKFile } from './imagekit';
import { allFolders, filesIn, pool } from './walk';
import type { VersionInfo } from './versions';

const CACHE_MS = 2 * 60_000;

/** Every file in the library, newest first — shared by everyone, kept for 2 minutes. */
let library: { at: number; files: IKFile[] } | null = null;
let loading: Promise<IKFile[]> | null = null;
let generation = 0;
export function invalidateLibraryCache() {
  generation++;
  library = null;
  loading = null;
}

export async function allFiles(ik: ImageKit): Promise<IKFile[]> {
  if (library && Date.now() - library.at < CACHE_MS) return library.files;
  if (loading) return loading;
  const version = generation;
  const work = (async () => {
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
    if (version === generation) library = { at: Date.now(), files: out };
    return out;
  })();
  loading = work;
  try { return await work; }
  finally { if (loading === work) loading = null; }
}

/** The shape the gallery grid expects. */
export function toItem(ik: ImageKit, f: IKFile, vinfo: VersionInfo, restricted: boolean, reason?: string) {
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
    original: restricted ? '' : u.original,
    ...(reason ? { reason } : {})
  };
}