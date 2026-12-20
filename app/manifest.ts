import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Private Gallery',
    short_name: 'Gallery',
    description: 'Private photo and video gallery',
    start_url: '/gallery',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#111111',
    theme_color: '#111111',
    icons: [
      { src: '/pwa-icon/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icon/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icon/512?maskable=1', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  };
}