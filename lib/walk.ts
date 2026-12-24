import type ImageKit from 'imagekit';
import { cleanPath, isTrashPath, type IKFile } from './imagekit';

/*
 * ImageKit only lists what sits directly inside a path. Listing the root
 * returns the top-level folders, not the files inside them — so anything
 * that needs "the whole library" has to walk folder by folder.
 */

const FOLDER_TTL = 2 * 60_000;
let folderCache: { at: number; root: string; list: string[] } | null = null;
let generation = 0;
const folderPending = new Map<string, Promise<string[]>>();

export function invalidateFolderCache() {
  generation++;
  folderCache = null;
  folderPending.clear();
}

/** Every folder under root (root first), breadth-first, trash skipped. */
export async function allFolders(ik: ImageKit, root: string, fresh = false): Promise<string[]> {
  if (!fresh && folderCache && folderCache.root === root && Date.now() - folderCache.at < FOLDER_TTL) {
    return folderCache.list;
  }
  if (!fresh) {
    const pending = folderPending.get(root);
    if (pending) return pending;
  }
  const version = generation;
  const work = (async () => {
    const start = root || '/';
    const out: string[] = [start];
    const seen = new Set(out);
    const queue: string[] = [start];

    while (queue.length && out.length < 400) {
      const p = queue.shift() as string;
      const subs = (await ik.listFiles({ path: p, type: 'folder', limit: 1000 } as never)) as unknown as IKFile[];
      for (const s of subs) {
        if (s.type !== 'folder') continue;
        const path = cleanPath(s.folderPath || `${p === '/' ? '' : p}/${s.name}`);
        if (!path || isTrashPath(path) || seen.has(path)) continue;
        seen.add(path);
        out.push(path);
        queue.push(path);
      }
    }

    if (version === generation) folderCache = { at: Date.now(), root, list: out };
    return out;
  })();
  folderPending.set(root, work);
  try { return await work; }
  finally { if (folderPending.get(root) === work) folderPending.delete(root); }
}

/** Files directly inside one folder. `raw` is the unfiltered batch size, for paging. */
export async function filesIn(
  ik: ImageKit,
  path: string,
  opts: { sort?: string; skip?: number; limit?: number } = {}
): Promise<{ files: IKFile[]; raw: number }> {
  const batch = (await ik.listFiles({
    path: path || '/',
    type: 'file',
    sort: opts.sort ?? 'ASC_CREATED',
    skip: opts.skip ?? 0,
    limit: opts.limit ?? 100
  } as never)) as unknown as IKFile[];
  return {
    files: batch.filter(f => f.type !== 'folder' && !isTrashPath(f.filePath)),
    raw: batch.length
  };
}

export async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}