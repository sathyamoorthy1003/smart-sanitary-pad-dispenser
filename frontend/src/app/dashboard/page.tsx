'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  CreditCard,
  IndianRupee,
  PackageCheck,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';
import { formatInrFromPaise } from '@/lib/format';

interface OverviewStats {
  totalDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  totalSuccessfulPayments: number;
  failedPayments: number;
  totalProductsDispensed: number;
  totalRevenuePaise: number;
  todayRevenuePaise: number;
  todaySuccessfulPayments: number;
  pendingDispensingOperations: number;
  failedDispensingOperations: number;
  paymentsRequiringReconciliation: number;
}

interface AnalyticsSeries {
  dailySeries: Array<{ date: string; revenuePaise: number; successCount: number; failedCount: number }>;
  weeklySeries: Array<{ week: string; revenuePaise: number; successCount: number }>;
  monthlySeries: Array<{ month: string; revenuePaise: number; successCount: number }>;
  deviceRevenue: Array<{ deviceCode: string; location: string; successfulPayments: number; revenuePaise: number }>;
  paymentStatusBreakdown: Record<string, number>;
  dispensingStats: Array<{ status: string; count: number }>;
}

const PIE_COLORS = ['#10B981', '#EF4444', '#F59E0B', '#0EA5E9', '#64748B', '#6366F1'];

export default function DashboardOverviewPage() {
  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [series, setSeries] = useState<AnalyticsSeries | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [ovRes, serRes] = await Promise.all([
        apiFetch<{ overview: OverviewStats }>('/api/analytics/overview'),
        apiFetch<AnalyticsSeries>('/api/analytics/series?days=90'),
      ]);
      setOverview(ovRes.overview);
      setSeries(serRes);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const socket = createAdminSocket();
    const refresh = () => loadData();
    socket.on('payment:updated', refresh);
    socket.on('dispense:updated', refresh);
    socket.on('device:status', refresh);
    return () => {
      socket.disconnect();
    };
  }, [loadData]);

  if (loading || !overview || !series) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div key={idx} className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse" />
        ))}
      </div>
    );
  }

  const kpis = [
    { label: 'Total Devices', value: overview.totalDevices, icon: Cpu, tone: 'text-slate-900' },
    { label: 'Online Devices', value: overview.onlineDevices, icon: Wifi, tone: 'text-emerald-600' },
    { label: 'Offline Devices', value: overview.offlineDevices, icon: WifiOff, tone: 'text-slate-500' },
    {
      label: 'Successful Payments',
      value: overview.totalSuccessfulPayments,
      icon: CheckCircle2,
      tone: 'text-emerald-600',
    },
    { label: 'Failed Payments', value: overview.failedPayments, icon: XCircle, tone: 'text-red-600' },
    {
      label: 'Total Dispensed',
      value: overview.totalProductsDispensed,
      icon: PackageCheck,
      tone: 'text-slate-900',
    },
    {
      label: 'Total Revenue',
      value: formatInrFromPaise(overview.totalRevenuePaise),
      icon: IndianRupee,
      tone: 'text-emerald-700',
    },
    {
      label: "Today's Revenue",
      value: formatInrFromPaise(overview.todayRevenuePaise),
      icon: CreditCard,
      tone: 'text-slate-900',
    },
    {
      label: 'Pending Dispensing',
      value: overview.pendingDispensingOperations,
      icon: Activity,
      tone: 'text-amber-600',
    },
    {
      label: 'Failed Dispensing',
      value: overview.failedDispensingOperations,
      icon: AlertCircle,
      tone: 'text-red-600',
    },
  ];

  const dailyChartData = series.dailySeries.map((d) => ({
    ...d,
    revenueInr: Number((d.revenuePaise / 100).toFixed(2)),
  }));

  const weeklyChartData = series.weeklySeries.map((w) => ({
    ...w,
    revenueInr: Number((w.revenuePaise / 100).toFixed(2)),
  }));

  const monthlyChartData = series.monthlySeries.map((m) => ({
    ...m,
    revenueInr: Number((m.revenuePaise / 100).toFixed(2)),
  }));

  const deviceChartData = series.deviceRevenue.map((d) => ({
    ...d,
    revenueInr: Number((d.revenuePaise / 100).toFixed(2)),
  }));

  const paymentPieData = Object.entries(series.paymentStatusBreakdown).map(([name, value]) => ({
    name: name.replace(/_/g, ' '),
    value,
  }));

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{kpi.label}</span>
                <Icon className={`h-4 w-4 ${kpi.tone}`} />
              </div>
              <p className={`mt-3 text-2xl font-bold tracking-tight ${kpi.tone}`}>{kpi.value}</p>
            </div>
          );
        })}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Daily Payment Collection */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Daily Payment Collection (₹)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="revenueInr"
                  name="Revenue (₹)"
                  stroke="#0F172A"
                  fill="#E2E8F0"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Weekly Revenue */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Weekly Revenue (₹)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenueInr" name="Revenue (₹)" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. Monthly Revenue */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Monthly Revenue (₹)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenueInr" name="Revenue (₹)" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. Device-wise Revenue Comparison */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Device-Wise Revenue Comparison (₹)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deviceChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="deviceCode" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenueInr" name="Revenue (₹)" fill="#0F172A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5. Payment Success vs Failure */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Payment Success vs Failure Breakdown
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={paymentPieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
                  label
                >
                  {paymentPieData.map((_, i) => (
                    <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 6. Product Dispensing Statistics */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Product Dispensing Statistics
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series.dispensingStats} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis dataKey="status" type="category" width={150} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="count" name="Operations" fill="#6366F1" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
