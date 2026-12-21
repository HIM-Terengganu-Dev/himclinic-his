import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getUnresolvedOrders, resolveOrderManually } from '@/lib/db/queries';
import wooCommerce from '@/lib/services/woocommerce';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TERMINAL_DISPATCH_STATUSES = new Set([
    'nv-pending-pickup',
    'nv-in-transit',
    'nv-out-delivery',
    'completed',
]);

/**
 * POST /api/orders/unresolved/sync
 * Checks all unresolved HIS orders against WooCommerce and auto-resolves
 * any order whose WooCommerce status has already moved to a dispatched,
 * completed, cancelled, or refunded state (recovering missed webhooks).
 */
export async function POST(req: NextRequest) {
    try {
        const cronSecret = process.env.CRON_SECRET;
        const authHeader = req.headers.get('authorization');
        const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

        let userId: number | null = null;
        if (!isCronAuthorized) {
            const { session, allowed } = await requireTabAccess(['admin:unresolved-orders'], req);
            if (!session) return unauthorizedResponse();
            if (!allowed) return forbiddenResponse();
            userId = (session.user as any)?.id ?? null;
        }

        const unresolved = await getUnresolvedOrders();
        if (unresolved.length === 0) {
            return NextResponse.json({ success: true, checked: 0, resolved: [] });
        }

        const orderIds = unresolved.map((o) => o.order_id);
        const wcStatusMap = new Map<number, string>();

        // Fetch WooCommerce order statuses in batches of 100
        for (let i = 0; i < orderIds.length; i += 100) {
            const batch = orderIds.slice(i, i + 100);
            const wcResponse = await wooCommerce.get('orders', {
                include: batch.join(','),
                per_page: 100,
            });
            for (const order of wcResponse.data || []) {
                wcStatusMap.set(order.id, order.status);
            }
        }

        const resolved: Array<{ orderId: number; wcStatus: string; resolutionType: string; skus: any[] }> = [];
        for (const orderId of orderIds) {
            const wcStatus = wcStatusMap.get(orderId);
            if (!wcStatus) continue;

            let resolutionType: 'nv-pending-pickup' | 'cancelled' | 'refunded' | null = null;
            if (TERMINAL_DISPATCH_STATUSES.has(wcStatus)) {
                resolutionType = 'nv-pending-pickup';
            } else if (wcStatus === 'cancelled') {
                resolutionType = 'cancelled';
            } else if (wcStatus === 'refunded') {
                resolutionType = 'refunded';
            }

            if (!resolutionType) continue;

            const skus = await resolveOrderManually(
                orderId,
                `Auto-sync from WooCommerce (status: ${wcStatus}, missed webhook recovery)`,
                userId,
                resolutionType
            );
            resolved.push({ orderId, wcStatus, resolutionType, skus });
        }

        return NextResponse.json({
            success: true,
            checked: orderIds.length,
            resolvedCount: resolved.length,
            resolved,
        });
    } catch (error: any) {
        console.error('[POST /api/orders/unresolved/sync] Error:', error.response?.data || error.message);
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
