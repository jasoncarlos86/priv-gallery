/*
 * Content Security Policy for pages. Every page gets its own one-time number (nonce); only scripts that
 * carry it may run inline, so text that sneaks into a page can never run as code.
 */

// The image model's engine: only this exact version's folder. Keep in step with ENGINE_VERSION in lib/clip-client.ts.
const ENGINE = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/';
const MODEL_HOSTS = ['https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'];

export function pageCsp(nonce: string, o: { admin: boolean; dev: boolean; https: boolean; imagekit?: string; r2?: string }): string {
  let media = 'https://ik.imagekit.io';
  try { media = new URL(o.imagekit || '').origin; } catch { /* the default */ }
  const r2 = o.r2 ? [o.r2] : [];
  const hosts = [...new Set([media, 'https://ik.imagekit.io']), ...r2];   // members' own accounts are always on the second
  const rules: Record<string, string[]> = {
    'default-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'blob:', ...hosts],
    'media-src': ["'self'", 'blob:', ...hosts],
    'script-src': ["'self'", `'nonce-${nonce}'`, "'wasm-unsafe-eval'", ENGINE, ...(o.dev ? ["'unsafe-eval'"] : [])],
    'worker-src': ["'self'", 'blob:'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'"],
    // uploads go straight from the browser to ImageKit or our own R2 bucket; admin pages also read small thumbnails for tagging
    'connect-src': ["'self'", 'https://upload.imagekit.io', ...r2, ENGINE, ...MODEL_HOSTS, ...(o.admin ? hosts.filter(h => !r2.includes(h)) : []), ...(o.dev ? ['ws:'] : [])],
    'frame-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'object-src': ["'none'"],
    'manifest-src': ["'self'"]
  };
  return [...Object.entries(rules).map(([k, v]) => `${k} ${v.join(' ')}`), ...(o.https ? ['upgrade-insecure-requests'] : [])].join('; ');
}
