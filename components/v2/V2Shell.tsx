'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import {
  Home,
  Package,
  ClipboardCheck,
  ArrowLeftRight,
  MoreHorizontal,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Truck,
  TrendingUp,
  ShoppingBag,
  RotateCcw,
  Boxes,
  History,
  Settings,
} from 'lucide-react';
import { BrandLogo } from '@/components/v2/BrandLogo';
import LoginPage from '@/components/LoginPage';
import IdleTimeoutGuard from '@/components/v2/IdleTimeoutGuard';

interface V2ShellProps {
  children: React.ReactNode;
}

const ROLE_LABELS: Record<string, string> = {
  dev: 'Developer',
  admin: 'Admin',
  user: 'Staff',
};

function getInitials(name?: string | null, email?: string | null): string {
  if (name && name.trim().length > 0) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (email && email.length > 0) {
    return email.slice(0, 2).toUpperCase();
  }
  return 'HC';
}

const MORE_LINKS = [
  { href: '/v2/forecasting', label: 'Forecasting', desc: 'Reorder plan & accuracy', Icon: TrendingUp },
  { href: '/v2/orders', label: 'Orders', desc: 'Pending orders holding stock', Icon: ShoppingBag },
  { href: '/v2/returns', label: 'Returns', desc: 'Returned, damaged & lost', Icon: RotateCcw },
  { href: '/v2/skus', label: 'SKUs', desc: 'Single items & combo packs', Icon: Boxes },
  { href: '/v2/activity', label: 'Activity Log', desc: 'History of stock changes', Icon: History },
  { href: '/v2/admin', label: 'Admin', desc: 'Team access & alert emails', Icon: Settings },
];

