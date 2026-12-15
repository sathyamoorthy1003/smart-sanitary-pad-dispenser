'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';
import { formatLocalDateTime } from '@/lib/format';

interface NotificationRow {
  id: string;
  type: string;
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  device?: { deviceCode: string; location: string } | null;
}

const SEVERITY_BADGE: Record<string, string> = {
  INFO: 'bg-sky-50 text-sky-700 border-sky-200',
  SUCCESS: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  WARNING: 'bg-amber-50 text-amber-700 border-amber-200',
  CRITICAL: 'bg-red-50 text-red-700 border-red-200',
};

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);

  const load = useCallback(async () => {
    const res = await apiFetch<{ notifications: NotificationRow[] }>('/api/notifications');
    setNotifications(res.notifications);
  }, []);

  useEffect(() => {
    load();
    const socket = createAdminSocket();
    socket.on('notification:new', load);
    return () => {
      socket.disconnect();
    };
  }, [load]);

  async function markRead(id: string) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    load();
  }

  async function markAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-slate-700" />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Notification Center</h1>
            <p className="text-xs text-slate-500">
              Live alerts for payments, dispensing faults, offline machines, and low inventory.
            </p>
          </div>
        </div>
        <button
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <CheckCheck className="h-3.5 w-3.5" />
          Mark All Read
        </button>
      </div>

      <div className="space-y-2.5">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={`rounded-xl border p-4 flex flex-wrap items-start justify-between gap-3 ${
              n.isRead ? 'border-slate-200 bg-white' : 'border-slate-300 bg-white shadow-xs'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    SEVERITY_BADGE[n.severity] || SEVERITY_BADGE.INFO
                  }`}
                >
                  {n.severity}
                </span>
                <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                {!n.isRead && (
                  <span className="h-2 w-2 rounded-full bg-sky-600" title="Unread" />
                )}
              </div>
              <p className="text-xs text-slate-600">{n.message}</p>
              <p className="text-[11px] text-slate-400">{formatLocalDateTime(n.createdAt)}</p>
            </div>
            {!n.isRead && (
              <button
                onClick={() => markRead(n.id)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Acknowledge
              </button>
            )}
          </div>
        ))}
        {notifications.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            No notifications yet.
          </div>
        )}
      </div>
    </div>
  );
}
