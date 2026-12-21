import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getDummySingleSkus, getDummyComboSkus } from '@/lib/db/queries';

export const dynamic = 'force-dynamic';

/**
 * Get only dummy SKUs for test environment
 */
export async function GET(request: NextRequest) {
    try {
        const { session, allowed } = await requireTabAccess(['test'], request);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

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
