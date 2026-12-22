import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireDev, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { resetSandboxOrders } from '@/lib/sandbox/sandboxOrders';

export async function POST(req: NextRequest) {
    try {
        if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TEST_ENDPOINTS !== 'true') {
            return NextResponse.json(
                { error: 'Forbidden', message: 'Sandbox reset is disabled in production' },
                { status: 403 }
            );
        }
        const session = await requireAuth();
        if (!session) return unauthorizedResponse();
        const devSession = await requireDev();
        if (!devSession) return forbiddenResponse();

        const orders = resetSandboxOrders();
        return NextResponse.json({ success: true, orders });
    } catch (error: any) {
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
