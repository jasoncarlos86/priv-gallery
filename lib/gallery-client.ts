import { readsHeld } from './r2-hold';
import { isPoolId, isPoolPhysicalName, parsePoolReal } from './pool-config';
import { poolClient, poolDetails, deletePoolFile } from './pool-storage';
import { posterPath, type ImageKitClient, type IKFile } from './imagekit';
import { bucketOf, copyName, isR2, lookUrl } from './r2';
import { isConnectedPath } from './folder-names';
import { Connected, LOOK_ONLY } from './connected';
import { Places, TAKEN, baseOf, dirOf, placeData, tagged, virtualPath, type Place } from './places';

/*
 * What the gallery uses as "ImageKit". It looks like the plain client, but:
 *  - boards come from the database (lib/places.ts), whatever folder a file is stored in;
 *  - friends' accounts (lib/connected.ts) are joined in, look-only.
 *  - a file can be in Cloudflare R2 instead (lib/r2-store.ts); only its row says so.
 * Hidden places (trash, archive, thumbnails, inbox, members' uploads) are real folders and pass straight through.
 */

type Query = Record<string, unknown>;
type UrlOptions = Parameters<ImageKitClient['url']>[0];
const SORT: Record<string, (a: IKFile, b: IKFile) => number> = {
  CREATED: (a, b) => (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0),
  NAME: (a, b) => a.name.localeCompare(b.name),
  SIZE: (a, b) => (a.size ?? 0) - (b.size ?? 0)
};
const FRIEND = /^c\d+_/;
/** Files that never move inside ImageKit: only their row changes, also for the trash and the inbox. */
const managed = (p: Pick<Place, 'id' | 'real'>) => isPoolId(p.id) || isR2(p.real);
const THUMB = '/ik-thumbnail.jpg';
const LIST_TTL = 20_000, PAGE = 1000, MAX_PAGES = 20;
const clean = (p: unknown) => { const t = String(p ?? '').trim().replace(/^\/+|\/+$/g, ''); return t ? `/${t}` : ''; };
const conflict = () => Object.assign(new Error(TAKEN), { status: 409 });

export function sorted(files: IKFile[], sort: unknown): IKFile[] {
  const [, dir, by] = /^(ASC|DESC)_(\w+)$/.exec(String(sort ?? '')) ?? [];
  const cmp = SORT[by] ?? SORT.CREATED, way = dir === 'DESC' ? -1 : 1;
  return files.sort((a, b) => way * cmp(a, b) || a.fileId.localeCompare(b.fileId));
}

export class Gallery {
  readonly places = new Places();
  /** Files that have no row, by the path the gallery shows for them. */
  private loose = new Map<string, IKFile & { real: string }>();
  private stored = new Map<string, { at: number; files: IKFile[] }>();

  constructor(readonly raw: ImageKitClient, readonly connected: Connected, private readonly root: string, private readonly hidden: (p: string) => boolean) {}

  /* ---------------- showing files ---------------- */

  private shown(p: Place, now?: IKFile | null): IKFile {
    return { ...p.data, ...(now ?? {}), type: 'file', fileId: p.id, name: p.name, filePath: virtualPath(p) } as IKFile;
  }
  /** A file ImageKit just told us about. Null: it is stored here but belongs to another board. */
  private look(f: IKFile): IKFile {
    if (this.hidden(f.filePath)) return f;
    const p = this.places.get(f.fileId);
    if (p) return this.shown(p, f);
    const taken = this.places.at(f.filePath);
    const name = taken && taken.id !== f.fileId ? tagged(f.name, f.fileId.slice(-4)) : f.name;
    const out = { ...f, name, filePath: `${dirOf(f.filePath)}/${name}` };
    this.loose.set(out.filePath, { ...out, real: f.filePath });
    return out;
  }
  /**
   * A file in the top folder without a row either belongs nowhere, or was brought there after we last read the
   * table. Its row is always written first, so reading the table once more settles which.
   */
  private async sure(files: IKFile[], fetched: number): Promise<void> {
    if (this.places.since < fetched && files.some(f => dirOf(f.filePath) === this.root && !this.places.get(f.fileId))) await this.places.sync(0);
  }

  /** Everything stored directly in one ImageKit folder. */
  private async storedIn(path: string): Promise<IKFile[]> {
    const had = this.stored.get(path);
    if (had && Date.now() - had.at < LIST_TTL) return had.files;
    const at = Date.now(), files: IKFile[] = [];
    for (let n = 0; n < MAX_PAGES; n++) {
      const batch = await this.raw.listFiles({ path: path || '/', type: 'file', sort: 'DESC_CREATED', skip: n * PAGE, limit: PAGE })
        .catch(e => { if ((e as { status?: number }).status === 404) return []; throw e; }) as IKFile[];
      files.push(...batch.filter(f => f.type !== 'folder' && !isPoolPhysicalName(f.name)));
      // the top folder holds the whole library: once a page has nothing new, the older pages don't either
      if (batch.length < PAGE || (path === this.root && batch.every(f => this.places.get(f.fileId)))) break;
    }
    this.stored.set(path, { at, files });
    return files;
  }
  forget(): void { this.stored.clear(); }

