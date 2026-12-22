'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import {
  ACCESS_GROUPS,
  AccessTabKey,
  getDefaultAllowedTabs,
} from '@/lib/auth/permissions';

interface UserRecord {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin' | 'dev';
  allowed_tabs?: AccessTabKey[];
  can_verify_stock_count?: boolean;
}

interface LowStockCheckItem {
  sku?: string;
  name?: string;
  currentStock?: number;
  available?: number;
  maxAvailable?: number;
  threshold?: number | null;
  low_stock_threshold?: number | null;
}

interface LowStockCheckResult {
  single: LowStockCheckItem[];
  combo: LowStockCheckItem[];
}

interface EmailSettingsRecord {
  enabled: boolean;
  recipient_email: string;
  sender_email: string;
  email_subject: string;
  email_body: string;
}

type AdminTab = 'users' | 'alerts';

const ROLE_LABEL: Record<string, string> = {
  user: 'Staff',
  admin: 'Admin',
  dev: 'Developer',
};

export function V2Admin() {
  const [tab, setTab] = useState<AdminTab>(() => {
    if (typeof window === 'undefined') return 'users';
    const raw = new URLSearchParams(window.location.search).get('tab');
    return raw === 'alerts' ? 'alerts' : 'users';
  });

  const handleTabChange = (next: AdminTab) => {
    setTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      window.history.replaceState({}, '', url.toString());
    }
  };

  // Users state
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersForbidden, setUsersForbidden] = useState(false);

  // Add user modal
  const [addOpen, setAddOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin' | 'dev'>('user');
  const [creatingUser, setCreatingUser] = useState(false);

  // Updating / deleting user
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserRecord | null>(null);

  // Page access permissions modal
  const [permTarget, setPermTarget] = useState<UserRecord | null>(null);
  const [draftTabs, setDraftTabs] = useState<AccessTabKey[]>([]);
  const [draftCanVerify, setDraftCanVerify] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);

  // Email settings state
  const [emailSettings, setEmailSettings] = useState<EmailSettingsRecord>({
    enabled: false,
    recipient_email: '',
    sender_email: '',
    email_subject: '',
    email_body: '',
  });
  const [loadingEmail, setLoadingEmail] = useState(true);
  const [emailForbidden, setEmailForbidden] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);

  // Live low-stock check state
  const [checkingLowStock, setCheckingLowStock] = useState(false);
  const [lowStockResult, setLowStockResult] = useState<LowStockCheckResult | null>(null);
  const [lowStockCheckedAt, setLowStockCheckedAt] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: 'info' | 'error'; message: string } | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    setUsersForbidden(false);
    try {
      const res = await fetchWithRole('/api/users');
      if (res.status === 403 || res.status === 401) {
        setUsersForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load users.');
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not load users.',
      });
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  const loadEmailSettings = useCallback(async () => {
    setLoadingEmail(true);
    setEmailForbidden(false);
    try {
      const res = await fetchWithRole('/api/low-stock/email-settings');
      if (res.status === 403 || res.status === 401) {
        setEmailForbidden(true);
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load email settings.');
      if (data.settings) {
        setEmailSettings({
          enabled: Boolean(data.settings.enabled),
          recipient_email: data.settings.recipient_email || '',
          sender_email: data.settings.sender_email || '',
          email_subject: data.settings.email_subject || '',
          email_body: data.settings.email_body || '',
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not load email settings.',
      });
    } finally {
      setLoadingEmail(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
    loadEmailSettings();
  }, [loadUsers, loadEmailSettings]);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setCreatingUser(true);
    try {
      const res = await fetchWithRole('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newEmail.trim(),
          name: newName.trim(),
          role: newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not add user.');
      setAddOpen(false);
      setNewEmail('');
      setNewName('');
      setNewRole('user');
      setNotice({ type: 'info', message: 'User added successfully.' });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not add user.',
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleChange = async (user: UserRecord, nextRole: 'user' | 'admin' | 'dev') => {
    setBusyUserId(user.id);
    setNotice(null);
    try {
      const res = await fetchWithRole(`/api/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: user.name, role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update role.');
      setNotice({ type: 'info', message: `${user.name} is now set to ${ROLE_LABEL[nextRole]}.` });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not update role.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setBusyUserId(deleteUserTarget.id);
    setNotice(null);
    try {
      const res = await fetchWithRole(`/api/users/${deleteUserTarget.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not remove user.');
      setDeleteUserTarget(null);
      setNotice({ type: 'info', message: 'User removed successfully.' });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not remove user.',
      });
      setDeleteUserTarget(null);
    } finally {
      setBusyUserId(null);
    }
  };

  const openPermissionsModal = (user: UserRecord) => {
    const initialTabs = Array.isArray(user.allowed_tabs)
      ? [...user.allowed_tabs]
      : getDefaultAllowedTabs(user.role);
    setPermTarget(user);
    setDraftTabs(initialTabs);
    setDraftCanVerify(
      typeof user.can_verify_stock_count === 'boolean'
        ? user.can_verify_stock_count
        : user.role === 'admin' || user.role === 'dev'
    );
    setNotice(null);
  };

  const toggleDraftTab = (key: AccessTabKey) => {
    setDraftTabs((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSavePermissions = async () => {
    if (!permTarget) return;
    setSavingPerms(true);
    setNotice(null);
    try {
      const res = await fetchWithRole(`/api/users/${permTarget.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: permTarget.name,
          role: permTarget.role,
          allowed_tabs: draftTabs,
          can_verify_stock_count: draftCanVerify,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save page access.');
      setPermTarget(null);
      setNotice({
        type: 'info',
        message: `Page access updated for ${permTarget.name}.`,
      });
      await loadUsers();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not save page access.',
      });
    } finally {
      setSavingPerms(false);
    }
  };

  const handleCheckLowStockNow = async () => {
    setCheckingLowStock(true);
    setNotice(null);
    try {
      const res = await fetchWithRole('/api/low-stock/check');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not check low stock right now.');
      }
      const single = Array.isArray(data.lowStockSkus?.single) ? data.lowStockSkus.single : [];
      const combo = Array.isArray(data.lowStockSkus?.combo) ? data.lowStockSkus.combo : [];
      setLowStockResult({ single, combo });
      setLowStockCheckedAt(
        new Date().toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })
      );
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not check low stock right now.',
      });
    } finally {
      setCheckingLowStock(false);
    }
  };

  const handleSaveEmailSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEmail(true);
    setNotice(null);
    try {
      const res = await fetchWithRole('/api/low-stock/email-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: emailSettings.enabled,
          recipientEmail: emailSettings.recipient_email,
          senderEmail: emailSettings.sender_email,
          emailSubject: emailSettings.email_subject,
          emailBody: emailSettings.email_body,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save email settings.');
      setNotice({ type: 'info', message: 'Low stock email settings saved.' });
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not save email settings.',
      });
    } finally {
      setSavingEmail(false);
    }
  };

  const bothForbidden = usersForbidden && emailForbidden;
  if (bothForbidden) {
    return (
      <div className="v2-card p-8 text-center space-y-2">
        <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
          <ShieldCheck className="w-5 h-5" />
        </span>
        <h1 className="text-lg font-extrabold text-[#111111]">Admin Access Only</h1>
        <p className="text-sm text-[#55554F] max-w-sm mx-auto">
          Only Admin or Developer accounts can manage team access and email alerts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
            System Controls
          </p>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
            Admin &amp; Settings
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Manage who can sign in and set up automatic low stock email alerts.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              loadUsers();
              loadEmailSettings();
            }}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]"
            aria-label="Refresh admin settings"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {tab === 'users' && !usersForbidden ? (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#FCC522]" />
              <span>Add User</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
        <button
          type="button"
          onClick={() => handleTabChange('users')}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl border text-sm font-bold transition ${
            tab === 'users'
              ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
              : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Users ({users.length})</span>
        </button>
        <button
          type="button"
          onClick={() => handleTabChange('alerts')}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl border text-sm font-bold transition ${
            tab === 'alerts'
              ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
              : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
          }`}
        >
          <Mail className="w-4 h-4" />
          <span>Email Alerts</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {notice ? (
        <div
          className={`rounded-2xl border p-4 flex items-start justify-between gap-3 text-sm ${
            notice.type === 'error'
              ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
              : 'border-[#FCC522] bg-[#FFF8DF] text-[#111111]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#FCC522] shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#111111] shrink-0 mt-0.5" />
            )}
            <p className="font-medium">{notice.message}</p>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {/* USERS TAB */}
      {tab === 'users' ? (
        usersForbidden ? (
          <div className="v2-card p-6 text-sm text-[#55554F]">
            You do not have permission to manage users.
          </div>
        ) : loadingUsers ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="v2-card h-20 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {users.map((u) => (
                <article key={u.id} className="v2-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[15px] font-bold text-[#111111] truncate">{u.name}</p>
                      <p className="text-xs text-[#55554F] truncate">{u.email}</p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                        u.role === 'dev'
                          ? 'bg-[#111111] text-[#FCC522]'
                          : u.role === 'admin'
                          ? 'bg-[#FCC522] text-[#111111]'
                          : 'border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111]'
                      }`}
                    >
                      {ROLE_LABEL[u.role] || u.role}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E0]">
                    <select
                      value={u.role}
                      disabled={busyUserId === u.id}
                      onChange={(e) =>
                        handleRoleChange(u, e.target.value as 'user' | 'admin' | 'dev')
                      }
                      aria-label={`Change role for ${u.name}`}
                      className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-bold text-[#111111]"
                    >
                      <option value="user">Staff</option>
                      <option value="admin">Admin</option>
                      <option value="dev">Developer</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyUserId === u.id}
                      onClick={() => openPermissionsModal(u)}
                      className="inline-flex items-center gap-1 min-h-[42px] px-3 rounded-xl border border-[#111111] bg-[#FFFFFF] text-xs font-bold text-[#111111] disabled:opacity-50"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      <span>Access</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyUserId === u.id}
                      onClick={() => setDeleteUserTarget(u)}
                      className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl bg-[#111111] text-[#FCC522] disabled:opacity-50"
                      aria-label={`Remove ${u.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </article>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block v2-card overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F7F5] border-b border-[#E5E5E0] text-[11px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                    <th className="py-3.5 px-4">Name</th>
                    <th className="py-3.5 px-4">Email</th>
                    <th className="py-3.5 px-4">Role</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E0] text-sm">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                      <td className="py-3.5 px-4 font-semibold text-[#111111]">{u.name}</td>
                      <td className="py-3.5 px-4 text-[#55554F]">{u.email}</td>
                      <td className="py-3.5 px-4">
                        <select
                          value={u.role}
                          disabled={busyUserId === u.id}
                          onChange={(e) =>
                            handleRoleChange(u, e.target.value as 'user' | 'admin' | 'dev')
                          }
                          className="min-h-[38px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-bold text-[#111111]"
                        >
                          <option value="user">Staff</option>
                          <option value="admin">Admin</option>
                          <option value="dev">Developer</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busyUserId === u.id}
                            onClick={() => openPermissionsModal(u)}
                            className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111] disabled:opacity-50"
                          >
                            <Shield className="w-3.5 h-3.5" />
                            <span>
                              {u.role === 'dev'
                                ? 'All pages'
                                : `${Array.isArray(u.allowed_tabs) ? u.allowed_tabs.length : 0} pages`}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busyUserId === u.id}
                            onClick={() => setDeleteUserTarget(u)}
                            className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg bg-[#111111] text-xs font-semibold text-[#FCC522] disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}

      {/* EMAIL ALERTS TAB */}
      {tab === 'alerts' ? (
        emailForbidden ? (
          <div className="v2-card p-6 text-sm text-[#55554F]">
            You do not have permission to edit low stock email settings.
          </div>
        ) : loadingEmail ? (
          <div className="v2-card h-64 animate-pulse" />
        ) : (
          <form onSubmit={handleSaveEmailSettings} className="v2-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E5E5E0]">
              <div>
                <h2 className="text-lg font-bold text-[#111111]">Low Stock Email Alerts</h2>
                <p className="text-xs text-[#55554F]">
                  Automatically notify your team when items drop below their alert level.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-bold text-[#111111] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={emailSettings.enabled}
                  onChange={(e) =>
                    setEmailSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="h-5 w-5 accent-[#111111]"
                />
                <span>{emailSettings.enabled ? 'On' : 'Off'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Send To Email(s)
                </span>
                <input
                  type="text"
                  value={emailSettings.recipient_email}
                  onChange={(e) =>
                    setEmailSettings((prev) => ({ ...prev, recipient_email: e.target.value }))
                  }
                  placeholder="team@himclinic.com"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  From Email
                </span>
                <input
                  type="text"
                  value={emailSettings.sender_email}
                  onChange={(e) =>
                    setEmailSettings((prev) => ({ ...prev, sender_email: e.target.value }))
                  }
                  placeholder="alerts@himclinic.com"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
                />
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Email Subject
              </span>
              <input
                type="text"
                value={emailSettings.email_subject}
                onChange={(e) =>
                  setEmailSettings((prev) => ({ ...prev, email_subject: e.target.value }))
                }
                placeholder="Low Stock Alert — HIM Clinic"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Email Message
              </span>
              <textarea
                rows={4}
                value={emailSettings.email_body}
                onChange={(e) =>
                  setEmailSettings((prev) => ({ ...prev, email_body: e.target.value }))
                }
                placeholder="Short message sent above the low stock list..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
              />
            </label>

            <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleCheckLowStockNow}
                disabled={checkingLowStock}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] text-sm font-bold hover:bg-[#F7F7F5] disabled:opacity-60"
              >
                {checkingLowStock ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{checkingLowStock ? 'Checking...' : 'Check Low Stock Now'}</span>
              </button>
              <button
                type="submit"
                disabled={savingEmail}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
              >
                {savingEmail ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{savingEmail ? 'Saving...' : 'Save Settings'}</span>
              </button>
            </div>

            {lowStockResult ? (
              <div className="mt-2 rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold text-[#111111]">
                    Low Stock Check Results
                  </p>
                  {lowStockCheckedAt ? (
                    <span className="text-xs text-[#55554F] v2-num">
                      Checked at {lowStockCheckedAt}
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-[#111111] bg-[#111111] p-3 text-[#FFFFFF]">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#FFFFFF]/75">
                      Single Items Low
                    </p>
                    <p className="v2-num mt-0.5 text-xl font-extrabold">
                      {lowStockResult.single.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#FCC522] bg-[#FCC522] p-3 text-[#111111]">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#111111]/80">
                      Combo Packs Low
                    </p>
                    <p className="v2-num mt-0.5 text-xl font-extrabold">
                      {lowStockResult.combo.length}
                    </p>
                  </div>
                </div>

                {lowStockResult.single.length === 0 && lowStockResult.combo.length === 0 ? (
                  <p className="text-sm font-medium text-[#111111]">
                    All monitored items are above their alert levels right now.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E5E5E0] rounded-xl border border-[#E5E5E0] bg-[#FFFFFF]">
                    {[
                      ...lowStockResult.single.map((item) => ({ item, kind: 'Single' as const })),
                      ...lowStockResult.combo.map((item) => ({ item, kind: 'Combo' as const })),
                    ].map(({ item, kind }, idx) => {
                      const qty =
                        item.currentStock ?? item.available ?? item.maxAvailable ?? null;
                      const limit = item.threshold ?? item.low_stock_threshold ?? null;
                      return (
                        <li
                          key={`${kind}-${item.sku || idx}`}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#111111] truncate">
                              {item.name || item.sku || 'Item'}
                            </p>
                            <p className="text-xs font-mono uppercase text-[#55554F]">
                              {item.sku || '—'} · {kind}
                            </p>
                          </div>
                          <div className="text-right shrink-0 v2-num">
                            <p className="font-extrabold text-[#111111]">
                              {qty !== null ? qty : 'Low'}
                            </p>
                            {limit !== null ? (
                              <p className="text-[11px] text-[#55554F]">Alert ≤ {limit}</p>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </form>
        )
      ) : null}

      {/* Add User Modal */}
      {addOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111111]/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add user"
        >
          <form
            onSubmit={handleAddUser}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#111111] bg-[#FFFFFF] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E0]">
              <h2 className="text-lg font-extrabold text-[#111111]">Add Team Member</h2>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl hover:bg-[#F7F7F5]"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Full Name
              </span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Staff name"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Google Email
              </span>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="name@himclinic.com"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Role
              </span>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as 'user' | 'admin' | 'dev')}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                <option value="user">Staff (daily operations)</option>
                <option value="admin">Admin (full management)</option>
                <option value="dev">Developer (system owner)</option>
              </select>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingUser}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
              >
                {creatingUser ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>{creatingUser ? 'Adding...' : 'Add User'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Page Access Permissions Modal */}
      {permTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111111]/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Page access permissions"
        >
          <div className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-[#111111] bg-[#FFFFFF] p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E5E5E0]">
              <div>
                <h2 className="text-lg font-extrabold text-[#111111]">
                  Page Access Permissions
                </h2>
                <p className="text-xs text-[#55554F]">
                  {permTarget.name} · {permTarget.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl hover:bg-[#F7F7F5]"
                aria-label="Close permissions modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {permTarget.role === 'dev' ? (
              <div className="rounded-xl border border-[#FCC522] bg-[#FFF8DF] p-3.5 text-sm font-medium text-[#111111]">
                Developer accounts always keep full access to every page so they can never be locked out.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#55554F] v2-num">
                    {draftTabs.length} page{draftTabs.length === 1 ? '' : 's'} enabled
                  </p>
                  <button
                    type="button"
                    onClick={() => setDraftTabs(getDefaultAllowedTabs(permTarget.role))}
                    className="text-xs font-bold text-[#111111] underline underline-offset-2"
                  >
                    Reset to {ROLE_LABEL[permTarget.role] || permTarget.role} default
                  </button>
                </div>

                <div className="space-y-3">
                  {ACCESS_GROUPS.map((group) => (
                    <div
                      key={group.mainTab}
                      className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5 space-y-2"
                    >
                      <p className="text-xs font-extrabold uppercase tracking-wide text-[#111111]">
                        {group.label}
                      </p>
                      <div className="space-y-2">
                        {group.tabs.map((t) => {
                          const checked = draftTabs.includes(t.key);
                          return (
                            <label
                              key={t.key}
                              className="flex items-start gap-2.5 cursor-pointer rounded-lg bg-[#FFFFFF] border border-[#E5E5E0] px-3 py-2"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDraftTab(t.key)}
                                className="mt-0.5 h-4 w-4 accent-[#111111]"
                              />
                              <span className="min-w-0">
                                <span className="block text-sm font-semibold text-[#111111]">
                                  {t.label}
                                </span>
                                <span className="block text-xs text-[#55554F]">
                                  {t.description}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <label className="flex items-start gap-2.5 cursor-pointer rounded-xl border border-[#FCC522] bg-[#FFF8DF] px-3.5 py-3">
                    <input
                      type="checkbox"
                      checked={draftCanVerify}
                      onChange={(e) => setDraftCanVerify(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#111111]"
                    />
                    <span>
                      <span className="block text-sm font-bold text-[#111111]">
                        Can approve Stock Counts
                      </span>
                      <span className="block text-xs text-[#55554F]">
                        Allows this person to sign as Verified &amp; Approved and lock a count record.
                      </span>
                    </span>
                  </label>
                </div>
              </>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                Close
              </button>
              {permTarget.role !== 'dev' ? (
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={handleSavePermissions}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
                >
                  {savingPerms ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  <span>{savingPerms ? 'Saving...' : 'Save Access'}</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete User Confirm */}
      {deleteUserTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm remove user"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#111111] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-lg font-extrabold text-[#111111]">Remove this user?</h2>
            <p className="text-sm text-[#55554F]">
              <strong className="text-[#111111]">{deleteUserTarget.name}</strong> (
              {deleteUserTarget.email}) will no longer be able to sign in.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteUserTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                Go Back
              </button>
              <button
                type="button"
                onClick={handleDeleteUser}
                disabled={busyUserId === deleteUserTarget.id}
                className="min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
              >
                Yes, Remove
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default V2Admin;
