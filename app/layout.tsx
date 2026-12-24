import type { Metadata, Viewport } from 'next';
import './globals.css';
import './theme09.css';
import SwRegister from './sw-register';

export const metadata: Metadata = {
  title: 'Private Gallery',
  applicationName: 'Gallery',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Gallery', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#101318',
  viewportFit: 'cover'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <SwRegister />
      </body>
    </html>
  );
}