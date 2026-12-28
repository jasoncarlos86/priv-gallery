import { isPoolId, isPoolPhysicalName, poolEnabled } from './pool-config';
import { q } from './db';
import { isR2 } from './r2';
import { gallery, isTrashPath, errMsg, type IKFile } from './imagekit';
import type { Gallery } from './gallery-client';
import { baseOf, dirOf, placeData, tagged } from './places';
import { pool } from './walk';
import { getSetting, setSetting } from './settings';

/*
 * Brings files out of ImageKit folders into the gallery's top folder. For each file, in this order:
 *   1. its board and name are written to the database;
 *   2. it is given a name nobody else has (ImageKit silently merges two files of one name into one);
 *   3. it is moved, and looked up again to make sure it arrived with the same id.
 * Stopping anywhere is safe: the file keeps showing on its board, and the next run carries on from where it really is.
 */

type State = { on: boolean; testedAt: string };
const state = () => getSetting<State>('flat', { on: false, testedAt: '' }, true);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const missing = (e: unknown) => (e as { status?: number })?.status === 404;
class Stop extends Error {}

async function each<T>(g: Gallery, query: Record<string, unknown>): Promise<T[]> {
  const out: T[] = [];
  for (let skip = 0; skip < 100_000; skip += 1000) {
    const batch = await g.raw.listFiles({ ...query, skip, limit: 1000 }).catch(e => { if (missing(e)) return []; throw e; }) as T[];
    out.push(...batch);
    if (batch.length < 1000) break;
  }
  return out;
}

/** The real folders, deepest last, without the hidden ones. */
async function realFolders(g: Gallery, root: string): Promise<string[]> {
  const out: string[] = [], queue = [root];
  while (queue.length && out.length < 2000) {
    const found = await Promise.all(queue.splice(0, 5).map(async p =>
      (await each<IKFile>(g, { path: p || '/', type: 'folder' })).filter(f => f.type === 'folder')
        .map(f => `/${(f.folderPath || `${p}/${f.name}`).replace(/^\/+|\/+$/g, '')}`)));
    for (const path of found.flat()) if (!isTrashPath(path) && !out.includes(path)) { out.push(path); queue.push(path); }
  }
  return out;
}

async function look(g: Gallery, root: string) {
  await g.places.sync(0);
  const folders = await realFolders(g, root), files: IKFile[] = [], empty: string[] = [], full = new Set<string>();
  await pool(poolEnabled() && root ? [root, ...folders] : folders, 5, async path => {
    const here = (await each<IKFile>(g, { path, type: 'file' })).filter(f => f.type !== 'folder');
    // ImageKit's list can show a file that has just left for another minute
    const left = here.filter(f => !isR2(g.places.get(f.fileId)?.real) && !isPoolPhysicalName(f.name) && (!g.places.get(f.fileId)?.settled || (poolEnabled() && dirOf(f.filePath) !== '')));
    files.push(...left);
    if (here.length) full.add(path); else empty.push(path);
  });
  return { folders, files, empty: empty.filter(p => !folders.some(x => x.startsWith(`${p}/`))), full };
}

export async function flatStatus() {
  const { g, root } = need(), l = await look(g, root), s = await state();
  const own = g.places.all().filter(p => !isR2(p.real) && !isPoolId(p.id) && !/^c\d+_/.test(p.id));
  return {
    on: s.on, left: l.files.length, done: own.filter(p => p.settled).length,
    folders: (poolEnabled() && root ? [root,...l.folders] : l.folders).map(path => ({ path, files: l.files.filter(f => dirOf(f.filePath) === path).length })).sort((a, b) => a.path.localeCompare(b.path)),
    root: poolEnabled() ? '/' : root || '/', pool: poolEnabled()
  };
}
function need() {
  const x = gallery();
  if (!x || !process.env.DATABASE_URL) throw new Error('This needs ImageKit and the database');
  return x;
}