  async listFiles(o: Query): Promise<unknown[]> {
    const path = clean(o.path);
    await this.places.sync();
    if (this.hidden(path)) {
      const own = this.places.all().filter(managed);
      const skip = Number(o.skip) || 0, limit = Number(o.limit) || PAGE;
      if (o.type === 'folder') {
        const raw = await this.raw.listFiles(o).catch(e => { if ((e as {status?:number}).status === 404) return []; throw e; }) as IKFile[];
        if (skip) return raw;
        const have = new Set(raw.map(f => clean(f.folderPath || path + '/' + f.name)));
        for (const p of own) if (p.folder.startsWith(path + '/')) {
          const at = path + '/' + p.folder.slice(path.length + 1).split('/')[0];
          if (!have.has(at)) { have.add(at); raw.push({type:'folder', name:baseOf(at), folderPath:at, fileId:'',filePath:'',fileType:''}); }
        }
        return raw;
      }
      const pooled = own.filter(p => p.folder === path).map(p => this.shown(p));
      if (!pooled.length) return this.raw.listFiles(o);
      const legacy: IKFile[] = [];
      for (let n=0; n<MAX_PAGES; n++) {
        const batch = await this.raw.listFiles({...o, skip:n*PAGE,limit:PAGE}).catch(e => { if ((e as {status?:number}).status === 404) return []; throw e; }) as IKFile[];
        legacy.push(...batch.filter(f=>f.type!=='folder'));
        if (batch.length<PAGE) break;
      }
      return sorted([...legacy,...pooled],o.sort).slice(skip,skip+limit);
    }
    if (o.type === 'folder') return this.listFolders(path, o);

    const theirs = this.connected.owns(path);
    // nothing has been organised here yet: ask ImageKit, page by page, as before
    if (!this.places.size) return theirs ? (await this.connected.list(o)) ?? [] : ((await this.raw.listFiles(o)) as IKFile[]).filter(f => !isPoolPhysicalName(f.name)).map(f => (f.type === 'folder' ? f : this.look(f)));

    let rest: IKFile[];
    if (theirs) rest = ((await this.connected.list({ ...o, skip: 0, limit: 1e6 })) ?? []).filter(f => !this.places.get(f.fileId)) as IKFile[];
    else {
      const began = Date.now(), had = await this.storedIn(path);
      await this.sure(had, this.stored.get(path)?.at ?? began);
      rest = had.filter(f => !this.places.get(f.fileId)).map(f => this.look(f));
    }
    const here: IKFile[] = [];
    for (const p of this.places.all()) {
      if (p.folder !== path) continue;
      if (!FRIEND.test(p.id)) { here.push(this.shown(p)); continue; }
      const now = await this.connected.current(p.id) as IKFile | null;
      if (now) { p.real = now.filePath; here.push(this.shown(p, now)); }
    }
    let all = sorted([...here, ...rest], o.sort ?? 'ASC_CREATED');
    const named = /^name = "(.*)"$/.exec(String(o.searchQuery ?? ''));
    if (named) all = all.filter(f => f.name === named[1]);
    const skip = Number(o.skip) || 0;
    return all.slice(skip, skip + (Number(o.limit) || PAGE));
  }

  private async listFolders(path: string, o: Query): Promise<unknown[]> {
    if (this.connected.owns(path)) return [];
    const real = await this.raw.listFiles(o).catch(e => { if ((e as { status?: number }).status === 404) return []; throw e; }) as IKFile[];
    if (Number(o.skip)) return real;
    const have = new Set(real.map(f => clean(f.folderPath || `${path}/${f.name}`))), out: unknown[] = [...real];
    for (const f of this.places.folders) {
      if (!f.startsWith(`${path}/`)) continue;
      const at = `${path}/${f.slice(path.length + 1).split('/')[0]}`;
      if (have.has(at) || isConnectedPath(at) || this.hidden(at)) continue;
      have.add(at);
      out.push({ type: 'folder', name: baseOf(at), folderPath: at, fileId: '', filePath: '', fileType: '' });
    }
    return [...out, ...this.connected.folders(o)];
  }

