'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import { ExternalLink, QrCode } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatInrFromPaise, formatLocalDateTime } from '@/lib/format';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface DeviceItem {
  id: string;
  deviceCode: string;
  name: string;
  location: string;
  currentPricePaise: number;
  entryQrUrl?: string | null;
}

interface QrSessionRow {
  id: string;
  sessionToken: string;
  amountPaise: number;
  razorpayOrderId?: string | null;
  razorpayQrId?: string | null;
  status: string;
  expiresAt: string;
  createdAt: string;
  device: { deviceCode: string; location: string };
  transaction?: { transactionRef: string; status: string; razorpayPaymentId?: string | null } | null;
}

export default function QrCodesPage() {
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [sessions, setSessions] = useState<QrSessionRow[]>([]);

  useEffect(() => {
    apiFetch<{ devices: DeviceItem[] }>('/api/devices').then((r) => setDevices(r.devices));
    apiFetch<{ sessions: QrSessionRow[] }>('/api/qr-sessions').then((r) => setSessions(r.sessions));
  }, []);

  const appOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  return (
    <div className="space-y-8">
      {/* Permanent Device Entry QR Stickers */}
      <section className="space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Permanent Dispenser Entry QR Codes</h1>
          <p className="text-xs text-slate-500">
            Print and affix the unique entry QR on each physical dispenser. Scanning it dynamically
            fetches the latest price and creates a fresh single-use Razorpay payment session.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {devices.map((d) => {
            const url = `${appOrigin}/pay/${encodeURIComponent(d.deviceCode)}`;
            return (
              <div
                key={d.id}
                className="rounded-xl border border-slate-200 bg-white p-5 flex items-center gap-4"
              >
                <div className="p-2 rounded-lg border border-slate-100 bg-white shrink-0">
                  <QRCodeSVG value={url} size={96} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-mono font-bold text-sm text-slate-900">{d.deviceCode}</p>
                  <p className="text-xs text-slate-600 truncate">{d.location}</p>
                  <p className="text-xs font-semibold text-emerald-700">
                    Current Price: {formatInrFromPaise(d.currentPricePaise)}
                  </p>
                  <Link
                    href={`/pay/${encodeURIComponent(d.deviceCode)}`}
                    target="_blank"
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline pt-1"
                  >
                    <span>Open Customer Flow</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            );
          })}
          {devices.length === 0 && (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No devices registered yet.
            </div>
          )}
        </div>
      </section>

      {/* Dynamic Per-Transaction QR Payment Sessions */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-slate-700" />
          <h2 className="text-base font-bold text-slate-900">
            Dynamic Transaction QR Sessions ({sessions.length})
          </h2>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Session Token</th>
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Razorpay Order / QR</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Expires At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-mono text-slate-900">{s.sessionToken}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold">{s.device.deviceCode}</span>
                      <span className="text-slate-500 block">{s.device.location}</span>
                    </td>
                    <td className="px-4 py-3 font-semibold">{formatInrFromPaise(s.amountPaise)}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                      <div>Order: {s.razorpayOrderId || '—'}</div>
                      {s.razorpayQrId && <div>QR: {s.razorpayQrId}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={s.status} />
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatLocalDateTime(s.expiresAt)}</td>
                  </tr>
                ))}
                {sessions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No dynamic QR sessions created yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
