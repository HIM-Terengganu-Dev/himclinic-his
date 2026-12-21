import { NextRequest, NextResponse } from 'next/server';
import { forbiddenResponse, getEffectiveRole, requireTabAccess, unauthorizedResponse } from '@/lib/auth/middleware';
import {
  getStockCountSessionById,
  getStockSnapshotByDate,
  saveSessionAiAnalysis,
} from '@/lib/db/queries_stock_count';
import { analyzeStockCountAnomalies } from '@/lib/services/stockAnomalyAnalyzer';
import { isValidIsoDate, normalizeManualCount, roundQty, sanitizeText } from '@/lib/utils/stockCount';
import { ManualInputUnit } from '@/types/stockCount';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: NextRequest) {
  try {
    const { session, allowed } = await requireTabAccess(['stock-count:form'], req);
    if (!session) return unauthorizedResponse();
    if (!allowed) return forbiddenResponse();

    const body = await req.json();
    const auditDate = body.auditDate;
    if (!isValidIsoDate(auditDate)) {
      return NextResponse.json(
        { success: false, error: 'Invalid audit date.' },
        { status: 400 }
      );
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const snapshotRows = await getStockSnapshotByDate(auditDate, true);
    const snapMap = new Map(snapshotRows.map((r) => [r.sku, r]));

    // If sessionId exists and date matches, use its locked systemQuantity values
    const sessionId =
      body.sessionId && /^\d+$/.test(String(body.sessionId))
        ? Number(body.sessionId)
        : null;
    const existingSession = sessionId ? await getStockCountSessionById(sessionId) : null;
    const lockedMap =
      existingSession && existingSession.auditDate === auditDate
        ? new Map((existingSession.items || []).map((i) => [i.sku, i]))
        : null;

    const items: Array<{
      sku: string;
      skuName: string;
      systemQuantity: number;
      manualQuantity: number | null;
      difference: number | null;
      remarkDamage: string;
      remarkMissing: string;
      remarkRecounted: string;
    }> = [];

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const sku = sanitizeText(raw.sku, 255);
      const locked = lockedMap?.get(sku);
      const snap = snapMap.get(sku);
      if (!locked && !snap) continue;

      const systemQuantity = locked ? locked.systemQuantity : snap!.systemQuantity;
      const inputUnit: ManualInputUnit = raw.manualInputUnit === 'strips' ? 'strips' : 'sku';
      const rawCandidate =
        raw.manualRawCount !== undefined ? raw.manualRawCount : raw.manualQuantity;
      const parsedRaw =
        rawCandidate !== null && rawCandidate !== undefined && rawCandidate !== ''
          ? Number(rawCandidate)
          : null;
      const normalized = normalizeManualCount({
        sku,
        inputUnit,
        rawCount: parsedRaw !== null && Number.isFinite(parsedRaw) ? parsedRaw : null,
      });

      items.push({
        sku,
        skuName: locked ? locked.skuName : snap!.skuName,
        systemQuantity,
        manualQuantity: normalized.manualQuantity,
        difference:
          normalized.manualQuantity !== null
            ? roundQty(normalized.manualQuantity - systemQuantity)
            : null,
        remarkDamage: sanitizeText(raw.remarkDamage, 255),
        remarkMissing: sanitizeText(raw.remarkMissing, 255),
        remarkRecounted: sanitizeText(raw.remarkRecounted, 255),
      });
    }

    const effectiveRole = getEffectiveRole(session, req);
    const canApprove = effectiveRole === 'admin' || effectiveRole === 'dev';

    const report = await analyzeStockCountAnomalies({
      auditDate,
      items,
      useAi: body.useAi !== false,
    });

    // Only persist analysis onto a session if dates match AND non-admins cannot mutate approved sessions
    if (
      existingSession &&
      existingSession.auditDate === auditDate &&
      (existingSession.status !== 'approved' || canApprove)
    ) {
      await saveSessionAiAnalysis(existingSession.id, report).catch(() => {});
    }

    return NextResponse.json({ success: true, report });
  } catch (error: any) {
    console.error('Error analyzing stock count anomalies:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to run system anomaly check.' },
      { status: 500 }
    );
  }
}