  async getFileDetails(id: string): Promise<IKFile> {
    const began = Date.now();
    if (!isPoolId(id)) await this.places.sync();
    const inR2 = this.places.get(id);
    if (inR2 && isR2(inR2.real)) return this.shown(inR2);
    if (isPoolId(id)) {
      await this.places.sync(0);
      const place = this.places.get(id);
      if (!place) throw Object.assign(new Error('File not found'), { status: 404 });
      return this.shown(place, isR2(place.real) ? null : await poolDetails(place));
    }
    const d = ((await this.connected.details(id)) ?? await this.raw.getFileDetails(id)) as IKFile;
    if (isPoolPhysicalName(d?.name || '')) throw Object.assign(new Error('Unregistered storage file'), {status:404});
    if (!d?.filePath || this.hidden(d.filePath)) return d;
    await this.places.sync();
    if (FRIEND.test(id)) {
      const p = this.places.get(id);
      if (!p) return d;
      p.real = d.filePath;
      return this.shown(p, d);
    }
    await this.sure([d], began);
    return this.look(d);
  }

  url(o: UrlOptions): string {
    const asked = o.path ?? '', tail = asked.endsWith(THUMB) ? THUMB : '', path = tail ? asked.slice(0, -tail.length) : asked;
    const place = this.places.at(path);
    if (place && isR2(place.real)) return this.r2Url(place, o, !!tail);
    const real = place?.real ?? this.loose.get(path)?.real;
    const location = real && parsePoolReal(real) ? poolClient(real) : null;
    if (location) return location.client.url({...o,path:location.path + tail});
    const u = real ? { ...o, path: real + tail } : o;
    return this.connected.url(u) ?? this.raw.url(u);
  }

  /** R2 can't resize or blur, so the closest copy we made is used. Never the clear picture where a blurred one was asked for. */
  private r2Url(p: Place, o: UrlOptions, frame: boolean): string {
    if (readsHeld()) return ''; // the free views are used up: no link, so no bill
    if (frame) return this.url({ ...o, path: posterPath(virtualPath(p)) });
    let at: ReturnType<typeof bucketOf>;
    try { at = bucketOf(p.real); } catch { return ''; } // R2 was switched off: this file can't be shown, the rest still can
    const { b, name } = at, tr = Object.assign({}, ...(o.transformation ?? [])) as Record<string, string>;
    const link = (n: string) => lookUrl(b, n, o.expireSeconds ?? 3600);
    if (tr.blur) return p.data.copies ? link(copyName(name, 'blur')) : '';
    if (!p.data.copies || tr.original || !Object.keys(tr).length) return link(name);
    if (Number(tr.width) <= 700) return link(copyName(name, 'thumb'));
    return link(p.data.mime === 'image/gif' ? name : copyName(name, 'view'));
  }

  /* ---------------- changing files ---------------- */

  /** Which file is at this path? */
  private async find(path: string): Promise<Place | (IKFile & { real: string }) | null> {
    await this.places.sync();
    const p = this.places.at(path) ?? this.loose.get(path);
    if (p) return p;
    if (!this.connected.owns(path)) return null;
    return ((await this.connected.list({ path: dirOf(path), limit: 1e6 })) ?? []).map(f => ({ ...(f as IKFile), real: f.filePath })).find(f => f.filePath === path) ?? null;
  }

  async moveFile(o: { sourceFilePath: string; destinationPath: string }): Promise<unknown> {
    const from = clean(o.sourceFilePath), to = clean(o.destinationPath);
    if (isConnectedPath(to)) throw new Error(LOOK_ONLY);
    await this.places.sync(0);
    const pooled = this.places.at(from);
    if (pooled && managed(pooled)) {
      await this.places.put({...pooled,folder:to});
      this.forget();
      return {};
    }
    if (this.hidden(from)) return this.arrive(from, to);
    const f = await this.find(from);
    const id = f ? ('id' in f ? f.id : f.fileId) : '';
    const placed = this.places.get(id);

    if (this.hidden(to)) {
      if (FRIEND.test(id) || isConnectedPath(from)) throw new Error(LOOK_ONLY);
      const real = f?.real ?? from, want = baseOf(from), now = baseOf(real);
      await this.raw.moveFile({ sourceFilePath: real, destinationPath: to });
      this.forget();
      if (now !== want) {
        // the trash and the archive know the file by the name people see
        try { await this.raw.renameFile({ filePath: `${to}/${now}`, newFileName: want, purgeCache: false }); }
        catch (e) {
          await this.raw.moveFile({ sourceFilePath: `${to}/${now}`, destinationPath: dirOf(real) || '/' });
          throw e;
        }
      }
      this.loose.delete(from);
      if (placed) await this.places.drop(id);
      return {};
    }

    // from one board to another: only the database changes
    if (placed) { await this.places.put({ ...placed, folder: to }); return {}; }
    if (f && (FRIEND.test(id) || dirOf(f.real) === this.root)) {
      const file = f as IKFile & { real: string };
      await this.places.put({ id, folder: to, name: file.name, real: file.real, data: placeData(file), settled: true });
      this.loose.delete(from);
      return {};
    }
    if (isConnectedPath(from)) throw new Error(LOOK_ONLY);
    if (this.places.at(`${to}/${baseOf(from)}`)) throw conflict();
    return this.arrive(f?.real ?? from, to);
  }
  /** Into a board from a real folder. It waits in a folder named after the board until it is brought to the top. */
  private async arrive(real: string, to: string): Promise<unknown> {
    if (!this.hidden(to)) {
      await this.places.sync();
      if (this.places.at(`${to}/${baseOf(real)}`)) throw conflict();
      if (to) await this.raw.createFolder({ folderName: baseOf(to), parentFolderPath: dirOf(to) || '/' }).catch(() => {});
    }
    const r = await this.raw.moveFile({ sourceFilePath: real, destinationPath: to || '/' });
    this.forget();
    return r;
  }

