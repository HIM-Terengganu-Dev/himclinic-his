import { NextRequest, NextResponse } from 'next/server';
import { forbiddenResponse, requireTabAccess, unauthorizedResponse } from '@/lib/auth/middleware';
import { getStockSnapshotByDate } from '@/lib/db/queries_stock_count';
import { getTodayDateGMT8, isValidIsoDate } from '@/lib/utils/stockCount';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const { session, allowed } = await requireTabAccess(['stock-count:form', 'stock-count:history'], req);
    if (!session) return unauthorizedResponse();
    if (!allowed) return forbiddenResponse();

    const { searchParams } = new URL(req.url);
    const dateParam = searchParams.get('date') || getTodayDateGMT8();
    const includeHidden = searchParams.get('includeHidden') === 'true';

    if (!isValidIsoDate(dateParam)) {
      return NextResponse.json(
        { success: false, error: 'Invalid date. Please use YYYY-MM-DD format.' },
        { status: 400 }
      );
    }

    const items = await getStockSnapshotByDate(dateParam, includeHidden);
    return NextResponse.json({
      success: true,
      auditDate: dateParam,
      cutoff: `${dateParam}T23:59:59.999+08:00`,
      metric: 'in_warehouse',
      items,
    });
  } catch (error: any) {
    console.error('Error loading stock count snapshot:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to load stock data from the system.' },
      { status: 500 }
    );
  }
}
