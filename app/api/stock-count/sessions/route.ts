import { NextRequest, NextResponse } from 'next/server';
import { getEffectiveRole, requireAuth, unauthorizedResponse } from '@/lib/auth/middleware';
import { createStockCountSession, listStockCountSessions } from '@/lib/db/queries_stock_count';
import { logActivity } from '@/lib/db/queries';
import {
  isValidIsoDate,
  normalizeManualCount,
  sanitizeAiAnalysis,
  sanitizeText,
  validateSignatureDataUrl,
} from '@/lib/utils/stockCount';
import { ManualInputUnit, StockCountStatus } from '@/types/stockCount';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const { searchParams } = new URL(req.url);
    const limit = Number(searchParams.get('limit') || 50);
    const sessions = await listStockCountSessions(limit);

    return NextResponse.json({ success: true, sessions });
  } catch (error: any) {
    console.error('Error listing stock count sessions:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memuatkan senarai rekod Stock Count.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const effectiveRole = getEffectiveRole(session, req);
    const canApprove = effectiveRole === 'admin' || effectiveRole === 'dev';

    const body = await req.json();
    const auditDate = body.auditDate;

    if (!isValidIsoDate(auditDate)) {
      return NextResponse.json(
        { success: false, error: 'Tarikh audit tidak sah.' },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Sekurang-kurangnya satu SKU perlu ada dalam borang Stock Count.' },
        { status: 400 }
      );
    }

    const rawStatus = body.status as StockCountStatus;
    const status: StockCountStatus =
      rawStatus === 'approved' || rawStatus === 'submitted' || rawStatus === 'draft'
        ? rawStatus
        : 'draft';

    if (status === 'approved' && !canApprove) {
      return NextResponse.json(
        { success: false, error: 'Hanya Admin/Dev boleh mengesahkan (Verified & Approved) borang ini.' },
        { status: 403 }
      );
    }

    const checkedBySignature = validateSignatureDataUrl(body.checkedBySignature);
    const verifiedBySignature = canApprove
      ? validateSignatureDataUrl(body.verifiedBySignature)
      : null;

    const checkedByDate =
      body.checkedByDate === null || body.checkedByDate === '' || body.checkedByDate === undefined
        ? null
        : isValidIsoDate(body.checkedByDate)
        ? body.checkedByDate
        : null;

    const verifiedByDate =
      canApprove &&
      body.verifiedByDate !== null &&
      body.verifiedByDate !== '' &&
      body.verifiedByDate !== undefined &&
      isValidIsoDate(body.verifiedByDate)
        ? body.verifiedByDate
        : null;

    const items = body.items
      .filter((item: any) => item && typeof item === 'object')
      .map((item: any, idx: number) => {
        const sku = sanitizeText(item.sku, 255);
        const inputUnit: ManualInputUnit = item.manualInputUnit === 'strips' ? 'strips' : 'sku';
        const rawCandidate =
          item.manualRawCount !== undefined ? item.manualRawCount : item.manualQuantity;

        let parsedRaw: number | null = null;
        if (rawCandidate !== null && rawCandidate !== undefined && rawCandidate !== '') {
          const parsed = Number(rawCandidate);
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(`Kuantiti manual untuk ${sanitizeText(item.sku, 80)} mesti nombor 0 atau ke atas.`);
          }
          parsedRaw = parsed;
        }

        const normalized = normalizeManualCount({
          sku,
          inputUnit,
          rawCount: parsedRaw,
        });

        return {
          sku,
          manualQuantity: normalized.manualQuantity,
          manualInputUnit: normalized.manualInputUnit,
          manualRawCount: normalized.manualRawCount,
          remarkDamage: sanitizeText(item.remarkDamage, 255),
          remarkMissing: sanitizeText(item.remarkMissing, 255),
          remarkRecounted: sanitizeText(item.remarkRecounted, 255),
          sortOrder: idx,
        };
      });

    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Sekurang-kurangnya satu SKU sah perlu ada dalam borang Stock Count.' },
        { status: 400 }
      );
    }

    const created = await createStockCountSession({
      auditDate,
      auditorName: sanitizeText(body.auditorName, 255),
      location: sanitizeText(body.location, 255),
      copyNo: sanitizeText(body.copyNo, 100),
      status,
      checkedByName: sanitizeText(body.checkedByName, 255),
      checkedBySignature,
      checkedByDate,
      verifiedByName: canApprove ? sanitizeText(body.verifiedByName, 255) : '',
      verifiedBySignature,
      verifiedByDate,
      aiAnalysis: sanitizeAiAnalysis(body.aiAnalysis),
      items,
      userId: session.user.id,
      canApprove,
    });

    await logActivity({
      userId: session.user.id,
      action: created.status === 'approved' ? 'stock_count_approved' : 'stock_count_created',
      entityType: 'stock_count',
      entityId: created.id,
      details: {
        auditDate: created.auditDate,
        location: created.location,
        status: created.status,
        totalSkus: created.totalSkus,
        countedSkus: created.countedSkus,
        mismatchedSkus: created.mismatchedSkus,
      },
      success: true,
    }).catch(() => {});

    return NextResponse.json({ success: true, session: created });
  } catch (error: any) {
    console.error('Error creating stock count session:', error);
    const isValidation =
      error?.message?.includes('tandatangan') ||
      error?.message?.includes('Kuantiti manual') ||
      error?.message?.includes('Tiada SKU sah');
    return NextResponse.json(
      { success: false, error: isValidation ? error.message : 'Gagal menyimpan rekod Stock Count.' },
      { status: isValidation ? 400 : 500 }
    );
  }
}
