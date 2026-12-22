import type { Metadata } from 'next';
import { V2Admin } from '@/components/v2/V2Admin';

export const metadata: Metadata = {
  title: 'Admin & Settings | HIM Clinic Inventory',
  description: 'Manage team access and low stock email alerts.',
};

export default function V2AdminPage() {
  return <V2Admin />;
}
