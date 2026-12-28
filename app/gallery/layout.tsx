import type { ReactNode } from 'react';
import Arrivals from '../components/Arrivals';

export default function GalleryLayout({ children }: { children: ReactNode }) {
  return <>{children}<Arrivals /></>;
}
