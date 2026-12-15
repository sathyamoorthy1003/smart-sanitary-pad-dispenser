'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, QrCode, ShieldCheck, Cpu, LayoutDashboard } from 'lucide-react';

export default function HomePage() {
  const router = useRouter();
  const [deviceCode, setDeviceCode] = useState('SPD001');

  function handleScanGo(e: React.FormEvent) {
    e.preventDefault();
    if (deviceCode.trim()) {
      router.push(`/pay/${encodeURIComponent(deviceCode.trim().toUpperCase())}`);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-sm">
              SPD
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">SanitaryCare IoT</p>
              <p className="text-xs text-slate-500">Smart Dispenser &amp; QR Payment Platform</p>
            </div>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
          >
            <LayoutDashboard className="h-4 w-4" />
            Admin Dashboard
          </Link>
        </div>
      </header>

      <main className="flex-1 mx-auto max-w-6xl w-full px-6 py-12 grid gap-8 lg:grid-cols-2 items-center">
        <div className="space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Server-Verified Razorpay + ESP32 IoT Dispensing
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
            Automated Sanitary Pad Dispensing with Dynamic QR Payments
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Scan a dispenser QR code, pay the exact configured price via UPI or Razorpay Checkout,
            and receive an instant sensor-verified dispense—monitored centrally across hundreds of
            ESP32 machines.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <QrCode className="h-5 w-5 text-slate-800 mb-2" />
              <p className="text-sm font-semibold text-slate-900">Dynamic QR Orders</p>
              <p className="text-xs text-slate-500 mt-1">
                Per-transaction Razorpay orders locked to authoritative DB pricing.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <Cpu className="h-5 w-5 text-slate-800 mb-2" />
              <p className="text-sm font-semibold text-slate-900">ESP32 Telemetry</p>
              <p className="text-xs text-slate-500 mt-1">
                MQTT &amp; HTTPS feedback with IR chute &amp; movement sensor checks.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <ShieldCheck className="h-5 w-5 text-slate-800 mb-2" />
              <p className="text-sm font-semibold text-slate-900">Idempotent Safety</p>
              <p className="text-xs text-slate-500 mt-1">
                HMAC verification &amp; 1-to-1 dispense locking prevents double delivery.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Customer Dispenser Entry</h2>
            <p className="text-sm text-slate-500 mt-1">
              Enter a registered dispenser code (or scan its QR sticker) to open its live payment
              screen.
            </p>
          </div>

          <form onSubmit={handleScanGo} className="space-y-4">
            <div>
              <label htmlFor="deviceCode" className="block text-xs font-medium text-slate-700 mb-1.5">
                Dispenser Device ID
              </label>
              <input
                id="deviceCode"
                type="text"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value)}
                placeholder="e.g. SPD001"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono uppercase focus:border-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              <span>Open Dispenser Payment Page</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="border-t border-slate-100 pt-4 flex items-center justify-between text-xs text-slate-500">
            <span>Operator or Accountant?</span>
            <Link href="/login" className="font-semibold text-slate-900 hover:underline">
              Sign in to Admin Console →
            </Link>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <p>© {new Date().getFullYear()} SanitaryCare IoT. Razorpay-Verified Automated Dispensing.</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/privacy" className="hover:text-slate-900">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:text-slate-900">
              Terms &amp; Conditions
            </Link>
            <Link href="/refund-policy" className="hover:text-slate-900">
              Cancellation &amp; Refund Policy
            </Link>
            <Link href="/contact" className="hover:text-slate-900">
              Contact Us
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
