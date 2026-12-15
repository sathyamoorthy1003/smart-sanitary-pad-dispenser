import Link from 'next/link';
import { Mail, MapPin, ShieldCheck } from 'lucide-react';

export default function ContactPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 space-y-6">
        <Link href="/" className="text-xs font-medium text-slate-500 hover:text-slate-900">
          ← Back to SanitaryCare IoT
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Contact &amp; Support</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Need assistance with a dispenser transaction, refund status, or machine maintenance? Share
          your Dispenser ID (e.g., SPD001) and Transaction Reference (`TXN-...`) with our support
          team.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="rounded-xl border border-slate-200 p-4 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <Mail className="h-4 w-4" /> Support Email
            </div>
            <p className="text-slate-600">support@spddispenser.com</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-4 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <MapPin className="h-4 w-4" /> Operations
            </div>
            <p className="text-slate-600">Smart Hygiene Automation Campus Network</p>
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-2.5 text-xs text-emerald-800">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>
            All payments are processed securely via Razorpay with automated backend verification.
          </span>
        </div>
      </div>
    </div>
  );
}
