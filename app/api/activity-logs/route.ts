import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, getEffectiveRole, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getActivityLogs } from '@/lib/db/queries';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    try {
        const { session, allowed } = await requireTabAccess(['activity:manual'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const { searchParams } = new URL(req.url);
        const limit = parseInt(searchParams.get('limit') || '20');
        const offset = parseInt(searchParams.get('offset') || '0');
        let type = searchParams.get('type') || undefined;
        const userId = searchParams.get('userId') ? parseInt(searchParams.get('userId')!) : undefined;
        const sku = searchParams.get('sku') || undefined;
        const dateFrom = searchParams.get('dateFrom') || undefined;
        const dateTo = searchParams.get('dateTo') || undefined;

        // Handle detailed filter types (procurement_update:add, procurement_update:subtract, procurement_update:set)
        // Frontend may send operation as a separate query parameter, or it may be in the type parameter with a colon
        let operation: string | undefined = searchParams.get('operation') || undefined;
        if (type && type.includes(':') && !operation) {
            // If operation is not provided separately, try to extract it from type parameter
            const [actionType, op] = type.split(':');
            type = actionType; // Set type to base action
            operation = op; // Extract operation
        }

        // Get effective role (switched role for dev users, otherwise actual role)
        const effectiveRole = getEffectiveRole(session, req);
        
        // Exclude test activities (dummy SKU reconciliations) for non-dev users
        const excludeTestActivities = effectiveRole !== 'dev';

        const result = await getActivityLogs({
            userId,
            limit,
            offset,
            type,
            operation,
            sku,
            dateFrom,
            dateTo,
            excludeTestActivities
        });

        return NextResponse.json({
            logs: result.rows,
            total: result.total,
            limit,
            offset
        });
    } catch (error) {
        console.error('Error fetching activity logs:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
