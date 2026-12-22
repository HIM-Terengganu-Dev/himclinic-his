import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'HIM Clinic — Inventory System',
    short_name: 'HIM Inventory',
    description: 'Easy, mobile-friendly inventory system for HIM Clinic',
    start_url: '/v2',
    display: 'standalone',
    background_color: '#FFFFFF',
    theme_color: '#111111',
    icons: [
      {
        src: '/icons/him-clinic-icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'maskable',
      },
    ],
  };
}
