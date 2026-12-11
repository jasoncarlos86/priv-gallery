import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Private Gallery',
  robots: { index: false, follow: false }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#111111'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#111', color: '#eee' }}>{children}</body>
    </html>
  );
}