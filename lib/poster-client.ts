import { noRoom, storageMode, uploadToPool } from './pool-upload-client';
/*
 * Browser-side helpers that make a video's thumbnail: grab one frame, save it as a
 * small JPG, and upload it to /_posters under the name the server expects.
 * The name must match posterPath() in lib/imagekit.ts.
 */

type Auth = { token: string; expire: number; signature: string };

export async function posterName(videoPath: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(videoPath));
  const hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 16)}.jpg`;
}

/**
 * One frame near the start as a JPG, longest side at most maxSide px.
 * Jumps a few seconds in; if that's slow, settles for the first frame that arrived.
 */
export function grabFrame(src: string | Blob, maxSide = 640, timeoutMs = 60_000): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    let objectUrl: string | null = null;
    let settled = false;
    let fallback: ReturnType<typeof setTimeout> | null = null;

    const finish = (err: Error | null, blob?: Blob) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (fallback) clearTimeout(fallback);
      v.removeAttribute('src');
      try { v.load(); } catch {}
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (err) reject(err); else resolve(blob as Blob);
    };
    const timer = setTimeout(() => finish(new Error('timed out reading the video')), timeoutMs);

    const draw = () => {
      if (settled) return;
      try {
        const w = v.videoWidth;
        const h = v.videoHeight;
        if (!w || !h) throw new Error('no picture in this video');
        const s = Math.min(1, maxSide / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.round(w * s);
        c.height = Math.round(h * s);
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('canvas unavailable');
        ctx.drawImage(v, 0, 0, c.width, c.height);
        c.toBlob(b => (b ? finish(null, b) : finish(new Error('could not encode the frame'))), 'image/jpeg', 0.82);
      } catch (e) {
        const err = e as Error;
        finish(new Error(err?.name === 'SecurityError' ? 'browser blocked reading this video (cross-origin)' : err?.message || 'failed'));
      }
    };

    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    if (typeof src === 'string') {
      v.crossOrigin = 'anonymous';
      v.src = src;
    } else {
      objectUrl = URL.createObjectURL(src);
      v.src = objectUrl;
    }

    v.onloadedmetadata = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      // a little way in (skips a black first frame) but not far — far means downloading a lot
      v.currentTime = d > 2 ? Math.min(3, d * 0.05) : Math.max(0.1, d / 2);
    };
    // the first frame is here: if the jump takes too long, use this one
    v.onloadeddata = () => {
      if (!fallback) fallback = setTimeout(draw, 12_000);
    };
    v.onseeked = draw;
    v.onerror = () => finish(new Error('the browser could not open this video'));
  });
}

export async function uploadPoster(blob: Blob, fileName: string): Promise<void> {
  const store = await storageMode();
  if ((store.enabled || store.r2) && await uploadToPool(blob, fileName, '/_posters', 'poster')) return;
  const a = await fetch('/api/admin/upload?n=1');
  const d = await a.json().catch(() => ({}));
  if (!a.ok) throw new Error((d as { error?: string }).error || 'Could not authorize upload');
  const { auth, publicKey } = d as { auth: Auth[]; publicKey: string };

  const fd = new FormData();
  fd.append('file', blob, fileName);
  fd.append('fileName', fileName);
  fd.append('publicKey', publicKey);
  fd.append('signature', auth[0].signature);
  fd.append('expire', String(auth[0].expire));
  fd.append('token', auth[0].token);
  fd.append('folder', '/_posters');
  fd.append('useUniqueFileName', 'false');
  fd.append('overwriteFile', 'true');

  const r = await fetch('https://upload.imagekit.io/api/v1/files/upload', { method: 'POST', body: fd });
  if (!r.ok) {
    let msg = `Upload failed (${r.status})`;
    try { msg = ((await r.json()) as { message?: string }).message || msg; } catch {}
    const e = Object.assign(new Error(msg), { status: r.status });
    if (store.r2 && noRoom(e) && await uploadToPool(blob, fileName, '/_posters', 'poster', undefined, [1])) return;
    throw e;
  }
}

/** Make and upload the thumbnail for a video that lives at `videoPath` in ImageKit. Returns the picture. */
export async function makePoster(src: string | Blob, videoPath: string, timeoutMs?: number, fileId?: string): Promise<Blob> {
  const blob = await grabFrame(src, 640, timeoutMs);
  await uploadPoster(blob, await posterName(fileId && /^p\d+_/.test(fileId) ? fileId : videoPath));
  return blob;
}