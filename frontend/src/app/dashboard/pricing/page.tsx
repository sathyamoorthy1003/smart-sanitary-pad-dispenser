'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { History, Tag } from 'lucide-react';
import { apiFetch, getStoredUser } from '@/lib/api';
import { formatInrFromPaise, formatLocalDateTime } from '@/lib/format';

interface DeviceItem {
  id: string;
  deviceCode: string;
  name: string;
  location: string;
  currentPricePaise: number;
  product: { name: string };
}

interface PriceHistoryRow {
  id: string;
  pricePaise: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  isCurrent: boolean;
  reason?: string | null;
  updatedBy?: { fullName: string; email: string } | null;
}

export default function PricingPage() {
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [newPriceInr, setNewPriceInr] = useState<string>('15');
  const [reason, setReason] = useState<string>('');
  const [history, setHistory] = useState<PriceHistoryRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [canWritePrices, setCanWritePrices] = useState(false);

  useEffect(() => {
    setCanWritePrices((getStoredUser()?.permissions || []).includes('prices:write'));
  }, []);

  const loadDevices = useCallback(async () => {
    const res = await apiFetch<{ devices: DeviceItem[] }>('/api/devices');
    setDevices(res.devices);
    if (!selectedDeviceId && res.devices.length > 0) {
      setSelectedDeviceId(res.devices[0].id);
    }
  }, [selectedDeviceId]);

  const loadHistory = useCallback(async (devId: string) => {
    if (!devId) return;
    const res = await apiFetch<{ history: PriceHistoryRow[] }>(`/api/devices/${devId}/price-history`);
    setHistory(res.history);
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (selectedDeviceId) loadHistory(selectedDeviceId);
  }, [selectedDeviceId, loadHistory]);

  async function handleUpdatePrice(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDeviceId) return;
    setMessage(null);
    const pricePaise = Math.round(Number(newPriceInr) * 100);
    await apiFetch(`/api/devices/${selectedDeviceId}/price`, {
      method: 'PUT',
      body: JSON.stringify({ pricePaise, reason: reason || undefined }),
    });
    setMessage('Price updated! All future customer QR scans will charge the new amount.');
    setReason('');
    await loadDevices();
    await loadHistory(selectedDeviceId);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Per-Device Price Management</h1>
        <p className="text-xs text-slate-500">
          Updating a dispenser price takes effect immediately for all new transactions. Historical
          payment records retain their original transaction amount.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleUpdatePrice}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Tag className="h-4 w-4" />
            <span>Update Dispenser Price</span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Dispenser</label>
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.deviceCode} — {d.location} ({formatInrFromPaise(d.currentPricePaise)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              New Price (₹ INR)
            </label>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={newPriceInr}
              onChange={(e) => setNewPriceInr(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Change Reason</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Updated supplier cost"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {message && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={!selectedDeviceId || !canWritePrices}
            className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {canWritePrices ? 'Save New Price' : 'Read-Only View (Super Admin Only)'}
          </button>
        </form>

        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" />
            <h2 className="text-sm font-semibold text-slate-900">Price Audit History</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Effective From</th>
                  <th className="px-4 py-3">Updated By</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {formatInrFromPaise(h.pricePaise)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          h.isCurrent
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {h.isCurrent ? 'ACTIVE' : 'ARCHIVED'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatLocalDateTime(h.effectiveFrom)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {h.updatedBy?.fullName || 'System'}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{h.reason || '—'}</td>
                  </tr>
                ))}
                {history.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Select a device to inspect its price history.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
