import type { Answer, Side } from '@/lib/dup-sets';
import { bySize } from '@/lib/dup-sets';
import { prepareMoved, type Moved } from './InboxSheets';

const DUPES = '/api/admin/inbox/duplicates';
async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || `Could not save that (${r.status})`);
  return d;
}
const ids = (l: Side[]) => l.map(f => f.id);
const bare = (u: string) => u.split('?')[0];

/** Thumbnails and search data take a while: they are made one after the other while the review goes on. */
let making: Promise<void> = Promise.resolve();
const prepareLater = (moved: Moved[]) => { if (moved.length) making = making.then(() => prepareMoved(moved, () => {})).catch(() => {}); };

export type Done = { /** left the inbox */ left: string[]; /** gone for good or in the trash */ gone: string[]; problem: string };

/** Put inbox files on the board of `like`, with its lock. Either all of them arrive or this fails before anything is deleted. */
async function fileNextTo(files: Side[], like: Side[], say: (t: string) => void): Promise<Map<string, Moved>> {
  await post(DUPES, { op: 'like', from: ids(like), ids: ids(files) });
  say('Moving…');
  const d = await post<{ moved: Moved[]; failed: { error: string }[] }>('/api/admin/inbox', { op: 'file', ids: ids(files), to: like[0].folder, byPost: false, rename: true, quiet: true });
  const moved = new Map(d.moved.map(m => [m.was ?? m.id, m]));
  if (files.some(f => !moved.has(f.id))) throw new Error(`Could not move ${d.failed.length || 'all'} to ${like[0].board}, so nothing was deleted. ${d.failed[0]?.error ?? ''}`.trim());
  return moved;
}

/** Carry out an answer. What stays is safe before anything goes. */
export async function settle(a: Answer, replace: boolean, say: (t: string) => void): Promise<Done> {
  const stay = a.keep.filter(f => f.waiting), old = a.remove.filter(f => !f.waiting).sort(bySize), waste = a.remove.filter(f => f.waiting);
  const now = new Map(a.keep.map(f => [f.id, f.id])), done: Done = { left: [], gone: [], problem: '' };
  let moved: Moved[] = [];
  if (old.length && stay.length && replace) {
    const m = await fileNextTo(stay, old, say);
    moved = [...m.values()];
    for (const [was, x] of m) { now.set(was, x.id); done.left.push(was); }
    const best = [...stay].sort(bySize)[0];
    await post(DUPES, { op: 'inherit', from: ids(old), to: now.get(best.id) });
  } else if (old.length && stay.length) await post(DUPES, { op: 'like', from: ids(old), ids: ids(stay) });   // a locked file's better copy stays locked
  say('Deleting…');
  const bad: string[] = [];
  if (waste.length) {
    const d = await post<{ discardedIds: string[]; failed: { error: string }[] }>('/api/admin/inbox', { op: 'discard', ids: ids(waste) });
    done.gone.push(...d.discardedIds); done.left.push(...d.discardedIds); bad.push(...d.failed.map(f => f.error));
  }
  if (old.length) {
    const d = await post<{ deleted: string[]; failed: { error: string }[] }>('/api/admin/files/delete', { files: old.map(f => ({ id: f.id, urls: [f.view, f.thumb].filter(Boolean).map(bare) })) });
    done.gone.push(...d.deleted); bad.push(...d.failed.map(f => f.error));
  }
  if (bad.length) done.problem = `${bad.length} could not be deleted: ${bad[0]}`;
  if (a.keep.length) await post(DUPES, { op: 'settled', ids: [...now.values()], gone: done.gone });
  prepareLater(moved);
  return done;
}

/** Link as versions. Together with a board file, inbox files move to its board: versions live side by side. */
export async function link(files: Side[], say: (t: string) => void): Promise<{ left: string[]; main: string; ids: Map<string, string> }> {
  const board = files.filter(f => !f.waiting).sort(bySize), waiting = files.filter(f => f.waiting), now = new Map(files.map(f => [f.id, f.id]));
  let moved: Moved[] = [];
  if (board.length && waiting.length) {
    const m = await fileNextTo(waiting, board, say);
    moved = [...m.values()]; for (const [was, x] of m) now.set(was, x.id);
  }
  say('Linking…');
  const main = now.get([...files].sort(bySize)[0].id)!, all = [...now.values()];
  await post('/api/admin/dupes', { op: 'link', ids: all, primary: main });
  await post(DUPES, { op: 'settled', ids: all, gone: [] });
  prepareLater(moved);
  return { left: moved.map(m => m.was ?? m.id), main, ids: now };
}
