import { NextRequest, NextResponse } from 'next/server';
import {
  canSessionVerifyStockCount,
  forbiddenResponse,
  requireTabAccess,
  unauthorizedResponse,
} from '@/lib/auth/middleware';
import {
  getStockCountDefaultsForUser,
  upsertStockCountDefault,
} from '@/lib/db/queries_stock_count';
import { logActivity } from '@/lib/db/queries';
import { sanitizeText, validateSignatureDataUrl } from '@/lib/utils/stockCount';
import { StockCountDefaultSlot } from '@/types/stockCount';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const { session, allowed } = await requireTabAccess(['stock-count:form', 'stock-count:history'], req);
    if (!session) return unauthorizedResponse();
    if (!allowed) return forbiddenResponse();

    const defaults = await getStockCountDefaultsForUser(session.user.id);
    return NextResponse.json({ success: true, defaults });
  } catch (error: any) {
    console.error('Error loading stock count defaults:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to load default settings.' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { session, allowed } = await requireTabAccess(['stock-count:form'], req);
    if (!session) return unauthorizedResponse();
    if (!allowed) return forbiddenResponse();

    const canApprove = canSessionVerifyStockCount(session, req);

    const body = await req.json();
    const roleSlot = body.roleSlot as StockCountDefaultSlot;

    if (!['checked_by', 'verified_by', 'general'].includes(roleSlot)) {
      return NextResponse.json(
        { success: false, error: 'Invalid default settings slot.' },
        { status: 400 }
      );
    }

    if (roleSlot === 'verified_by' && !canApprove) {
      return NextResponse.json(
        { success: false, error: 'You do not have permission to save Verified & Approved By defaults.' },
        { status: 403 }
      );
    }

    const defaultName = sanitizeText(body.name, 255);
    const defaultLocation = sanitizeText(body.location, 255);
    const defaultSignature =
      roleSlot === 'general' ? null : validateSignatureDataUrl(body.signature);

    await upsertStockCountDefault({
      userId: session.user.id,
      roleSlot,
      defaultName,
      defaultSignature,
      defaultLocation,
    });

    await logActivity({
      userId: session.user.id,
      action: 'stock_count_default_saved',
      entityType: 'stock_count_default',
      details: { roleSlot, hasSignature: Boolean(defaultSignature) },
      success: true,
    }).catch(() => {});

    const defaults = await getStockCountDefaultsForUser(session.user.id);
    return NextResponse.json({ success: true, defaults });
  } catch (error: any) {
    console.error('Error saving stock count default:', error);
    const isValidation =
      typeof error?.message === 'string' && error.message.toLowerCase().includes('signature');
    return NextResponse.json(
      { success: false, error: isValidation ? error.message : 'Failed to save default settings.' },
      { status: isValidation ? 400 : 500 }
    );
  }
}
