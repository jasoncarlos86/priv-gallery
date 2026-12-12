import type { Media } from './imagekit';

// Set GALLERY_TZ in Vercel (e.g. "Asia/Karachi") so names use your local time.
const TZ = process.env.GALLERY_TZ || 'UTC';

const PREFIX: Record<Media, string> = { image: 'IMG', video: 'VID', audio: 'AUD', other: 'FILE' };

/** Already looks like IMG_20261212_143022.jpg (optionally _2) */
export const CAMERA_RE = /^(IMG|VID|AUD|FILE)_\d{8}_\d{6}(_\d+)?\.[a-z0-9]+$/i;

// What ImageKit keeps in a file name: letters, digits, "_", "." and "-"
const OK_NAME = /^[\p{L}\p{M}\p{N}_.-]+$/u;

export function extOf(name: string): string {
  const m = name.match(/\.([A-Za-z0-9]{1,6})$/);
  return m ? m[1].toLowerCase() : '';
}

export const hasBadChars = (name: string): boolean => !OK_NAME.test(name);

/** "my photo 1%.JPG" -> "my_photo_1.jpg" */
export function cleanName(name: string): string {
  const ext = extOf(name);
  const base = ext ? name.slice(0, -(ext.length + 1)) : name;
  let b = base
    .normalize('NFC')
    .replace(/%[0-9A-Fa-f]{2}/g, '_')
    .replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 100);
  if (!b) b = 'file';
  return ext ? `${b}.${ext}` : b;
}

export function withSuffix(name: string, k: number): string {
  const ext = extOf(name);
  const base = ext ? name.slice(0, -(ext.length + 1)) : name;
  return ext ? `${base}_${k}.${ext}` : `${base}_${k}`;
}

function stamp(iso: string | undefined): string {
  const d = iso ? new Date(iso) : new Date();
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(d);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(d);
  }
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? '00';
  return `${g('year')}${g('month')}${g('day')}_${g('hour')}${g('minute')}${g('second')}`;
}

/** IMG_20261212_143022.jpg, then IMG_20261212_143022_2.jpg on a clash */
export function cameraName(media: Media, createdAt: string | undefined, originalName: string, attempt = 0): string {
  const ext = extOf(originalName) || (media === 'video' ? 'mp4' : media === 'audio' ? 'mp3' : 'jpg');
  return `${PREFIX[media]}_${stamp(createdAt)}${attempt ? `_${attempt + 1}` : ''}.${ext}`;
}