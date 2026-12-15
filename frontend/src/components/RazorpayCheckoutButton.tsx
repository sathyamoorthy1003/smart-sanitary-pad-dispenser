'use client';

import React, { useEffect, useState } from 'react';
import { CreditCard, Loader2, ShieldCheck } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (response: { error?: { description?: string } }) => void) => void;
    };
  }
}

export interface CreateOrderResponse {
  order_id: string;
  amount: number;
  currency: string;
  sessionId?: string;
  sessionToken?: string;
  transactionId?: string;
  transactionRef?: string;
  expiresAt?: string;
  razorpayQrImage?: string | null;
}

export interface VerifyPaymentResponse {
  verified: boolean;
  transactionId?: string;
  transactionRef?: string;
  status?: string;
  dispenseCommandId?: string;
  dispenseStatus?: string;
  error?: string;
}

interface RazorpayCheckoutButtonProps {
  deviceCode?: string;
  amountPaise: number;
  productName: string;
  description?: string;
  disabled?: boolean;
  label?: string;
  onOrderCreated?: (order: CreateOrderResponse) => void;
  onPaymentVerified?: (result: VerifyPaymentResponse) => void;
  onError?: (message: string) => void;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function RazorpayCheckoutButton({
  deviceCode,
  amountPaise,
  productName,
  description,
  disabled,
  label,
  onOrderCreated,
  onPaymentVerified,
  onError,
}: RazorpayCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    loadRazorpayCheckoutScript();
  }, []);

  async function handlePay() {
    setLoading(true);
    setStatusMessage(null);

    try {
      const scriptReady = await loadRazorpayCheckoutScript();
      if (!scriptReady || !window.Razorpay) {
        throw new Error('Unable to load Razorpay Checkout SDK. Check your internet connection.');
      }

      const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
      if (!keyId) {
        throw new Error('NEXT_PUBLIC_RAZORPAY_KEY_ID is not configured.');
      }

      // STEP 1: Create dynamic order on backend (authoritative DB price when deviceCode is passed)
      const createRes = await fetch(`${API_BASE_URL}/api/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          deviceCode
            ? { deviceCode }
            : { amount: amountPaise, currency: 'INR', receipt: `rcpt_${Date.now()}` }
        ),
      });

      const orderData = (await createRes.json()) as CreateOrderResponse & { error?: string };
      if (!createRes.ok) {
        throw new Error(orderData.error || 'Failed to initialize payment order');
      }

      onOrderCreated?.(orderData);

      // STEP 2: Open Razorpay Standard Web Checkout modal
      const rzp = new window.Razorpay({
        key: keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: 'SanitaryCare Smart Dispenser',
        description: description || productName,
        order_id: orderData.order_id,
        theme: { color: '#0F172A' },
        modal: {
          ondismiss: () => {
            setLoading(false);
            const msg = 'Payment cancelled before completion.';
            setStatusMessage(msg);
            onError?.(msg);
          },
        },
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => {
          try {
            setStatusMessage('Verifying payment with server...');
            // STEP 3: Backend HMAC-SHA256 signature & Razorpay API verification
            const verifyRes = await fetch(`${API_BASE_URL}/api/verify-payment`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });

            const verifyData = (await verifyRes.json()) as VerifyPaymentResponse;
            if (!verifyRes.ok || !verifyData.verified) {
              throw new Error(verifyData.error || 'Payment verification failed');
            }

            setStatusMessage(null);
            setLoading(false);
            onPaymentVerified?.(verifyData);
          } catch (verifyErr) {
            setLoading(false);
            const msg =
              verifyErr instanceof Error ? verifyErr.message : 'Payment verification failed';
            setStatusMessage(msg);
            onError?.(msg);
          }
        },
      });

      rzp.on('payment.failed', (failureResp) => {
        setLoading(false);
        const msg = failureResp.error?.description || 'Payment failed at Razorpay gateway.';
        setStatusMessage(msg);
        onError?.(msg);
      });

      rzp.open();
    } catch (err) {
      setLoading(false);
      const msg = err instanceof Error ? err.message : 'Unable to start payment';
      setStatusMessage(msg);
      onError?.(msg);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handlePay}
        disabled={disabled || loading}
        className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-5 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Processing Secure Payment...</span>
          </>
        ) : (
          <>
            <CreditCard className="h-4 w-4" />
            <span>{label || `Pay ₹${(amountPaise / 100).toFixed(2)} via UPI / Razorpay`}</span>
          </>
        )}
      </button>

      {statusMessage && (
        <p className="text-center text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {statusMessage}
        </p>
      )}

      <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
        <span>Zero convenience fee • Verified by Razorpay &amp; Cloud Backend</span>
      </div>
    </div>
  );
}
