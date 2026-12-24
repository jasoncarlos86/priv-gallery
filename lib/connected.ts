import { q } from './db';
import { connectedFolder } from './folder-names';

/*
 * Friends' own ImageKit accounts, shown in the gallery as one folder each: "/@ali".
 * They are read from the environment, next to the gallery's own keys, with a number at the end:
 *
 *   IMAGEKIT_NAME_2=ali
 *   IMAGEKIT_URL_ENDPOINT_2=https://ik.imagekit.io/ali_id
 *   IMAGEKIT_PRIVATE_KEY_2=private_...
 *   IMAGEKIT_FOLDER_2=/For-the-gallery        (optional: show only this folder)
 *
 * - Nothing is copied. Files are listed from, and delivered by, the account they live in.
 * - Nothing in the account is ever changed from here: trash, delete and upload are refused. Putting a friend's
 *   file on another board only writes a row in our database (lib/places.ts).
 *   The gallery never spreads its own files over these accounts.
 * - A file's id becomes "c<number>_<its id>", and its path "/@ali/<its path>". This class turns those
 *   back into the real ones, so the rest of the gallery needs to know nothing about it.
 *   Likes, tags and boards are kept by that id: a friend must keep the same number.
 */

export type RemoteFile = {
  fileId: string; name: string; filePath: string; fileType: string; type?: string; folderPath?: string;
  size?: number; createdAt?: string; isPrivateFile?: boolean;
};
type Query = Record<string, unknown>;
type UrlOptions = { path?: string; src?: string; transformation?: Record<string, string>[]; signed?: boolean; expireSeconds?: number };
/** The part of the ImageKit client used for a connected account. */
export type Remote = {
  listFiles(o: Query): Promise<unknown[]>;
  getFileDetails(id: string): Promise<unknown>;
  url(o: UrlOptions): string;
};
type Account = { id: number; name: string; mount: string; base: string; client: Remote };

const clean = (p: string) => (p === '/' ? '' : `/${p}`.replace(/\/+/g, '/').replace(/\/+$/, ''));

/* ---------------- the accounts in the environment ---------------- */

export type Entry = { id: number; name: string; endpoint: string; base: string; privateKey: string; problem: string | null };
const LAST = 50;
// the pages allow pictures from ImageKit's own delivery address only
const ENDPOINT = /^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)?$/;
const accountOf = (endpoint: string) => endpoint.toLowerCase().split('/')[3] ?? '';

