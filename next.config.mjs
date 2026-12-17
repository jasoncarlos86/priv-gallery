/** @type {import('next').NextConfig} */

const ikOrigin = (() => {
  try { return new URL(process.env.IMAGEKIT_URL_ENDPOINT || '').origin; }
  catch { return 'https://ik.imagekit.io'; }
})();
const isDev = process.env.NODE_ENV !== 'production';

// The image model's engine — only this exact version's folder, nothing else on jsDelivr.
// Keep in step with ENGINE_VERSION in lib/clip-client.ts.
const ENGINE = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/';
// Where the model files themselves download from.
const MODEL_HOSTS = ['https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'];

/** Every page: strict, plus just enough for smart search's text model. */
const base = {
  'default-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:', ikOrigin],
  'media-src': ["'self'", 'blob:', ikOrigin],
  'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", ENGINE, ...(isDev ? ["'unsafe-eval'"] : [])],
  'style-src': ["'self'", "'unsafe-inline'"],
  'font-src': ["'self'", 'data:'],
  // uploads go straight from the browser to ImageKit
  'connect-src': ["'self'", 'https://upload.imagekit.io', ENGINE, ...MODEL_HOSTS],
  'frame-ancestors': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'object-src': ["'none'"]
};

/** Admin pages: the auto-tagger also reads small thumbnails from ImageKit. */
const admin = {
  ...base,
  'connect-src': [...base['connect-src'], ikOrigin]
};

const toCsp = rules =>
  [...Object.entries(rules).map(([k, v]) => `${k} ${v.join(' ')}`), 'upgrade-insecure-requests'].join('; ');

const common = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: toCsp(base) }, ...common] },
      // listed last so it replaces the general policy on admin pages
      { source: '/admin/:path*', headers: [{ key: 'Content-Security-Policy', value: toCsp(admin) }] }
    ];
  }
};

export default nextConfig;