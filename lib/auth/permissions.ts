export type AccessTabKey =
  | 'dashboard'
  | 'forecasting'
  | 'procurement'
  | 'return-refund'
  | 'stock-count:form'
  | 'stock-count:history'
  | 'activity:manual'
  | 'activity:orders'
  | 'admin:users'
  | 'admin:skus'
  | 'admin:low-stock'
  | 'admin:unresolved-orders'
  | 'test';

export type MainTabKey =
  | 'dashboard'
  | 'forecasting'
  | 'procurement'
  | 'return-refund'
  | 'stock-count'
  | 'activity'
  | 'admin'
  | 'test';

export interface AccessTabDefinition {
  key: AccessTabKey;
  label: string;
  description: string;
}

export interface AccessGroupDefinition {
  mainTab: MainTabKey;
  label: string;
  description: string;
  tabs: AccessTabDefinition[];
}

export const ACCESS_GROUPS: AccessGroupDefinition[] = [
  {
    mainTab: 'dashboard',
    label: 'Dashboard',
    description: 'Overview of live inventory & combo availability',
    tabs: [
      {
        key: 'dashboard',
        label: 'Dashboard',
        description: 'View stock summary, batches, expiry dates & webhook status',
      },
    ],
  },
  {
    mainTab: 'forecasting',
    label: 'Stock Forecast & Ordering',
    description: 'Demand projection & reorder planning',
    tabs: [
      {
        key: 'forecasting',
        label: 'Stock Forecast & Ordering',
        description: 'View sales velocity, lead time calculations & reorder suggestions',
      },
    ],
  },
  {
    mainTab: 'procurement',
    label: 'Procurement Stock Update',
    description: 'Manual stock in / out adjustments',
    tabs: [
      {
        key: 'procurement',
        label: 'Procurement Stock Update',
        description: 'Add, subtract or set SKU stock levels & batches',
      },
    ],
  },
  {
    mainTab: 'return-refund',
    label: 'Refund / Return',
    description: 'Process returned, damaged or lost items',
    tabs: [
      {
        key: 'return-refund',
        label: 'Refund / Return',
        description: 'Record returned, damaged, or lost stock adjustments',
      },
    ],
  },
  {
    mainTab: 'stock-count',
    label: 'Stock Count',
    description: 'Physical stock audit (HIM-FRM-OP-003)',
    tabs: [
      {
        key: 'stock-count:form',
        label: 'Audit Form',
        description: 'Fill, save draft, submit & export stock count form',
      },
      {
        key: 'stock-count:history',
        label: 'History & Records',
        description: 'View saved stock count records, PDFs & summaries',
      },
    ],
  },
  {
    mainTab: 'activity',
    label: 'Activity Log',
    description: 'Audit trail & WooCommerce order webhook logs',
    tabs: [
      {
        key: 'activity:manual',
        label: 'Manual Activity Logs',
        description: 'View staff actions, stock updates & audit trail',
      },
      {
        key: 'activity:orders',
        label: 'WooCommerce Order Logs',
        description: 'View webhook deliveries, order deductions & failed events',
      },
    ],
  },
  {
    mainTab: 'admin',
    label: 'Admin Access',
    description: 'System administration & configuration',
    tabs: [
      {
        key: 'admin:users',
        label: 'User Management',
        description: 'Create, edit, delete users & manage per-user access',
      },
      {
        key: 'admin:skus',
        label: 'SKU Management',
        description: 'Manage Single & Combo SKUs, thresholds & WooCommerce links',
      },
      {
        key: 'admin:low-stock',
        label: 'Low Stock Alerts',
        description: 'Configure low-stock email alerts & run stock checks',
      },
      {
        key: 'admin:unresolved-orders',
        label: 'Unresolved Orders',
        description: 'Inspect, sync & resolve stuck WooCommerce orders',
      },
    ],
  },
  {
    mainTab: 'test',
    label: 'Test Environment',
    description: 'Sandbox tools for dummy SKU webhook testing',
    tabs: [
      {
        key: 'test',
        label: 'Test Environment',
        description: 'Simulate WooCommerce webhooks using dummy SKUs',
      },
    ],
  },
];

export const ALL_TAB_KEYS: AccessTabKey[] = ACCESS_GROUPS.flatMap((g) =>
  g.tabs.map((t) => t.key)
);

const VALID_TAB_KEY_SET = new Set<string>(ALL_TAB_KEYS);

export const MAIN_TAB_KEYS_MAP: Record<MainTabKey, AccessTabKey[]> = {
  dashboard: ['dashboard'],
  forecasting: ['forecasting'],
  procurement: ['procurement'],
  'return-refund': ['return-refund'],
  'stock-count': ['stock-count:form', 'stock-count:history'],
  activity: ['activity:manual', 'activity:orders'],
  admin: ['admin:users', 'admin:skus', 'admin:low-stock', 'admin:unresolved-orders'],
  test: ['test'],
};

