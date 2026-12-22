import { NextRequest, NextResponse } from 'next/server';
import {
  requireTabAccess,
  unauthorizedResponse,
  forbiddenResponse,
} from '@/lib/auth/middleware';
import { getV2ForecastingData } from '@/lib/v2/forecasting';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function parseNumericParam(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export async function GET(req: NextRequest) {
  try {
    const { session, allowed } = await requireTabAccess(['forecasting'], req);
    if (!session) return unauthorizedResponse();
    if (!allowed) return forbiddenResponse();

    const { searchParams } = new URL(req.url);
    const leadTimeDays = parseNumericParam(searchParams.get('leadTimeDays'), 14, 1, 90);
    const safetyDays = parseNumericParam(searchParams.get('safetyDays'), 7, 0, 60);
    const cycleDays = parseNumericParam(searchParams.get('cycleDays'), 30, 7, 120);
    const surgePct = parseNumericParam(searchParams.get('surgePct'), 0, -50, 200);
    const windowDays = parseNumericParam(searchParams.get('windowDays'), 30, 7, 180);

    const data = await getV2ForecastingData({
      leadTimeDays,
      safetyDays,
      cycleDays,
      surgePct,
      windowDays,
    });

    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[GET /api/v2/forecasting] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Could not load forecast data right now.',
      },
      { status: 500 }
    );
  }
}
