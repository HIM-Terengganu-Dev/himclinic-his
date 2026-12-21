import { getServerSession } from 'next-auth';
import { authOptions } from './config';
import { NextResponse } from 'next/server';
import {
    AccessTabKey,
    hasAnyTabAccess,
    resolveEffectivePermissions,
} from '@/lib/auth/permissions';

export async function requireAuth() {
    const session = await getServerSession(authOptions);

    if (!session?.user) {
        return null;
    }

    return session;
}

export async function requireAdmin(request?: Request) {
    const session = await requireAuth();

    if (!session) {
        return null;
    }

    // Check effective role (handles role switching for dev users)
    const effectiveRole = getEffectiveRole(session, request);
    
    if (effectiveRole !== 'admin') {
        return null;
    }

    return session;
}

export async function requireDev() {
    const session = await requireAuth();

    if (!session || session.user.role !== 'dev') {
        return null;
    }

    return session;
}

/**
 * Require admin or dev role
 * Allows both admin users and dev users (with or without role switching)
 */
export async function requireAdminOrDev(request?: Request) {
    const session = await requireAuth();

    if (!session) {
        return null;
    }

    // Check effective role (handles role switching for dev users)
    const effectiveRole = getEffectiveRole(session, request);
    
    // Allow if:
    // 1. Effective role is admin (user is admin, or dev user switched to admin)
    // 2. Effective role is dev (user is dev, or dev user switched to dev)
    // 3. Actual session role is dev (dev users can always access, even if they switched roles)
    if (effectiveRole === 'admin' || effectiveRole === 'dev' || session.user.role === 'dev') {
        return session;
    }

    return null;
}

/**
 * Get the effective role for a request
 * If user is dev and has switched role in header, use that role
 * Otherwise, use the actual role from session
 */
export function getEffectiveRole(session: any, request?: Request): string {
    if (!session?.user) {
        return '';
    }

    // If user is dev, check for switched role in header
    if (session.user.role === 'dev' && request) {
        const switchedRole = request.headers.get('x-switched-role');
        if (switchedRole && (switchedRole === 'admin' || switchedRole === 'dev' || switchedRole === 'user')) {
            return switchedRole;
        }
    }

    return session.user.role;
}

export function getSessionPermissions(session: any, request?: Request) {
    const switchedRole =
        session?.user?.role === 'dev' && request
            ? request.headers.get('x-switched-role')
            : null;

    return resolveEffectivePermissions({
        actualRole: session?.user?.role,
        switchedRole,
        allowedTabs: session?.user?.allowedTabs,
        canVerifyStockCount: session?.user?.canVerifyStockCount,
    });
}

/**
 * Checks whether the authenticated user has access to ANY of the required tab keys.
 * Returns { session, allowed: true } when authorized, or null/false details for responses.
 */
export async function requireTabAccess(requiredTabs: AccessTabKey[], request?: Request) {
    const session = await requireAuth();
    if (!session) {
        return { session: null, allowed: false };
    }

    const perms = getSessionPermissions(session, request);
    const allowed = hasAnyTabAccess(perms.allowedTabs, requiredTabs);
    return { session, allowed, permissions: perms };
}

export function canSessionVerifyStockCount(session: any, request?: Request): boolean {
    if (!session?.user) return false;
    return getSessionPermissions(session, request).canVerifyStockCount;
}

export function unauthorizedResponse() {
    return NextResponse.json(
        { error: 'Unauthorized', message: 'You must be logged in to perform this action' },
        { status: 401 }
    );
}

export function forbiddenResponse() {
    return NextResponse.json(
        { error: 'Forbidden', message: 'You do not have permission to perform this action' },
        { status: 403 }
    );
}
