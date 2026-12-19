import React, { useEffect, useState } from 'react';
import {
  Building2,
  FileCheck2,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Globe
} from 'lucide-react';
import { settingsService } from '../../services';
import { DEFAULT_BUSINESS_INFO, DEFAULT_LEGAL_POLICIES } from '../../constants/legalDefaults';

const POLICY_TABS = [
  { key: 'privacyPolicy', label: 'Privacy Policy' },
  { key: 'termsAndConditions', label: 'Terms & Conditions' },
  { key: 'refundPolicy', label: 'Refund & Cancellation Policy' },
  { key: 'disclaimer', label: 'Disclaimer' }
];

export default function AdminSettingsPage() {
  const [activeTab, setActiveTab] = useState('business');
  const [selectedPolicyKey, setSelectedPolicyKey] = useState('privacyPolicy');
  const [settings, setSettings] = useState(null);
  const [businessForm, setBusinessForm] = useState(DEFAULT_BUSINESS_INFO);
  const [policyForm, setPolicyForm] = useState(DEFAULT_LEGAL_POLICIES.privacyPolicy);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const loadSettings = async () => {
    setIsLoading(true);
    try {
      const data = await settingsService.getAdminSettings({ authContext: 'admin' });
      setSettings(data);
      if (data?.businessInfo) {
        setBusinessForm({ ...DEFAULT_BUSINESS_INFO, ...data.businessInfo });
      }
      const pol = data?.legalPolicies?.[selectedPolicyKey]?.draft || DEFAULT_LEGAL_POLICIES[selectedPolicyKey];
      setPolicyForm({
        ...pol,
        sections: Array.isArray(pol.sections) ? pol.sections.map((s) => ({ ...s })) : []
      });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load settings.' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    if (!settings) return;
    const container = settings.legalPolicies?.[selectedPolicyKey];
    const source = container?.draft || DEFAULT_LEGAL_POLICIES[selectedPolicyKey];
    setPolicyForm({
      ...source,
      sections: Array.isArray(source.sections) ? source.sections.map((s) => ({ ...s })) : []
    });
  }, [selectedPolicyKey, settings]);

  const handleSaveBusinessInfo = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedback({ type: '', message: '' });
    try {
      const updated = await settingsService.updateBusinessInfo(businessForm, { authContext: 'admin' });
      setSettings(updated);
      setFeedback({ type: 'success', message: 'Business & grievance contact information saved cleanly.' });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to save business information.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSavePolicy = async (publishNow = false) => {
    setIsSaving(true);
    setFeedback({ type: '', message: '' });
    try {
      const cleanSections = (policyForm.sections || []).filter((s) => s.heading?.trim() && s.body?.trim());
      if (cleanSections.length === 0) {
        setFeedback({ type: 'error', message: 'Add at least one heading and content paragraph before saving.' });
        setIsSaving(false);
        return;
      }
      const payload = {
        title: policyForm.title,
        version: policyForm.version || '1.0',
        status: publishNow ? 'PUBLISHED' : 'DRAFT',
        isApproved: publishNow,
        effectiveDate: policyForm.effectiveDate || '',
        notice: policyForm.notice || '',
        sections: cleanSections
      };
      const updated = await settingsService.updateLegalPolicy(selectedPolicyKey, payload, { authContext: 'admin' });
      setSettings(updated);
      setFeedback({
        type: 'success',
        message: publishNow
          ? `${policyForm.title} (v${payload.version}) published to public customers!`
          : `${policyForm.title} draft saved (unpublished edits are never shown publicly).`
      });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to update legal policy.' });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="py-16 flex items-center justify-center">
        <Loader2 size={28} className="animate-spin text-[#2563EB]" />
      </div>
    );
  }

  const blockers = settings?.readinessBlockers || [];
  const activeContainer = settings?.legalPolicies?.[selectedPolicyKey];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#082B61] tracking-tight">Business & Legal Settings</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage NimuFly Enterprises business profile, grievance contact, and legal policies (with Draft vs Published isolation).
          </p>
        </div>

        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1">
          <button
            type="button"
            onClick={() => setActiveTab('business')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
              activeTab === 'business' ? 'bg-[#082B61] text-white' : 'text-slate-600'
            }`}
          >
            <Building2 size={14} />
            <span>Business Info</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('legal')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
              activeTab === 'legal' ? 'bg-[#082B61] text-white' : 'text-slate-600'
            }`}
          >
            <FileCheck2 size={14} />
            <span>Legal Policies</span>
          </button>
        </div>
      </div>

      {/* Commercial Launch Blockers Summary */}
      {blockers.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900 uppercase tracking-wide">
            <AlertTriangle size={15} className="text-amber-600" />
            <span>Pending Legal & Business Launch Blockers ({blockers.length})</span>
          </div>
          <ul className="text-xs text-amber-900 space-y-0.5 pl-6 list-disc">
            {blockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
          {!settings?.persistedInDatabase && (
            <p className="text-[11px] text-amber-800 pt-1">
              Note: Reading built-in defaults until the approved Phase 7 settings migration is executed or first setting is saved.
            </p>
          )}
        </div>
      )}

      {feedback.message && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          <span>{feedback.message}</span>
        </div>
      )}

      {activeTab === 'business' ? (
        <form onSubmit={handleSaveBusinessInfo} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Business Legal Name *</label>
              <input
                type="text"
                required
                value={businessForm.legalName}
                onChange={(e) => setBusinessForm({ ...businessForm, legalName: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Proprietor / Authorized Representative</label>
              <input
                type="text"
                value={businessForm.proprietorName}
                onChange={(e) => setBusinessForm({ ...businessForm, proprietorName: e.target.value })}
                placeholder="Pending owner configuration"
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Business Email *</label>
              <input
                type="email"
                required
                value={businessForm.email}
                onChange={(e) => setBusinessForm({ ...businessForm, email: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Support Phone Number</label>
              <input
                type="text"
                value={businessForm.phone}
                onChange={(e) => setBusinessForm({ ...businessForm, phone: e.target.value })}
                placeholder="Pending verified phone"
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">WhatsApp Number</label>
              <input
                type="text"
                value={businessForm.whatsapp}
                onChange={(e) => setBusinessForm({ ...businessForm, whatsapp: e.target.value })}
                placeholder="Optional WhatsApp support number"
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Customer Support Hours</label>
              <input
                type="text"
                value={businessForm.supportHours}
                onChange={(e) => setBusinessForm({ ...businessForm, supportHours: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold text-[#082B61] mb-1">Registered Business Address</label>
              <textarea
                rows={2}
                value={businessForm.address}
                onChange={(e) => setBusinessForm({ ...businessForm, address: e.target.value })}
                placeholder="Pending owner-confirmed business address"
                className="w-full p-2.5 rounded-lg border border-slate-200"
              />
            </div>

            <div className="sm:col-span-2 pt-3 border-t border-slate-100">
              <h3 className="text-xs font-extrabold text-[#082B61] uppercase tracking-wider mb-3">
                Grievance / Privacy Officer Contact
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={businessForm.grievanceContactName}
                  onChange={(e) => setBusinessForm({ ...businessForm, grievanceContactName: e.target.value })}
                  placeholder="Grievance contact name"
                  className="h-9 px-3 rounded-lg border border-slate-200"
                />
                <input
                  type="email"
                  value={businessForm.grievanceEmail}
                  onChange={(e) => setBusinessForm({ ...businessForm, grievanceEmail: e.target.value })}
                  placeholder="Grievance / Privacy email"
                  className="h-9 px-3 rounded-lg border border-slate-200"
                />
                <input
                  type="text"
                  value={businessForm.grievancePhone}
                  onChange={(e) => setBusinessForm({ ...businessForm, grievancePhone: e.target.value })}
                  placeholder="Grievance phone"
                  className="h-9 px-3 rounded-lg border border-slate-200"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Save size={14} />
              <span>{isSaving ? 'Saving...' : 'Save Business Info'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 text-xs">
          <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-4">
            {POLICY_TABS.map((t) => {
              const isPub = Boolean(settings?.legalPolicies?.[t.key]?.published);
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSelectedPolicyKey(t.key)}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                    selectedPolicyKey === t.key
                      ? 'bg-[#082B61] border-[#082B61] text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-[#2563EB]'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded ${
                      isPub ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/20 text-amber-700'
                    }`}
                  >
                    {isPub ? 'Published' : 'Draft'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Policy Title *</label>
              <input
                type="text"
                value={policyForm.title || ''}
                onChange={(e) => setPolicyForm({ ...policyForm, title: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Version *</label>
              <input
                type="text"
                value={policyForm.version || ''}
                onChange={(e) => setPolicyForm({ ...policyForm, version: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-[#082B61] mb-1">Effective Date</label>
              <input
                type="text"
                value={policyForm.effectiveDate || ''}
                onChange={(e) => setPolicyForm({ ...policyForm, effectiveDate: e.target.value })}
                placeholder="e.g. 20 Dec 2026"
                className="w-full h-9 px-3 rounded-lg border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-[#082B61] mb-1">Top Notice Banner (optional)</label>
            <input
              type="text"
              value={policyForm.notice || ''}
              onChange={(e) => setPolicyForm({ ...policyForm, notice: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200"
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#082B61]">Policy Sections (Plain text — HTML stripped cleanly)</span>
              <button
                type="button"
                onClick={() =>
                  setPolicyForm({
                    ...policyForm,
                    sections: [...(policyForm.sections || []), { heading: '', body: '' }]
                  })
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-white font-bold cursor-pointer"
              >
                <Plus size={12} /> Add Section
              </button>
            </div>

            {(policyForm.sections || []).map((sec, idx) => (
              <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sec.heading}
                    onChange={(e) => {
                      const next = [...policyForm.sections];
                      next[idx] = { ...sec, heading: e.target.value };
                      setPolicyForm({ ...policyForm, sections: next });
                    }}
                    placeholder={`Section ${idx + 1} heading`}
                    className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white font-bold"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPolicyForm({
                        ...policyForm,
                        sections: policyForm.sections.filter((_, i) => i !== idx)
                      })
                    }
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={sec.body}
                  onChange={(e) => {
                    const next = [...policyForm.sections];
                    next[idx] = { ...sec, body: e.target.value };
                    setPolicyForm({ ...policyForm, sections: next });
                  }}
                  placeholder="Section body text..."
                  className="w-full p-2.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <span className="text-[11px] text-slate-500">
              Live public status:{' '}
              <strong>
                {activeContainer?.published
                  ? `Published v${activeContainer.published.version}`
                  : 'Unpublished Draft (safe default shown publicly)'}
              </strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSavePolicy(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:border-[#082B61] font-bold text-[#082B61] cursor-pointer disabled:opacity-50"
              >
                <Save size={13} />
                <span>Save Draft Only</span>
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSavePolicy(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                <Globe size={13} />
                <span>Publish Policy</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
