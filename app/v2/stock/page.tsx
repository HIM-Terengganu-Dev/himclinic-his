import type { Metadata } from 'next';
import { Suspense } from 'react';
import { V2StockList } from '@/components/v2/V2StockList';

export const metadata: Metadata = {
  title: 'Stock List | HIM Clinic Inventory',
  description: 'Search stock levels and low stock alerts across single and combo items.',
};

function StockListFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading stock list">
      <div className="h-8 w-52 rounded-lg bg-[#F7F7F5] animate-pulse" />
      <div className="h-12 w-full rounded-xl bg-[#F7F7F5] animate-pulse" />
      <div className="grid gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="v2-card h-28 bg-[#FFFFFF] animate-pulse" />
        ))}
      </div>
    </div>
  );
}

export default function V2StockPage() {
  return (
    <Suspense fallback={<StockListFallback />}>
      <V2StockList />
    </Suspense>
  );
}