/** Try rename and move on a tiny picture of our own, and see that ImageKit keeps the id. Everything else is tied to it. */
async function rehearse(g: Gallery): Promise<void> {
  const tag = Math.random().toString(36).slice(2, 10), a = `/_trash/check-${tag}-a`, b = `/_trash/check-${tag}-b`;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const up = await g.raw.upload({ file: png, fileName: 'check.png', folder: a });
  try {
    await g.raw.renameFile({ filePath: up.filePath, newFileName: 'checked.png', purgeCache: false });
    await g.raw.createFolder({ folderName: baseOf(b), parentFolderPath: '/_trash' }).catch(() => {});
    await g.raw.moveFile({ sourceFilePath: `${a}/checked.png`, destinationPath: b });
    if (!(await arrived(g, up.fileId, `${b}/checked.png`))) throw new Stop('A test picture did not keep its id after moving, so nothing of yours was moved');
  } finally {
    await g.raw.deleteFile(up.fileId).catch(() => {});
    for (const p of [a, b]) await g.raw.deleteFolder(p).catch(() => {});
  }
}
async function arrived(g: Gallery, id: string, path: string): Promise<boolean> {
  for (let n = 0; n < 6; n++) {
    if (n) await sleep(500 * n);
    const d = await g.raw.getFileDetails(id).catch(e => { if (missing(e)) return null; throw e; }) as IKFile | null;
    if (d?.filePath === path) return true;
  }
  return false;
}

/** The name it is stored under: readable, and never the same as another file's. */
export function storedName(name: string, id: string): string {
  const tag = id.slice(-10);
  if (name.includes(`_${tag}`)) return name;
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot).replace(/[^A-Za-z0-9.]/g, '') : '';
  return tagged((stem.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'file') + ext, tag);
}

async function bring(g: Gallery, root: string, id: string): Promise<void> {
  const d = await g.raw.getFileDetails(id).catch(e => { if (missing(e)) return null; throw e; }) as IKFile | null;
  if (!d || isTrashPath(d.filePath)) { await g.places.drop(id); return; } // deleted or put in the trash meanwhile
  if (!g.places.get(id)) {
    const row = { id, folder: dirOf(d.filePath), name: d.name, real: d.filePath, data: placeData(d), settled: false };
    await g.places.put(row).catch(e => {
      if ((e as { status?: number }).status !== 409) throw e;
      return g.places.put({ ...row, name: tagged(d.name, id.slice(-4)) });
    });
  }
  let real = d.filePath;
  if (dirOf(real) !== root) {
    const name = storedName(d.name, id);
    if (poolEnabled()) {
      const matches = await each<IKFile>(g,{path:root || '/',type:'file',searchQuery:`name = "${name}"`});
      if (matches.some(f=>f.name===name && f.fileId!==id)) throw new Stop('Root filename collision; migration paused');
    }
    if (name !== d.name) {
      await g.raw.renameFile({ filePath: real, newFileName: name, purgeCache: false });
      real = `${dirOf(real)}/${name}`;
      await g.places.stored(id, real, false);
    }
    await g.raw.moveFile({ sourceFilePath: real, destinationPath: root || '/' });
    real = `${root}/${name}`;
    await g.places.stored(id, real, false);
    if (!(await arrived(g, id, real))) throw new Stop(`ImageKit did not confirm that ${d.name} arrived`);
  }
  await g.places.stored(id, real, true);
}

