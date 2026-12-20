import { NEW, canOpen, favIdOf, type Folder, type Collection, type Kind } from './types';
import { FORYOU } from './FolderBar';

/*
 * Views that aren't folders are kept in the same "folder" key:
 *   q:<text>      search by names, folders & (admin) prompts
 *   smart:<text>  smart search — describe the picture
 *   tag:<id>      one tag
 *   sim:<fileId>  pictures like one picture
 *   locked:<id>   admin: locked files (all, or one code)
 *   inbox         admin: files sent from Grok
 */
export const SEARCH = 'q:';
export const SMART = 'smart:';
export const TAG = 'tag:';
export const SIM = 'sim:';
export const LOCKED = 'locked:';
export const INBOX = 'inbox';

export const isSearchKey = (f: string | null): boolean => !!f && f.startsWith(SEARCH);
export const isSmartKey = (f: string | null): boolean => !!f && f.startsWith(SMART);
export const isTagKey = (f: string | null): boolean => !!f && f.startsWith(TAG);
export const isSimKey = (f: string | null): boolean => !!f && f.startsWith(SIM);
export const isLockedKey = (f: string | null): boolean => !!f && f.startsWith(LOCKED);

/** Where to land: the asked-for place if it opens, else the first folder that does. */
export function pickStart(want: string | null, list: Folder[], cols: Collection[]): string {
  if (want !== null && (isSearchKey(want) || isSmartKey(want)) && want.length > SMART.length + 1) return want;
  if (want !== null && isTagKey(want) && /^\d+$/.test(want.slice(TAG.length))) return want;
  if (want !== null && isSimKey(want) && /^[A-Za-z0-9_-]{6,64}$/.test(want.slice(SIM.length))) return want;
  if (want !== null && isLockedKey(want)) return want;
  if (want === INBOX) return want;
  const valid = new Set([NEW, FORYOU, ...list.filter(canOpen).map(f => f.path), ...cols.map(c => `fav:${c.id}`)]);
  if (want !== null && valid.has(want)) return want;
  const first = list.find(canOpen)?.path;
  return first ?? (cols.length ? `fav:${cols[0].id}` : FORYOU);
}

/** The address that lists one page of a view. Smart search needs its packed vector. */
export function listUrl(folder: string, qs: URLSearchParams, smartVec = ''): string {
  const fid = favIdOf(folder);
  if (folder === NEW) return `/api/whatsnew?items=1&${qs}`;
  if (folder === FORYOU) return `/api/foryou?${qs}`;
  if (isSearchKey(folder)) { qs.set('q', folder.slice(SEARCH.length)); return `/api/search?${qs}`; }
  if (isSmartKey(folder)) { qs.set('v', smartVec); return `/api/smartsearch?${qs}`; }
  if (isTagKey(folder)) { qs.set('tag', folder.slice(TAG.length)); return `/api/tags/items?${qs}`; }
  if (isSimKey(folder)) { qs.set('fileId', folder.slice(SIM.length)); return `/api/similar?${qs}`; }
  if (isLockedKey(folder)) {
    qs.set('items', '1');
    qs.set('group', folder.slice(LOCKED.length));
    return `/api/admin/filelocks?${qs}`;
  }
  if (folder === INBOX) return `/api/admin/inbox?${qs}`;
  if (fid) { qs.set('list', fid); return `/api/favorites/items?${qs}`; }
  if (folder) qs.set('folder', folder);
  return `/api/images?${qs}`;
}

/** The address that counts a view. */
export function countUrl(folder: string, kind: Kind, smartVec = ''): string {
  const fid = favIdOf(folder);
  if (folder === NEW) return `/api/whatsnew?kind=${kind}`;
  if (folder === FORYOU) return `/api/foryou?count=1&kind=${kind}`;
  if (folder === INBOX) return '/api/admin/inbox?count=1';
  const qs = new URLSearchParams({ count: '1', kind });
  if (isSearchKey(folder)) { qs.set('q', folder.slice(SEARCH.length)); return `/api/search?${qs}`; }
  if (isSmartKey(folder)) { qs.set('v', smartVec); return `/api/smartsearch?${qs}`; }
  if (isTagKey(folder)) { qs.set('tag', folder.slice(TAG.length)); return `/api/tags/items?${qs}`; }
  if (isSimKey(folder)) { qs.set('fileId', folder.slice(SIM.length)); return `/api/similar?${qs}`; }
  if (isLockedKey(folder)) {
    return `/api/admin/filelocks?${new URLSearchParams({ items: '1', total: '1', kind, group: folder.slice(LOCKED.length) })}`;
  }
  if (fid) { qs.set('list', fid); return `/api/favorites/items?${qs}`; }
  if (folder) qs.set('folder', folder);
  return `/api/images?${qs}`;
}