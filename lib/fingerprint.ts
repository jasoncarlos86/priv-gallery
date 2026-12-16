import sharp from 'sharp';
import type ImageKit from 'imagekit';
import { signedUrl, type Media } from './imagekit';

/** Which fingerprint method made a hash; rows from older methods are redone. */
export const ALGO = 'dh2';

/** Fingerprint from the picture itself: 9×8 greyscale, brighter-than-right-neighbour bits. */
export async function fingerprint(url: string): Promise<string> {
  // never let one stuck download hold up a whole run
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`thumbnail HTTP ${r.status}`);
  const input = Buffer.from(await r.arrayBuffer());
  const { data, info } = await sharp(input)
    .flatten({ background: '#ffffff' })
    .resize(9, 8, { fit: 'fill', kernel: 'lanczos3' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += data[(y * 9 + x) * ch] > data[(y * 9 + x + 1) * ch] ? '1' : '0';
    }
  }
  const hi = parseInt(bits.slice(0, 32), 2) >>> 0;
  const lo = parseInt(bits.slice(32), 2) >>> 0;
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/** The small, signed picture a fingerprint is made from (video: its thumbnail). */
export function thumbUrlFor(ik: ImageKit, path: string, media: Media): string {
  return media === 'video'
    ? signedUrl(ik, `${path}/ik-thumbnail.jpg`, [{ width: '128', quality: '80' }])
    : signedUrl(ik, path, [{ width: '128', quality: '80' }]);
}

export type Bits = [number, number];

export function split(hash: string): Bits {
  return [parseInt(hash.slice(0, 8), 16) >>> 0, parseInt(hash.slice(8, 16), 16) >>> 0];
}

function pop(n: number): number {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** How many of the 64 bits differ (0 = looks identical). */
export function bitsDiff(a: Bits, b: Bits): number {
  return pop((a[0] ^ b[0]) >>> 0) + pop((a[1] ^ b[1]) >>> 0);
}

/** 0 bits differ → 100%, 64 → 0%. */
export const similarity = (diff: number) => Math.round((1 - diff / 64) * 100);