/** Bring as many as fit in the time. `minAge` leaves files alone that may still be uploading to the same place. */
export async function flatStep(ms: number, minAge = 0) {
  const { g, root } = need(), until = Date.now() + ms;
  const s = await state();
  if (!s.testedAt) {
    await rehearse(g);
    await setSetting('flat', { on: true, testedAt: new Date().toISOString() } satisfies State);
  } else if (!s.on) await setSetting('flat', { ...s, on: true });

  const l = await look(g, root);
  const ids = [...new Set([
    ...g.places.all().filter(p => !p.settled && !isPoolId(p.id) && !/^c\d+_/.test(p.id)).map(p => p.id),
    ...l.files.filter(f => Date.now() - (Date.parse(f.createdAt || '') || 0) >= minAge).map(f => f.fileId)
  ])];
  for (const path of l.folders) if (!g.places.folders.has(path)) await g.places.addFolder(path); // an empty board stays a board
  let moved = 0, stop = '';
  const failed: { id: string; error: string }[] = [];
  await pool(ids, 5, async id => {
    if (stop || Date.now() > until) return;
    try { await bring(g, poolEnabled() ? '' : root, id); moved++; }
    catch (e) {
      failed.push({ id, error: errMsg(e) });
      if (e instanceof Stop || failed.length >= 8) stop = errMsg(e);
    }
  });
  g.forget();
  const left = Math.max(0, ids.length - moved);
  return { moved, left, failed: failed.slice(0, 5), stop, folders: left || poolEnabled() ? l.folders.length : await clearEmpty(g, l.empty) };
}

const WAIT_MIN = 10;
/**
 * Deleting an ImageKit folder deletes what is in it, and its lists run up to a minute or two behind. So a folder goes
 * only when it has been empty for ten minutes and nothing was uploaded to it in the last hour.
 */
async function clearEmpty(g: Gallery, empty: string[]): Promise<number> {
  await q`UPDATE gallery_folders SET empty_since = NULL WHERE empty_since IS NOT NULL AND NOT (path = ANY(${empty}::text[]))`;
  if (!empty.length) return (await realFolders(g, need().root)).length;
  await q`UPDATE gallery_folders SET empty_since = now() WHERE empty_since IS NULL AND path = ANY(${empty}::text[])`;
  const busy = new Set((await q<{ folder: string }>`SELECT DISTINCT folder FROM recent_files WHERE at > now() - interval '1 hour'`.catch(() => [])).map(r => r.folder));
  const due = await q<{ path: string }>`
    SELECT path FROM gallery_folders WHERE path = ANY(${empty}::text[]) AND empty_since < now() - make_interval(mins => ${WAIT_MIN}::int)`;
  for (const { path } of due) {
    if (busy.has(path)) continue;
    const inside = await Promise.all(['file', 'folder'].map(type => g.raw.listFiles({ path, type, limit: 1 }).catch(e => { if (missing(e)) return []; throw e; })));
    if (inside.some(x => x.length)) continue;
    await g.raw.deleteFolder(path).catch(e => { if (!missing(e)) throw e; });
  }
  return (await realFolders(g, need().root)).length;
}

/** Every night: bring in new uploads, and forget files that were deleted in ImageKit itself. */
export async function flatNightly(): Promise<string | undefined> {
  if (!(await state()).on || (poolEnabled() && process.env.IMAGEKIT_POOL_MIGRATE_LEGACY !== 'true')) return;
  const r = await flatStep(15_000, 3600_000);
  if (r.stop) throw new Error(r.stop);
  const { g, root } = need();
  const there = new Set((await each<IKFile>(g, { path: (poolEnabled() ? '' : root) || '/', type: 'file' })).map(f => f.fileId));
  let gone = 0;
  for (const p of g.places.all().filter(p => p.settled && !isR2(p.real) && !isPoolId(p.id) && !/^c\d+_/.test(p.id) && !there.has(p.id)).slice(0, 40)) {
    const d = await g.raw.getFileDetails(p.id).catch(e => { if (missing(e)) return null; throw e; }) as IKFile | null;
    if (d && !isTrashPath(d.filePath)) { if (d.filePath !== p.real) await g.places.stored(p.id, d.filePath, dirOf(d.filePath) === (poolEnabled() ? '' : root)); continue; }
    await g.places.drop(p.id);
    gone++;
  }
  return [r.moved && `${r.moved} brought in`, gone && `${gone} no longer in ImageKit`].filter(Boolean).join(', ') || undefined;
}
