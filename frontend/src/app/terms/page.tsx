import Link from 'next/link';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 space-y-5">
        <Link href="/" className="text-xs font-medium text-slate-500 hover:text-slate-900">
          ← Back to SanitaryCare IoT
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Terms &amp; Conditions</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          By scanning a dispenser QR code and initiating a payment on SanitaryCare IoT, you agree to
          pay the exact displayed product price for one unit dispensed from the selected machine.
        </p>
        <h2 className="text-base font-semibold text-slate-900">Pricing &amp; Availability</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          All prices are shown in Indian Rupees (INR) before payment confirmation with zero
          customer-facing convenience fees. Payment initiation is disabled automatically if a
          dispenser is offline or out of stock.
        </p>
        <h2 className="text-base font-semibold text-slate-900">Dispensing Verification</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          Products are dispensed only after server-side Razorpay payment verification. Each
          successful payment authorizes exactly one dispense cycle.
        </p>
      </div>
    </div>
  );
}
