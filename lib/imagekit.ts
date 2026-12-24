import { createHash, createHmac, randomUUID } from 'crypto';
import { isPersonalPath } from './board-policy';
import { poolEnabled, isPoolId } from './pool-config';
import { Connected, LOOK_ONLY } from './connected';
import { isConnectedPath } from './folder-names';
import { Gallery } from './gallery-client';
import IKSdk from '@imagekit/nodejs';
import type ImageKit from 'imagekit'; // the shape the rest of the gallery expects (types/imagekit.d.ts)

export const TRASH = '/_trash';
export const ARCHIVE = '/_archive';
export const POSTERS = '/_posters';
export const INBOX = '/_inbox';

export type Media = 'image' | 'video' | 'audio' | 'other';
export type IKFile = {
  fileId: string;
  name: string;
  filePath: string;
  fileType: string;
  mime?: string;
  type?: string;
  folderPath?: string;
  size?: number;
  width?: number;
  height?: number;
  createdAt?: string;
  isPrivateFile?: boolean;
};

/* ======================================================================
   The ImageKit client.
   Links (plain and signed) come from the official @imagekit/nodejs package.
   Everything else talks to ImageKit's REST API directly — the same calls
   the old "imagekit" package made — so the rest of the gallery doesn't change.
   ====================================================================== */

type Tr = Record<string, string>[];
type Query = Record<string, unknown>;

const API = 'https://api.imagekit.io';
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** "320" → 320 (the new link builder prefers numbers); anything else as given. */
function normTr(tr?: Tr) {
  return tr?.map(step =>
    Object.fromEntries(Object.entries(step).map(([k, v]) => [k, /^\d+(\.\d+)?$/.test(String(v)) ? Number(v) : v]))
  );
}

export class ImageKitClient {
  private readonly auth: string;
  private readonly sdk: IKSdk;

  constructor(private readonly privateKey: string, private readonly urlEndpoint: string) {
    this.auth = `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}`;
    this.sdk = new IKSdk({ privateKey });
  }

  /** One REST call. Busy (429) and server (5xx) answers are tried again twice. */
  private async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, o: { query?: Query; body?: unknown } = {}): Promise<T> {
    const u = new URL(API + path);
    for (const [k, v] of Object.entries(o.query ?? {})) {
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    }
    const init: RequestInit = {
      method,
      headers: {
        Authorization: this.auth,
        Accept: 'application/json',
        ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      cache: 'no-store'
    };

    for (let attempt = 0; ; attempt++) {
      const r = await fetch(u, { ...init, signal: AbortSignal.timeout(12000), redirect: 'error' });
      if ((r.status === 429 || r.status >= 500) && attempt < 2) {
        await pause(600 * (attempt + 1));
        continue;
      }
      const text = await r.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!r.ok) {
        const msg = data && typeof data === 'object' && 'message' in data
          ? String((data as { message: unknown }).message)
          : `ImageKit error ${r.status}`;
        throw Object.assign(new Error(msg), { status: r.status });
      }
      return data as T;
    }
  }

  /* ---- what the old package offered, by the same names ---- */

  listFiles(options: Query) {
    return this.call<unknown[]>('GET', '/v1/files', { query: options });
  }

  async getFileDetails(fileId: string): Promise<unknown> {
    return this.call('GET', `/v1/files/${encodeURIComponent(fileId)}/details`);
  }

  moveFile(o: { sourceFilePath: string; destinationPath: string }) {
    return this.call('POST', '/v1/files/move', { body: o });
  }

  renameFile(o: { filePath: string; newFileName: string; purgeCache?: boolean }) {
    return this.call('PUT', '/v1/files/rename', { body: o });
  }

  createFolder(o: { folderName: string; parentFolderPath: string }) {
    return this.call('POST', '/v1/folder', { body: o });
  }

  deleteFolder(folderPath: string) {
    return this.call('DELETE', '/v1/folder', { body: { folderPath } });
  }

  deleteFile(fileId: string) {
    return this.call('DELETE', `/v1/files/${encodeURIComponent(fileId)}`);
  }

  purgeCache(url: string) {
    return this.call('POST', '/v1/files/purge', { body: { url } });
  }

  /** A small upload from the server itself. */
  async upload(o: { file: string; fileName: string; folder: string }): Promise<{ fileId: string; filePath: string }> {
    const body = new FormData();
    for (const [k, v] of Object.entries({ ...o, useUniqueFileName: 'false' })) body.append(k, v);
    const r = await fetch('https://upload.imagekit.io/api/v1/files/upload', { method: 'POST', headers: { Authorization: this.auth }, body, signal: AbortSignal.timeout(20_000), redirect: 'error' });
    const d = await r.json().catch(() => null) as { fileId?: string; filePath?: string; message?: string } | null;
    if (!r.ok || !d?.fileId || !d.filePath) throw new Error(d?.message || `ImageKit upload error ${r.status}`);
    return { fileId: d.fileId, filePath: d.filePath };
  }

  /** For browser uploads: a one-time token, valid 30 minutes, signed with the private key. */
  getAuthenticationParameters(token?: string, expire?: number) {
    const t = token || randomUUID();
    const e = expire || Math.floor(Date.now() / 1000) + 1800;
    return { token: t, expire: e, signature: createHmac('sha1', this.privateKey).update(`${t}${e}`).digest('hex') };
  }

  /** A delivery link — signed and expiring when asked. */
  url(o: { path?: string; src?: string; transformation?: Tr; signed?: boolean; expireSeconds?: number }): string {
    return this.sdk.helper.buildSrc({
      urlEndpoint: this.urlEndpoint,
      src: o.path ?? o.src ?? '',
      ...(o.transformation ? { transformation: normTr(o.transformation) } : {}),
      ...(o.signed ? { signed: true, ...(o.expireSeconds ? { expiresIn: o.expireSeconds } : {}) } : {})
    } as never) as string;
  }
}

