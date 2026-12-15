'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  LayoutDashboard,
  Package,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatInrFromPaise } from '@/lib/format';
import { RazorpayCheckoutButton } from '@/components/RazorpayCheckoutButton';

interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  unitLabel: string;
  pricePaise: number;
  priceInr: number;
  currency: string;
  sampleDeviceCode: string | null;
  sampleLocation: string | null;
}

const DEFAULT_CATALOG: CatalogProduct[] = [
  {
    id: 'default-reg',
    sku: 'SPD-PAD-REG',
    name: 'Ultra-Thin Sanitary Pad (Regular)',
    description: 'Individually sealed hygienic cotton sanitary pad.',
    unitLabel: '1 Pad',
    pricePaise: 2000,
    priceInr: 20,
    currency: 'INR',
    sampleDeviceCode: 'SPD001',
    sampleLocation: 'Academic Block A — Restroom Wing',
  },
  {
    id: 'default-xl',
    sku: 'SPD-PAD-XL',
    name: 'Overnight Sanitary Pad (XL)',
    description: 'Extra-long absorption hygienic cotton sanitary pad.',
    unitLabel: '1 Pad',
    pricePaise: 1500,
    priceInr: 15,
    currency: 'INR',
    sampleDeviceCode: null,
    sampleLocation: null,
  },
];

export default function HomePage() {
  const router = useRouter();
  const [deviceCode, setDeviceCode] = useState('SPD001');
  const [products, setProducts] = useState<CatalogProduct[]>(DEFAULT_CATALOG);
  const [checkoutSuccess, setCheckoutSuccess] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ products: CatalogProduct[] }>('/api/public/catalog', { skipAuth: true })
      .then((res) => {
        if (Array.isArray(res.products) && res.products.length > 0) {
          setProducts(res.products);
        }
      })
      .catch(() => {});
  }, []);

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

      <main className="flex-1 mx-auto max-w-6xl w-full px-6 py-10 space-y-12">
        <div className="grid gap-8 lg:grid-cols-2 items-center">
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
        </div>

        {/* Products & Pricing Catalog */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Products &amp; Pricing</h2>
              <p className="text-sm text-slate-500">
                All prices are inclusive in INR with zero hidden fees or convenience charges.
              </p>
            </div>
            <Link
              href="/pay/SPD001"
              className="text-xs font-semibold text-slate-900 hover:underline"
            >
              View Live Dispenser SPD001 →
            </Link>
          </div>

          {checkoutSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center gap-2.5 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{checkoutSuccess}</span>
            </div>
          )}

          {checkoutError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {checkoutError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {products.map((product) => (
              <div
                key={product.id}
                className="rounded-2xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5 shadow-sm"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="h-10 w-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                        <Package className="h-5 w-5 text-slate-700" />
                      </div>
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">{product.name}</h3>
                        <p className="text-xs text-slate-500">
                          SKU: {product.sku} • Unit: {product.unitLabel}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-2xl font-bold text-slate-900">
                        {formatInrFromPaise(product.pricePaise)}
                      </p>
                      <p className="text-[11px] text-slate-500">per {product.unitLabel}</p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {product.description ||
                      'Hygienically sealed sanitary pad available via automated QR-enabled dispensers.'}
                  </p>
                  {product.sampleDeviceCode && (
                    <p className="text-xs text-slate-500">
                      Available at Dispenser{' '}
                      <Link
                        href={`/pay/${encodeURIComponent(product.sampleDeviceCode)}`}
                        className="font-mono font-semibold text-slate-900 hover:underline"
                      >
                        {product.sampleDeviceCode}
                      </Link>
                      {product.sampleLocation ? ` (${product.sampleLocation})` : ''}
                    </p>
                  )}
                </div>

                <RazorpayCheckoutButton
                  amountPaise={product.pricePaise}
                  productName={product.name}
                  description={`${product.name} (${product.unitLabel})`}
                  label={`Pay ${formatInrFromPaise(product.pricePaise)} via Razorpay`}
                  onPaymentVerified={(res) => {
                    setCheckoutError(null);
                    setCheckoutSuccess(
                      `Payment verified via Razorpay${res.transactionRef ? ` (Ref: ${res.transactionRef})` : ''}.`
                    );
                  }}
                  onError={(msg) => {
                    setCheckoutSuccess(null);
                    setCheckoutError(msg);
                  }}
                />
              </div>
            ))}
          </div>
        </section>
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
