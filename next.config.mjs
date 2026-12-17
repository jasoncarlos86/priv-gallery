/** @type {import('next').NextConfig} */

const ikOrigin = (() => {
  try { return new URL(process.env.IMAGEKIT_URL_ENDPOINT || '').origin; }
  catch { return 'https://ik.imagekit.io'; }
})();
const isDev = process.env.NODE_ENV !== 'production';

/** The strict rules for every page. */
const base = {
  'default-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:', ikOrigin],
  'media-src': ["'self'", 'blob:', ikOrigin],
  'script-src': ["'self'", "'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])],
  'style-src': ["'self'", "'unsafe-inline'"],
  'font-src': ["'self'", 'data:'],
  // uploads go straight from the browser to ImageKit
  'connect-src': ["'self'", 'https://upload.imagekit.io'],
  'frame-ancestors': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'object-src': ["'none'"]
};

/**
 * Admin pages only: auto-tagging runs an image model in the browser.
 * It downloads the model from Hugging Face, its engine from jsDelivr,
 * needs WebAssembly, and reads small thumbnails from ImageKit.
 */
const admin = {
  ...base,
  'script-src': [...base['script-src'], "'wasm-unsafe-eval'", 'https://cdn.jsdelivr.net'],
  'connect-src': [
    ...base['connect-src'],
    ikOrigin,
    'https://cdn.jsdelivr.net',
    'https://huggingface.co',
    'https://*.huggingface.co',
    'https://*.hf.co'
  ]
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
      // listed last so it replaces the strict policy on admin pages
      { source: '/admin/:path*', headers: [{ key: 'Content-Security-Policy', value: toCsp(admin) }] }
    ];
  }
};

export default nextConfig;