/** The plain client's shape, answered by the gallery's own view of it: boards and friends' accounts. */
class GalleryClient extends ImageKitClient {
  readonly view: Gallery;
  constructor(privateKey: string, urlEndpoint: string) {
    super(privateKey, urlEndpoint);
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    this.view = new Gallery(new ImageKitClient(privateKey, urlEndpoint), new Connected(root, (key, endpoint) => new ImageKitClient(key, endpoint), poolEnabled() ? [] : undefined), root, isTrashPath);
  }
  async listFiles(o: Query) { return this.view.listFiles(o); }
  async getFileDetails(fileId: string) { return this.view.getFileDetails(fileId); }
  url(o: Parameters<ImageKitClient['url']>[0]) { return this.view.url(o); }
  async moveFile(o: Parameters<ImageKitClient['moveFile']>[0]) { return this.view.moveFile(o); }
  async renameFile(o: Parameters<ImageKitClient['renameFile']>[0]) { return this.view.renameFile(o); }
  async createFolder(o: Parameters<ImageKitClient['createFolder']>[0]) { return this.view.createFolder(o); }
  async deleteFolder(path: string) { return this.view.deleteFolder(path); }
  async deleteFile(fileId: string) { return this.view.deleteFile(fileId); }
}

/** Anything the gallery asks for that isn't built above fails loudly, by name. */
function guarded(c: ImageKitClient): ImageKit {
  return new Proxy(c, {
    get(t, prop, recv) {
      if (typeof prop !== 'string' || prop === 'then' || prop in t) return Reflect.get(t, prop, recv);
      return () => Promise.reject(new Error(`ImageKit: "${prop}" isn't supported yet — tell Claude which page showed this`));
    }
  }) as unknown as ImageKit;
}

let cached: ImageKit | null = null;
let client: GalleryClient | null = null;

/** Friends' accounts from the environment. */
export const connectedAccounts = (): Connected | null => (ikClient(), client?.view.connected ?? null);
/** The view behind ikClient(), for the few places that manage where files are stored. */
export const gallery = (): { g: Gallery; root: string } | null => (ikClient(), client && { g: client.view, root: cleanPath(process.env.IMAGEKIT_FOLDER || '/') });
/** Stop before anything is touched when a file belongs to a friend's own account. */
export function refuseConnected(path: string, id = ''): void { if (isConnectedPath(path) || /^c\d+_/.test(id)) throw new Error(LOOK_ONLY); }

export function ikClient(): ImageKit | null {
  if (cached) return cached;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!process.env.IMAGEKIT_PUBLIC_KEY || !privateKey || !urlEndpoint) return null;
  client = new GalleryClient(privateKey, urlEndpoint);
  cached = guarded(client);
  return cached;
}

