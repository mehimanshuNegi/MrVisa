import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  FileText,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Clock,
  ShieldCheck,
  Sparkles,
  FileUp,
  ClipboardList,
  AlertCircle
} from 'lucide-react';
import { documentationService } from '../../services';
import { normalizeDocumentationField } from '../../utils/documentationEngine';

export default function DocumentationDetailPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [service, setService] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let isMounted = true;
    async function loadService() {
      setIsLoading(true);
      setError('');
      try {
        const data = await documentationService.getServiceBySlug(slug);
        if (isMounted) {
          if (data) setService(data);
          else setError(`Service '${slug}' not found.`);
        }
      } catch {
        if (isMounted) setError('Failed to load documentation service details.');
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    loadService();
    return () => {
      isMounted = false;
    };
  }, [slug]);

  const { detailFields, documentFields } = useMemo(() => {
    if (!service) return { detailFields: [], documentFields: [] };
    const reqs = Array.isArray(service.requirements)
      ? service.requirements.map((r, i) => normalizeDocumentationField(r, i)).filter((r) => r.isActive !== false)
      : [];
    return {
      detailFields: reqs.filter((r) => r.inputType !== 'file'),
      documentFields: reqs.filter((r) => r.inputType === 'file' || r.inputType === 'text-or-file')
    };
  }, [service]);

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center p-6">
        <Loader2 size={32} className="animate-spin text-[#2563EB] mb-3" />
        <p className="text-sm font-semibold text-slate-600">Loading service details...</p>
      </div>
    );
  }

  if (error || !service) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
          <AlertCircle size={32} className="text-red-500 mx-auto" />
          <h1 className="text-lg font-black text-[#082B61]">Service Not Found</h1>
          <p className="text-sm text-slate-500">{error || 'Requested service does not exist.'}</p>
          <Link
            to="/documentation"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#082B61] text-white text-xs font-bold"
          >
            <ArrowLeft size={14} />
            <span>All Documentation Services</span>
          </Link>
        </div>
      </div>
    );
  }

  const isComingSoon = Boolean(service.isComingSoon || service.slug === 'gst' || !service.isActive);
  const govFee = Number(service.governmentFee || 0);
  const svcFee = Number(service.serviceFee || 0);
  const addFee = Number(service.additionalCharges || 0);
  const totalFee = govFee + svcFee + addFee;

  return (
    <div className="bg-[#F8FAFC] min-h-screen text-[#0F172A] pb-20">
      <section className="bg-white border-b border-slate-200/80 py-7 sm:py-10">
        <div className="max-w-5xl mx-auto px-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-4">
            <Link to="/" className="hover:text-[#2563EB]">Home</Link>
            <span>/</span>
            <Link to="/documentation" className="hover:text-[#2563EB]">Documentation</Link>
            <span>/</span>
            <span className="text-[#082B61] font-bold">{service.title}</span>
          </div>

          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-[#2563EB] text-xs font-bold">
                  <FileText size={13} />
                  <span>{service.category || 'Documentation Service'}</span>
                </span>
                {isComingSoon && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                    <Clock size={12} />
                    <span>Coming Soon</span>
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                {service.title}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {service.description || service.shortDescription}
              </p>

              {!isComingSoon && (
                <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-slate-600 font-medium">
                  <span className="font-bold text-[#082B61] text-sm">
                    Total Payable: ₹{totalFee.toLocaleString('en-IN')}
                  </span>
                  {govFee > 0 && (
                    <span>(Gov Fee ₹{govFee.toLocaleString('en-IN')} + Service Fee ₹{svcFee.toLocaleString('en-IN')})</span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock size={13} className="text-slate-400" />
                    <span>{service.processingTime || '24–48 Hours'}</span>
                  </span>
                </div>
              )}

              {service.slug === 'msme' && govFee === 0 && !isComingSoon && (
                <p className="text-[11.5px] text-slate-500">
                  Official Government Udyam registration carries ₹0 statutory fee; ₹{svcFee.toLocaleString('en-IN')} covers assisted preparation and filing.
                </p>
              )}
            </div>

            <div className="shrink-0">
              {isComingSoon ? (
                <Link
                  to="/contact?ask=true"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full border border-slate-300 bg-white hover:border-[#2563EB] text-[#082B61] text-sm font-bold"
                >
                  <span>Request Updates</span>
                  <ArrowRight size={15} />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => navigate(`/documentation/${service.slug}/apply`)}
                  className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-7 py-3 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-bold shadow-sm cursor-pointer"
                >
                  <span>Start Application</span>
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {isComingSoon ? (
          <div className="bg-white border border-amber-200 rounded-2xl p-6 sm:p-8 text-center space-y-3">
            <h2 className="text-lg font-black text-[#082B61]">Service Requirements & Pricing Pending</h2>
            <p className="text-sm text-slate-600 max-w-xl mx-auto">
              GST Registration is currently marked Coming Soon until its exact compliance checklist and fee structure are finalized. Check back soon or reach out via our Contact page for inquiries.
            </p>
          </div>
        ) : (
          <>
            {service.sensitiveDataNotice && (
              <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 flex items-start gap-3">
                <ShieldCheck size={18} className="text-[#2563EB] shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-[#082B61] leading-relaxed">{service.sensitiveDataNotice}</p>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Step 1 preview: Details collected online */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <ClipboardList size={18} className="text-[#2563EB]" />
                  <h2 className="text-base font-extrabold text-[#082B61]">Information Collected Online</h2>
                </div>
                {detailFields.length === 0 ? (
                  <p className="text-xs text-slate-500">Standard applicant contact details only.</p>
                ) : (
                  <ul className="space-y-2.5 text-sm">
                    {detailFields.map((f) => {
                      const hasCondition = Boolean(f.visibilityRules?.rules?.length || f.conditionField);
                      return (
                        <li key={f.fieldId} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-b-0 last:pb-0">
                          <div>
                            <span className="font-semibold text-[#0F172A]">{f.title}</span>
                            {hasCondition && (
                              <span className="block text-[11px] text-slate-500">Conditional based on your answers</span>
                            )}
                          </div>
                          <span className={`text-[11px] font-bold shrink-0 ${f.required ? 'text-[#2563EB]' : 'text-slate-400'}`}>
                            {f.required ? 'Required' : hasCondition ? 'Conditional' : 'Optional'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Step 2 preview: Documents uploaded */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <FileUp size={18} className="text-[#2563EB]" />
                  <h2 className="text-base font-extrabold text-[#082B61]">Documents You May Upload</h2>
                </div>
                {documentFields.length === 0 ? (
                  <p className="text-xs text-slate-500">No file uploads required unless optional files are attached.</p>
                ) : (
                  <ul className="space-y-2.5 text-sm">
                    {documentFields.map((f) => {
                      const hasCondition = Boolean(f.visibilityRules?.rules?.length || f.conditionField);
                      return (
                        <li key={f.fieldId} className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 last:border-b-0 last:pb-0">
                          <div>
                            <span className="font-semibold text-[#0F172A]">{f.title}</span>
                            <span className="block text-[11px] text-slate-400">
                              {(f.acceptedFormats || ['PDF', 'JPG', 'PNG']).join(', ')} • Max {f.maxSizeMb || 25} MB
                            </span>
                          </div>
                          <span className={`text-[11px] font-bold shrink-0 ${f.required ? 'text-[#2563EB]' : 'text-slate-400'}`}>
                            {f.required ? 'Required' : hasCondition ? 'If applicable' : 'Optional'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            {Array.isArray(service.deliverables) && service.deliverables.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles size={17} className="text-[#2563EB]" />
                  <h2 className="text-sm font-extrabold text-[#082B61] uppercase tracking-wider">
                    {service.deliverablesHeader || 'What NimuFly prepares for you'}
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                  {service.deliverables.map((d, i) => (
                    <div key={i} className="flex items-start gap-2 text-slate-700">
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                      <span>{d}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {Array.isArray(service.faqs) && service.faqs.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-3">
                <h2 className="text-base font-extrabold text-[#082B61]">Frequently Asked Questions</h2>
                <div className="divide-y divide-slate-100">
                  {service.faqs.map((faq, idx) => (
                    <div key={idx} className="py-3 first:pt-1 last:pb-0">
                      <p className="text-sm font-bold text-[#082B61]">{faq.question}</p>
                      <p className="text-xs sm:text-sm text-slate-600 mt-1">{faq.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {Array.isArray(service.disclaimers) && service.disclaimers.length > 0 && (
              <div className="p-4 rounded-2xl bg-slate-100/80 border border-slate-200 text-xs text-slate-600 space-y-1">
                {service.disclaimers.map((d, i) => (
                  <p key={i}>{d}</p>
                ))}
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-[#082B61]">Ready to start your {service.title} request?</h3>
                <p className="text-xs text-slate-500 mt-0.5">Complete details, upload documents, and verify via mobile OTP at checkout.</p>
              </div>
              <button
                type="button"
                onClick={() => navigate(`/documentation/${service.slug}/apply`)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-bold cursor-pointer"
              >
                <span>Start Application</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
