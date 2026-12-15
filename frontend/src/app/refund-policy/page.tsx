import Link from 'next/link';

export default function RefundPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 space-y-5">
        <Link href="/" className="text-xs font-medium text-slate-500 hover:text-slate-900">
          ← Back to SanitaryCare IoT
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Cancellation &amp; Refund Policy</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Because sanitary products are dispensed immediately upon payment verification, completed
          dispenses cannot be cancelled or returned once delivered.
        </p>
        <h2 className="text-base font-semibold text-slate-900">Failed Dispensing or Offline Machine</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          If your payment succeeds but the machine goes offline or hardware sensors report a failed
          dispense (no pad delivered), the transaction is automatically flagged for reconciliation
          and a full 100% refund is initiated back to your original UPI/card payment method via
          Razorpay within 5–7 business days.
        </p>
        <p className="text-sm text-slate-600">
          To request assistance with a transaction reference, visit our{' '}
          <Link href="/contact" className="text-slate-900 underline">
            Contact &amp; Support page
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
