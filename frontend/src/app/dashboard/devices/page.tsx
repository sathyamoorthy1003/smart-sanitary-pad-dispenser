'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  KeyRound,
  PackagePlus,
  Plus,
  Power,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch, getStoredUser } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';
import { formatInrFromPaise, formatLocalDateTime } from '@/lib/format';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface Product {
  id: string;
  sku: string;
  name: string;
  defaultPricePaise: number;
}

interface DeviceRow {
  id: string;
  deviceCode: string;
  name: string;
  location: string;
  floorOrZone?: string | null;
  isActive: boolean;
  isOnline: boolean;
  status: string;
  wifiSsid?: string | null;
  wifiRssi?: number | null;
  lastSeenAt?: string | null;
  entryQrUrl?: string | null;
  currentPricePaise: number;
  totalSuccessfulPayments: number;
  totalRevenuePaise: number;
  totalProductsDispensed: number;
  failedDispensingCount: number;
  product: Product;
  inventory?: {
    currentStock: number;
    capacity: number;
    lowStockThreshold: number;
  } | null;
  lastTransaction?: {
    transactionRef: string;
    amountPaise: number;
    status: string;
    createdAt: string;
  } | null;
}

interface ProvisionedCredentials {
  deviceCode: string;
  clientKey: string;
  deviceSecret: string;
  hmacSecret: string;
}

