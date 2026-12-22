import type { Metadata } from 'next';
import { V2Skus } from '@/components/v2/V2Skus';

export const metadata: Metadata = {
  title: 'SKUs | HIM Clinic Inventory',
  description: 'Manage single items and combo packs synced with WooCommerce.',
};

export default function V2SkusPage() {
  return <V2Skus />;
}
