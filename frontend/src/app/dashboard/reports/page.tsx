'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { downloadWithAuth } from '@/lib/api';

export default function ReportsPage() {
  const [datePreset, setDatePreset] = useState('last30days');
  const [deviceCode, setDeviceCode] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  function buildParams() {
    const qs = new URLSearchParams();
    if (datePreset && datePreset !== 'custom') qs.set('datePreset', datePreset);
    if (datePreset === 'custom') {
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
    }
    if (deviceCode) qs.set('deviceCode', deviceCode.trim().toUpperCase());
    if (paymentStatus) qs.set('paymentStatus', paymentStatus);
    return qs.toString();
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Reports &amp; Downloads</h1>
        <p className="text-xs text-slate-500">
          Export reconciled transaction, Razorpay reference, and sensor-verified dispensing records
          for accounting and compliance audits.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Date Range</label>
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="last7days">Last 7 Days</option>
              <option value="last30days">Last 30 Days</option>
              <option value="">All Time</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Device ID (optional)
            </label>
            <input
              value={deviceCode}
              onChange={(e) => setDeviceCode(e.target.value)}
              placeholder="SPD001"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Status (optional)
            </label>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All Statuses</option>
              <option value="PAID">PAID</option>
              <option value="PAYMENT_FAILED">PAYMENT FAILED</option>
              <option value="REFUNDED">REFUNDED</option>
              <option value="EXPIRED">EXPIRED</option>
            </select>
          </div>
        </div>

        {datePreset === 'custom' && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        )}

        <div className="pt-3 flex flex-wrap gap-3">
          <button
            onClick={() =>
              downloadWithAuth(
                `/api/reports/transactions.csv?${buildParams()}`,
                `spd-report-${Date.now()}.csv`
              )
            }
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <FileText className="h-4 w-4 text-slate-600" />
            Download CSV Report
          </button>

          <button
            onClick={() =>
              downloadWithAuth(
                `/api/reports/transactions.xlsx?${buildParams()}`,
                `spd-report-${Date.now()}.xlsx`
              )
            }
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Download Excel (.xlsx)
          </button>
        </div>
      </div>
    </div>
  );
}