/** Loosely typed handle for the calls beyond listing files and building links. */
export type IKExtra = {
  getFileDetails(fileId: string): Promise<unknown>;
  moveFile(opts: { sourceFilePath: string; destinationPath: string }): Promise<unknown>;
  renameFile(opts: { filePath: string; newFileName: string; purgeCache?: boolean }): Promise<unknown>;
  createFolder(opts: { folderName: string; parentFolderPath: string }): Promise<unknown>;
  deleteFolder(folderPath: string): Promise<unknown>;
  deleteFile(fileId: string): Promise<unknown>;
  purgeCache(url: string): Promise<unknown>;
  getAuthenticationParameters(token?: string, expire?: number): { token: string; expire: number; signature: string };
};
export const ikx = (ik: ImageKit) => ik as unknown as IKExtra;

export const errMsg = (e: unknown): string =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'failed';

/* ---------------- files and folders ---------------- */

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|ogv)$/i;

export function mediaOf(f: { fileType?: string; mime?: string; name?: string; filePath?: string }): Media {
  if (f.fileType === 'image') return 'image';
  const mime = (f.mime || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const n = f.name || f.filePath || '';
  if (AUDIO_EXT.test(n)) return 'audio';
  if (VIDEO_EXT.test(n)) return 'video';
  return 'other';
}

export const cleanPath = (p: string): string => {
  const t = (p || '').trim();
  if (!t || t === '/') return '';
  return '/' + t.replace(/^\/+|\/+$/g, '');
};

const under = (p: string, base: string) => p === base || p.startsWith(base + '/');

/**
 * True for the trash, the archive and the video thumbnails — places the gallery never lists or scans.
 * (The name is kept because many files already call it.)
 */
export const isTrashPath = (p: string | undefined | null): boolean =>
  !!p && (under(p, TRASH) || under(p, ARCHIVE) || under(p, POSTERS) || under(p, INBOX) || isPersonalPath(p));

/** Files sent from outside (the Grok script), waiting for the admin to file them. */
export const isInboxPath = (p: string | undefined | null): boolean => !!p && under(p, INBOX);

/** Only the archive. */
export const isArchivePath = (p: string | undefined | null): boolean => !!p && under(p, ARCHIVE);

export const folderOf = (filePath: string): string => {
  const cut = filePath.lastIndexOf('/');
  return cut > 0 ? filePath.slice(0, cut) : '/';
};

export const dim = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;

/**
 * Where a video's thumbnail lives: /_posters/<first 16 hex of sha1(video path)>.jpg.
 * The browser computes the same name when it makes one (lib/poster-client.ts).
 */
export function posterPath(videoPath: string): string {
  const id = client?.view.places.at(videoPath)?.id;
  const stable = id && isPoolId(id) ? id : videoPath;
  return `${POSTERS}/${createHash('sha1').update(stable).digest('hex').slice(0, 16)}.jpg`;
}

/* ---------------- signed links ---------------- */

// Links are issued per block of LINK_HOURS and stay valid until the end of the
// following block — so each one lives between LINK_HOURS and 2×LINK_HOURS,
// and stays identical (cache-friendly) for everyone within a block.
const LINK_HOURS = Math.min(24, Math.max(1, Number(process.env.LINK_HOURS) || 2));

function expireSeconds(): number {
  const block = LINK_HOURS * 3600;
  const now = Math.floor(Date.now() / 1000);
  const end = (Math.floor(now / block) + 2) * block;
  return end - now;
}

/** A signed, expiring ImageKit URL for a path. */
export function signedUrl(ik: ImageKit, path: string, transformation?: Tr): string {
  return ik.url({
    path,
    ...(transformation ? { transformation } : {}),
    signed: true,
    expireSeconds: expireSeconds()
  } as never);
}

/**
 * The stored file itself. Without this ImageKit re-compresses everything it delivers (videos to quality 50),
 * so an HD video looked soft in the gallery although the stored file was fine.
 */
export const originalUrl = (ik: ImageKit, filePath: string) => signedUrl(ik, filePath, [{ original: 'true' }]);

export function urlsFor(ik: ImageKit, filePath: string, media: Media) {
  const original = originalUrl(ik, filePath);
  return {
    // videos use our own JPG thumbnail; if it isn't made yet the gallery falls back to the video itself
    thumb:
      media === 'image'
        ? signedUrl(ik, filePath, [{ width: '480', quality: '65' }])
        : media === 'video'
          ? signedUrl(ik, posterPath(filePath), [{ width: '480', quality: '65' }])
          : '',
    // sharp on a large or high-density screen, never enlarged; zooming in loads the original
    view: media === 'image' ? signedUrl(ik, filePath, [{ width: '2048', quality: '90', crop: 'at_max' }]) : original,
    original
  };
}
