import React from 'react';

const STYLE_MAP: Record<string, string> = {
  // Device statuses
  ONLINE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  IDLE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OFFLINE: 'bg-slate-100 text-slate-600 border-slate-200',
  PAYMENT_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  DISPENSING: 'bg-sky-50 text-sky-700 border-sky-200',
  DISPENSED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  DISPENSING_FAILED: 'bg-red-50 text-red-700 border-red-200',
  MAINTENANCE_REQUIRED: 'bg-red-50 text-red-700 border-red-200',
  RETIRED: 'bg-slate-100 text-slate-500 border-slate-200',

  // Payment statuses
  CREATED: 'bg-slate-100 text-slate-700 border-slate-200',
  PAID: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PAYMENT_FAILED: 'bg-red-50 text-red-700 border-red-200',
  EXPIRED: 'bg-slate-100 text-slate-600 border-slate-200',
  REFUND_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  REFUNDED: 'bg-indigo-50 text-indigo-700 border-indigo-200',

  // Dispense command statuses
  QUEUED: 'bg-amber-50 text-amber-700 border-amber-200',
  DISPATCHED: 'bg-sky-50 text-sky-700 border-sky-200',
  ACKNOWLEDGED: 'bg-sky-50 text-sky-700 border-sky-200',
  DISPENSING_STARTED: 'bg-sky-50 text-sky-700 border-sky-200',
  DISPENSED_CONFIRMED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  DISPENSED_COLLECTION_NOT_CONFIRMED: 'bg-amber-50 text-amber-700 border-amber-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-red-50 text-red-700 border-red-200',

  // QR session statuses
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

const LABEL_MAP: Record<string, string> = {
  DISPENSED_COLLECTION_NOT_CONFIRMED: 'Dispensed – Collection Not Confirmed',
  DISPENSED_CONFIRMED: 'Dispensed (Sensor Confirmed)',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STYLE_MAP[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  const label = LABEL_MAP[status] || status.replace(/_/g, ' ');
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${cls}`}
    >
      {label}
    </span>
  );
}
