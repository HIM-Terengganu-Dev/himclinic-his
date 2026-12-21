import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { resetSandboxOrders } from '@/lib/sandbox/sandboxOrders';

export async function POST(req: NextRequest) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:unresolved-orders'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const orders = resetSandboxOrders();
        return NextResponse.json({ success: true, orders });
    } catch (error: any) {
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
