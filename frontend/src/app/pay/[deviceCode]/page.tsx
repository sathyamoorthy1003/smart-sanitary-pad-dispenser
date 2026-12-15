'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Loader2,
  MapPin,
  Package,
  QrCode,
  RefreshCw,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { createCustomerSocket } from '@/lib/socket';
import { formatInrFromPaise } from '@/lib/format';
import {
  CreateOrderResponse,
  RazorpayCheckoutButton,
  VerifyPaymentResponse,
} from '@/components/RazorpayCheckoutButton';

interface PublicDeviceInfo {
  deviceCode: string;
  name: string;
  location: string;
  floorOrZone?: string | null;
  isActive: boolean;
  isOnline: boolean;
  status: string;
  inStock: boolean;
  remainingStock: number | null;
  product: {
    name: string;
    description?: string | null;
    unitLabel: string;
  };
  pricePaise: number;
  priceInr: number;
  currency: string;
}

interface SessionStatusResponse {
  sessionId: string;
  sessionStatus: string;
  expiresAt: string;
  payment: {
    transactionId: string;
    transactionRef: string;
    status: string;
    razorpayPaymentId?: string | null;
    reconciliationNeeded: boolean;
    failureReason?: string | null;
  } | null;
  dispensing: {
    commandId: string;
    status: string;
    sensorConfirmed: boolean;
    collectionConfirmed: boolean;
    failureReason?: string | null;
  } | null;
}