/** Read IMAGEKIT_*_2 to IMAGEKIT_*_50. Gaps are fine. A mistake switches off that one account and says why. */
export function accountsFromEnv(env: Record<string, string | undefined> = process.env): Entry[] {
  const get = (name: string, n: number) => (env[`${name}_${n}`] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
  const out: Entry[] = [];
  for (let id = 2; id <= LAST; id++) {
    const privateKey = get('IMAGEKIT_PRIVATE_KEY', id), endpoint = get('IMAGEKIT_URL_ENDPOINT', id).replace(/\/+$/, '');
    if (!privateKey && !endpoint) continue;
    const name = (get('IMAGEKIT_NAME', id) || `account-${id}`).replace(/^@/, '').replace(/\s+/g, '-');
    const ok = out.filter(e => !e.problem);
    const problem =
      !privateKey ? `IMAGEKIT_PRIVATE_KEY_${id} is missing`
      : !endpoint ? `IMAGEKIT_URL_ENDPOINT_${id} is missing`
      : !/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(name) ? `IMAGEKIT_NAME_${id} can only have letters, digits, - and _ (30 at most)`
      : !ENDPOINT.test(endpoint) ? `IMAGEKIT_URL_ENDPOINT_${id} should look like https://ik.imagekit.io/their_id`
      : !privateKey.startsWith('private_') ? `IMAGEKIT_PRIVATE_KEY_${id} should start with private_`
      : accountOf(endpoint) === accountOf(env.IMAGEKIT_URL_ENDPOINT ?? '') ? 'This is the gallery’s own account'
      : ok.some(e => accountOf(e.endpoint) === accountOf(endpoint)) ? 'This account is already in the list'
      : ok.some(e => e.name.toLowerCase() === name.toLowerCase()) ? `The name ${name} is used twice`
      : null;
    out.push({ id, name, endpoint, base: clean(get('IMAGEKIT_FOLDER', id)), privateKey, problem });
  }
  return out;
}

/** An earlier version could store members' keys in the database. They aren't used any more: forget them. */
export async function dropStoredKeys(): Promise<number> {
  return (await q`UPDATE connected_accounts SET secret = NULL, status = 'off' WHERE secret IS NOT NULL RETURNING 1`).length;
}

/* ---------------- which files of an account are shown ---------------- */

/** Files the owner marked private, and folders starting with "_" or ".", stay in the owner's account only. */
export function sharedPath(f: Pick<RemoteFile, 'filePath' | 'type' | 'isPrivateFile'>, base: string): string | null {
  const p = clean(f.filePath || '');
  if (!p || f.type === 'folder' || f.isPrivateFile) return null;
  if (base && !p.startsWith(base + '/')) return null;
  const rel = p.slice(base.length);
  return rel.split('/').slice(1, -1).some(s => /^[_.]/.test(s)) ? null : rel;
}

const ID = /^c(\d{1,9})_([A-Za-z0-9_-]{1,64})$/;
export const connectedId = (account: number, fileId: string) => `c${account}_${fileId}`;
export const LOOK_ONLY = 'This file is in a friend’s own ImageKit account. It can be looked at here, but only its owner can change it, in ImageKit';

const SORT: Record<string, (a: RemoteFile, b: RemoteFile) => number> = {
  CREATED: (a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''),
  NAME: (a, b) => a.name.localeCompare(b.name),
  SIZE: (a, b) => (a.size ?? 0) - (b.size ?? 0)
};

/* ---------------- the client the gallery uses ---------------- */

const FILES_TTL = 2 * 60_000, MAX_FOLDERS = 400, MAX_FILES = 20_000;
type Listing = { at: number; files: RemoteFile[]; pending?: Promise<RemoteFile[]>; error?: string };

export class Connected {
  private readonly accounts: Account[];
  private listings = new Map<number, Listing>();

  constructor(root: string, connect: (privateKey: string, endpoint: string) => Remote, readonly entries: Entry[] = accountsFromEnv()) {
    this.root = root;
    this.accounts = entries.filter(e => !e.problem)
      .map(e => ({ id: e.id, name: e.name, mount: `${root}/${connectedFolder(e.name)}`, base: e.base, client: connect(e.privateKey, e.endpoint) }));
    for (const e of entries) if (e.problem) console.warn(`[account ${e.id}] ${e.problem}`);
  }
  private readonly root: string;

  /** Read the accounts again on the next look. */
  refresh(): void { this.listings.clear(); }

  private byPath(path: string): Account | undefined {
    const p = clean(path);
    return this.accounts.find(a => p === a.mount || p.startsWith(a.mount + '/'));
  }
  /** Is this path inside a friend's account? */
  owns(path: string): boolean { return !!this.byPath(path); }
  /** A friend's file as their account has it now; null when it is no longer there, or no longer shared. */
  async current(id: string): Promise<RemoteFile | null> {
    const hit = this.byId(id);
    return hit ? (await this.files(hit.account)).find(f => f.fileId === id) ?? null : null;
  }
  private byId(id: string): { account: Account; id: string } | null {
    const m = ID.exec(id), account = m && this.accounts.find(a => a.id === Number(m[1]));
    return m && account ? { account, id: m[2] } : null;
  }
  private show(a: Account, f: RemoteFile): RemoteFile | null {
    const rel = sharedPath(f, a.base);
    return rel ? { ...f, fileId: connectedId(a.id, f.fileId), filePath: a.mount + rel } : null;
  }

  /** Every shared file of one account, kept for two minutes. */
  private files(a: Account): Promise<RemoteFile[]> {
    const had = this.listings.get(a.id);
    if (had?.pending) return had.pending;
    if (had && Date.now() - had.at < FILES_TTL) return Promise.resolve(had.files);
    const pending = this.walk(a).then(
      files => { this.listings.set(a.id, { at: Date.now(), files }); return files; },
      e => {
        // a friend's account that is down or whose key was removed must not take the gallery with it
        const error = e instanceof Error ? e.message : 'could not be read';
        console.warn(`[connected ${a.name}]`, error);
        const files = had?.files ?? [];
        this.listings.set(a.id, { at: Date.now(), files, error });
        return files;
      });
    this.listings.set(a.id, { at: had?.at ?? 0, files: had?.files ?? [], pending });
    return pending;
  }
  private async walk(a: Account): Promise<RemoteFile[]> {
    const queue = [a.base || '/'], seen = new Set(queue), out: RemoteFile[] = [];
    const one = async (path: string) => {
      const subs = await a.client.listFiles({ path, type: 'folder', limit: 1000 }) as RemoteFile[];
      for (const s of subs) {
        if (s.type !== 'folder' || /^[_.]/.test(s.name)) continue;
        const p = clean(s.folderPath || `${path === '/' ? '' : path}/${s.name}`);
        if (p && !seen.has(p) && seen.size < MAX_FOLDERS) { seen.add(p); queue.push(p); }
      }
      for (let skip = 0; out.length < MAX_FILES; skip += 1000) {
        const batch = await a.client.listFiles({ path, type: 'file', sort: 'DESC_CREATED', skip, limit: 1000 }) as RemoteFile[];
        for (const f of batch) { const s = this.show(a, f); if (s) out.push(s); }
        if (batch.length < 1000) break;
      }
    };
    while (queue.length) await Promise.all(queue.splice(0, 4).map(one));
    return out;
  }

  /** How an account is doing, for the admin. */
  async stats(id: number): Promise<{ files: number; bytes: number; error: string | null } | null> {
    const a = this.accounts.find(x => x.id === id);
    if (!a) return null;
    const files = await this.files(a);
    let error = this.listings.get(id)?.error ?? null;
    if (!error && files.length) {
      // a wrong address shows up only as broken pictures, so ask for one byte of one file
      const url = this.url({ path: files[0].filePath, transformation: [{ original: 'true' }], signed: true, expireSeconds: 60 }) as string;
      const r = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store', signal: AbortSignal.timeout(8000) }).catch(() => null);
      await r?.body?.cancel().catch(() => {});
      if (r && !r.ok) error = `The key works, but IMAGEKIT_URL_ENDPOINT_${id} doesn’t show its files (HTTP ${r.status}). Copy it from the same ImageKit account`;
    }
    return { files: files.length, bytes: files.reduce((n, f) => n + (f.size ?? 0), 0), error };
  }

  /* ---- each of these answers only for connected files; null means "not mine, ask the main account" ---- */

  async list(o: Query): Promise<RemoteFile[] | null> {
    const a = this.byPath(String(o.path ?? ''));
    if (!a) return null;
    // one account is one folder: its own subfolders are flattened into it
    if (o.type === 'folder') return [];
    const at = clean(String(o.path)), all = await this.files(a);
    const some = at === a.mount ? all.slice() : all.filter(f => f.filePath.startsWith(at + '/'));
    const [, dir, by] = /^(ASC|DESC)_(\w+)$/.exec(String(o.sort ?? 'ASC_CREATED')) ?? [];
    const cmp = SORT[by] ?? SORT.CREATED;
    some.sort((x, y) => (dir === 'DESC' ? cmp(y, x) : cmp(x, y)));
    const skip = Number(o.skip) || 0;
    return some.slice(skip, skip + (Number(o.limit) || 1000));
  }
  /** The "@name" folders, when the gallery's top folder is listed. */
  folders(o: Query): RemoteFile[] {
    if (o.type !== 'folder' || clean(String(o.path ?? '')) !== this.root || Number(o.skip)) return [];
    return this.accounts.map(a => ({ type: 'folder', name: connectedFolder(a.name), folderPath: a.mount, fileId: '', filePath: '', fileType: '' }));
  }
  async details(fileId: string): Promise<RemoteFile | null> {
    if (!ID.test(fileId)) return null;
    const hit = this.byId(fileId);
    const file = hit && this.show(hit.account, await hit.account.client.getFileDetails(hit.id) as RemoteFile);
    if (!file) throw Object.assign(new Error('The requested file does not exist.'), { status: 404 });
    return file;
  }
  url(o: UrlOptions): string | null {
    const path = o.path ?? '', a = this.byPath(path);
    return a ? a.client.url({ ...o, path: a.base + clean(path).slice(a.mount.length) }) : null;
  }
}
