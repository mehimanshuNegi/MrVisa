import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, Mail, ArrowRight } from 'lucide-react';
import { settingsService } from '../../services';
import { DEFAULT_SITE_SETTINGS } from '../../constants/legalDefaults';

const CANONICAL_POLICY_PATHS = {
  privacyPolicy: '/privacy-policy',
  termsAndConditions: '/terms-and-conditions',
  refundPolicy: '/refund-policy',
  disclaimer: '/disclaimer'
};

export default function LegalPolicyView({ policyKey, highlightCallout = null }) {
  const [settings, setSettings] = useState(DEFAULT_SITE_SETTINGS);

  useEffect(() => {
    let active = true;
    settingsService.getPublicSettings().then((data) => {
      if (active && data) setSettings(data);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const canonicalPath = CANONICAL_POLICY_PATHS[policyKey];
    if (!canonicalPath || typeof document === 'undefined' || typeof window === 'undefined') return;
    const href = `${window.location.origin}${canonicalPath}`;
    let linkEl = document.querySelector('link[rel="canonical"]');
    const created = !linkEl;
    if (!linkEl) {
      linkEl = document.createElement('link');
      linkEl.setAttribute('rel', 'canonical');
      document.head.appendChild(linkEl);
    }
    const prevHref = linkEl.getAttribute('href');
    linkEl.setAttribute('href', href);
    return () => {
      if (created && linkEl.parentNode) {
        linkEl.parentNode.removeChild(linkEl);
      } else if (prevHref) {
        linkEl.setAttribute('href', prevHref);
      }
    };
  }, [policyKey]);

  const policy = settings?.legalPolicies?.[policyKey] || DEFAULT_SITE_SETTINGS.legalPolicies[policyKey];
  const business = settings?.businessInfo || DEFAULT_SITE_SETTINGS.businessInfo;
  const isDraft = policy?.status !== 'PUBLISHED';

  return (
    <div className="bg-[#F8FAFC] min-h-screen text-[#082B61] py-12 sm:py-16">
      <div className="max-w-4xl mx-auto px-6 lg:px-8 space-y-6">
        <div className="bg-white rounded-3xl p-7 sm:p-11 border border-slate-200/80 shadow-xs space-y-6">
          <div className="space-y-2 border-b border-slate-100 pb-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold text-[#1479F5] uppercase tracking-wider">
                <ShieldCheck size={15} />
                <span>{business.legalName || 'NimuFly Enterprises'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  Version {policy.version || '1.0-draft'}
                </span>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                    isDraft
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {isDraft ? 'Draft — Pending Final Approval' : 'Published'}
                </span>
              </div>
            </div>

            <h1 className="text-3xl sm:text-4xl font-black text-[#082B61] tracking-tight">
              {policy.title}
            </h1>
            <p className="text-xs font-medium text-slate-500">
              Effective Date: {policy.effectiveDate || 'Pending final owner confirmation'}
            </p>
          </div>

          {policy.notice && (
            <div
              className={`p-4 rounded-2xl border flex items-start gap-3 text-xs sm:text-sm leading-relaxed ${
                isDraft
                  ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                  : 'bg-blue-50/70 border-blue-200 text-[#082B61]'
              }`}
            >
              <AlertTriangle size={18} className={`shrink-0 mt-0.5 ${isDraft ? 'text-amber-600' : 'text-[#2563EB]'}`} />
              <span>{policy.notice}</span>
            </div>
          )}

          {highlightCallout && (
            <div className="p-5 rounded-2xl bg-[#082B61] text-white text-sm sm:text-base font-bold leading-relaxed shadow-xs">
              {highlightCallout}
            </div>
          )}

          <div className="space-y-6 text-slate-700 text-sm sm:text-[15px] leading-relaxed">
            {(policy.sections || []).map((sec, idx) => (
              <section key={idx} className="space-y-2">
                <h2 className="text-lg font-extrabold text-[#082B61]">{sec.heading}</h2>
                <p className="whitespace-pre-line">{sec.body}</p>
              </section>
            ))}
          </div>

          {/* Business & Privacy/Grievance Contact Summary */}
          <div className="pt-6 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/70 rounded-2xl p-5">
            <div className="space-y-1 text-xs text-slate-600">
              <p className="font-extrabold text-[#082B61] text-sm">
                {business.legalName || 'NimuFly Enterprises'}
              </p>
              <p className="inline-flex items-center gap-1.5">
                <Mail size={13} className="text-[#2563EB]" />
                <span>Support & Grievance Contact: {business.grievanceEmail || business.email || 'support@nimufly.com'}</span>
              </p>
              {business.address && <p>Address: {business.address}</p>}
            </div>

            <Link
              to="/contact"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white border border-slate-200 hover:border-[#2563EB] text-xs font-bold text-[#082B61] shrink-0"
            >
              <span>Contact & Grievance Desk</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
