'use client';

import { useState, useEffect } from 'react';
import {
    Users,
    Plus,
    Trash2,
    Edit2,
    Save,
    X,
    Mail,
    User,
    Shield,
    Clock,
    Calendar,
    CheckSquare,
    Square,
    ShieldCheck,
    RotateCcw,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import { formatDateTimeGMT8 } from '@/lib/utils/date';
import {
    ACCESS_GROUPS,
    ALL_TAB_KEYS,
    AccessGroupDefinition,
    AccessTabKey,
    getDefaultAllowedTabs,
    getDefaultCanVerifyStockCount,
    sanitizeAllowedTabs,
} from '@/lib/auth/permissions';

interface UserRecord {
    id: number;
    email: string;
    name: string;
    role: 'user' | 'admin' | 'dev';
    allowed_tabs: AccessTabKey[];
    can_verify_stock_count: boolean;
    last_login: string | null;
    created_at: string;
}

interface PermissionMatrixProps {
    role: 'user' | 'admin' | 'dev';
    allowedTabs: AccessTabKey[];
    canVerifyStockCount: boolean;
    onChangeTabs: (tabs: AccessTabKey[]) => void;
    onChangeCanVerify: (val: boolean) => void;
}

function PermissionMatrix({
    role,
    allowedTabs,
    canVerifyStockCount,
    onChangeTabs,
    onChangeCanVerify,
}: PermissionMatrixProps) {
    const isDevRole = role === 'dev';
    const effectiveTabs = isDevRole ? ALL_TAB_KEYS : allowedTabs;
    const effectiveCanVerify = isDevRole ? true : canVerifyStockCount;

    const toggleTab = (key: AccessTabKey) => {
        if (isDevRole) return;
        const exists = effectiveTabs.includes(key);
        const next = exists
            ? effectiveTabs.filter((k) => k !== key)
            : sanitizeAllowedTabs([...effectiveTabs, key]);
        onChangeTabs(next);
    };

    const toggleGroup = (group: AccessGroupDefinition) => {
        if (isDevRole) return;
        const groupKeys = group.tabs.map((t) => t.key);
        const allSelected = groupKeys.every((k) => effectiveTabs.includes(k));
        if (allSelected) {
            onChangeTabs(effectiveTabs.filter((k) => !groupKeys.includes(k)));
        } else {
            onChangeTabs(sanitizeAllowedTabs([...effectiveTabs, ...groupKeys]));
        }
    };

    return (
        <div className="mt-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                    <h4 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                        <Shield className="w-4 h-4 text-purple-600" />
                        Page &amp; Tab Access ({effectiveTabs.length}/{ALL_TAB_KEYS.length})
                    </h4>
                    <p className="text-xs text-gray-500 mt-0.5">
                        {isDevRole
                            ? 'Developer accounts always keep full access to prevent accidental lockout.'
                            : 'Choose exactly which tabs and sub-tabs this user can view and open.'}
                    </p>
                </div>
                {!isDevRole && (
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => onChangeTabs([...ALL_TAB_KEYS])}
                            className="px-2.5 py-1 text-xs font-medium bg-white border border-gray-300 text-gray-700 rounded-md hover:bg-gray-100 transition-colors"
                        >
                            Select All
                        </button>
                        <button
                            type="button"
                            onClick={() => onChangeTabs([])}
                            className="px-2.5 py-1 text-xs font-medium bg-white border border-gray-300 text-gray-700 rounded-md hover:bg-gray-100 transition-colors"
                        >
                            Clear All
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                onChangeTabs(getDefaultAllowedTabs(role));
                                onChangeCanVerify(getDefaultCanVerifyStockCount(role));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-purple-50 border border-purple-200 text-purple-700 rounded-md hover:bg-purple-100 transition-colors"
                        >
                            <RotateCcw className="w-3 h-3" />
                            Reset Default
                        </button>
                    </div>
                )}
            </div>

            {/* Tab Groups Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {ACCESS_GROUPS.map((group) => {
                    const groupKeys = group.tabs.map((t) => t.key);
                    const selectedCount = groupKeys.filter((k) => effectiveTabs.includes(k)).length;
                    const allSelected = selectedCount === groupKeys.length;
                    const partialSelected = selectedCount > 0 && !allSelected;
                    const hasMultiple = group.tabs.length > 1;

                    return (
                        <div
                            key={group.mainTab}
                            className={`rounded-lg border p-3 transition-colors ${
                                selectedCount > 0
                                    ? 'bg-white border-purple-200 shadow-sm'
                                    : 'bg-gray-50/70 border-gray-200'
                            } ${isDevRole ? 'opacity-80' : ''}`}
                        >
                            <label
                                className={`flex items-start gap-2.5 ${
                                    isDevRole ? 'cursor-not-allowed' : 'cursor-pointer'
                                }`}
                            >
                                <input
                                    type="checkbox"
                                    checked={allSelected}
                                    disabled={isDevRole}
                                    onChange={() => toggleGroup(group)}
                                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
                                />
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-sm font-semibold text-gray-900">
                                            {group.label}
                                        </span>
                                        {hasMultiple && (
                                            <span
                                                className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                                                    allSelected
                                                        ? 'bg-purple-100 text-purple-700'
                                                        : partialSelected
                                                        ? 'bg-amber-100 text-amber-700'
                                                        : 'bg-gray-100 text-gray-500'
                                                }`}
                                            >
                                                {selectedCount}/{groupKeys.length}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-gray-500 mt-0.5">
                                        {group.description}
                                    </p>
                                </div>
                            </label>

                            {hasMultiple && (
                                <div className="mt-2.5 ml-6 pl-3 border-l border-gray-200 space-y-2">
                                    {group.tabs.map((tab) => {
                                        const checked = effectiveTabs.includes(tab.key);
                                        return (
                                            <label
                                                key={tab.key}
                                                className={`flex items-start gap-2 ${
                                                    isDevRole ? 'cursor-not-allowed' : 'cursor-pointer'
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    disabled={isDevRole}
                                                    onChange={() => toggleTab(tab.key)}
                                                    className="mt-0.5 h-3.5 w-3.5 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
                                                />
                                                <div className="min-w-0">
                                                    <div className="text-xs font-medium text-gray-800">
                                                        {tab.label}
                                                    </div>
                                                    <div className="text-[11px] text-gray-500 leading-tight">
                                                        {tab.description}
                                                    </div>
                                                </div>
                                            </label>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Special Action Permissions */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800 mb-2 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    Special Action Permission
                </div>
                <label
                    className={`flex items-start gap-2.5 ${
                        isDevRole ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'
                    }`}
                >
                    <input
                        type="checkbox"
                        checked={effectiveCanVerify}
                        disabled={isDevRole}
                        onChange={(e) => onChangeCanVerify(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div>
                        <div className="text-sm font-semibold text-gray-900">
                            Can Verify &amp; Approve Stock Count
                        </div>
                        <p className="text-xs text-gray-600 mt-0.5">
                            Allows this user to sign off under <strong>Verified &amp; Approved By</strong> and approve Stock Count records (HIM-FRM-OP-003).
                        </p>
                    </div>
                </label>
            </div>
        </div>
    );
}

export default function UserManagement() {
    const [users, setUsers] = useState<UserRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    // Form state
    const [showAddForm, setShowAddForm] = useState(false);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [formData, setFormData] = useState<{
        email: string;
        name: string;
        role: 'user' | 'admin' | 'dev';
        allowedTabs: AccessTabKey[];
        canVerifyStockCount: boolean;
    }>({
        email: '',
        name: '',
        role: 'user',
        allowedTabs: getDefaultAllowedTabs('user'),
        canVerifyStockCount: getDefaultCanVerifyStockCount('user'),
    });
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        fetchUsers();
    }, []);

    const fetchUsers = async () => {
        try {
            setLoading(true);
            setError(null);
            const res = await fetchWithRole('/api/users');
            if (!res.ok) {
                throw new Error('Failed to fetch users');
            }
            const data = await res.json();
            if (data.success) {
                setUsers(data.users);
            }
        } catch (err: any) {
            console.error('Error fetching users:', err);
            setError(err.message || 'Failed to load users');
        } finally {
            setLoading(false);
        }
    };

    const resetForm = () => {
        setFormData({
            email: '',
            name: '',
            role: 'user',
            allowedTabs: getDefaultAllowedTabs('user'),
            canVerifyStockCount: getDefaultCanVerifyStockCount('user'),
        });
    };

    const handleRoleChangeInAdd = (newRole: 'user' | 'admin' | 'dev') => {
        setFormData((prev) => ({
            ...prev,
            role: newRole,
            allowedTabs: getDefaultAllowedTabs(newRole),
            canVerifyStockCount: getDefaultCanVerifyStockCount(newRole),
        }));
    };

    const handleAddUser = async () => {
        if (!formData.email || !formData.name) {
            setError('Email and name are required');
            return;
        }

        setSubmitting(true);
        setError(null);
        try {
            const res = await fetchWithRole('/api/users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: formData.email,
                    name: formData.name,
                    role: formData.role,
                    allowed_tabs: formData.allowedTabs,
                    can_verify_stock_count: formData.canVerifyStockCount,
                }),
            });

            const data = await res.json();
            if (data.success) {
                setSuccess('User created successfully');
                resetForm();
                setShowAddForm(false);
                fetchUsers();
                setTimeout(() => setSuccess(null), 3000);
            } else {
                setError(data.error || 'Failed to create user');
            }
        } catch (err: any) {
            console.error('Error creating user:', err);
            setError(err.message || 'Failed to create user');
        } finally {
            setSubmitting(false);
        }
    };

    const handleEditUser = async (id: number) => {
        setSubmitting(true);
        setError(null);
        try {
            const res = await fetchWithRole(`/api/users/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: formData.name,
                    role: formData.role,
                    allowed_tabs: formData.allowedTabs,
                    can_verify_stock_count: formData.canVerifyStockCount,
                }),
            });

            const data = await res.json();
            if (data.success) {
                setSuccess('User access updated successfully');
                setEditingId(null);
                resetForm();
                fetchUsers();
                setTimeout(() => setSuccess(null), 3000);
            } else {
                setError(data.error || 'Failed to update user');
            }
        } catch (err: any) {
            console.error('Error updating user:', err);
            setError(err.message || 'Failed to update user');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDeleteUser = async (id: number) => {
        if (!confirm('Are you sure you want to delete this user? This action cannot be undone.')) {
            return;
        }

        setError(null);
        try {
            const res = await fetchWithRole(`/api/users/${id}`, {
                method: 'DELETE',
            });

            const data = await res.json();
            if (data.success) {
                setSuccess('User deleted successfully');
                fetchUsers();
                setTimeout(() => setSuccess(null), 3000);
            } else {
                setError(data.error || 'Failed to delete user');
            }
        } catch (err: any) {
            console.error('Error deleting user:', err);
            setError(err.message || 'Failed to delete user');
        }
    };

    const startEdit = (user: UserRecord) => {
        setEditingId(user.id);
        setFormData({
            email: user.email,
            name: user.name,
            role: user.role,
            allowedTabs: Array.isArray(user.allowed_tabs)
                ? sanitizeAllowedTabs(user.allowed_tabs)
                : getDefaultAllowedTabs(user.role),
            canVerifyStockCount:
                typeof user.can_verify_stock_count === 'boolean'
                    ? user.can_verify_stock_count
                    : getDefaultCanVerifyStockCount(user.role),
        });
        setShowAddForm(false);
        setError(null);
    };

    const cancelEdit = () => {
        setEditingId(null);
        resetForm();
        setShowAddForm(false);
    };

    const getRoleBadgeColor = (role: string) => {
        switch (role) {
            case 'admin':
                return 'bg-purple-100 text-purple-700 border-purple-200';
            case 'dev':
                return 'bg-blue-100 text-blue-700 border-blue-200';
            default:
                return 'bg-gray-100 text-gray-700 border-gray-200';
        }
    };

    const formatDate = (dateString: string | null) => {
        if (!dateString) return 'Never';
        try {
            return formatDateTimeGMT8(dateString);
        } catch {
            return 'Invalid date';
        }
    };

    const editingUser = editingId !== null ? users.find((u) => u.id === editingId) : null;

    if (loading) {
        return (
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-600 mx-auto"></div>
                <p className="text-gray-500 mt-4">Loading users...</p>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center shrink-0">
                            <Users className="w-5 h-5 text-purple-600" />
                        </div>
                        <div>
                            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">User Management</h2>
                            <p className="text-xs sm:text-sm text-gray-500">
                                Manage system users, roles, and per-user page/tab access
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={() => {
                            const nextOpen = !showAddForm;
                            setShowAddForm(nextOpen);
                            setEditingId(null);
                            resetForm();
                        }}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors text-sm font-medium"
                    >
                        <Plus className="w-4 h-4" />
                        Add User
                    </button>
                </div>

                {/* Success/Error Messages */}
                {success && (
                    <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-green-700 text-sm">
                        {success}
                    </div>
                )}
                {error && (
                    <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                        {error}
                    </div>
                )}

                {/* Add User Form */}
                {showAddForm && (
                    <div className="mb-4 p-4 bg-gray-50 border border-gray-200 rounded-lg">
                        <h3 className="font-semibold text-gray-900 mb-4">Add New User</h3>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                                    Email <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="email"
                                    value={formData.email}
                                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent text-sm"
                                    placeholder="user@example.com"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                                    Name <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formData.name}
                                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent text-sm"
                                    placeholder="Full Name"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                                    Base Role
                                </label>
                                <select
                                    value={formData.role}
                                    onChange={(e) =>
                                        handleRoleChangeInAdd(e.target.value as 'user' | 'admin' | 'dev')
                                    }
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent text-sm bg-white"
                                >
                                    <option value="user">User / Staff</option>
                                    <option value="admin">Administrator</option>
                                    <option value="dev">Developer</option>
                                </select>
                            </div>
                        </div>

                        <PermissionMatrix
                            role={formData.role}
                            allowedTabs={formData.allowedTabs}
                            canVerifyStockCount={formData.canVerifyStockCount}
                            onChangeTabs={(tabs) => setFormData((prev) => ({ ...prev, allowedTabs: tabs }))}
                            onChangeCanVerify={(val) =>
                                setFormData((prev) => ({ ...prev, canVerifyStockCount: val }))
                            }
                        />

                        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-gray-200">
                            <button
                                onClick={handleAddUser}
                                disabled={submitting || !formData.email || !formData.name}
                                className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors text-sm font-medium"
                            >
                                {submitting ? 'Creating...' : 'Create User'}
                            </button>
                            <button
                                onClick={cancelEdit}
                                className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-colors text-sm font-medium"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}

                {/* Edit User & Access Panel */}
                {editingUser && (
                    <div className="mb-4 p-4 bg-purple-50/40 border-2 border-purple-200 rounded-lg">
                        <div className="flex items-center justify-between gap-2 mb-4">
                            <div>
                                <h3 className="font-semibold text-gray-900">
                                    Edit User &amp; Access — {editingUser.name}
                                </h3>
                                <p className="text-xs text-gray-500">{editingUser.email}</p>
                            </div>
                            <button
                                onClick={cancelEdit}
                                className="p-1.5 text-gray-500 hover:text-gray-800 hover:bg-white rounded-lg"
                                title="Close"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                                    Name
                                </label>
                                <input
                                    type="text"
                                    value={formData.name}
                                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent text-sm bg-white"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                                    Base Role
                                </label>
                                <select
                                    value={formData.role}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            role: e.target.value as 'user' | 'admin' | 'dev',
                                        }))
                                    }
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent text-sm bg-white"
                                >
                                    <option value="user">User / Staff</option>
                                    <option value="admin">Administrator</option>
                                    <option value="dev">Developer</option>
                                </select>
                            </div>
                        </div>

                        <PermissionMatrix
                            role={formData.role}
                            allowedTabs={formData.allowedTabs}
                            canVerifyStockCount={formData.canVerifyStockCount}
                            onChangeTabs={(tabs) => setFormData((prev) => ({ ...prev, allowedTabs: tabs }))}
                            onChangeCanVerify={(val) =>
                                setFormData((prev) => ({ ...prev, canVerifyStockCount: val }))
                            }
                        />

                        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-purple-200">
                            <button
                                onClick={() => handleEditUser(editingUser.id)}
                                disabled={submitting || !formData.name.trim()}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors text-sm font-medium"
                            >
                                <Save className="w-4 h-4" />
                                {submitting ? 'Saving...' : 'Save Changes'}
                            </button>
                            <button
                                onClick={cancelEdit}
                                className="px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-100 transition-colors text-sm font-medium"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Users List */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="p-4 sm:p-6 border-b border-gray-200">
                    <h3 className="text-lg font-semibold text-gray-900">
                        Current Users ({users.length})
                    </h3>
                </div>
                {/* Mobile Cards View */}
                <div className="md:hidden divide-y divide-gray-200">
                    {users.length === 0 ? (
                        <div className="px-4 py-8 text-center text-gray-500 text-sm">
                            No users found
                        </div>
                    ) : (
                        users.map((user) => {
                            const tabCount =
                                user.role === 'dev'
                                    ? ALL_TAB_KEYS.length
                                    : Array.isArray(user.allowed_tabs)
                                    ? user.allowed_tabs.length
                                    : getDefaultAllowedTabs(user.role).length;
                            const canVerify =
                                user.role === 'dev' ? true : Boolean(user.can_verify_stock_count);
                            const isEditingRow = editingId === user.id;

                            return (
                                <div
                                    key={user.id}
                                    className={`p-4 space-y-2.5 ${isEditingRow ? 'bg-purple-50/40' : 'bg-white'}`}
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="font-semibold text-sm text-gray-900 truncate">
                                                {user.name}
                                            </div>
                                            <div className="text-xs text-gray-500 truncate mt-0.5">
                                                {user.email}
                                            </div>
                                        </div>
                                        <span
                                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border shrink-0 ${getRoleBadgeColor(
                                                user.role
                                            )}`}
                                        >
                                            {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                            className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                                                tabCount === 0
                                                    ? 'bg-red-100 text-red-700'
                                                    : tabCount === ALL_TAB_KEYS.length
                                                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                                    : 'bg-gray-100 text-gray-700'
                                            }`}
                                        >
                                            {user.role === 'dev'
                                                ? 'Full Access'
                                                : `${tabCount}/${ALL_TAB_KEYS.length} tabs`}
                                        </span>
                                        {canVerify && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                <ShieldCheck className="w-3 h-3" />
                                                Verify
                                            </span>
                                        )}
                                        <span className="text-[11px] text-gray-400 ml-auto">
                                            {formatDate(user.last_login)}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2 pt-1">
                                        <button
                                            onClick={() => startEdit(user)}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
                                        >
                                            <Edit2 className="w-3.5 h-3.5" />
                                            Edit / Access
                                        </button>
                                        <button
                                            onClick={() => handleDeleteUser(user.id)}
                                            className="inline-flex items-center justify-center p-2 text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors"
                                            title="Delete"
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                    <table className="w-full">
                        <thead className="bg-gray-50">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Email</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Role</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Access</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Last Login</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Created</th>
                                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                            {users.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="px-6 py-8 text-center text-gray-500">
                                        No users found
                                    </td>
                                </tr>
                            ) : (
                                users.map((user) => {
                                    const tabCount =
                                        user.role === 'dev'
                                            ? ALL_TAB_KEYS.length
                                            : Array.isArray(user.allowed_tabs)
                                            ? user.allowed_tabs.length
                                            : getDefaultAllowedTabs(user.role).length;
                                    const canVerify =
                                        user.role === 'dev' ? true : Boolean(user.can_verify_stock_count);
                                    const isEditingRow = editingId === user.id;

                                    return (
                                        <tr
                                            key={user.id}
                                            className={isEditingRow ? 'bg-purple-50/40' : 'hover:bg-gray-50'}
                                        >
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <div className="flex items-center gap-2">
                                                    <User className="w-4 h-4 text-gray-400" />
                                                    <span className="text-sm font-medium text-gray-900">
                                                        {user.name}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <div className="flex items-center gap-2 text-sm text-gray-500">
                                                    <Mail className="w-4 h-4 text-gray-400" />
                                                    {user.email}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <span
                                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${getRoleBadgeColor(
                                                        user.role
                                                    )}`}
                                                >
                                                    <Shield className="w-3 h-3 mr-1" />
                                                    {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span
                                                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                                                            tabCount === 0
                                                                ? 'bg-red-100 text-red-700'
                                                                : tabCount === ALL_TAB_KEYS.length
                                                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                                                : 'bg-gray-100 text-gray-700'
                                                        }`}
                                                    >
                                                        {user.role === 'dev'
                                                            ? 'Full Access'
                                                            : `${tabCount}/${ALL_TAB_KEYS.length} tabs`}
                                                    </span>
                                                    {canVerify && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            <ShieldCheck className="w-3 h-3" />
                                                            Verify
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                                <div className="flex items-center gap-1">
                                                    <Clock className="w-3 h-3 text-gray-400" />
                                                    {formatDate(user.last_login)}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                                <div className="flex items-center gap-1">
                                                    <Calendar className="w-3 h-3 text-gray-400" />
                                                    {formatDate(user.created_at)}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                                                <div className="flex justify-end gap-2">
                                                    <button
                                                        onClick={() => startEdit(user)}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors"
                                                        title="Edit user & access"
                                                    >
                                                        <Edit2 className="w-3.5 h-3.5" />
                                                        Edit / Access
                                                    </button>
                                                    <button
                                                        onClick={() => handleDeleteUser(user.id)}
                                                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                                                        title="Delete"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
