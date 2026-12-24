import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import './globals.css';
import SwRegister from './sw-register';
import { THEME_SCRIPT } from './components/theme-script';

export const metadata: Metadata = {
  title: 'Private Gallery',
  applicationName: 'Gallery',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Gallery', statusBarStyle: 'default' },
  formatDetection: { telephone: false }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f2f4f7',
  viewportFit: 'cover'
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // reading the request makes every page render fresh, which its one-time script number needs
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {children}
        <SwRegister />
      </body>
    </html>
  );
}
