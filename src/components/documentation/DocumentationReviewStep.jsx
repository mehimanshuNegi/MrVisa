import React from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  AlertCircle,
  Edit3,
  FileText,
  Lock,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import { maskSensitiveDetailValue } from '../../utils/documentationEngine';
import { documentService } from '../../services/documentService';

function formatSummaryValue(field, rawValue) {
  if (rawValue === undefined || rawValue === null) return '—';
  const effective = field?.isSensitive ? maskSensitiveDetailValue(rawValue) : rawValue;

  if (Array.isArray(effective)) {
    const clean = effective.map((v) => String(v || '').trim()).filter(Boolean);
    return clean.length > 0 ? clean.join(', ') : '—';
  }
  if (typeof effective === 'boolean') {
    return effective ? 'Yes' : 'No';
  }
  if (typeof effective === 'object') {
    if (effective.startDate || effective.endDate) {
      return `${effective.startDate || '—'} to ${effective.endDate || '—'}`;
    }
    if (effective.text !== undefined) {
      return effective.text || '—';
    }
    const entries = Object.entries(effective)
      .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`);
    return entries.length > 0 ? entries.join(' • ') : '—';
  }
  return String(effective).trim() || '—';
}

export default function DocumentationReviewStep({
  service,
  applicant,
  visibleDetailFields = [],
  details = {},
  uploadedDocsList = [],
  quote = null,
  publicSettings = null,
  consentState = {},
  onConsentChange,
  checkoutSessionId,
  configOrPriceChangeNotice = null,
  onAcceptUpdatedConfig,
  onEditStep,
  errorMessage = '',
  isSubmitting = false
}) {
  const govFee = quote?.governmentFee ?? service?.governmentFee ?? 0;
  const svcFee = quote?.serviceFee ?? service?.serviceFee ?? 0;
  const addFee = quote?.additionalCharges ?? service?.additionalCharges ?? 0;
  const totalAmount = quote?.totalAmount ?? (govFee + svcFee + addFee);

  const hasSensitiveItems =
    visibleDetailFields.some((f) => f.isSensitive) ||
    uploadedDocsList.some((d) => /pan|aadhaa?r|passport|bank|cheque/i.test(`${d.documentType} ${d.name}`));

  const policies = publicSettings?.legalPolicies || {};
  const termsVer = policies?.termsAndConditions?.version || '1.0-draft';
  const privacyVer = policies?.privacyPolicy?.version || '1.0-draft';
  const refundVer = policies?.refundPolicy?.version || '1.0-draft';
  const hasDraftPolicies =
    policies?.refundPolicy?.status !== 'PUBLISHED' ||
    policies?.termsAndConditions?.status !== 'PUBLISHED' ||
    policies?.privacyPolicy?.status !== 'PUBLISHED';

  const handlePreview = async (doc) => {
    try {
      const url = await documentService.getDocumentPreviewUrl(doc, '', {
        checkoutSessionId,
        mode: 'preview'
      });
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      // ignore preview error
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
          Review & Payment
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Verify your entered details, uploaded files, and itemized fees before mobile verification and checkout.
        </p>
      </div>

      {configOrPriceChangeNotice && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
          <div className="flex items-start gap-2.5 text-amber-900">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-amber-600" />
            <div className="text-sm">
              <p className="font-bold">Service configuration or pricing updated</p>
              <p className="mt-0.5 text-xs text-amber-800">{configOrPriceChangeNotice}</p>
            </div>
          </div>
          {onAcceptUpdatedConfig && (
            <button
              type="button"
              onClick={onAcceptUpdatedConfig}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-xs font-bold text-white cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Review Updated Service & Continue</span>
            </button>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-700">
          <AlertCircle size={17} className="shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Applicant & Service Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200/80 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#082B61]">Applicant & Service Summary</h3>
          <button
            type="button"
            onClick={() => onEditStep(0)}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#082B61] cursor-pointer"
          >
            <Edit3 size={13} />
            <span>Edit Details</span>
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Service</p>
            <p className="font-bold text-[#082B61] mt-0.5">{service?.title}</p>
            <p className="text-xs text-slate-500 mt-0.5">Est. Turnaround: {service?.processingTime || '24–48 Hours'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Applicant</p>
            <p className="font-bold text-[#0F172A] mt-0.5">{applicant?.name || '—'}</p>
            <p className="text-xs text-slate-600 mt-0.5">
              {applicant?.phone || '—'} {applicant?.email ? `• ${applicant.email}` : ''}
            </p>
          </div>
        </div>

        {visibleDetailFields.length > 0 && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
            {visibleDetailFields.map((field) => {
              const rawVal = details[field.fieldId];
              const display = formatSummaryValue(field, rawVal);
              if (display === '—' && !field.required) return null;
              return (
                <div key={field.fieldId} className="min-w-0">
                  <p className="text-xs font-semibold text-slate-500">
                    {field.title}
                    {field.isSensitive && (
                      <span className="ml-1.5 text-[10.5px] font-medium text-emerald-700">(Masked)</span>
                    )}
                  </p>
                  <p className="text-[13.5px] font-medium text-[#0F172A] mt-0.5 break-words">{display}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Uploaded Documents Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200/80 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#082B61]">
            Uploaded Documents ({uploadedDocsList.length})
          </h3>
          <button
            type="button"
            onClick={() => onEditStep(1)}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#082B61] cursor-pointer"
          >
            <Edit3 size={13} />
            <span>Edit Documents</span>
          </button>
        </div>

        <div className="p-5">
          {uploadedDocsList.length === 0 ? (
            <p className="text-xs text-slate-500">No files attached for this submission.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {uploadedDocsList.map((doc) => (
                <li key={doc.requirementKey || doc.storageKey} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0F172A] truncate">{doc.documentType}</p>
                      <p className="text-xs text-slate-500 truncate">{doc.originalFilename || doc.name}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePreview(doc)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#082B61] shrink-0 cursor-pointer"
                  >
                    <FileText size={13} />
                    <span>View</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Pricing & Cancellation Notice */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-bold text-[#082B61]">Itemized Fee Breakdown (Full Upfront Payment)</h3>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between text-slate-600">
            <span>Government / Authority Fee</span>
            <span className="font-semibold text-[#0F172A]">₹{Number(govFee).toLocaleString('en-IN')}</span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>NimuFly Service Fee</span>
            <span className="font-semibold text-[#0F172A]">₹{Number(svcFee).toLocaleString('en-IN')}</span>
          </div>
          {addFee > 0 && (
            <div className="flex items-center justify-between text-slate-600">
              <span>Additional Charges</span>
              <span className="font-semibold text-[#0F172A]">₹{Number(addFee).toLocaleString('en-IN')}</span>
            </div>
          )}
          <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between">
            <span className="font-black text-[#082B61]">Total Payable</span>
            <span className="text-lg font-black text-[#082B61]">₹{Number(totalAmount).toLocaleString('en-IN')}</span>
          </div>
        </div>
        <p className="text-xs text-slate-500 pt-1 leading-relaxed">
          Documentation requests use full upfront payment prior to specialist preparation. Please review our{' '}
          <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-semibold hover:underline">
            Cancellation & Refund Policy
          </Link>{' '}
          ({policies?.refundPolicy?.status === 'PUBLISHED' ? `v${refundVer}` : 'Draft — pending final owner rules'}).
        </p>
      </div>

      {/* Explicit Un-Preselected Legal Consents */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[#082B61]">
            <ShieldCheck size={17} className="text-[#2563EB]" />
            <span>Terms, Privacy & Authorization</span>
          </div>
          {hasDraftPolicies && (
            <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
              Policies in Draft Review
            </span>
          )}
        </div>

        <label className="flex items-start gap-2.5 cursor-pointer text-xs sm:text-[13px] text-slate-700 leading-relaxed">
          <input
            type="checkbox"
            checked={Boolean(consentState.termsAccepted)}
            onChange={(e) => onConsentChange('termsAccepted', e.target.checked)}
            className="mt-1 w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
          />
          <span>
            I confirm that all information provided is genuine and accurate, and I accept NimuFly’s{' '}
            <Link to="/terms-and-conditions" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-semibold hover:underline">
              Terms & Conditions
            </Link>{' '}
            (v{termsVer}),{' '}
            <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-semibold hover:underline">
              Privacy Policy
            </Link>{' '}
            (v{privacyVer}), and{' '}
            <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-semibold hover:underline">
              Refund & Cancellation Policy
            </Link>
            . <span className="text-red-500 font-bold">*</span>
          </span>
        </label>

        {hasSensitiveItems && (
          <label className="flex items-start gap-2.5 cursor-pointer text-xs sm:text-[13px] text-slate-700 leading-relaxed">
            <input
              type="checkbox"
              checked={Boolean(consentState.dataProcessingAccepted)}
              onChange={(e) => onConsentChange('dataProcessingAccepted', e.target.checked)}
              className="mt-1 w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>
              I consent to NimuFly Enterprises processing my uploaded identity, passport, financial, and business compliance records strictly to prepare and deliver the requested documentation service.{' '}
              <span className="text-red-500 font-bold">*</span>
            </span>
          </label>
        )}

        <p className="flex items-center gap-1.5 text-[11.5px] text-slate-500 pt-0.5">
          <Lock size={12} className="text-slate-400 shrink-0" />
          <span>Consent version timestamps are recorded securely on the server upon submission.</span>
        </p>
      </div>
    </div>
  );
}
