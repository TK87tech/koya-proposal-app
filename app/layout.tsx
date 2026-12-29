import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/hanken-grotesk/wght.css';
import './globals.css';

export const metadata: Metadata = { title: { default: 'Proposals, Koya Talent', template: '%s, Koya Talent' }, description: 'Write, approve and send client proposals.', robots: { index: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0d1b36' };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
