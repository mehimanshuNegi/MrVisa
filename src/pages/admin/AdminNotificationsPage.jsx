import React, { useState, useEffect, useMemo } from 'react';
import {
  Bell,
  Mail,
  MessageSquare,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Save,
  Eye,
  History,
  RefreshCw,
  SlidersHorizontal,
  FileCode2,
  ListChecks,
  Lock
} from 'lucide-react';
import { notificationService } from '../../services';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Bell },
  { id: 'templates', label: 'Templates', icon: FileCode2 },
  { id: 'automation', label: 'Automation Rules', icon: SlidersHorizontal },
  { id: 'logs', label: 'Delivery Logs', icon: ListChecks }
];

const STATUS_BADGE_STYLES = {
  SENT: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  SIMULATED: 'bg-blue-50 text-[#2563EB] border-blue-200',
  PENDING: 'bg-slate-100 text-slate-600 border-slate-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
  UNCERTAIN: 'bg-amber-50 text-amber-800 border-amber-200',
  SKIPPED: 'bg-slate-50 text-slate-500 border-slate-200'
};

export default function AdminNotificationsPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [allowlistedVars, setAllowlistedVars] = useState([]);
  const [automation, setAutomation] = useState({ deliveryMode: 'SIMULATION', automationRules: [], mandatorySecurityComms: [] });
  const [logs, setLogs] = useState([]);
  const [logsPagination, setLogsPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [logFilters, setLogFilters] = useState({ channel: '', status: '', applicationRef: '' });

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  // Template editor state
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [selectedKey, setSelectedKey] = useState('');
  const [editor, setEditor] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [dltModalValues, setDltModalValues] = useState({ dltTemplateId: '', dltSenderId: '', changeNote: '' });

  const loadAll = async () => {
    setIsLoading(true);
    setFeedback({ type: '', message: '' });
    try {
      const [ov, tplRes, autoRes] = await Promise.all([
        notificationService.getOverview(),
        notificationService.getTemplates(),
        notificationService.getAutomationRules()
      ]);
      setOverview(ov);
      const list = Array.isArray(tplRes?.items) ? tplRes.items : [];
      setTemplates(list);
      setAllowlistedVars(Array.isArray(tplRes?.allowlistedVariables) ? tplRes.allowlistedVariables : []);
      setAutomation({
        deliveryMode: autoRes?.deliveryMode || 'SIMULATION',
        automationRules: Array.isArray(autoRes?.automationRules) ? autoRes.automationRules : [],
        mandatorySecurityComms: Array.isArray(autoRes?.mandatorySecurityComms) ? autoRes.mandatorySecurityComms : []
      });
      if (list.length > 0 && !selectedKey) {
        const first = list[0];
        setSelectedKey(`${first.event}:${first.serviceType}:${first.channel}`);
        setEditor({ ...first, changeNote: '' });
        setDltModalValues({
          dltTemplateId: first.dltTemplateId || '',
          dltSenderId: first.dltSenderId || '',
          changeNote: ''
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load notifications configuration.' });
    } finally {
      setIsLoading(false);
    }
  };

  const loadLogs = async (page = 1) => {
    try {
      const res = await notificationService.getDeliveryLogs({
        page,
        limit: 25,
        ...(logFilters.channel ? { channel: logFilters.channel } : {}),
        ...(logFilters.status ? { status: logFilters.status } : {}),
        ...(logFilters.applicationRef.trim() ? { applicationRef: logFilters.applicationRef.trim() } : {})
      });
      setLogs(res.items || []);
      setLogsPagination(res.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load delivery logs.' });
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (activeTab === 'logs') loadLogs(1);
  }, [activeTab]);

  const filteredTemplates = useMemo(() => {
    if (channelFilter === 'ALL') return templates;
    return templates.filter((t) => t.channel === channelFilter);
  }, [templates, channelFilter]);

  const handleSelectTemplate = (tpl) => {
    setSelectedKey(`${tpl.event}:${tpl.serviceType}:${tpl.channel}`);
    setEditor({ ...tpl, changeNote: '' });
    setDltModalValues({
      dltTemplateId: tpl.dltTemplateId || '',
      dltSenderId: tpl.dltSenderId || '',
      changeNote: ''
    });
    setPreviewData(null);
    setFeedback({ type: '', message: '' });
  };

  const handleSaveTemplate = async (e) => {
    e.preventDefault();
    if (!editor) return;
    setIsSaving(true);
    setFeedback({ type: '', message: '' });
    try {
      await notificationService.updateTemplate({
        event: editor.event,
        serviceType: editor.serviceType,
        channel: editor.channel,
        emailSubject: editor.emailSubject || '',
        emailHeading: editor.emailHeading || '',
        emailBodyHtml: editor.emailBodyHtml || '',
        smsDraftContent: editor.smsDraftContent || '',
        dltTemplateId: editor.dltTemplateId || '',
        dltSenderId: editor.dltSenderId || '',
        isEnabled: Boolean(editor.isEnabled),
        changeNote: editor.changeNote || 'Updated from admin dashboard'
      });
      const tplRes = await notificationService.getTemplates();
      const list = Array.isArray(tplRes?.items) ? tplRes.items : [];
      setTemplates(list);
      const updated = list.find((t) => `${t.event}:${t.serviceType}:${t.channel}` === selectedKey);
      if (updated) setEditor({ ...updated, changeNote: '' });
      setFeedback({
        type: 'success',
        message: editor.channel === 'SMS'
          ? 'SMS draft saved cleanly. Approved DLT content remains unchanged until explicitly re-approved.'
          : 'Email template saved and versioned cleanly.'
      });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to save template.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleApproveSms = async () => {
    if (!editor || editor.channel !== 'SMS') return;
    setIsSaving(true);
    setFeedback({ type: '', message: '' });
    try {
      await notificationService.approveSmsTemplate({
        event: editor.event,
        serviceType: editor.serviceType,
        dltTemplateId: dltModalValues.dltTemplateId,
        dltSenderId: dltModalValues.dltSenderId,
        changeNote: dltModalValues.changeNote || 'DLT approved via admin dashboard'
      });
      const tplRes = await notificationService.getTemplates();
      const list = Array.isArray(tplRes?.items) ? tplRes.items : [];
      setTemplates(list);
      const updated = list.find((t) => `${t.event}:${t.serviceType}:${t.channel}` === selectedKey);
      if (updated) setEditor({ ...updated, changeNote: '' });
      setFeedback({ type: 'success', message: 'SMS template promoted to DLT Approved.' });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to approve SMS DLT template.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handlePreview = async () => {
    if (!editor) return;
    try {
      const data = await notificationService.previewTemplate({
        event: editor.event,
        channel: editor.channel,
        emailSubject: editor.emailSubject || '',
        emailHeading: editor.emailHeading || '',
        emailBodyHtml: editor.emailBodyHtml || '',
        smsDraftContent: editor.smsDraftContent || '',
        smsApprovedContent: editor.smsApprovedContent || ''
      });
      setPreviewData(data);
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to render preview.' });
    }
  };

  const handleSaveAutomation = async () => {
    setIsSaving(true);
    setFeedback({ type: '', message: '' });
    try {
      const updated = await notificationService.updateAutomationRules({
        deliveryMode: automation.deliveryMode,
        automationRules: automation.automationRules.map((r) => ({
          event: r.event,
          emailEnabled: Boolean(r.emailEnabled),
          smsEnabled: Boolean(r.smsEnabled)
        }))
      });
      setAutomation({
        deliveryMode: updated.deliveryMode || 'SIMULATION',
        automationRules: updated.automationRules || [],
        mandatorySecurityComms: updated.mandatorySecurityComms || []
      });
      setOverview((prev) => (prev ? { ...prev, deliveryMode: updated.deliveryMode } : prev));
      setFeedback({ type: 'success', message: 'Notification automation rules saved cleanly.' });
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to save automation rules.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRetryLog = async (logId) => {
    setFeedback({ type: '', message: '' });
    try {
      await notificationService.retryDeliveryLog(logId);
      setFeedback({ type: 'success', message: 'Retry attempt completed.' });
      await loadLogs(logsPagination.page);
    } catch (err) {
      setFeedback({ type: 'error', message: err?.message || 'Retry failed.' });
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-12 flex flex-col items-center justify-center gap-3">
        <Loader2 size={28} className="text-[#2563EB] animate-spin" />
        <p className="text-sm font-semibold text-slate-600">Loading centralized notification controls...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#082B61] tracking-tight flex items-center gap-2.5">
            <Bell size={24} className="text-[#2563EB]" />
            <span>Notifications</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage MSG91 SMS drafts, DLT approvals, Resend email templates, automation rules, and delivery logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold border ${
              (overview?.deliveryMode || 'SIMULATION') === 'LIVE'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-blue-50 text-[#2563EB] border-blue-200'
            }`}
          >
            <ShieldCheck size={14} />
            <span>{(overview?.deliveryMode || 'SIMULATION') === 'LIVE' ? 'LIVE MODE' : 'SIMULATION MODE'}</span>
          </span>
          <button
            type="button"
            onClick={() => (activeTab === 'logs' ? loadLogs(logsPagination.page) : loadAll())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:border-[#2563EB] cursor-pointer"
          >
            <RefreshCw size={13} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback.message && (
        <div
          role="alert"
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-semibold flex items-center gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                active
                  ? 'bg-[#082B61] text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:border-[#2563EB]/50'
              }`}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================= OVERVIEW ================= */}
      {activeTab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* SMS Provider Card */}
            <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
                    <MessageSquare size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-[#082B61]">SMS Provider — MSG91</h2>
                    <p className="text-xs text-slate-500">Requires DLT approval for live sends</p>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                    overview.providers?.sms?.configured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {overview.providers?.sms?.configured ? 'Configured' : 'Not Connected'}
                </span>
              </div>
              {overview.providers?.sms?.missingEnvVars?.length > 0 && (
                <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-200/70">
                  Missing backend env vars: <span className="font-mono font-bold">{overview.providers.sms.missingEnvVars.join(', ')}</span>
                </p>
              )}
              <p className="text-xs text-slate-500">
                Approved DLT templates: <strong className="text-[#082B61]">{overview.approvedSmsTemplates}</strong> / {overview.totalSupportedEvents}
              </p>
            </div>

            {/* Email Provider Card */}
            <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
                    <Mail size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-[#082B61]">Email Provider — Resend</h2>
                    <p className="text-xs text-slate-500">Reuses existing Resend adapter configuration</p>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                    overview.providers?.email?.configured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {overview.providers?.email?.configured ? 'Configured' : 'Not Connected'}
                </span>
              </div>
              {overview.providers?.email?.missingEnvVars?.length > 0 && (
                <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-200/70">
                  Pending backend env vars: <span className="font-mono font-bold">{overview.providers.email.missingEnvVars.join(', ')}</span>
                </p>
              )}
              <p className="text-xs text-slate-500">
                Mode: <strong className="text-[#082B61]">{overview.deliveryMode}</strong> (never exposes API keys to the browser).
              </p>
              {overview.providers?.hostedTestModeBlocked && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 font-semibold">
                  HOSTED_TEST_MODE is active — live notification delivery is strictly locked off.
                </p>
              )}
              {!overview.providers?.hostedTestModeBlocked && !overview.providers?.liveEnvAuthorized && (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                  Requires backend env authorization <span className="font-mono font-bold">NOTIFICATION_ALLOW_LIVE_DELIVERY=true</span> before LIVE mode can be activated.
                </p>
              )}
            </div>
          </div>

          {/* Delivery Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Logs', value: overview.stats?.total || 0, color: 'text-[#082B61]' },
              { label: 'Sent (Live)', value: overview.stats?.sent || 0, color: 'text-emerald-700' },
              { label: 'Simulated', value: overview.stats?.simulated || 0, color: 'text-[#2563EB]' },
              { label: 'Failed', value: overview.stats?.failed || 0, color: 'text-red-700' },
              { label: 'Uncertain', value: overview.stats?.uncertain || 0, color: 'text-amber-700' },
              { label: 'Retry Eligible', value: overview.stats?.retryableFailed || 0, color: 'text-slate-700' }
            ].map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-2xl p-4">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">{card.label}</span>
                <span className={`text-2xl font-black mt-1 block ${card.color}`}>{card.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= TEMPLATES ================= */}
      {activeTab === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Template List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-3xl p-4 space-y-3 max-h-[760px] overflow-y-auto">
            <div className="flex gap-1.5 pb-2 border-b border-slate-100">
              {['ALL', 'EMAIL', 'SMS'].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                    channelFilter === ch ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              {filteredTemplates.map((tpl) => {
                const key = `${tpl.event}:${tpl.serviceType}:${tpl.channel}`;
                const active = key === selectedKey;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl)}
                    className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                      active
                        ? 'bg-blue-50/70 border-[#2563EB]/50'
                        : 'bg-white border-slate-200/80 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#082B61] truncate">{tpl.eventLabel}</span>
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">
                        {tpl.channel}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1.5 text-[10px] font-bold">
                      <span className={tpl.isEnabled ? 'text-emerald-700' : 'text-slate-400'}>
                        {tpl.isEnabled ? 'Enabled' : 'Disabled'}
                      </span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-500">v{tpl.version || 1}</span>
                      {tpl.channel === 'SMS' && (
                        <>
                          <span className="text-slate-300">•</span>
                          <span className={tpl.dltApprovalStatus === 'APPROVED' ? 'text-emerald-700' : 'text-amber-700'}>
                            {tpl.dltApprovalStatus || 'DRAFT'}
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Template Editor */}
          <div className="lg:col-span-8 space-y-5">
            {editor ? (
              <form onSubmit={handleSaveTemplate} className="bg-white border border-slate-200 rounded-3xl p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-lg font-black text-[#082B61]">
                      {editor.eventLabel} ({editor.channel})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">{editor.eventDescription}</p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-[#082B61] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editor.isEnabled)}
                      onChange={(e) => setEditor((p) => ({ ...p, isEnabled: e.target.checked }))}
                      className="rounded border-slate-300 text-[#2563EB]"
                    />
                    <span>Template Enabled</span>
                  </label>
                </div>

                {/* Allowlisted variables */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
                  <span className="text-[11px] font-bold text-slate-500 block mb-1.5">
                    Allowlisted safe variables (no OTP, passport numbers, payments, or private URLs allowed):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {allowlistedVars.map((v) => (
                      <code key={v} className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-[#2563EB]">
                        {`{{${v}}}`}
                      </code>
                    ))}
                  </div>
                </div>

                {editor.channel === 'EMAIL' ? (
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="tpl-email-subject" className="block text-xs font-bold text-[#082B61] mb-1">
                        Email Subject
                      </label>
                      <input
                        id="tpl-email-subject"
                        type="text"
                        value={editor.emailSubject || ''}
                        onChange={(e) => setEditor((p) => ({ ...p, emailSubject: e.target.value }))}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="tpl-email-heading" className="block text-xs font-bold text-[#082B61] mb-1">
                        Email Heading
                      </label>
                      <input
                        id="tpl-email-heading"
                        type="text"
                        value={editor.emailHeading || ''}
                        onChange={(e) => setEditor((p) => ({ ...p, emailHeading: e.target.value }))}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="tpl-email-body" className="block text-xs font-bold text-[#082B61] mb-1">
                        Email Body HTML (automatically sanitized &amp; wrapped in NimuFly branded shell)
                      </label>
                      <textarea
                        id="tpl-email-body"
                        rows={6}
                        value={editor.emailBodyHtml || ''}
                        onChange={(e) => setEditor((p) => ({ ...p, emailBodyHtml: e.target.value }))}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <span>
                        Editing SMS content updates the <strong>unapproved draft</strong> only and never silently alters live DLT-approved content.
                      </span>
                    </div>
                    <div>
                      <label htmlFor="tpl-sms-draft" className="block text-xs font-bold text-[#082B61] mb-1">
                        SMS Draft Content (Editable)
                      </label>
                      <textarea
                        id="tpl-sms-draft"
                        rows={3}
                        value={editor.smsDraftContent || ''}
                        onChange={(e) => setEditor((p) => ({ ...p, smsDraftContent: e.target.value }))}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      />
                    </div>
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#082B61]">Current DLT-Approved Content (Read-only)</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${editor.dltApprovalStatus === 'APPROVED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                          {editor.dltApprovalStatus || 'DRAFT'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{editor.smsApprovedContent || 'Not yet DLT approved.'}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                        <input
                          type="text"
                          placeholder="DLT Template ID"
                          value={dltModalValues.dltTemplateId}
                          onChange={(e) => setDltModalValues((p) => ({ ...p, dltTemplateId: e.target.value }))}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Approved Sender ID (e.g. NIMUFL)"
                          value={dltModalValues.dltSenderId}
                          onChange={(e) => setDltModalValues((p) => ({ ...p, dltSenderId: e.target.value }))}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApproveSms}
                        disabled={isSaving || !dltModalValues.dltTemplateId.trim() || !dltModalValues.dltSenderId.trim()}
                        className="px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                      >
                        Promote Draft to DLT Approved
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="tpl-change-note" className="block text-xs font-bold text-slate-600 mb-1">
                    Version Change Note (Optional)
                  </label>
                  <input
                    id="tpl-change-note"
                    type="text"
                    value={editor.changeNote || ''}
                    onChange={(e) => setEditor((p) => ({ ...p, changeNote: e.target.value }))}
                    placeholder="Reason for this update"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    <span>Save {editor.channel === 'SMS' ? 'Draft' : 'Template'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePreview}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-slate-200 text-[#082B61] text-xs font-bold hover:border-[#2563EB] cursor-pointer"
                  >
                    <Eye size={14} />
                    <span>Preview</span>
                  </button>
                </div>

                {/* Safe Preview */}
                {previewData && (
                  <div className="border-t border-slate-100 pt-4 space-y-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Safe Preview (Synthetic Data)</h3>
                    {previewData.channel === 'SMS' ? (
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-800 space-y-1.5">
                        <div><strong>Draft:</strong> {previewData.draftRendered}</div>
                        {previewData.approvedRendered && (
                          <div><strong>Approved:</strong> {previewData.approvedRendered}</div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-[#082B61]">Subject: {previewData.subjectRendered}</p>
                        <iframe
                          title="Email Template Preview"
                          sandbox=""
                          srcDoc={previewData.htmlRendered}
                          className="w-full h-96 rounded-2xl border border-slate-200 bg-slate-100"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Version History */}
                {Array.isArray(editor.versionHistory) && editor.versionHistory.length > 0 && (
                  <div className="border-t border-slate-100 pt-4 space-y-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <History size={13} />
                      <span>Version History</span>
                    </h3>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {editor.versionHistory.map((h, idx) => (
                        <div key={`${h.version}-${idx}`} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] flex flex-wrap justify-between gap-2">
                          <span className="font-bold text-[#082B61]">v{h.version} — {h.changeNote || 'Updated'}</span>
                          <span className="text-slate-500">{h.updatedBy || 'admin'} • {h.savedAt ? new Date(h.savedAt).toLocaleString() : ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </form>
            ) : (
              <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center text-sm text-slate-500">
                Select a template from the left to edit or preview.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= AUTOMATION RULES ================= */}
      {activeTab === 'automation' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-black text-[#082B61]">Delivery Mode &amp; Channel Automation</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure Email and SMS channels independently per event. Live delivery stays blocked until provider credentials exist.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Global notification delivery mode"
                  value={automation.deliveryMode}
                  onChange={(e) => setAutomation((p) => ({ ...p, deliveryMode: e.target.value }))}
                  className="px-3.5 py-2 rounded-full border border-slate-200 text-xs font-bold text-[#082B61] bg-white"
                >
                  <option value="SIMULATION">SIMULATION (Default)</option>
                  <option value="LIVE">LIVE (Requires Provider Config)</option>
                </select>
                <button
                  type="button"
                  onClick={handleSaveAutomation}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  <Save size={13} />
                  <span>Save Rules</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-400 uppercase tracking-wider border-b border-slate-100">
                    <th className="py-2.5 pr-4">Event</th>
                    <th className="py-2.5 px-3 text-center">Email</th>
                    <th className="py-2.5 px-3 text-center">SMS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {automation.automationRules.map((rule, idx) => (
                    <tr key={rule.event}>
                      <td className="py-3 pr-4">
                        <div className="font-bold text-[#082B61]">{rule.label}</div>
                        <div className="text-[11px] text-slate-500">{rule.description}</div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Enable email for ${rule.label}`}
                          checked={Boolean(rule.emailEnabled)}
                          onChange={(e) => {
                            const next = [...automation.automationRules];
                            next[idx] = { ...rule, emailEnabled: e.target.checked };
                            setAutomation((p) => ({ ...p, automationRules: next }));
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-[#2563EB] cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Enable SMS for ${rule.label}`}
                          checked={Boolean(rule.smsEnabled)}
                          onChange={(e) => {
                            const next = [...automation.automationRules];
                            next[idx] = { ...rule, smsEnabled: e.target.checked };
                            setAutomation((p) => ({ ...p, automationRules: next }));
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-[#2563EB] cursor-pointer"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mandatory Security Comms (Read-only) */}
          <div className="bg-slate-50 border border-slate-200 rounded-3xl p-6 space-y-3">
            <h3 className="text-sm font-black text-[#082B61] flex items-center gap-2">
              <Lock size={15} className="text-[#2563EB]" />
              <span>Mandatory Security Communications (Always Enabled)</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(automation.mandatorySecurityComms || []).map((item) => (
                <div key={item.key} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                  <div className="text-xs font-extrabold text-[#082B61]">{item.label}</div>
                  <div className="text-[10px] font-bold text-[#2563EB] uppercase">{(item.channels || []).join(', ')}</div>
                  <p className="text-[11px] text-slate-500">{item.note}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= DELIVERY LOGS ================= */}
      {activeTab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            <input
              type="text"
              placeholder="Search reference (e.g. MV-2026)"
              value={logFilters.applicationRef}
              onChange={(e) => setLogFilters((p) => ({ ...p, applicationRef: e.target.value }))}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs min-w-[200px]"
            />
            <select
              aria-label="Filter by channel"
              value={logFilters.channel}
              onChange={(e) => setLogFilters((p) => ({ ...p, channel: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Channels</option>
              <option value="EMAIL">Email</option>
              <option value="SMS">SMS</option>
            </select>
            <select
              aria-label="Filter by status"
              value={logFilters.status}
              onChange={(e) => setLogFilters((p) => ({ ...p, status: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Statuses</option>
              <option value="SENT">SENT</option>
              <option value="SIMULATED">SIMULATED</option>
              <option value="FAILED">FAILED</option>
              <option value="UNCERTAIN">UNCERTAIN</option>
              <option value="PENDING">PENDING</option>
            </select>
            <button
              type="button"
              onClick={() => loadLogs(1)}
              className="px-4 py-2 rounded-xl bg-[#082B61] text-white text-xs font-bold cursor-pointer"
            >
              Apply Filters
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 uppercase tracking-wider border-b border-slate-100">
                  <th className="py-2.5 pr-3">Reference</th>
                  <th className="py-2.5 px-2">Event</th>
                  <th className="py-2.5 px-2">Channel</th>
                  <th className="py-2.5 px-2">Recipient</th>
                  <th className="py-2.5 px-2">Status</th>
                  <th className="py-2.5 px-2">Attempts</th>
                  <th className="py-2.5 px-2">Time</th>
                  <th className="py-2.5 px-2">Failure Reason</th>
                  <th className="py-2.5 pl-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-400">
                      No delivery logs recorded yet.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => {
                    const canRetry =
                      log.status === 'FAILED' &&
                      log.isRetryable &&
                      Number(log.attempts || 0) < Number(log.maxAttempts || 3);
                    return (
                      <tr key={log._id || log.id}>
                        <td className="py-3 pr-3 font-mono font-bold text-[#082B61]">{log.applicationRef || '—'}</td>
                        <td className="py-3 px-2 font-semibold">{log.event}</td>
                        <td className="py-3 px-2">{log.channel}</td>
                        <td className="py-3 px-2 font-mono text-slate-600">{log.recipientMasked || '—'}</td>
                        <td className="py-3 px-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_BADGE_STYLES[log.status] || STATUS_BADGE_STYLES.PENDING}`}>
                            {log.status}
                          </span>
                        </td>
                        <td className="py-3 px-2">{log.attempts || 0}/{log.maxAttempts || 3}</td>
                        <td className="py-3 px-2 text-slate-500 whitespace-nowrap">
                          {log.lastAttemptAt || log.createdAt ? new Date(log.lastAttemptAt || log.createdAt).toLocaleString() : '—'}
                        </td>
                        <td className="py-3 px-2 text-red-600 max-w-[220px] truncate" title={log.failureReason || ''}>
                          {log.failureReason || '—'}
                        </td>
                        <td className="py-3 pl-2 text-right">
                          {canRetry ? (
                            <button
                              type="button"
                              onClick={() => handleRetryLog(log._id || log.id)}
                              className="px-3 py-1 rounded-full bg-blue-50 text-[#2563EB] border border-blue-200 font-bold text-[11px] hover:bg-blue-100 cursor-pointer"
                            >
                              Retry
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {logsPagination.totalPages > 1 && (
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={logsPagination.page <= 1}
                onClick={() => loadLogs(logsPagination.page - 1)}
                className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="text-xs text-slate-500 py-1">
                Page {logsPagination.page} / {logsPagination.totalPages}
              </span>
              <button
                type="button"
                disabled={logsPagination.page >= logsPagination.totalPages}
                onClick={() => loadLogs(logsPagination.page + 1)}
                className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
