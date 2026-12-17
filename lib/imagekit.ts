import { createHash } from 'crypto';
import ImageKit from 'imagekit';

export const TRASH = '/_trash';
export const ARCHIVE = '/_archive';
export const POSTERS = '/_posters';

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
};

let cached: ImageKit | null = null;

export function ikClient(): ImageKit | null {
  if (cached) return cached;
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!publicKey || !privateKey || !urlEndpoint) return null;
  cached = new ImageKit({ publicKey, privateKey, urlEndpoint });
  return cached;
}

/** Loosely typed handle for calls whose SDK typings vary between versions. */
export type IKExtra = {
  getFileDetails(fileId: string): Promise<unknown>;
  moveFile(opts: { sourceFilePath: string; destinationPath: string }): Promise<unknown>;
  renameFile(opts: { filePath: string; newFileName: string; purgeCache?: boolean }): Promise<unknown>;
  createFolder(opts: { folderName: string; parentFolderPath: string }): Promise<unknown>;
  deleteFolder(folderPath: string): Promise<unknown>;
  deleteFile(fileId: string): Promise<unknown>;
  purgeCache(url: string): Promise<unknown>;
  getAuthenticationParameters(): { token: string; expire: number; signature: string };
};
export const ikx = (ik: ImageKit) => ik as unknown as IKExtra;

export const errMsg = (e: unknown): string =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'failed';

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
  !!p && (under(p, TRASH) || under(p, ARCHIVE) || under(p, POSTERS));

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
  return `${POSTERS}/${createHash('sha1').update(videoPath).digest('hex').slice(0, 16)}.jpg`;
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

type Tr = Record<string, string>[];

/** A signed, expiring ImageKit URL for a path. */
export function signedUrl(ik: ImageKit, path: string, transformation?: Tr): string {
  return ik.url({
    path,
    ...(transformation ? { transformation } : {}),
    signed: true,
    expireSeconds: expireSeconds()
  } as never);
}

export function urlsFor(ik: ImageKit, filePath: string, media: Media) {
  return {
    // videos use our own JPG thumbnail; if it isn't made yet the gallery falls back to the video itself
    thumb:
      media === 'image'
        ? signedUrl(ik, filePath, [{ width: '320', quality: '55' }])
        : media === 'video'
          ? signedUrl(ik, posterPath(filePath), [{ width: '320', quality: '60' }])
          : '',
    view:
      media === 'image'
        ? signedUrl(ik, filePath, [{ width: '1600', quality: '80' }])
        : signedUrl(ik, filePath),
    original: signedUrl(ik, filePath)
  };
}