export function isValidTabKey(value: unknown): value is AccessTabKey {
  return typeof value === 'string' && VALID_TAB_KEY_SET.has(value);
}

export function sanitizeAllowedTabs(input: unknown): AccessTabKey[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<AccessTabKey>();
  for (const item of input) {
    if (isValidTabKey(item)) {
      seen.add(item);
    }
  }
  // Preserve canonical order
  return ALL_TAB_KEYS.filter((k) => seen.has(k));
}

export function getDefaultAllowedTabs(role?: string | null): AccessTabKey[] {
  if (role === 'dev') {
    return [...ALL_TAB_KEYS];
  }
  if (role === 'admin') {
    return ALL_TAB_KEYS.filter((k) => k !== 'test');
  }
  return [
    'dashboard',
    'forecasting',
    'procurement',
    'return-refund',
    'stock-count:form',
    'stock-count:history',
    'activity:manual',
    'activity:orders',
  ];
}

export function getDefaultCanVerifyStockCount(role?: string | null): boolean {
  return role === 'admin' || role === 'dev';
}

export interface UserPermissionSource {
  role?: string | null;
  allowed_tabs?: unknown;
  can_verify_stock_count?: boolean | null;
}

/**
 * Resolves a user's stored permissions from DB row.
 * - Actual dev users always retain full access so they can never be locked out.
 * - Null/undefined allowed_tabs gracefully falls back to role defaults.
 */
export function resolveStoredPermissions(user: UserPermissionSource): {
  allowedTabs: AccessTabKey[];
  canVerifyStockCount: boolean;
} {
  if (user.role === 'dev') {
    return {
      allowedTabs: [...ALL_TAB_KEYS],
      canVerifyStockCount: true,
    };
  }

  const allowedTabs = Array.isArray(user.allowed_tabs)
    ? sanitizeAllowedTabs(user.allowed_tabs)
    : getDefaultAllowedTabs(user.role);

  const canVerifyStockCount =
    typeof user.can_verify_stock_count === 'boolean'
      ? user.can_verify_stock_count
      : getDefaultCanVerifyStockCount(user.role);

  return { allowedTabs, canVerifyStockCount };
}

/**
 * Client & server helper to resolve effective permissions taking dev role switching into account.
 */
export function resolveEffectivePermissions(input: {
  actualRole?: string | null;
  switchedRole?: string | null;
  allowedTabs?: unknown;
  canVerifyStockCount?: boolean | null;
}): {
  effectiveRole: string;
  allowedTabs: AccessTabKey[];
  canVerifyStockCount: boolean;
} {
  const actualRole = input.actualRole || 'user';
  const switched =
    actualRole === 'dev' &&
    (input.switchedRole === 'admin' || input.switchedRole === 'dev' || input.switchedRole === 'user')
      ? input.switchedRole
      : null;

  const effectiveRole = switched || actualRole;

  // Dev previewing another role sees that role's default permissions
  if (actualRole === 'dev' && switched && switched !== 'dev') {
    return {
      effectiveRole,
      allowedTabs: getDefaultAllowedTabs(switched),
      canVerifyStockCount: getDefaultCanVerifyStockCount(switched),
    };
  }

  // Dev in normal view always has full access
  if (actualRole === 'dev') {
    return {
      effectiveRole: 'dev',
      allowedTabs: [...ALL_TAB_KEYS],
      canVerifyStockCount: true,
    };
  }

  const allowedTabs = Array.isArray(input.allowedTabs)
    ? sanitizeAllowedTabs(input.allowedTabs)
    : getDefaultAllowedTabs(actualRole);

  const canVerifyStockCount =
    typeof input.canVerifyStockCount === 'boolean'
      ? input.canVerifyStockCount
      : getDefaultCanVerifyStockCount(actualRole);

  return {
    effectiveRole,
    allowedTabs,
    canVerifyStockCount,
  };
}

export function canAccessMainTab(allowedTabs: AccessTabKey[], mainTab: MainTabKey): boolean {
  const required = MAIN_TAB_KEYS_MAP[mainTab];
  return required.some((key) => allowedTabs.includes(key));
}

export function hasAnyTabAccess(allowedTabs: AccessTabKey[], required: AccessTabKey[]): boolean {
  if (required.length === 0) return true;
  return required.some((key) => allowedTabs.includes(key));
}

export function getFirstAllowedMainTab(allowedTabs: AccessTabKey[]): MainTabKey | null {
  const order: MainTabKey[] = [
    'dashboard',
    'forecasting',
    'procurement',
    'return-refund',
    'stock-count',
    'activity',
    'admin',
    'test',
  ];
  for (const tab of order) {
    if (canAccessMainTab(allowedTabs, tab)) {
      return tab;
    }
  }
  return null;
}
