'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, RotateCcw, Search } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';
import { formatInrFromPaise, formatLocalDateTime } from '@/lib/format';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface TransactionRow {
  id: string;
  transactionRef: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  productNameSnapshot: string;
  amountPaise: number;
  paymentMethod?: string | null;
  status: string;
  paidAt?: string | null;
  failureReason?: string | null;
  reconciliationNeeded: boolean;
  createdAt: string;
  device: { deviceCode: string; location: string };
  dispensingCommand?: {
    status: string;
    sensorConfirmed: boolean;
    collectionConfirmed: boolean;
    failureReason?: string | null;
    dispatchedAt?: string | null;
  } | null;
}

export default function TransactionsPage() {
  const [items, setItems] = useState<TransactionRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [datePreset, setDatePreset] = useState('');
  const [deviceCode, setDeviceCode] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [dispenseStatus, setDispenseStatus] = useState('');
  const [search, setSearch] = useState('');
  const [refundTarget, setRefundTarget] = useState<TransactionRow | null>(null);
  const [refundReason, setRefundReason] = useState('Dispensing failed after payment');

  const buildQuery = useCallback(
    (includePage = true) => {
      const qs = new URLSearchParams();
      if (includePage) qs.set('page', String(page));
      if (datePreset) qs.set('datePreset', datePreset);
      if (deviceCode) qs.set('deviceCode', deviceCode);
      if (paymentStatus) qs.set('paymentStatus', paymentStatus);
      if (dispenseStatus) qs.set('dispenseStatus', dispenseStatus);
      if (search) qs.set('search', search);
      return qs.toString();
    },
    [page, datePreset, deviceCode, paymentStatus, dispenseStatus, search]
  );

  const load = useCallback(async () => {
    const res = await apiFetch<{
      items: TransactionRow[];
      pagination: { totalPages: number };
    }>(`/api/transactions?${buildQuery(true)}`);
    setItems(res.items);
    setTotalPages(res.pagination.totalPages);
  }, [buildQuery]);

  useEffect(() => {
    load();
    const socket = createAdminSocket();
    socket.on('payment:updated', load);
    socket.on('dispense:updated', load);
    return () => {
      socket.disconnect();
    };
  }, [load]);

  async function submitRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    await apiFetch(`/api/transactions/${refundTarget.id}/refund`, {
      method: 'POST',
      body: JSON.stringify({ reason: refundReason }),
    });
    setRefundTarget(null);
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Payment &amp; Dispensing Transactions</h1>
          <p className="text-xs text-slate-500">
            End-to-end audit trail from Razorpay payment verification to ESP32 sensor confirmation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              downloadWithAuth(
                `/api/reports/transactions.csv?${buildQuery(false)}`,
                'transactions.csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            onClick={() =>
              downloadWithAuth(
                `/api/reports/transactions.xlsx?${buildQuery(false)}`,
                'transactions.xlsx'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search Txn / Order / Device"
            className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={datePreset}
          onChange={(e) => {
            setPage(1);
            setDatePreset(e.target.value);
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        >
          <option value="">All Dates</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="last7days">Last 7 Days</option>
          <option value="last30days">Last 30 Days</option>
        </select>
        <input
          value={deviceCode}
          onChange={(e) => {
            setPage(1);
            setDeviceCode(e.target.value.toUpperCase());
          }}
          placeholder="Filter Device ID (e.g. SPD001)"
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
        />
        <select
          value={paymentStatus}
          onChange={(e) => {
            setPage(1);
            setPaymentStatus(e.target.value);
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        >
          <option value="">All Payment Statuses</option>
          <option value="PAID">PAID</option>
          <option value="PAYMENT_PENDING">PAYMENT PENDING</option>
          <option value="PAYMENT_FAILED">PAYMENT FAILED</option>
          <option value="EXPIRED">EXPIRED</option>
          <option value="REFUND_PENDING">REFUND PENDING</option>
          <option value="REFUNDED">REFUNDED</option>
        </select>
        <select
          value={dispenseStatus}
          onChange={(e) => {
            setPage(1);
            setDispenseStatus(e.target.value);
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        >
          <option value="">All Dispense Statuses</option>
          <option value="DISPENSED_CONFIRMED">Dispensed Confirmed</option>
          <option value="DISPENSED_COLLECTION_NOT_CONFIRMED">Collection Not Confirmed</option>
          <option value="FAILED">Failed</option>
          <option value="EXPIRED">Expired</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">Txn &amp; Razorpay ID</th>
                <th className="px-4 py-3">Device &amp; Location</th>
                <th className="px-4 py-3">Product &amp; Price</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Dispensing &amp; Sensor</th>
                <th className="px-4 py-3">Failure / Notes</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/50">
                  <td className="px-4 py-3">
                    <p className="font-mono font-semibold text-slate-900">{t.transactionRef}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {t.razorpayPaymentId || t.razorpayOrderId}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-mono font-semibold text-slate-900">{t.device.deviceCode}</p>
                    <p className="text-slate-500">{t.device.location}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">
                      {formatInrFromPaise(t.amountPaise)}
                    </p>
                    <p className="text-slate-500">{t.productNameSnapshot}</p>
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <StatusBadge status={t.status} />
                    <p className="text-[11px] text-slate-500">
                      {t.paymentMethod ? `${t.paymentMethod.toUpperCase()} • ` : ''}
                      {formatLocalDateTime(t.paidAt || t.createdAt)}
                    </p>
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    {t.dispensingCommand ? (
                      <>
                        <StatusBadge status={t.dispensingCommand.status} />
                        <p className="text-[11px] text-slate-500">
                          Sensor: {t.dispensingCommand.sensorConfirmed ? 'Confirmed' : 'No'} •{' '}
                          {formatLocalDateTime(t.dispensingCommand.dispatchedAt)}
                        </p>
                      </>
                    ) : (
                      <span className="text-slate-400">Not triggered</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[11px] text-red-600 max-w-[200px]">
                    {t.dispensingCommand?.failureReason || t.failureReason || '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {t.status === 'PAID' && t.razorpayPaymentId && (
                      <button
                        onClick={() => setRefundTarget(t)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" /> Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No matching transactions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded border border-slate-200 px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-slate-200 px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Refund Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={submitRefund}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              Initiate Razorpay Refund ({formatInrFromPaise(refundTarget.amountPaise)})
            </h2>
            <p className="text-xs text-slate-600">
              Transaction: <span className="font-mono">{refundTarget.transactionRef}</span>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Refund Reason</label>
              <input
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Confirm Refund
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
