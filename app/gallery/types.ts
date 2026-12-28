import type { VideoHTMLAttributes } from 'react';

export type Media = 'image' | 'video' | 'audio' | 'other';
export type Item = {
  id: string;
  name: string;
  media: Media;
  size: number | null;
  created: string | null;
  width: number | null;
  height: number | null;
  versions?: number | null;
  thumb: string;
  view: string;
  original: string;
  reason?: string;
  /** Locked for this person: blurred, nameless, no addresses. lockGroup is the code to ask for. */
  locked?: boolean;
  lockGroup?: string;
  /** Admin only: this file is locked for others. */
  lockMark?: boolean;
  /** Admin: locked, and others can't even tell it is there. */
  hideMark?: boolean;
  /** The named group this file belongs to in its folder, if any. */
  groupId?: string;
  group?: string;
  /** Admin only: this file's group carries a lock. */
  groupLocked?: boolean;
};
export type VItem = Item & { primary: boolean };
/**
 * locked: the folder has a code. open: this viewer may go in right now.
 * opensAt: scheduled to open then. cover: a small signed picture.
 */
export type Folder = {
  name: string;
  path: string;
  locked?: boolean;
  open?: boolean;
  opensAt?: string | null;
  hiddenUntil?: boolean;
  /** Opens once the admin approves this (signed-up) account. */
  approval?: boolean;
  cover?: string;
  count?: number | null;
};
export type Tag = { id: string; name: string; n: number };
export type Collection = { id: string; name: string; n: number; thumb: string; isDefault?: boolean };
export type Kind = 'all' | 'image' | 'video' | 'audio';
export type Sort = 'newest' | 'oldest' | 'name_az' | 'name_za' | 'largest' | 'smallest';
export type View = 'masonry' | 'grid' | 'list';
export type Density = 'compact' | 'balanced' | 'large';
export type Me = { username: string; role: 'admin' | 'user'; expiresAt?: string | null; restricted?: boolean; resting?: string | null };
export type Restore = { initial: boolean; key: string; y: number; n: number; openId: string | null };
export type Auth = { token: string; expire: number; signature: string };
export type BellState = { loading: boolean; err: string; items: Item[]; count: number; capped: boolean };
export type NewResp = {
  count?: number; capped?: boolean; since?: string; seenIds?: string[]; lateIds?: string[]; items?: Item[]; error?: string;
};

export const NEW = 'new';
export const PAGE = 40;
export const AHEAD = 1200;
export const RESTORE_CAP = 3000;
export const HEARTBEAT = 30_000;
export const MIN_CHECK_GAP = 10_000;
export const UPLOAD_CONCURRENCY = 3;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_OTHER_BYTES = 25 * 1024 * 1024;
// signed links last at least an hour; refresh the page's links well before that
export const STALE_MS = 50 * 60_000;

export const KINDS: { key: Kind; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Videos' },
  { key: 'audio', label: 'Audio' }
];
export const KIND_KEYS = KINDS.map(k => k.key);

export const SORT_LABELS: Record<Sort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name_az: 'Name A → Z',
  name_za: 'Name Z → A',
  largest: 'Largest first',
  smallest: 'Smallest first'
};
export const SORT_KEYS = Object.keys(SORT_LABELS) as Sort[];

export const NOUN: Record<Kind, string> = { all: 'items', image: 'images', video: 'videos', audio: 'audio files' };

export const REASONS: { key: string; label: string }[] = [
  { key: 'broken', label: "Won't load or play" },
  { key: 'duplicate', label: 'Duplicate' },
  { key: 'wrong_folder', label: 'In the wrong board' },
  { key: 'remove', label: 'Please remove this' },
  { key: 'other', label: 'Something else' }
];

export const isKind = (v: string | null): v is Kind => !!v && (KIND_KEYS as string[]).includes(v);
export const isSort = (v: string | null): v is Sort => !!v && (SORT_KEYS as string[]).includes(v);
export const favIdOf = (f: string | null): string | null => (f && f.startsWith('fav:') ? f.slice(4) : null);

/** A folder this viewer can go into right now (not locked out, not waiting to open). */
export const canOpen = (f: Folder) => f.open !== false;

/** Scheduled and not open yet, for this viewer. */
export const isWaiting = (f: Folder) => !!f.opensAt && f.open === false;

export const fmtOpens = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The address without the signature — what cache purging expects. */
export const bareUrl = (u: string) => u.split('?')[0];

export const fmtSize = (b: number | null) =>
  b == null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

export const remember = <T extends string>(key: string, fallback: T, allowed: readonly T[]): T => {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch { return fallback; }
};

export function writeUrl(patch: Record<string, string | null>, push = false) {
  const u = new URL(window.location.href);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  if (u.href === window.location.href) return;
  if (push) window.history.pushState(null, '', u);
  else window.history.replaceState(null, '', u);
}

export function watermark(text: string): string {
  const safe = text.replace(/[<>&"']/g, '');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='280' height='170'>` +
    `<text x='14' y='95' transform='rotate(-24 140 85)' fill='white' fill-opacity='0.14' ` +
    `font-family='system-ui,sans-serif' font-size='15' font-weight='600'>${safe}</text></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

export const pauseAll = () => {
  document.querySelectorAll('video, audio').forEach(el => {
    try { (el as HTMLMediaElement).pause(); } catch {}
  });
};

export const LOCKED_MEDIA = {
  controlsList: 'nodownload noplaybackrate noremoteplayback',
  disablePictureInPicture: true,
  disableRemotePlayback: true
} as unknown as VideoHTMLAttributes<HTMLVideoElement>;

/** Tile height ÷ width for the masonry layout. */
export function tileRatio(it: Item): number {
  if (it.media === 'audio' || it.media === 'other') return 1;
  if (it.width && it.height) return Math.min(2.2, Math.max(0.45, it.height / it.width));
  return 1.25;
}

/** Biggest picture first, then biggest file. */
export function bestOf(list: Item[]): Item {
  return [...list].sort((a, b) =>
    ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)) ||
    (b.size || 0) - (a.size || 0)
  )[0];
}

/** A friendlier title than the file name: "Golden-hour-7.jpg" → "Golden hour 7", "IMG_20261220_143022.jpg" → its date. */
export function prettyName(name: string): string {
  const bare = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  const cam = /^(?:IMG|VID|AUD|PXL|DSC|MVIMG)[-_]?(\d{4})(\d{2})(\d{2})/i.exec(bare);
  if (cam) {
    const d = new Date(Number(cam[1]), Number(cam[2]) - 1, Number(cam[3]));
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }
  return bare.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}
