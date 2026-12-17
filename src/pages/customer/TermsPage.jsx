import React from 'react';
import { Link } from 'react-router-dom';
import { FileCheck2 } from 'lucide-react';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-6 text-[#082B61]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#2563EB]">
            <FileCheck2 size={22} />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tight">Terms of Service</h1>
            <p className="text-xs font-medium text-slate-500">NimuFly Global Visa & Documentation Services</p>
          </div>
        </div>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61]">1. Visa & Documentation Facilitation</h2>
          <p>
            NimuFly provides private visa application preparation, document review, travel itinerary reservation, and
            business documentation assistance. Visa approval decisions remain solely at the discretion of the respective
            embassy, consulate, or government immigration authority.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61]">2. Fee Structure & Two-Stage Payments</h2>
          <p>
            Visa orders separate official government/embassy fees (collected upfront for submission) from NimuFly assistance
            service fees (payable after visa issuance before unlocking issued visa PDFs). Documentation and flight itinerary
            services are billed upfront at order submission according to the displayed package breakdown.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-600 leading-relaxed">
          <h2 className="text-base font-extrabold text-[#082B61]">3. Accuracy of Applicant Information</h2>
          <p>
            Customers are responsible for verifying extracted passport details, personal dates, and uploaded documents before
            confirming submission. Refer to our{' '}
            <Link to="/privacy" className="text-[#2563EB] font-bold hover:underline">Privacy Policy</Link> or{' '}
            <Link to="/contact" className="text-[#2563EB] font-bold hover:underline">Support</Link> for assistance.
          </p>
        </section>
      </div>
    </div>
  );
}