export default function DevicesPage() {
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [newCreds, setNewCreds] = useState<ProvisionedCredentials | null>(null);
  const [refillDevice, setRefillDevice] = useState<DeviceRow | null>(null);
  const [refillUnits, setRefillUnits] = useState(25);
  const [refillNotes, setRefillNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);

  useEffect(() => {
    setPermissions(getStoredUser()?.permissions || []);
  }, []);

  const canWriteDevices = permissions.includes('devices:write');
  const canManageCreds = permissions.includes('credentials:manage');
  const canWriteInventory = permissions.includes('inventory:write');

  const [form, setForm] = useState({
    deviceCode: '',
    name: '',
    location: '',
    floorOrZone: '',
    productId: '',
    priceInr: '10',
    initialStock: '50',
  });

  const load = useCallback(async () => {
    try {
      const [devRes, prodRes] = await Promise.all([
        apiFetch<{ devices: DeviceRow[] }>('/api/devices'),
        apiFetch<{ products: Product[] }>('/api/products'),
      ]);
      setDevices(devRes.devices);
      setProducts(prodRes.products);
      if (!form.productId && prodRes.products.length > 0) {
        setForm((f) => ({ ...f, productId: prodRes.products[0].id }));
      }
    } finally {
      setLoading(false);
    }
  }, [form.productId]);

  useEffect(() => {
    load();
    const socket = createAdminSocket();
    socket.on('device:status', load);
    socket.on('payment:updated', load);
    socket.on('dispense:updated', load);
    return () => {
      socket.disconnect();
    };
  }, [load]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const pricePaise = Math.round(Number(form.priceInr) * 100);
      const res = await apiFetch<{ device: DeviceRow; credentials: ProvisionedCredentials }>(
        '/api/devices',
        {
          method: 'POST',
          body: JSON.stringify({
            deviceCode: form.deviceCode.trim().toUpperCase(),
            name: form.name.trim(),
            location: form.location.trim(),
            floorOrZone: form.floorOrZone.trim() || undefined,
            productId: form.productId,
            initialPricePaise: pricePaise,
            initialStock: Number(form.initialStock) || 50,
          }),
        }
      );
      setShowAdd(false);
      setNewCreds(res.credentials);
      setForm({
        deviceCode: '',
        name: '',
        location: '',
        floorOrZone: '',
        productId: products[0]?.id || '',
        priceInr: '10',
        initialStock: '50',
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register device');
    }
  }

  async function toggleActive(dev: DeviceRow) {
    await apiFetch(`/api/devices/${dev.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !dev.isActive }),
    });
    load();
  }

  async function rotateCreds(dev: DeviceRow) {
    const res = await apiFetch<{ credentials: ProvisionedCredentials }>(
      `/api/devices/${dev.id}/credentials/rotate`,
      { method: 'POST', body: JSON.stringify({ reason: 'Rotated from Admin Console' }) }
    );
    setNewCreds(res.credentials);
    load();
  }

  async function revokeCreds(dev: DeviceRow) {
    if (!confirm(`Revoke all active ESP32 credentials for ${dev.deviceCode}?`)) return;
    await apiFetch(`/api/devices/${dev.id}/credentials/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Manual revocation' }),
    });
    load();
  }

  async function retireDevice(dev: DeviceRow) {
    if (!confirm(`Retire dispenser ${dev.deviceCode}? It will no longer accept payments.`)) return;
    await apiFetch(`/api/devices/${dev.id}`, { method: 'DELETE' });
    load();
  }

  async function submitRefill(e: React.FormEvent) {
    e.preventDefault();
    if (!refillDevice) return;
    await apiFetch(`/api/devices/${refillDevice.id}/refill`, {
      method: 'POST',
      body: JSON.stringify({ addedUnits: Number(refillUnits), notes: refillNotes || undefined }),
    });
    setRefillDevice(null);
    setRefillNotes('');
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Dispenser Fleet ({devices.length})</h1>
          <p className="text-xs text-slate-500">
            Manage ESP32 identities, live Wi-Fi telemetry, credentials, and inventory levels.
          </p>
        </div>
        {canWriteDevices && (
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            Register Dispenser
          </button>
        )}
      </div>

      {newCreds && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-emerald-900">
              ESP32 Credentials Provisioned for {newCreds.deviceCode} (Save Now — Shown Once)
            </h3>
            <button
              onClick={() => setNewCreds(null)}
              className="text-xs font-semibold text-emerald-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
            {[
              { label: 'CLIENT KEY', val: newCreds.clientKey },
              { label: 'DEVICE SECRET', val: newCreds.deviceSecret },
              { label: 'HMAC SIGNING SECRET', val: newCreds.hmacSecret },
            ].map((item) => (
              <div key={item.label} className="rounded-lg bg-white border border-emerald-200 p-3">
                <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
                  <span>{item.label}</span>
                  <button
                    onClick={() => navigator.clipboard.writeText(item.val)}
                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
                <p className="break-all text-slate-900">{item.val}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Devices Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Connection &amp; Status</th>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3">Payments / Dispensed</th>
                <th className="px-4 py-3">Last Txn</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Loading dispensers...
                  </td>
                </tr>
              ) : devices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No dispensers registered yet. Click &ldquo;Register Dispenser&rdquo; to add SPD001.
                  </td>
                </tr>
              ) : (
                devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3.5">
                      <p className="font-mono font-bold text-slate-900">{d.deviceCode}</p>
                      <p className="text-slate-500">{d.name}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="text-slate-900 font-medium">{d.location}</p>
                      {d.floorOrZone && <p className="text-slate-500">{d.floorOrZone}</p>}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900">
                      {formatInrFromPaise(d.currentPricePaise)}
                    </td>
                    <td className="px-4 py-3.5 space-y-1">
                      <div className="flex items-center gap-1.5">
                        {d.isOnline ? (
                          <Wifi className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <WifiOff className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <StatusBadge status={d.status} />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Last seen: {formatLocalDateTime(d.lastSeenAt)}
                        {d.wifiRssi ? ` • ${d.wifiRssi} dBm` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      {d.inventory ? (
                        <div>
                          <span
                            className={`font-semibold ${
                              d.inventory.currentStock <= d.inventory.lowStockThreshold
                                ? 'text-red-600'
                                : 'text-slate-900'
                            }`}
                          >
                            {d.inventory.currentStock} / {d.inventory.capacity}
                          </span>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="text-slate-900 font-medium">
                        {d.totalSuccessfulPayments} paid • {d.totalProductsDispensed} dispensed
                      </p>
                      <p className="text-[11px] text-red-600">
                        {d.failedDispensingCount} failed dispenses
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      {d.lastTransaction ? (
                        <div>
                          <p className="font-mono text-[11px] text-slate-800">
                            {d.lastTransaction.transactionRef}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatInrFromPaise(d.lastTransaction.amountPaise)} •{' '}
                            {d.lastTransaction.status}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">None yet</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        {canWriteInventory && (
                          <button
                            title="Refill Inventory"
                            onClick={() => setRefillDevice(d)}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                          >
                            <PackagePlus className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canWriteDevices && (
                          <button
                            title={d.isActive ? 'Deactivate Device' : 'Activate Device'}
                            onClick={() => toggleActive(d)}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canManageCreds && (
                          <>
                            <button
                              title="Rotate ESP32 Credentials"
                              onClick={() => rotateCreds(d)}
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            <button
                              title="Revoke ESP32 Credentials"
                              onClick={() => revokeCreds(d)}
                              className="p-1.5 rounded-lg border border-amber-200 hover:bg-amber-50 text-amber-700"
                            >
                              <ShieldAlert className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {canWriteDevices && (
                          <button
                            title="Retire Device"
                            onClick={() => retireDevice(d)}
                            className="p-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!canWriteDevices && !canManageCreds && !canWriteInventory && (
                          <span className="text-[11px] text-slate-400">Read-only</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Register Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleRegister}
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h2 className="text-base font-bold text-slate-900">Register New Sanitary Pad Dispenser</h2>
            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">
                {error}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Device ID</label>
                <input
                  required
                  value={form.deviceCode}
                  onChange={(e) => setForm({ ...form, deviceCode: e.target.value })}
                  placeholder="SPD001"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Block A Restroom"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
                <input
                  required
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="Girls Hostel Wing 1"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Floor / Zone</label>
                <input
                  value={form.floorOrZone}
                  onChange={(e) => setForm({ ...form, floorOrZone: e.target.value })}
                  placeholder="2nd Floor"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product</label>
                <select
                  value={form.productId}
                  onChange={(e) => setForm({ ...form, productId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Price (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={form.priceInr}
                  onChange={(e) => setForm({ ...form, priceInr: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Initial Stock</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={form.initialStock}
                  onChange={(e) => setForm({ ...form, initialStock: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Register &amp; Generate Credentials
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Refill Modal */}
      {refillDevice && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={submitRefill}
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              Refill Inventory: {refillDevice.deviceCode}
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Units Added</label>
              <input
                type="number"
                min="1"
                required
                value={refillUnits}
                onChange={(e) => setRefillUnits(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <input
                value={refillNotes}
                onChange={(e) => setRefillNotes(e.target.value)}
                placeholder="Restocked batch #12"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefillDevice(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Save Refill
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
