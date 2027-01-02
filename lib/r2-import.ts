import { randomUUID } from 'node:crypto';
import { q } from './db';
import { gallery } from './imagekit';
import { baseOf, type Place } from './places';
import { r2 } from './r2';
import { loadHold } from './r2-hold';
import { adopt, candidatesFor, grantR2, heldBy, r2Name, receiveR2, claimed, roomLeft, typeOf } from './r2-store';

/*
 * The way round an ImageKit that hands nothing out: the admin downloads the files from ImageKit's own website and gives
 * them to the gallery. Name and size say which file it is. It keeps its id, so boards, likes, tags and locks stay.
 */

type Given = { name: string; path: string; size: number };
const nameThere = (p: Place) => baseOf(p.real || p.name);
const plain = (s: string) => s.normalize('NFC').toLowerCase();

/** Which waiting file is this? Null when none fits, or when two fit and the folder does not tell them apart. */
export function matchFiles(list: Place[], given: Given[]): (string | null)[] {
  const by = new Map<string, Place[]>();
  for (const p of list) { const k = `${plain(nameThere(p))}|${p.data.size}`; by.set(k, [...(by.get(k) ?? []), p]); }
  const used = new Set<string>();
  return given.map(g => {
    // a second download of the same name is saved as "name (1).jpg"
    const names = [g.name, g.name.replace(/ ?\(\d+\)(\.[^.]+)$/, '$1')];
    for (const n of new Set(names)) {
      let hits = (by.get(`${plain(n)}|${g.size}`) ?? []).filter(p => !used.has(p.id));
      if (hits.length > 1) {
        const at = plain(`/${g.path}`);
        hits = hits.filter(p => at.endsWith(plain(p.real.startsWith('/__') || !p.real ? `${p.folder}/${p.name}` : p.real)));
      }
      if (hits.length === 1) { used.add(hits[0].id); return hits[0].id; }
    }
    return null;
  });
}

export async function findGiven(given: unknown): Promise<{ ids: (string | null)[]; left: number }> {
  const list = (Array.isArray(given) ? given : []).slice(0, 5000).map(x => x as Record<string, unknown>)
    .map(x => ({ name: String(x?.name ?? ''), path: String(x?.path ?? ''), size: Number(x?.size) || 0 }));
  const waiting = await candidatesFor('all');
  return { ids: matchFiles(waiting, list), left: waiting.length };
}

const no = (message: string, status: number) => Object.assign(new Error(message), { status });
async function waitingFile(id: string): Promise<Place | null> {
  return (await candidatesFor('all')).find(p => p.id === id) ?? null;
}

/** A place in the bucket for one of them. Null: it is in R2 already. */
export async function placeGiven(id: string) {
  const held = (await loadHold(0)).writes;
  if (held) throw no(held, 507);
  const p = await waitingFile(id);
  if (!p) return null;
  const bytes = p.data.size ?? 0;
  if (bytes * 1.05 > await roomLeft()) throw no('R2 has reached its limit', 507);
  const uuid = randomUUID(), g = await grantR2(uuid, nameThere(p), typeOf(p), bytes);
  return { uuid, url: g.url, headers: g.headers };
}

/** It is there: check it, make the small copies, and point the gallery at it. */
export async function takeGiven(id: string, uuid: string): Promise<void> {
  const b = r2(), p = await waitingFile(id);
  if (!b) throw no('R2 is not set up', 503);
  if (!/^[a-f0-9-]{36}$/.test(uuid)) throw no('Unknown upload', 400);
  if (!p) { if (heldBy(gallery()?.g.places.get(id))) return; throw no('This file is not waiting to be moved', 404); }
  const mime = typeOf(p), stored = r2Name(uuid, nameThere(p), mime);
  const [job] = await q`SELECT 1 FROM r2_jobs WHERE id = ${stored} AND kind = 'upload' AND info = ${b.identity}`;
  if (!job) throw no('Unknown upload', 404);
  const got = await receiveR2(stored, b.identity, p.data.size ?? 0, mime);
  if (got.data.fileType === 'image' && !got.data.copies) {
    const { r2Delete } = await import('./r2');
    await r2Delete(b, stored); await claimed(stored);
    throw no('This picture can’t be read, so the one in ImageKit stays', 409);
  }
  await adopt(b, p, stored, { ...p.data, mime, copies: got.data.copies });
}
