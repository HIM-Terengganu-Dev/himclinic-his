import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { getUserById, updateUser, deleteUser, logActivity } from '@/lib/db/queries';
import {
    ALL_TAB_KEYS,
    resolveStoredPermissions,
    sanitizeAllowedTabs,
} from '@/lib/auth/permissions';

export async function GET(
    req: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:users'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const id = parseInt(params.id);
        if (isNaN(id)) {
            return NextResponse.json({ error: 'Invalid user ID' }, { status: 400 });
        }

        const user = await getUserById(id);
        if (!user) {
            return NextResponse.json({ error: 'User not found' }, { status: 404 });
        }

        const perms = resolveStoredPermissions(user);
        return NextResponse.json({
            success: true,
            user: {
                ...user,
                allowed_tabs: perms.allowedTabs,
                can_verify_stock_count: perms.canVerifyStockCount,
            },
        });
    } catch (error) {
        console.error('Error fetching user:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function PUT(
    req: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:users'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const id = parseInt(params.id);
        if (isNaN(id)) {
            return NextResponse.json({ error: 'Invalid user ID' }, { status: 400 });
        }

        // Prevent users from modifying themselves
        if (id === session.user.id) {
            return NextResponse.json({ error: 'You cannot modify your own account' }, { status: 400 });
        }

        const body = await req.json();
        const { name, role, allowed_tabs, can_verify_stock_count } = body;

        // Validate role if provided
        if (role !== undefined) {
            const validRoles = ['user', 'admin', 'dev'];
            if (!validRoles.includes(role)) {
                return NextResponse.json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` }, { status: 400 });
            }
        }

        // Get user before update for logging
        const userBefore = await getUserById(id);
        if (!userBefore) {
            return NextResponse.json({ error: 'User not found' }, { status: 404 });
        }

        const targetRole = role !== undefined ? role : userBefore.role;

        // Safety net: dev role always retains full access
        const allowedTabsUpdate =
            targetRole === 'dev'
                ? [...ALL_TAB_KEYS]
                : allowed_tabs !== undefined
                ? sanitizeAllowedTabs(allowed_tabs)
                : undefined;

        const canVerifyUpdate =
            targetRole === 'dev'
                ? true
                : typeof can_verify_stock_count === 'boolean'
                ? can_verify_stock_count
                : undefined;

        // Update user
        const updatedUser = await updateUser(id, {
            name,
            role,
            allowedTabs: allowedTabsUpdate,
            canVerifyStockCount: canVerifyUpdate,
        });

        const beforePerms = resolveStoredPermissions(userBefore);
        const afterPerms = resolveStoredPermissions(updatedUser);

        // Log activity
        await logActivity({
            userId: session.user.id,
            action: 'user_updated',
            entityType: 'user',
            entityId: id,
            details: {
                before: {
                    name: userBefore.name,
                    role: userBefore.role,
                    allowedTabs: beforePerms.allowedTabs,
                    canVerifyStockCount: beforePerms.canVerifyStockCount,
                },
                after: {
                    name: updatedUser.name,
                    role: updatedUser.role,
                    allowedTabs: afterPerms.allowedTabs,
                    canVerifyStockCount: afterPerms.canVerifyStockCount,
                },
            },
            success: true
        });

        return NextResponse.json({
            success: true,
            user: {
                ...updatedUser,
                allowed_tabs: afterPerms.allowedTabs,
                can_verify_stock_count: afterPerms.canVerifyStockCount,
            },
        });
    } catch (error: any) {
        console.error('Error updating user:', error);
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:users'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const id = parseInt(params.id);
        if (isNaN(id)) {
            return NextResponse.json({ error: 'Invalid user ID' }, { status: 400 });
        }

        // Prevent users from deleting themselves
        if (id === session.user.id) {
            return NextResponse.json({ error: 'You cannot delete your own account' }, { status: 400 });
        }

        // Get user before deletion for logging
        const userBefore = await getUserById(id);
        if (!userBefore) {
            return NextResponse.json({ error: 'User not found' }, { status: 404 });
        }

        // Delete user
        const deletedUser = await deleteUser(id);

        // Log activity
        await logActivity({
            userId: session.user.id,
            action: 'user_deleted',
            entityType: 'user',
            entityId: id,
            details: { email: deletedUser.email, name: deletedUser.name, role: deletedUser.role },
            success: true
        });

        return NextResponse.json({ success: true, message: 'User deleted successfully' });
    } catch (error: any) {
        console.error('Error deleting user:', error);
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