  async renameFile(o: { filePath: string; newFileName: string; purgeCache?: boolean }): Promise<unknown> {
    const path = clean(o.filePath);
    await this.places.sync(0);
    const pooled = this.places.at(path);
    if (pooled && managed(pooled)) { await this.places.put({...pooled,name:o.newFileName}); return {}; }
    if (this.hidden(path)) return this.raw.renameFile(o);
    const f = await this.find(path), next = `${dirOf(path)}/${o.newFileName}`;
    if (f && 'id' in f) { await this.places.put({ ...f, name: o.newFileName }); return {}; }
    if (isConnectedPath(path)) throw new Error(LOOK_ONLY);
    if (this.places.at(next)) throw conflict();
    const r = await this.raw.renameFile({ ...o, filePath: f?.real ?? path });
    this.loose.delete(path);
    this.forget();
    return r;
  }

  async createFolder(o: { folderName: string; parentFolderPath: string }): Promise<unknown> {
    const path = `${clean(o.parentFolderPath)}/${o.folderName}`;
    if (this.hidden(path)) {
      const p = this.places.get(o.folderName);
      return p && isR2(p.real) ? {} : this.raw.createFolder(o); // a file in R2 needs no folder in ImageKit's trash
    }
    if (isConnectedPath(path)) throw new Error(LOOK_ONLY);
    if (!process.env.DATABASE_URL) return this.raw.createFolder(o);
    await this.places.addFolder(path);
    return {};
  }
  /** Boards are only removed when empty; a real folder of that name too, and never with something in it. */
  async deleteFolder(folderPath: string): Promise<unknown> {
    const path = clean(folderPath);
    if (this.hidden(path)) {
      await this.places.sync(0);
      const pooled = this.places.all().filter(p => managed(p) && (p.folder === path || p.folder.startsWith(path+'/')));
      if (pooled.length) {
        // Only the existing trash purge calls this for a per-file directory. Never recursively delete pooled boards.
        if (!/^\/_trash\/[\w-]+$/.test(path) || pooled.length !== 1 || pooled[0].folder !== path || path !== '/_trash/'+pooled[0].id) throw new Error('Delete pooled files individually');
        return this.deleteFile(pooled[0].id);
      }
      return this.raw.deleteFolder(folderPath);
    }
    if (isConnectedPath(path)) throw new Error(LOOK_ONLY);
    await this.places.sync(0);
    if (!path || this.places.all().some(p => p.folder === path || p.folder.startsWith(`${path}/`))) throw new Error('This board still has files');
    const inside = await Promise.all(['file', 'folder'].map(type => this.raw.listFiles({ path, type, limit: 1 })
      .catch(e => { if ((e as { status?: number }).status === 404) return []; throw e; })));
    if (inside.some(x => x.length)) throw new Error('This board still has files');
    await this.raw.deleteFolder(folderPath).catch(e => { if ((e as { status?: number }).status !== 404) throw e; });
    await this.places.dropFolder(path);
    return {};
  }
  async deleteFile(id: string): Promise<unknown> {
    if (FRIEND.test(id)) throw new Error(LOOK_ONLY);
    await this.places.sync(0);
    const p = this.places.get(id);
    if (isPoolId(id) || (p && isR2(p.real))) {
      if (!p) throw Object.assign(new Error('File not found'),{status:404});
      if (isR2(p.real)) await (await import('./r2-store')).deleteR2(p);
      else await deletePoolFile(p);
      await this.places.drop(id);
      this.forget();
      return {};
    }
    const r = await this.raw.deleteFile(id);
    this.forget();
    await this.places.drop(id);
    return r;
  }
}
