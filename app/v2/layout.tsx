import type { Metadata, Viewport } from 'next';
import './v2.css';
import V2Shell from '@/components/v2/V2Shell';

export const metadata: Metadata = {
  title: 'HIM Clinic — Inventory System',
  description: 'Simple, mobile-friendly inventory system for HIM Clinic',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/icons/him-clinic-icon.svg',
    apple: '/icons/him-clinic-icon.svg',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'HIM Inventory',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#111111',
};

export default function V2Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <V2Shell>{children}</V2Shell>;
}
