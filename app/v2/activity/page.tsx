import type { Metadata } from 'next';
import { V2ActivityLog } from '@/components/v2/V2ActivityLog';

export const metadata: Metadata = {
  title: 'Activity Log | HIM Clinic Inventory',
  description: 'Audit trail of stock, SKU, stock count, and user changes.',
};

export default function V2ActivityPage() {
  return <V2ActivityLog />;
}
