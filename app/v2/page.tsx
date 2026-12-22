import type { Metadata } from 'next';
import { V2Dashboard } from '@/components/v2/V2Dashboard';

export const metadata: Metadata = {
  title: 'Overview | HIM Clinic Inventory',
  description: '5-second stock health overview for HIM Clinic Inventory System.',
};

export default function V2DashboardPage() {
  return <V2Dashboard />;
}
