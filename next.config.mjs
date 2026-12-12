/** @type {import('next').NextConfig} */

const ikOrigin = (() => {
  try { return new URL(process.env.IMAGEKIT_URL_ENDPOINT || '').origin; }
  catch { return 'https://ik.imagekit.io'; }
})();
const isDev = process.env.NODE_ENV !== 'production';

const csp = [
  "default-src 'self'",
  `img-src 'self' data: blob: ${ikOrigin}`,
  `media-src 'self' blob: ${ikOrigin}`,
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  // uploads go straight from the browser to ImageKit
  "connect-src 'self' https://upload.imagekit.io",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'upgrade-insecure-requests'
].join('; ');

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }
        ]
      }
    ];
  }
};

export default nextConfig;