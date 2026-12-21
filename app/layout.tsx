import './globals.css';
import type { Metadata, Viewport } from 'next';
import { RootProvider } from './providers/root-provider';
import { Telemetry } from '@/components/telemetry/Telemetry';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'ScholarCal',
  description: 'The smartest calendar on the block — one calm place for every calendar, commitment, and agent. ScholarCal is the calendar you and your AI agent both use.',
  metadataBase: new URL('https://scholarcal.com'),
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/icon.png?v=20260908a',
    apple: '/apple-icon.png?v=20260908a',
  },
  appleWebApp: {
    capable: true,
    title: 'ScholarCal',
    statusBarStyle: 'black-translucent',
  },
  openGraph: {
    title: 'ScholarCal',
    description: 'The smartest calendar on the block. ScholarCal is the calendar you and your AI agent both use.',
    url: 'https://scholarcal.com',
    siteName: 'ScholarCal',
    type: 'website',
    images: [
      {
        url: '/images/brand/scholarcal-social-card.png?v=20260908a',
        width: 1200,
        height: 630,
        alt: 'ScholarCal — The smartest calendar on the block.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ScholarCal',
    description: 'The smartest calendar on the block. ScholarCal is the calendar you and your AI agent both use.',
    images: ['/images/brand/scholarcal-social-card.png?v=20260908a'],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <RootProvider>
          {children}
        </RootProvider>
        <Telemetry />
      </body>
    </html>
  );
}