export default function CustomerPayPage() {
  const params = useParams<{ deviceCode: string }>();
  const deviceCode = decodeURIComponent(params.deviceCode || '');

  const [device, setDevice] = useState<PublicDeviceInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeOrder, setActiveOrder] = useState<CreateOrderResponse | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [dispenseStatus, setDispenseStatus] = useState<string | null>(null);
  const [dispenseMessage, setDispenseMessage] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);

  const loadDevice = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<{ device: PublicDeviceInfo }>(
        `/api/public/devices/${encodeURIComponent(deviceCode)}`,
        { skipAuth: true }
      );
      setDevice(data.device);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Dispenser not available');
    } finally {
      setLoading(false);
    }
  }, [deviceCode]);

  useEffect(() => {
    if (deviceCode) loadDevice();
  }, [deviceCode, loadDevice]);

  // Real-time WebSocket subscription + polling fallback once an order/session exists
  useEffect(() => {
    if (!activeOrder?.sessionId) return;

    const socket = createCustomerSocket(activeOrder.sessionId);
    socket.emit('subscribe:session', activeOrder.sessionId);
    if (activeOrder.order_id) {
      socket.emit('subscribe:order', activeOrder.order_id);
    }

    socket.on('payment:updated', (payload: { status?: string }) => {
      if (payload.status) setPaymentStatus(payload.status);
    });

    socket.on('dispense:updated', (payload: { dispenseStatus?: string; message?: string }) => {
      if (payload.dispenseStatus) setDispenseStatus(payload.dispenseStatus);
      if (payload.message) setDispenseMessage(payload.message);
    });

    socket.on('session:expired', () => {
      setPaymentStatus('EXPIRED');
      setFlowError('Payment session expired. Please initiate a new transaction.');
    });

    const interval = setInterval(async () => {
      try {
        const st = await apiFetch<SessionStatusResponse>(
          `/api/public/sessions/${activeOrder.sessionId}/status`,
          { skipAuth: true }
        );
        if (st.payment?.status) setPaymentStatus(st.payment.status);
        if (st.dispensing?.status) {
          setDispenseStatus(st.dispensing.status);
          if (st.dispensing.status === 'DISPENSED_CONFIRMED') {
            setDispenseMessage('Product Dispensed Successfully! Please collect your pad.');
          } else if (st.dispensing.status === 'DISPENSED_COLLECTION_NOT_CONFIRMED') {
            setDispenseMessage('Product Dispensed – Collection Not Confirmed');
          } else if (st.dispensing.status === 'FAILED') {
            setDispenseMessage(
              st.dispensing.failureReason || 'Dispensing failed. Support/refund flagged.'
            );
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);

    return () => {
      clearInterval(interval);
      socket.disconnect();
    };
  }, [activeOrder]);

  function handleOrderCreated(order: CreateOrderResponse) {
    setActiveOrder(order);
    setPaymentStatus('PAYMENT_PENDING');
    setDispenseStatus(null);
    setDispenseMessage(null);
    setFlowError(null);
  }

  function handlePaymentVerified(result: VerifyPaymentResponse) {
    setPaymentStatus(result.status || 'PAID');
    setDispenseStatus(result.dispenseStatus || 'DISPATCHED');
    setDispenseMessage('Payment verified! Sending dispensing authorization to machine...');
  }

  function resetTransaction() {
    setActiveOrder(null);
    setPaymentStatus(null);
    setDispenseStatus(null);
    setDispenseMessage(null);
    setFlowError(null);
    loadDevice();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="h-7 w-7 animate-spin text-slate-900" />
          <p className="text-sm font-medium">Connecting to dispenser {deviceCode}...</p>
        </div>
      </div>
    );
  }

  if (loadError || !device) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-sm w-full rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <XCircle className="h-10 w-10 text-red-500 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Dispenser Unavailable</h1>
          <p className="text-sm text-slate-600">{loadError || 'Unable to load dispenser.'}</p>
          <button
            onClick={loadDevice}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const isDispenseDone =
    dispenseStatus === 'DISPENSED_CONFIRMED' ||
    dispenseStatus === 'DISPENSED_COLLECTION_NOT_CONFIRMED';
  const isDispenseFailed =
    dispenseStatus === 'FAILED' || dispenseStatus === 'CANCELLED' || dispenseStatus === 'EXPIRED';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {/* Header */}
        <div className="bg-slate-900 px-6 py-5 text-white flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
              Smart Sanitary Pad Dispenser
            </p>
            <h1 className="text-xl font-bold mt-0.5 font-mono">{device.deviceCode}</h1>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              device.isOnline && device.isActive
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-red-500/20 text-red-300'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                device.isOnline && device.isActive ? 'bg-emerald-400' : 'bg-red-400'
              }`}
            />
            {device.isOnline && device.isActive ? 'Online' : 'Offline'}
          </span>
        </div>

        <div className="p-6 space-y-5">
          {/* Location & Product */}
          <div className="flex items-start gap-3 text-sm text-slate-600">
            <MapPin className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-slate-900">{device.location}</p>
              {device.floorOrZone ? (
                <p className="text-xs text-slate-500">{device.floorOrZone}</p>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center">
                <Package className="h-5 w-5 text-slate-700" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">{device.product.name}</p>
                <p className="text-xs text-slate-500">{device.product.unitLabel}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-slate-900">
                {formatInrFromPaise(device.pricePaise)}
              </p>
              <p className="text-[11px] text-slate-500">Exact price</p>
            </div>
          </div>

          {/* Availability Warnings */}
          {(!device.isOnline || !device.isActive) && !paymentStatus && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex items-start gap-3 text-red-800">
              <WifiOff className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-semibold">Dispenser Currently Offline</p>
                <p>
                  This machine is not connected to the cloud right now. Payment is disabled to
                  protect your money.
                </p>
              </div>
            </div>
          )}

          {!device.inStock && !paymentStatus && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-amber-800">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-semibold">Out of Stock</p>
                <p>This dispenser currently has 0 units available.</p>
              </div>
            </div>
          )}

          {/* Active Payment & Dispensing Tracker */}
          {paymentStatus === 'PAID' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">Payment Verified</p>
                  <p className="text-xs text-emerald-700">
                    Ref: <span className="font-mono">{activeOrder?.transactionRef}</span>
                  </p>
                </div>
              </div>

              <div
                className={`rounded-xl border p-4 space-y-2 ${
                  isDispenseDone
                    ? 'border-emerald-200 bg-emerald-50'
                    : isDispenseFailed
                      ? 'border-red-200 bg-red-50'
                      : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {isDispenseDone ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : isDispenseFailed ? (
                    <XCircle className="h-5 w-5 text-red-600" />
                  ) : (
                    <Loader2 className="h-5 w-5 animate-spin text-amber-600" />
                  )}
                  <p className="text-sm font-semibold text-slate-900">
                    {dispenseStatus === 'DISPENSED_CONFIRMED'
                      ? 'Product Dispensed'
                      : dispenseStatus === 'DISPENSED_COLLECTION_NOT_CONFIRMED'
                        ? 'Product Dispensed – Collection Not Confirmed'
                        : isDispenseFailed
                          ? 'Dispensing Issue'
                          : 'Dispensing in Progress'}
                  </p>
                </div>
                <p className="text-xs text-slate-700">
                  {dispenseMessage || 'Waiting for ESP32 motor & sensor confirmation...'}
                </p>
              </div>

              {(isDispenseDone || isDispenseFailed) && (
                <button
                  onClick={resetTransaction}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Start Another Purchase
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {activeOrder?.razorpayQrImage && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 text-center space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Single-Use Dynamic UPI QR</span>
                  </div>
                  <img
                    src={activeOrder.razorpayQrImage}
                    alt="Dynamic Razorpay UPI QR"
                    className="mx-auto h-44 w-44 rounded-lg border border-slate-100"
                  />
                  <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1">
                    <Clock className="h-3 w-3" />
                    Valid for this transaction only ({activeOrder.transactionRef})
                  </p>
                </div>
              )}

              {flowError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {flowError}
                </div>
              )}

              <RazorpayCheckoutButton
                deviceCode={device.deviceCode}
                amountPaise={device.pricePaise}
                productName={`${device.product.name} (${device.deviceCode})`}
                description={`Dispenser ${device.deviceCode} — ${device.location}`}
                disabled={!device.isOnline || !device.isActive || !device.inStock}
                onOrderCreated={handleOrderCreated}
                onPaymentVerified={handlePaymentVerified}
                onError={(msg) => setFlowError(msg)}
              />
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5" />
              ESP32 Telemetry Active
            </span>
            <span>No hidden charges</span>
          </div>
        </div>
      </div>
    </div>
  );
}
