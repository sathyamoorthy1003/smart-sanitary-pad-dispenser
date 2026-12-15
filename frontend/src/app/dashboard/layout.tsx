'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Cpu,
  QrCode,
  Tag,
  CreditCard,
  Activity,
  BarChart3,
  FileDown,
  Bell,
  Users,
  Settings,
  Menu,
  X,
  LogOut,
  Wifi,
} from 'lucide-react';
import { apiFetch, clearAuthToken, getAuthToken, getStoredUser, StoredUser } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, permission: 'overview:read' },
  { href: '/dashboard/devices', label: 'Device Management', icon: Cpu, permission: 'devices:read' },
  { href: '/dashboard/qr-codes', label: 'QR Code Management', icon: QrCode, permission: 'devices:read' },
  { href: '/dashboard/pricing', label: 'Price Management', icon: Tag, permission: 'prices:read' },
  { href: '/dashboard/transactions', label: 'Payment Transactions', icon: CreditCard, permission: 'transactions:read' },
  { href: '/dashboard/dispensing', label: 'Dispensing History', icon: Activity, permission: 'dispensing:read' },
  { href: '/dashboard/analytics', label: 'Revenue & Analytics', icon: BarChart3, permission: 'analytics:read' },
  { href: '/dashboard/reports', label: 'Reports & Downloads', icon: FileDown, permission: 'reports:export' },
  { href: '/dashboard/notifications', label: 'Notifications', icon: Bell, permission: 'notifications:read' },
  { href: '/dashboard/users', label: 'User Management', icon: Users, permission: 'users:read' },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings, permission: 'settings:read' },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [user, setUser] = useState<StoredUser | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      router.replace('/login');
      return;
    }
    setUser(getStoredUser());

    apiFetch<{ unreadCount: number }>('/api/notifications?unreadOnly=true')
      .then((res) => setUnreadCount(res.unreadCount))
      .catch(() => {});

    const socket = createAdminSocket();
    socket.on('connect', () => setWsConnected(true));
    socket.on('disconnect', () => setWsConnected(false));
    socket.on('notification:new', () => {
      setUnreadCount((c) => c + 1);
    });

    const visibleNavItems = user?.permissions?.length
    ? NAV_ITEMS.filter((item) => user.permissions.includes(item.permission))
    : NAV_ITEMS;

  return () => {
      socket.disconnect();
    };
  }, [router]);

  function handleLogout() {
    clearAuthToken();
    router.push('/login');
  }

  const visibleNavItems = user?.permissions?.length
    ? NAV_ITEMS.filter((item) => user.permissions.includes(item.permission))
    : NAV_ITEMS;

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col transform transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-slate-900 text-white flex items-center justify-center text-xs font-bold">
              SPD
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 leading-none">SanitaryCare</p>
              <p className="text-[11px] text-slate-500 mt-0.5">IoT Device Console</p>
            </div>
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {visibleNavItems.map((item) => {
            const active =
              item.href === '/dashboard'
                ? pathname === '/dashboard'
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            const visibleNavItems = user?.permissions?.length
    ? NAV_ITEMS.filter((item) => user.permissions.includes(item.permission))
    : NAV_ITEMS;

  return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.href === '/dashboard/notifications' && unreadCount > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      active ? 'bg-white text-slate-900' : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {unreadCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          {user && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
              <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
              <span className="mt-1.5 inline-block rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                {user.roleCode}
              </span>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-600"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              {NAV_ITEMS.find((n) =>
                n.href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(n.href)
              )?.label || 'Dashboard'}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                wsConnected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-500'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              <span>{wsConnected ? 'Live Stream' : 'Connecting...'}</span>
            </div>

            <Link
              href="/dashboard/notifications"
              className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 h-4 min-w-[16px] rounded-full bg-red-600 px-1 text-[10px] font-bold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
