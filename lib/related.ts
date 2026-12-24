import { createHash } from 'node:crypto';
import { folderOf, type IKFile } from './imagekit';

export type Related = { file: IKFile; reason: string };

const rank = (seed: string, id: string) => createHash('sha1').update(`${seed}:${id}`).digest().readUInt32BE(0);
const at = (f: IKFile) => Date.parse(f.createdAt || '') || 0;

/** Closest first, without repeats: looks alike, shares tags, same folder around the same time, then a few surprises. */
export function mixRelated(file: IKFile, alike: IKFile[], tagged: IKFile[], pool: IKFile[], max: number): Related[] {
  const out = new Map<string, Related>();
  const add = (list: IKFile[], reason: string, upTo: number) => {
    let n = 0;
    for (const f of list) {
      if (out.size >= max || n >= upTo) return;
      if (f.fileId === file.fileId || out.has(f.fileId)) continue;
      out.set(f.fileId, { file: f, reason });
      n++;
    }
  };
  add(alike, 'Looks alike', 24);
  add(tagged, 'Same tags', 18);
  const here = folderOf(file.filePath);
  const near = pool.filter(f => folderOf(f.filePath) === here).sort((a, b) => Math.abs(at(a) - at(file)) - Math.abs(at(b) - at(file)));
  add(near, 'Same folder', 18);
  const rest = pool.filter(f => folderOf(f.filePath) !== here).sort((a, b) => rank(file.fileId, a.fileId) - rank(file.fileId, b.fileId));
  add(rest, 'Something different', max);
  return [...out.values()];
}

/** The same small set for one person all day, a new one tomorrow: things they never opened, older ones first in line. */
export function dailyPick(files: IKFile[], opened: ReadonlySet<string>, seed: string, max: number): IKFile[] {
  const fresh = files.filter(f => !opened.has(f.fileId));
  const from = fresh.length >= Math.min(max, 4) ? fresh : files;
  return [...from].sort((a, b) => rank(seed, a.fileId) - rank(seed, b.fileId)).slice(0, max);
}