export default function V2Shell({ children }: V2ShellProps) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showMoreDrawer, setShowMoreDrawer] = useState(false);
  const [switchedRole, setSwitchedRole] = useState<string>('');

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('switchedRole');
      if (saved === 'dev' || saved === 'admin' || saved === 'user') {
        setSwitchedRole(saved);
      }
    } catch {
      // sessionStorage unavailable
    }
  }, []);

  const handleSwitchRole = (nextRole: 'dev' | 'admin' | 'user') => {
    try {
      sessionStorage.setItem('switchedRole', nextRole);
    } catch {
      // ignore storage errors
    }
    setSwitchedRole(nextRole);
    window.location.reload();
  };

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FFFFFF] px-4">
        <div className="flex flex-col items-center gap-4 text-center">
          <BrandLogo variant="full" />
          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[#F7F7F5]">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-[#FCC522]" />
          </div>
          <p className="text-xs font-medium text-[#111111]">Loading your workspace...</p>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated' || !session?.user) {
    return <LoginPage />;
  }

  const userName = session.user.name || 'Team Member';
  const userEmail = session.user.email || '';
  const actualRole = session.user.role || 'user';
  const isDevUser = actualRole === 'dev';
  const viewingRole = isDevUser && switchedRole ? switchedRole : actualRole;
  const userRole = ROLE_LABELS[viewingRole] || 'Staff';
  const userInitials = getInitials(session.user.name, session.user.email);

  const isActive = (href: string) => {
    if (href === '/v2') return pathname === '/v2';
    if (href === '/v2/stock') {
      return pathname === '/v2/stock' || (pathname?.startsWith('/v2/stock/') && !pathname?.startsWith('/v2/stock-count'));
    }
    return pathname === href || pathname?.startsWith(`${href}/`);
  };

  const navLinkClass = (active: boolean) =>
    `flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
      active
        ? 'bg-[#FCC522] text-[#111111]'
        : 'text-[#111111] hover:bg-[#F7F7F5]'
    } ${sidebarCollapsed ? 'justify-center' : ''}`;

  const isMoreActive = MORE_LINKS.some((l) => isActive(l.href));

  return (
    <div className="v2-root min-h-screen bg-[#FFFFFF] text-[#111111]">
      <IdleTimeoutGuard />

      {/* Mobile Sticky Top Header (< md) */}
      <header className="sticky top-0 z-40 flex items-center justify-between gap-2 border-b border-[#E5E5E0] bg-[#FFFFFF]/95 px-4 py-3 backdrop-blur-md md:hidden">
        <Link href="/v2" className="min-w-0 shrink-0" aria-label="HIM Clinic Inventory Home">
          <BrandLogo variant="compact" />
        </Link>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#E5E5E0] bg-[#F7F7F5] px-3 text-xs font-semibold text-[#111111] transition-colors hover:border-[#111111]"
            aria-label="Switch to V1"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
            V1
          </Link>

          <button
            type="button"
            onClick={() => setShowMoreDrawer(true)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FFFFFF]"
            aria-label="Open menu"
          >
            {userInitials}
          </button>
        </div>
      </header>

      <div className="flex min-h-screen">
        {/* Desktop Collapsible Left Sidebar (md+) */}
        <aside
          className={`hidden shrink-0 flex-col border-r border-[#E5E5E0] bg-[#FFFFFF] md:flex md:sticky md:top-0 md:h-screen transition-all duration-200 ${
            sidebarCollapsed ? 'w-20' : 'w-64'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E5E5E0] px-4 py-5">
            {sidebarCollapsed ? (
              <Link
                href="/v2"
                className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#111111] text-sm font-black text-[#FCC522]"
                aria-label="HIM Clinic Inventory Home"
              >
                H
              </Link>
            ) : (
              <Link href="/v2" className="min-w-0" aria-label="HIM Clinic Inventory Home">
                <BrandLogo variant="full" />
              </Link>
            )}
          </div>

          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#111111] transition-colors hover:bg-[#F7F7F5] ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                  <span>Collapse Menu</span>
                </>
              )}
            </button>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" aria-label="Main navigation">
            <Link href="/v2" className={navLinkClass(isActive('/v2'))} title="Home">
              <Home className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Home</span>}
            </Link>

            <Link href="/v2/stock" className={navLinkClass(isActive('/v2/stock'))} title="Stock">
              <Package className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Stock</span>}
            </Link>

            <Link href="/v2/stock-count" className={navLinkClass(isActive('/v2/stock-count'))} title="Stock Count">
              <ClipboardCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Stock Count</span>}
            </Link>

            <Link href="/v2/restock" className={navLinkClass(isActive('/v2/restock'))} title="Restock">
              <Truck className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Restock</span>}
            </Link>

            {!sidebarCollapsed && (
              <div className="pt-3 pb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#55554F]">
                Tools &amp; Admin
              </div>
            )}

            {MORE_LINKS.map(({ href, label, Icon }) => (
              <Link key={href} href={href} className={navLinkClass(isActive(href))} title={label}>
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span>{label}</span>}
              </Link>
            ))}
          </nav>

          {/* Bottom Utility Area */}
          <div className="space-y-2.5 border-t border-[#E5E5E0] p-3">
            <Link
              href="/"
              className={`flex min-h-[42px] items-center gap-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] px-3 py-2 text-sm font-semibold text-[#111111] transition-colors hover:border-[#111111] ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
              title="Switch to V1"
            >
              <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Switch to V1</span>}
            </Link>

            {!sidebarCollapsed && (
              <div className="rounded-xl bg-[#F7F7F5] p-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FFFFFF]">
                    {userInitials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#111111]">{userName}</p>
                    <span className="mt-0.5 inline-block rounded-full bg-[#FCC522] px-2 py-0.5 text-[10px] font-bold text-[#111111]">
                      {userRole}
                    </span>
                  </div>
                </div>
                {userEmail && (
                  <p className="mt-2 truncate text-[11px] text-[#55554F]">{userEmail}</p>
                )}
                {isDevUser && (
                  <div className="mt-2.5 border-t border-[#E5E5E0] pt-2.5">
                    <label
                      htmlFor="v2-dev-role-sidebar"
                      className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#55554F]"
                    >
                      Viewing as
                    </label>
                    <select
                      id="v2-dev-role-sidebar"
                      value={viewingRole}
                      onChange={(e) =>
                        handleSwitchRole(e.target.value as 'dev' | 'admin' | 'user')
                      }
                      className="min-h-[34px] w-full rounded-lg border border-[#111111] bg-[#FFFFFF] px-2 text-xs font-bold text-[#111111]"
                    >
                      <option value="dev">Developer</option>
                      <option value="admin">Admin</option>
                      <option value="user">Staff</option>
                    </select>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => signOut({ callbackUrl: '/v2' })}
              className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl border border-[#111111] bg-[#FFFFFF] px-3 py-2 text-sm font-semibold text-[#111111] transition-colors hover:bg-[#111111] hover:text-[#FFFFFF] ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
              title="Sign Out"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Sign Out</span>}
            </button>
          </div>
        </aside>

        {/* Main Content Workspace */}
        <main className="min-w-0 flex-1 bg-[#FFFFFF] px-4 py-5 pb-24 md:px-8 md:py-8 md:pb-10">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (< md) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E5E5E0] bg-[#FFFFFF]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="grid grid-cols-5 items-center px-1 py-1.5">
          <Link
            href="/v2"
            className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-colors ${
              isActive('/v2') ? 'bg-[#FCC522] text-[#111111]' : 'text-[#111111]'
            }`}
          >
            <Home className="h-5 w-5" aria-hidden="true" />
            <span>Home</span>
          </Link>

          <Link
            href="/v2/stock"
            className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-colors ${
              isActive('/v2/stock') ? 'bg-[#FCC522] text-[#111111]' : 'text-[#111111]'
            }`}
          >
            <Package className="h-5 w-5" aria-hidden="true" />
            <span>Stock</span>
          </Link>

          <Link
            href="/v2/stock-count"
            className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-colors ${
              isActive('/v2/stock-count') ? 'bg-[#FCC522] text-[#111111]' : 'text-[#111111]'
            }`}
          >
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
            <span>Count</span>
          </Link>

          <Link
            href="/v2/restock"
            className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-colors ${
              isActive('/v2/restock') ? 'bg-[#FCC522] text-[#111111]' : 'text-[#111111]'
            }`}
          >
            <Truck className="h-5 w-5" aria-hidden="true" />
            <span>Restock</span>
          </Link>

          <button
            type="button"
            onClick={() => setShowMoreDrawer(true)}
            className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-colors ${
              isMoreActive ? 'bg-[#FCC522] text-[#111111]' : 'text-[#111111] hover:bg-[#F7F7F5]'
            }`}
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer */}
      {showMoreDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-[#111111]/40 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="More tools and account"
          onClick={() => setShowMoreDrawer(false)}
        >
          <div
            className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#E5E5E0] bg-[#FFFFFF] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#111111]">All Tools &amp; Account</h2>
              <button
                type="button"
                onClick={() => setShowMoreDrawer(false)}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F7F7F5] text-[#111111]"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2.5">
              {MORE_LINKS.map(({ href, label, desc, Icon }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setShowMoreDrawer(false)}
                    className={`flex flex-col gap-1.5 rounded-2xl border p-3.5 transition-colors ${
                      active
                        ? 'border-[#111111] bg-[#FCC522] text-[#111111]'
                        : 'border-[#E5E5E0] bg-[#F7F7F5] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span className="text-sm font-bold leading-tight">{label}</span>
                    <span className="text-[11px] leading-snug text-[#111111]/75">{desc}</span>
                  </Link>
                );
              })}
            </div>

            <div className="mb-4 rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FFFFFF]">
                  {userInitials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[#111111]">{userName}</p>
                  <p className="truncate text-xs text-[#55554F]">{userEmail}</p>
                  <span className="mt-1 inline-block rounded-full bg-[#FCC522] px-2.5 py-0.5 text-[10px] font-bold text-[#111111]">
                    {userRole}
                  </span>
                </div>
              </div>
              {isDevUser && (
                <div className="mt-3 border-t border-[#E5E5E0] pt-3">
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-[#55554F]">
                    Viewing as
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { key: 'dev', label: 'Dev' },
                        { key: 'admin', label: 'Admin' },
                        { key: 'user', label: 'Staff' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleSwitchRole(opt.key)}
                        className={`min-h-[36px] rounded-lg border text-xs font-bold ${
                          viewingRole === opt.key
                            ? 'border-[#111111] bg-[#111111] text-[#FCC522]'
                            : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Link
                href="/"
                onClick={() => setShowMoreDrawer(false)}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] px-3 text-xs font-bold text-[#111111]"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                Switch to V1
              </Link>

              <button
                type="button"
                onClick={() => signOut({ callbackUrl: '/v2' })}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#111111] bg-[#FFFFFF] px-3 text-xs font-bold text-[#111111]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
