import { NextRequest, NextResponse } from 'next/server';
import { getEffectiveRole, requireAuth, unauthorizedResponse } from '@/lib/auth/middleware';
import {
  deleteStockCountSession,
  getStockCountSessionById,
  updateStockCountSession,
} from '@/lib/db/queries_stock_count';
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

function parseSessionId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export async function GET(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const id = parseSessionId(context.params.id);
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID rekod tidak sah.' }, { status: 400 });
    }

    const record = await getStockCountSessionById(id);
    if (!record) {
      return NextResponse.json({ success: false, error: 'Rekod tidak ditemui.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, session: record });
  } catch (error: any) {
    console.error('Error fetching stock count session:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memuatkan rekod Stock Count.' },
      { status: 500 }
    );
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const id = parseSessionId(context.params.id);
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID rekod tidak sah.' }, { status: 400 });
    }

    const effectiveRole = getEffectiveRole(session, req);
    const canApprove = effectiveRole === 'admin' || effectiveRole === 'dev';

    const existing = await getStockCountSessionById(id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Rekod tidak ditemui.' }, { status: 404 });
    }

    // Audit integrity: once approved, only Admin/Dev may modify the record
    if (existing.status === 'approved' && !canApprove) {
      return NextResponse.json(
        {
          success: false,
          error: 'Rekod ini sudah disahkan (Verified & Approved) dan hanya boleh diubah oleh Admin/Dev.',
        },
        { status: 403 }
      );
    }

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
        : existing.status;

    if (status === 'approved' && !canApprove) {
      return NextResponse.json(
        { success: false, error: 'Hanya Admin/Dev boleh mengesahkan (Verified & Approved) borang ini.' },
        { status: 403 }
      );
    }

    const checkedBySignature = validateSignatureDataUrl(body.checkedBySignature);
    const verifiedBySignature = canApprove
      ? body.verifiedBySignature !== undefined
        ? validateSignatureDataUrl(body.verifiedBySignature)
        : existing.verifiedBySignature
      : existing.verifiedBySignature;

    const checkedByDate =
      body.checkedByDate === null || body.checkedByDate === '' || body.checkedByDate === undefined
        ? null
        : isValidIsoDate(body.checkedByDate)
        ? body.checkedByDate
        : null;

    const verifiedByDate = canApprove
      ? body.verifiedByDate === undefined
        ? existing.verifiedByDate
        : body.verifiedByDate === null || body.verifiedByDate === ''
        ? null
        : isValidIsoDate(body.verifiedByDate)
        ? body.verifiedByDate
        : existing.verifiedByDate
      : existing.verifiedByDate;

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

    const updated = await updateStockCountSession(id, {
      auditDate,
      auditorName: sanitizeText(body.auditorName, 255),
      location: sanitizeText(body.location, 255),
      copyNo: sanitizeText(body.copyNo, 100),
      status,
      checkedByName: sanitizeText(body.checkedByName, 255),
      checkedBySignature,
      checkedByDate,
      verifiedByName: canApprove
        ? body.verifiedByName !== undefined
          ? sanitizeText(body.verifiedByName, 255)
          : existing.verifiedByName
        : existing.verifiedByName,
      verifiedBySignature,
      verifiedByDate,
      aiAnalysis: sanitizeAiAnalysis(body.aiAnalysis),
      items,
      userId: session.user.id,
      canApprove,
    });

    if (updated === 'FORBIDDEN_APPROVED') {
      return NextResponse.json(
        {
          success: false,
          error: 'Rekod ini sudah disahkan (Verified & Approved) dan hanya boleh diubah oleh Admin/Dev.',
        },
        { status: 403 }
      );
    }

    if (!updated) {
      return NextResponse.json({ success: false, error: 'Rekod tidak ditemui.' }, { status: 404 });
    }

    await logActivity({
      userId: session.user.id,
      action:
        updated.status === 'approved' && existing.status !== 'approved'
          ? 'stock_count_approved'
          : 'stock_count_updated',
      entityType: 'stock_count',
      entityId: updated.id,
      details: {
        auditDate: updated.auditDate,
        location: updated.location,
        status: updated.status,
        totalSkus: updated.totalSkus,
        countedSkus: updated.countedSkus,
        mismatchedSkus: updated.mismatchedSkus,
      },
      success: true,
    }).catch(() => {});

    return NextResponse.json({ success: true, session: updated });
  } catch (error: any) {
    console.error('Error updating stock count session:', error);
    const isValidation =
      error?.message?.includes('tandatangan') ||
      error?.message?.includes('Kuantiti manual') ||
      error?.message?.includes('Tiada SKU sah');
    return NextResponse.json(
      { success: false, error: isValidation ? error.message : 'Gagal mengemas kini rekod Stock Count.' },
      { status: isValidation ? 400 : 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const id = parseSessionId(context.params.id);
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID rekod tidak sah.' }, { status: 400 });
    }

    const effectiveRole = getEffectiveRole(session, req);
    const isAdminOrDev = effectiveRole === 'admin' || effectiveRole === 'dev';

    const existing = await getStockCountSessionById(id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Rekod tidak ditemui.' }, { status: 404 });
    }

    const isOwnerDraft = existing.status === 'draft' && existing.createdBy === session.user.id;
    if (!isAdminOrDev && !isOwnerDraft) {
      return NextResponse.json(
        { success: false, error: 'Hanya Admin/Dev boleh memadam rekod yang sudah dihantar atau disahkan.' },
        { status: 403 }
      );
    }

    await deleteStockCountSession(id);

    await logActivity({
      userId: session.user.id,
      action: 'stock_count_deleted',
      entityType: 'stock_count',
      entityId: id,
      details: { auditDate: existing.auditDate, location: existing.location, status: existing.status },
      success: true,
    }).catch(() => {});

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error deleting stock count session:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memadam rekod Stock Count.' },
      { status: 500 }
    );
  }
}
