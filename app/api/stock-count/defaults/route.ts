import { NextRequest, NextResponse } from 'next/server';
import { getEffectiveRole, requireAuth, unauthorizedResponse } from '@/lib/auth/middleware';
import {
  getStockCountDefaultsForUser,
  upsertStockCountDefault,
} from '@/lib/db/queries_stock_count';
import { logActivity } from '@/lib/db/queries';
import { sanitizeText, validateSignatureDataUrl } from '@/lib/utils/stockCount';
import { StockCountDefaultSlot } from '@/types/stockCount';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const defaults = await getStockCountDefaultsForUser(session.user.id);
    return NextResponse.json({ success: true, defaults });
  } catch (error: any) {
    console.error('Error loading stock count defaults:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memuatkan tetapan default.' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await requireAuth();
    if (!session) return unauthorizedResponse();

    const effectiveRole = getEffectiveRole(session, req);
    const canApprove = effectiveRole === 'admin' || effectiveRole === 'dev';

    const body = await req.json();
    const roleSlot = body.roleSlot as StockCountDefaultSlot;

    if (!['checked_by', 'verified_by', 'general'].includes(roleSlot)) {
      return NextResponse.json(
        { success: false, error: 'Slot tetapan default tidak sah.' },
        { status: 400 }
      );
    }

    if (roleSlot === 'verified_by' && !canApprove) {
      return NextResponse.json(
        { success: false, error: 'Hanya Admin/Dev boleh menyimpan default Verified & Approved By.' },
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
    const isValidation = error?.message?.includes('tandatangan');
    return NextResponse.json(
      { success: false, error: isValidation ? error.message : 'Gagal menyimpan tetapan default.' },
      { status: isValidation ? 400 : 500 }
    );
  }
}
