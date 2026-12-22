import type { Metadata } from 'next';
import { V2StockCount } from '@/components/v2/V2StockCount';

export const metadata: Metadata = {
  title: 'Stock Count | HIM Clinic Inventory',
  description: 'Mobile-first physical stock count with variance guard and PDF export.',
};

export default function V2StockCountPage() {
  return <V2StockCount />;
}
