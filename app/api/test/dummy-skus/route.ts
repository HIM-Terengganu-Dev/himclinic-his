import { NextRequest, NextResponse } from 'next/server';
import { requireDev, requireAuth, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getDummySingleSkus, getDummyComboSkus } from '@/lib/db/queries';

export const dynamic = 'force-dynamic';

/**
 * Get only dummy SKUs for test environment
 */
export async function GET(request: NextRequest) {
    try {
        if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TEST_ENDPOINTS !== 'true') {
            return NextResponse.json(
                { error: 'Forbidden', message: 'Test endpoints are disabled in production' },
                { status: 403 }
            );
        }
        const session = await requireAuth();
        if (!session) return unauthorizedResponse();
        const devSession = await requireDev();
        if (!devSession) return forbiddenResponse();

        const [singleSkus, comboSkus] = await Promise.all([
            getDummySingleSkus(),
            getDummyComboSkus()
        ]);

        return NextResponse.json({
            success: true,
            singleSkus,
            comboSkus
        });
    } catch (error: any) {
        console.error('Error fetching dummy SKUs:', error);
        return NextResponse.json({ 
            error: 'Internal server error',
            message: error.message || 'Failed to fetch dummy SKUs'
        }, { status: 500 });
    }
}
