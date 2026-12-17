import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Lock, FileText } from 'lucide-react';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-6 text-[#082B61]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#2563EB]">
            <ShieldCheck size={22} />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tight">Privacy Policy</h1>
            <p className="text-xs font-medium text-slate-500">NimuFly Global Visa & Documentation Services</p>
          </div>
        </div>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61] flex items-center gap-2">
            <Lock size={16} className="text-[#2563EB]" /> 1. Information We Collect
          </h2>
          <p>
            To process visa assistance applications, travel documentation requests, and itinerary bookings, NimuFly collects
            traveller identity details, passport bio/back scans, passport-sized photographs, contact phone numbers, and
            supporting documentation strictly required by the selected destination or service.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61] flex items-center gap-2">
            <FileText size={16} className="text-[#2563EB]" /> 2. Private Document Storage & Security
          </h2>
          <p>
            Uploaded passport scans, photographs, supporting records, and issued visa PDFs are stored in private encrypted
            object storage with short-lived authenticated access URLs and strict account-ownership verification. Sensitive
            access credentials and passport files are never persisted in browser localStorage.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61]">3. Payments & Authentication</h2>
          <p>
            Payments are processed exclusively via Razorpay using server-verified pricing snapshots. Mobile OTP verification
            is used to protect checkout submissions and manage your NimuFly order history under one unified account.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61]">4. Support & Data Inquiries</h2>
          <p>
            For questions regarding document privacy or order records, please reach out through the{' '}
            <Link to="/contact" className="text-[#2563EB] font-bold hover:underline">Contact & Support</Link> page.
          </p>
        </section>
      </div>
    </div>
  );
}
