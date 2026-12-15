import Link from 'next/link';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 space-y-5">
        <Link href="/" className="text-xs font-medium text-slate-500 hover:text-slate-900">
          ← Back to SanitaryCare IoT
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Privacy Policy</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          SanitaryCare IoT respects your privacy. When you scan a dispenser QR code and complete a
          UPI or card payment via Razorpay, payment credentials are processed directly by Razorpay
          under PCI-DSS security standards. We do not store card numbers, UPI PINs, or bank
          account details on our servers.
        </p>
        <h2 className="text-base font-semibold text-slate-900">Information We Retain</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          We store transaction references, Razorpay order/payment IDs, timestamps, dispenser device
          identifiers, and dispensing sensor confirmation logs solely for transaction verification,
          automated product dispensing, financial reconciliation, and customer refund support.
        </p>
        <h2 className="text-base font-semibold text-slate-900">Contact</h2>
        <p className="text-sm text-slate-600">
          For privacy questions, please reach out via our{' '}
          <Link href="/contact" className="text-slate-900 underline">
            Contact page
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
