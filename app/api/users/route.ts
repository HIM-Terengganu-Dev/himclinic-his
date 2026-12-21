import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getAllUsers, createUser, getUserByEmail, logActivity } from '@/lib/db/queries';
import {
    ALL_TAB_KEYS,
    getDefaultAllowedTabs,
    getDefaultCanVerifyStockCount,
    resolveStoredPermissions,
    sanitizeAllowedTabs,
} from '@/lib/auth/permissions';

export async function GET(req: NextRequest) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:users'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const rawUsers = await getAllUsers();
        const users = rawUsers.map((u: any) => {
            const perms = resolveStoredPermissions(u);
            return {
                ...u,
                allowed_tabs: perms.allowedTabs,
                can_verify_stock_count: perms.canVerifyStockCount,
            };
        });
        return NextResponse.json({ success: true, users });
    } catch (error) {
        console.error('Error fetching users:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:users'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const body = await req.json();
        const { email, name, role, allowed_tabs, can_verify_stock_count } = body;

        if (!email || !name) {
            return NextResponse.json({ error: 'Email and name are required' }, { status: 400 });
        }

        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return NextResponse.json({ error: 'Invalid email format' }, { status: 400 });
        }

        // Validate role
        const validRoles = ['user', 'admin', 'dev'];
        const userRole = role || 'user';
        if (!validRoles.includes(userRole)) {
            return NextResponse.json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` }, { status: 400 });
        }

        // Check if user already exists
        const existingUser = await getUserByEmail(email);
        if (existingUser) {
            return NextResponse.json({ error: 'User with this email already exists' }, { status: 400 });
        }

        // Resolve per-user tab & action permissions (dev always keeps full access)
        const allowedTabs =
            userRole === 'dev'
                ? [...ALL_TAB_KEYS]
                : Array.isArray(allowed_tabs)
                ? sanitizeAllowedTabs(allowed_tabs)
                : getDefaultAllowedTabs(userRole);

        const canVerifyStockCount =
            userRole === 'dev'
                ? true
                : typeof can_verify_stock_count === 'boolean'
                ? can_verify_stock_count
                : getDefaultCanVerifyStockCount(userRole);

        // Create user
        const newUser = await createUser({
            email,
            name,
            role: userRole,
            allowedTabs,
            canVerifyStockCount,
        });

        // Log activity
        await logActivity({
            userId: session.user.id,
            action: 'user_created',
            entityType: 'user',
            entityId: newUser.id,
            details: { email, name, role: userRole, allowedTabs, canVerifyStockCount },
            success: true
        });

        return NextResponse.json({
            success: true,
            user: {
                ...newUser,
                allowed_tabs: allowedTabs,
                can_verify_stock_count: canVerifyStockCount,
            },
        });
    } catch (error: any) {
        console.error('Error creating user:', error);
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
