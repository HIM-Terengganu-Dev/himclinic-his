'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { Shield, Users, Box, Bell, AlertTriangle } from 'lucide-react';
import UserManagement from './UserManagement';
import SkuManagement from './SkuManagement';
import LowStockAlerts from './LowStockAlerts';
import UnresolvedOrders from './UnresolvedOrders';
import { AccessTabKey, getDefaultAllowedTabs } from '@/lib/auth/permissions';
import { readUrlParam, updateUrlParams } from '@/lib/utils/urlState';

type AdminSection = 'users' | 'skus' | 'low-stock' | 'unresolved-orders';

const VALID_SECTIONS: AdminSection[] = ['users', 'skus', 'low-stock', 'unresolved-orders'];

function isValidSection(val: string | null): val is AdminSection {
  return val !== null && (VALID_SECTIONS as string[]).includes(val);
}

interface AdminAccessProps {
  allowedTabs?: AccessTabKey[];
}

export default function AdminAccess({ allowedTabs }: AdminAccessProps) {
  const { data: session } = useSession();
  const effectiveTabs = useMemo<AccessTabKey[]>(() => {
    if (Array.isArray(allowedTabs)) return allowedTabs;
    if (Array.isArray(session?.user?.allowedTabs)) return session.user.allowedTabs;
    return getDefaultAllowedTabs(session?.user?.role);
  }, [allowedTabs, session]);

  const canUsers = effectiveTabs.includes('admin:users');
  const canSkus = effectiveTabs.includes('admin:skus');
  const canLowStock = effectiveTabs.includes('admin:low-stock');
  const canUnresolved = effectiveTabs.includes('admin:unresolved-orders');
  const hasAccess = canUsers || canSkus || canLowStock || canUnresolved;

  const firstAllowedSection = useMemo<AdminSection | null>(() => {
    if (canUsers) return 'users';
    if (canSkus) return 'skus';
    if (canLowStock) return 'low-stock';
    if (canUnresolved) return 'unresolved-orders';
    return null;
  }, [canUsers, canSkus, canLowStock, canUnresolved]);

  const [activeSection, setActiveSectionState] = useState<AdminSection>(() => {
    const fromUrl = readUrlParam('section');
    if (isValidSection(fromUrl)) return fromUrl;
    return firstAllowedSection || 'users';
  });

  const setActiveSection = (section: AdminSection) => {
    setActiveSectionState(section);
    updateUrlParams(
      {
        section,
        skuTab: section === 'skus' ? undefined : null,
      },
      'replace'
    );
  };

  useEffect(() => {
    const isAllowed =
      (activeSection === 'users' && canUsers) ||
      (activeSection === 'skus' && canSkus) ||
      (activeSection === 'low-stock' && canLowStock) ||
      (activeSection === 'unresolved-orders' && canUnresolved);
    if (!isAllowed && firstAllowedSection) {
      setActiveSectionState(firstAllowedSection);
      updateUrlParams(
        {
          section: firstAllowedSection,
          skuTab: firstAllowedSection === 'skus' ? undefined : null,
        },
        'replace'
      );
    } else if (isAllowed) {
      updateUrlParams({ section: activeSection }, 'replace');
    }
  }, [activeSection, canUsers, canSkus, canLowStock, canUnresolved, firstAllowedSection]);

  if (!hasAccess) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 text-center">
        <Shield className="w-16 h-16 text-gray-400 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-gray-700 mb-2">Access Denied</h2>
        <p className="text-gray-500">You do not have permission to access any Admin Access sections.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 sm:p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-gradient-to-tr from-purple-600 to-indigo-500 rounded-lg flex items-center justify-center shrink-0">
            <Shield className="text-white w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Admin Access</h2>
            <p className="text-xs sm:text-sm text-gray-500">Administrative tools and settings</p>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex overflow-x-auto bg-gray-100 rounded-lg p-1 mb-6 gap-1">
          {canUsers && (
            <button
              onClick={() => setActiveSection('users')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all whitespace-nowrap ${
                activeSection === 'users'
                  ? 'bg-white shadow-sm text-purple-600'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Users size={16} />
              User Management
            </button>
          )}
          {canSkus && (
            <button
              onClick={() => setActiveSection('skus')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all whitespace-nowrap ${
                activeSection === 'skus'
                  ? 'bg-white shadow-sm text-purple-600'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Box size={16} />
              SKU Management
            </button>
          )}
          {canLowStock && (
            <button
              onClick={() => setActiveSection('low-stock')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all whitespace-nowrap ${
                activeSection === 'low-stock'
                  ? 'bg-white shadow-sm text-purple-600'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Bell size={16} />
              Low Stock Alerts
            </button>
          )}
          {canUnresolved && (
            <button
              onClick={() => setActiveSection('unresolved-orders')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-all whitespace-nowrap ${
                activeSection === 'unresolved-orders'
                  ? 'bg-white shadow-sm text-amber-600'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <AlertTriangle size={16} />
              Unresolved Orders
            </button>
          )}
        </div>

        {/* Section Content */}
        {activeSection === 'users' && canUsers && <UserManagement />}
        {activeSection === 'skus' && canSkus && <SkuManagement />}
        {activeSection === 'low-stock' && canLowStock && <LowStockAlerts />}
        {activeSection === 'unresolved-orders' && canUnresolved && <UnresolvedOrders />}
      </div>
    </div>
  );
}
