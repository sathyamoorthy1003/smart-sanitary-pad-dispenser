'use client';

import React, { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatInrFromPaise } from '@/lib/format';

interface OverviewStats {
  totalSuccessfulPayments: number;
  failedPayments: number;
  totalRevenuePaise: number;
  todayRevenuePaise: number;
  totalProductsDispensed: number;
  failedDispensingOperations: number;
  paymentsRequiringReconciliation: number;
  refundedCount: number;
  refundedAmountPaise: number;
}

interface AnalyticsSeries {
  dailySeries: Array<{ date: string; revenuePaise: number; successCount: number; failedCount: number }>;
  weeklySeries: Array<{ week: string; revenuePaise: number; successCount: number }>;
  monthlySeries: Array<{ month: string; revenuePaise: number; successCount: number }>;
  yearlySeries: Array<{ year: string; revenuePaise: number; successCount: number }>;
  deviceRevenue: Array<{ deviceCode: string; location: string; successfulPayments: number; revenuePaise: number }>;
}

export default function AnalyticsPage() {
  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [series, setSeries] = useState<AnalyticsSeries | null>(null);
  const [periodTab, setPeriodTab] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');

  useEffect(() => {
    Promise.all([
      apiFetch<{ overview: OverviewStats }>('/api/analytics/overview'),
      apiFetch<AnalyticsSeries>('/api/analytics/series?days=365'),
    ]).then(([ov, ser]) => {
      setOverview(ov.overview);
      setSeries(ser);
    });
  }, []);

  if (!overview || !series) {
    return <div className="text-xs text-slate-500">Loading financial analytics...</div>;
  }

  const totalInitiated = overview.totalSuccessfulPayments + overview.failedPayments;

  const periodRows =
    periodTab === 'daily'
      ? series.dailySeries.map((r) => ({ label: r.date, count: r.successCount, paise: r.revenuePaise }))
      : periodTab === 'weekly'
        ? series.weeklySeries.map((r) => ({ label: `Week of ${r.week}`, count: r.successCount, paise: r.revenuePaise }))
        : periodTab === 'monthly'
          ? series.monthlySeries.map((r) => ({ label: r.month, count: r.successCount, paise: r.revenuePaise }))
          : series.yearlySeries.map((r) => ({ label: r.year, count: r.successCount, paise: r.revenuePaise }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Revenue &amp; Financial Analytics</h1>
        <p className="text-xs text-slate-500">
          Calculated exclusively from verified PAID database transactions. Refunds and reversals are
          tracked separately.
        </p>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Net Verified Revenue</p>
          <p className="text-xl font-bold text-emerald-700 mt-1">
            {formatInrFromPaise(overview.totalRevenuePaise)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Payments Initiated (S/F)</p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {totalInitiated}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({overview.totalSuccessfulPayments} ok / {overview.failedPayments} fail)
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Reconciliation Queue</p>
          <p className="text-xl font-bold text-amber-600 mt-1">
            {overview.paymentsRequiringReconciliation}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Refunds &amp; Reversals</p>
          <p className="text-xl font-bold text-indigo-700 mt-1">
            {formatInrFromPaise(overview.refundedAmountPaise)}{' '}
            <span className="text-xs font-normal text-slate-500">({overview.refundedCount})</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Device-Wise Revenue Report */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Device-Wise Revenue Report</h2>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3 text-right">Successful Payments</th>
                <th className="px-4 py-3 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {series.deviceRevenue.map((d) => (
                <tr key={d.deviceCode}>
                  <td className="px-4 py-3 font-mono font-bold text-slate-900">{d.deviceCode}</td>
                  <td className="px-4 py-3 text-slate-600">{d.location}</td>
                  <td className="px-4 py-3 text-right font-medium">{d.successfulPayments}</td>
                  <td className="px-4 py-3 text-right font-semibold text-emerald-700">
                    {formatInrFromPaise(d.revenuePaise)}
                  </td>
                </tr>
              ))}
              {series.deviceRevenue.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No verified paid transactions yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Daily / Weekly / Monthly / Yearly Summary */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Period Summary</h2>
            <div className="flex gap-1">
              {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setPeriodTab(tab)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                    periodTab === tab
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3 text-right">Successful Payments</th>
                <th className="px-4 py-3 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {periodRows.map((row) => (
                <tr key={row.label}>
                  <td className="px-4 py-3 font-medium text-slate-900">{row.label}</td>
                  <td className="px-4 py-3 text-right">{row.count}</td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">
                    {formatInrFromPaise(row.paise)}
                  </td>
                </tr>
              ))}
              {periodRows.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-4 py-8 text-center text-slate-500">
                    No revenue data recorded in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
