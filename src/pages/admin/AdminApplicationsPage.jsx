import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Filter,
  Eye,
  Check,
  CheckCircle2,
  AlertCircle,
  Clock,
  FileText,
  CreditCard,
  User,
  MapPin,
  Upload,
  X,
  Save,
  Loader2,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  FileCheck,
  Download,
  Star,
  Trash2
} from 'lucide-react';
import { applicationService, documentService, detectDocumentFormat, normalizeDocument } from '../../services';
import {
  APPLICATION_STATUS,
  REQUIRED_ACTION,
  STATUS_CONFIG,
  getStatusConfig
} from '../../models/status';
import AdminDropdown from '../../components/admin/AdminDropdown';
import AdminStatusBadge from '../../components/admin/AdminStatusBadge';

const STATUS_FILTER_OPTIONS = [
  { value: 'All', label: 'All Statuses' },
  { value: APPLICATION_STATUS.APPLICATION_RECEIVED, label: 'Application Received' },
  { value: APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW, label: 'Docs Under Review' },
  { value: APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED, label: 'Action Required' },
  { value: APPLICATION_STATUS.PROCESSING, label: 'Processing' },
  { value: APPLICATION_STATUS.APPROVED, label: 'Approved' },
  { value: APPLICATION_STATUS.VISA_ISSUED, label: 'Visa Issued' },
  { value: APPLICATION_STATUS.REJECTED, label: 'Rejected' },
  { value: APPLICATION_STATUS.COMPLETED, label: 'Completed' },
  { value: APPLICATION_STATUS.CANCELLED, label: 'Cancelled' }
];

const QUEUE_TABS = [
  { id: 'active', label: 'Active Processing Queue' },
  { id: 'unpaid', label: 'Awaiting Gov Payment' },
  { id: 'service_due', label: 'Service Fee Due' },
  { id: 'all', label: 'All Records' }
];

const ADMIN_TRANSITIONS = {
  DRAFT: ['APPLICATION_RECEIVED', 'CANCELLED'],
  APPLICATION_RECEIVED: ['DOCUMENTS_UNDER_REVIEW', 'REJECTED', 'CANCELLED'],
  DOCUMENTS_UNDER_REVIEW: ['PROCESSING', 'ADDITIONAL_INFORMATION_REQUIRED', 'REJECTED', 'CANCELLED'],
  ADDITIONAL_INFORMATION_REQUIRED: ['DOCUMENTS_UNDER_REVIEW', 'PROCESSING', 'REJECTED', 'CANCELLED'],
  PROCESSING: ['APPROVED', 'ADDITIONAL_INFORMATION_REQUIRED', 'VISA_ISSUED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['VISA_ISSUED', 'ADDITIONAL_INFORMATION_REQUIRED', 'REJECTED', 'CANCELLED'],
  VISA_ISSUED: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: []
};

const isGovFeeSatisfied = (app) =>
  app?.governmentPaymentStatus === 'SUCCESS' ||
  app?.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' ||
  app?.paymentStatus === 'SUCCESS' ||
  app?.paymentStatus === 'NO_PAYMENT_REQUIRED' ||
  app?.paymentStatus === 'PAID';

const isServiceFeeSatisfied = (app) =>
  app?.servicePaymentStatus === 'SUCCESS' ||
  app?.servicePaymentStatus === 'NO_PAYMENT_REQUIRED';

export default function AdminApplicationsPage() {
  const [applications, setApplications] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Search & Filter state
  const [queueTab, setQueueTab] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [countryFilter, setCountryFilter] = useState('All');

  // Selected Application for Details & Edit Panel
  const [selectedApp, setSelectedApp] = useState(null);

  // Edit form state for selected application
  const [editStatus, setEditStatus] = useState('');
  const [editAdminMessage, setEditAdminMessage] = useState('');
  const [editAdminNotes, setEditAdminNotes] = useState('');
  const [editRequiredAction, setEditRequiredAction] = useState('');
  const [editDocuments, setEditDocuments] = useState([]);
  const [docRemarks, setDocRemarks] = useState({});

  // Correction request & visa issuance states
  const [correctionActionError, setCorrectionActionError] = useState('');
  const [isSendingCorrections, setIsSendingCorrections] = useState(false);
  const [visaPdfTargetScope, setVisaPdfTargetScope] = useState('SHARED');
  const [isUploadingVisaPdf, setIsUploadingVisaPdf] = useState(false);
  const [issuanceForm, setIssuanceForm] = useState({
    docNumber: '',
    issueDate: '',
    expiryDate: '',
    validity: '',
    entryType: '',
    remarks: ''
  });
  const [travellerOutcomes, setTravellerOutcomes] = useState({});
  const [isConfirmingIssuance, setIsConfirmingIssuance] = useState(false);
  const [issuanceError, setIssuanceError] = useState('');

  // Save operation state
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Delete operation state
  const [applicationToDelete, setApplicationToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteSuccessNotice, setDeleteSuccessNotice] = useState(null);

  // Handle permanent deletion of an application
  const handleConfirmDelete = async () => {
    if (!applicationToDelete) return;
    const targetId = applicationToDelete.id || applicationToDelete._id;
    setIsDeleting(true);
    setDeleteError(null);

    try {
      await applicationService.deleteApplication(targetId, { authContext: 'admin' });
      // Remove from table immediately
      setApplications((prev) => prev.filter((a) => a.id !== targetId && a._id !== targetId));
      // Close details modal if open
      if (selectedApp && (selectedApp.id === targetId || selectedApp._id === targetId)) {
        setSelectedApp(null);
      }
      setApplicationToDelete(null);
      setDeleteSuccessNotice('Application deleted successfully.');
      setTimeout(() => setDeleteSuccessNotice(null), 5000);
    } catch (err) {
      console.error('Failed to delete application:', err);
      const msg = err?.response?.data?.message || err?.message || 'Failed to delete application. Please try again.';
      setDeleteError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  // Load all applications from applicationService
  const loadApplications = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await applicationService.getApplications({ authContext: 'admin', limit: 100 });
      setApplications(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load applications:', err);
      setLoadError('Failed to load applications. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadApplications();
  }, []);

  // Preview & Download states
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState(null);
  const [downloadingDocId, setDownloadingDocId] = useState(null);

  // When opening an application, populate the edit form controls and fetch live documents
  const handleOpenDetails = async (app) => {
    setSelectedApp(app);
    setEditStatus(app.status || APPLICATION_STATUS.APPLICATION_RECEIVED);
    setEditAdminMessage(app.adminMessage || '');
    setEditAdminNotes(app.adminNotes || '');
    setEditRequiredAction(app.requiredAction || REQUIRED_ACTION.NONE);
    const initialDocs = Array.isArray(app.documents)
      ? app.documents.map((d) => normalizeDocument(d, app.id || app.referenceNumber))
      : [];
    setEditDocuments(initialDocs);
    const initialRemarks = {};
    initialDocs.forEach((d) => {
      if (d.adminRemark) initialRemarks[d.id || d.documentId] = d.adminRemark;
    });
    setDocRemarks(initialRemarks);
    setSaveSuccess(false);
    setSaveError('');
    setCorrectionActionError('');
    setIssuanceError('');
    setVisaPdfTargetScope('SHARED');
    setIssuanceForm({
      docNumber: app.visaDetails?.docNumber || '',
      issueDate: app.visaDetails?.issueDate || '',
      expiryDate: app.visaDetails?.expiryDate || app.visaDetails?.validUntil || '',
      validity: app.visaDetails?.validity || '',
      entryType: app.visaDetails?.entryType || '',
      remarks: app.visaDetails?.remarks || ''
    });
    const outcomes = {};
    (app.travellers || []).forEach((t, idx) => {
      const tid = t.travellerId || t.id || `trav_${idx + 1}`;
      outcomes[tid] = t.issuanceStatus && t.issuanceStatus !== 'PENDING' ? t.issuanceStatus : 'ISSUED';
    });
    setTravellerOutcomes(outcomes);

    // Refresh application documents with live signed URLs
    const appId = app.id || app.referenceNumber;
    if (appId) {
      try {
        const freshDocs = await documentService.getDocumentsByApplication(appId, { authContext: 'admin' });
        if (Array.isArray(freshDocs)) {
          setEditDocuments(freshDocs);
          setSelectedApp((prev) => (prev && (prev.id === appId || prev.referenceNumber === appId) ? { ...prev, documents: freshDocs } : prev));
        }
      } catch (err) {
        console.warn('Could not refresh application documents:', err);
      }
    }

    // Fetch feedback if not attached
    if (!app.feedback && app.id) {
      applicationService.getApplicationFeedback(app.id, { authContext: 'admin' })
        .then((fb) => {
          if (fb) {
            setSelectedApp((prev) => (prev && prev.id === app.id ? { ...prev, feedback: fb } : prev));
          }
        })
        .catch(() => {});
    }
  };

  // Document preview handler
  const handleOpenPreview = async (doc) => {
    setPreviewDoc(doc);
    setPreviewLoading(true);
    setPreviewUrl('');
    setPreviewError(null);

    const appId = selectedApp?.id || selectedApp?.referenceNumber || '';

    try {
      let finalUrl = '';

      // Check if doc already has a valid signedUrl
      if (doc.signedUrl && typeof doc.signedUrl === 'string' && doc.signedUrl.startsWith('http')) {
        finalUrl = doc.signedUrl;
      } else if (doc.fileUrl && typeof doc.fileUrl === 'string' && doc.fileUrl.startsWith('http')) {
        finalUrl = doc.fileUrl;
      }

      // If not yet available, request a fresh signed preview URL from backend
      if (!finalUrl && (doc.id || doc.documentId || doc.storageKey)) {
        finalUrl = await documentService.getDocumentPreviewUrl(doc, appId, { authContext: 'admin' });
      }

      if (!finalUrl) {
        throw new Error('Unable to retrieve document preview link.');
      }

      setPreviewUrl(finalUrl);
    } catch (e) {
      console.warn('Could not retrieve presigned preview URL:', e);
      setPreviewError('Unable to load document preview. Please check connection or try downloading.');
    } finally {
      setPreviewLoading(false);
    }
  };

  // Original customer document download handler
  const handleDownloadDoc = async (doc) => {
    const docId = doc.id || doc.documentId;
    const appId = selectedApp?.id || selectedApp?.referenceNumber || '';
    setDownloadingDocId(docId);
    setSaveError('');

    try {
      await documentService.downloadDocument(doc, appId, { authContext: 'admin' });
    } catch (e) {
      console.error('Download document failed:', e);
      setSaveError(e?.response?.data?.message || e?.message || 'Unable to download document. Please check connection and try again.');
    } finally {
      setDownloadingDocId(null);
    }
  };

  // Close details panel
  const handleCloseDetails = () => {
    setSelectedApp(null);
    setSaveSuccess(false);
    setSaveError('');
    setCorrectionActionError('');
    setIssuanceError('');
    setPreviewDoc(null);
    setPreviewUrl('');
    setPreviewError(null);
  };

  // Update specific document verification status in local edit state & sync via backend endpoint
  const handleDocumentStatusChange = async (docId, newStatus) => {
    const remarkText = (docRemarks[docId] || '').trim();
    setEditDocuments((prev) =>
      prev.map((d) =>
        (d.id === docId || d.documentId === docId)
          ? { ...d, status: newStatus, verificationStatus: newStatus, ...(remarkText ? { adminRemark: remarkText } : {}) }
          : d
      )
    );
    try {
      await documentService.updateDocumentStatus(docId, {
        status: newStatus,
        ...(remarkText ? { adminRemark: remarkText } : {})
      }, { authContext: 'admin' });
    } catch (err) {
      setSaveError(err?.response?.data?.message || err?.message || 'Could not update document status on server.');
    }
  };

  // Request structured document corrections / replacements from customer
  const handleRequestDocumentCorrections = async () => {
    if (!selectedApp) return;
    const flaggedDocs = editDocuments.filter((d) => {
      const st = String(d.status || d.verificationStatus || '').toUpperCase();
      return (st === 'NEEDS_REUPLOAD' || st === 'REJECTED' || st === 'ACTION_REQUIRED') &&
        String(d.documentCategory || '').toUpperCase() !== 'ISSUED_VISA';
    });
    if (flaggedDocs.length === 0) {
      setCorrectionActionError('Mark at least one document as "Needs Reupload" with a reason before requesting corrections.');
      return;
    }

    setIsSendingCorrections(true);
    setCorrectionActionError('');
    setSaveError('');
    try {
      const requests = flaggedDocs.map((d) => {
        const did = d.id || d.documentId;
        const remark = (docRemarks[did] || d.adminRemark || '').trim() || `Please upload a clearer replacement for ${d.documentType || d.name || 'this document'}.`;
        return {
          targetType: 'DOCUMENT_REPLACEMENT',
          travellerId: d.travellerId || '',
          documentId: did,
          requirementKey: d.requirementKey || '',
          documentType: d.documentType || d.name || 'Document',
          reason: remark
        };
      });

      const updated = await applicationService.requestCorrections(selectedApp.id, {
        requests,
        adminMessage: editAdminMessage.trim() || 'Action required: please re-upload the flagged document(s).',
        requiredAction: editRequiredAction !== REQUIRED_ACTION.NONE ? editRequiredAction : REQUIRED_ACTION.UPLOAD_DOCUMENT
      });

      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setSelectedApp(updated);
      setEditStatus(updated.status);
      setEditRequiredAction(updated.requiredAction || REQUIRED_ACTION.UPLOAD_DOCUMENT);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
    } catch (err) {
      setCorrectionActionError(err?.response?.data?.message || err?.message || 'Failed to send correction request.');
    } finally {
      setIsSendingCorrections(false);
    }
  };

  // Upload actual official issued visa PDF (single or multiple travellers)
  const handleUploadIssuedVisaPdf = async (file) => {
    if (!file || !selectedApp) return;
    if (file.type !== 'application/pdf' && !file.name?.toLowerCase().endsWith('.pdf')) {
      setIssuanceError('Official issued visa must be a PDF document.');
      return;
    }
    setIsUploadingVisaPdf(true);
    setIssuanceError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (visaPdfTargetScope === 'SHARED') {
        fd.append('applicableTravellerIds', JSON.stringify((selectedApp.travellers || []).map((t) => t.travellerId || t.id).filter(Boolean)));
        fd.append('travellerId', 'SHARED');
      } else {
        fd.append('travellerId', visaPdfTargetScope);
        fd.append('applicableTravellerIds', JSON.stringify([visaPdfTargetScope]));
      }
      fd.append('documentType', 'Issued Visa PDF');

      await applicationService.uploadIssuedVisaPdf(selectedApp.id, fd);
      const freshDocs = await documentService.getDocumentsByApplication(selectedApp.id, { authContext: 'admin' });
      if (Array.isArray(freshDocs)) {
        setEditDocuments(freshDocs);
        setSelectedApp((prev) => (prev ? { ...prev, documents: freshDocs } : prev));
      }
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setIssuanceError(err?.response?.data?.message || err?.message || 'Failed to upload issued visa PDF.');
    } finally {
      setIsUploadingVisaPdf(false);
    }
  };

  // Confirm Visa Issuance (backend validates PDFs + payments + traveller outcomes)
  const handleConfirmVisaIssuance = async () => {
    if (!selectedApp) return;
    setIsConfirmingIssuance(true);
    setIssuanceError('');
    setSaveError('');
    try {
      const issuedDocs = editDocuments.filter(
        (d) => String(d.documentCategory || '').toUpperCase() === 'ISSUED_VISA' || d.isVisaDoc
      );
      const travellersList = selectedApp.travellers || [];
      const issuances = travellersList.map((t, idx) => {
        const tid = t.travellerId || t.id || `trav_${idx + 1}`;
        const matchingPdf =
          issuedDocs.find((d) => Array.isArray(d.applicableTravellerIds) && d.applicableTravellerIds.includes(tid)) ||
          issuedDocs.find((d) => d.travellerId === tid) ||
          issuedDocs.find((d) => d.travellerId === 'SHARED') ||
          issuedDocs[0];
        return {
          travellerId: tid,
          outcome: travellerOutcomes[tid] || 'ISSUED',
          documentId: matchingPdf?.id || matchingPdf?.documentId || '',
          visaNumber: issuanceForm.docNumber.trim()
        };
      });

      const updated = await applicationService.confirmVisaIssuance(selectedApp.id, {
        docNumber: issuanceForm.docNumber.trim(),
        issueDate: issuanceForm.issueDate.trim(),
        expiryDate: issuanceForm.expiryDate.trim(),
        validUntil: issuanceForm.expiryDate.trim(),
        validity: issuanceForm.validity.trim(),
        entryType: issuanceForm.entryType.trim(),
        remarks: issuanceForm.remarks.trim(),
        adminMessage: editAdminMessage.trim(),
        issuances
      });

      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setSelectedApp(updated);
      setEditStatus(updated.status);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
    } catch (err) {
      setIssuanceError(err?.response?.data?.message || err?.message || 'Failed to confirm visa issuance.');
    } finally {
      setIsConfirmingIssuance(false);
    }
  };

  // Save changes through applicationService
  const handleSaveChanges = async (e) => {
    e.preventDefault();
    if (!selectedApp) return;
    setSaveError('');

    const isGovPaid = isGovFeeSatisfied(selectedApp);
    if (!isGovPaid) {
      const protectedStatuses = [
        APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
        APPLICATION_STATUS.PROCESSING,
        APPLICATION_STATUS.APPROVED,
        APPLICATION_STATUS.VISA_ISSUED,
        APPLICATION_STATUS.COMPLETED
      ];
      if (protectedStatuses.includes(editStatus)) {
        setSaveError('Cannot advance status: Government / Embassy fee payment must be confirmed first.');
        return;
      }
    }

    setIsSaving(true);
    try {
      const updates = {
        status: editStatus,
        adminMessage: editAdminMessage.trim(),
        adminNotes: editAdminNotes.trim(),
        requiredAction: editRequiredAction,
        documents: editDocuments
      };

      const updated = await applicationService.updateApplication(selectedApp.id, updates, { authContext: 'admin' });

      // Update in applications list
      setApplications((prev) =>
        prev.map((a) => (a.id === updated.id ? updated : a))
      );
      setSelectedApp(updated);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
    } catch (err) {
      console.error('Failed to save application changes:', err);
      const msg = err?.response?.data?.message || err?.message || 'Failed to save changes. Please try again.';
      setSaveError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  // Unique country list for dropdown
  const countryOptions = useMemo(() => {
    const set = new Set();
    applications.forEach((a) => {
      const c = a.destination || a.countryName;
      if (c) set.add(c);
    });
    return [
      { value: 'All', label: 'All Destinations' },
      ...Array.from(set).sort().map((c) => ({ value: c, label: c }))
    ];
  }, [applications]);

  // Operational metrics directly derived from real data
  const metrics = useMemo(() => {
    const total = applications.length;
    const isPaid = (a) => isGovFeeSatisfied(a);
    const received = applications.filter(
      (a) => a.status === APPLICATION_STATUS.APPLICATION_RECEIVED && isPaid(a)
    ).length;
    const docsReview = applications.filter(
      (a) => a.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW && isPaid(a)
    ).length;
    const processing = applications.filter(
      (a) => a.status === APPLICATION_STATUS.PROCESSING && isPaid(a)
    ).length;
    const completed = applications.filter(
      (a) => (a.status === APPLICATION_STATUS.APPROVED || a.status === APPLICATION_STATUS.VISA_ISSUED || a.status === APPLICATION_STATUS.COMPLETED) && isPaid(a)
    ).length;
    const unpaid = applications.filter((a) => !isPaid(a)).length;
    const serviceDue = applications.filter(
      (a) => (a.status === APPLICATION_STATUS.VISA_ISSUED || a.status === APPLICATION_STATUS.COMPLETED) && !isServiceFeeSatisfied(a)
    ).length;
    return { total, received, docsReview, processing, completed, unpaid, serviceDue };
  }, [applications]);

  // Filtered applications based on queue tab, search query, status filter, and country filter
  const filteredApplications = useMemo(() => {
    return applications.filter((app) => {
      // 0. Operational queue tab separation (keeps unpaid apps out of Active Processing Queue)
      if (queueTab === 'active' && !isGovFeeSatisfied(app)) return false;
      if (queueTab === 'unpaid' && isGovFeeSatisfied(app)) return false;
      if (queueTab === 'service_due' && !((app.status === APPLICATION_STATUS.VISA_ISSUED || app.status === APPLICATION_STATUS.COMPLETED) && !isServiceFeeSatisfied(app))) {
        return false;
      }

      // 1. Search filter: match ID, customer owner, traveller name, email, or country
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        app.id.toLowerCase().includes(q) ||
        (app.customer?.name && app.customer.name.toLowerCase().includes(q)) ||
        (app.customer?.email && app.customer.email.toLowerCase().includes(q)) ||
        (app.customer?.phone && app.customer.phone.toLowerCase().includes(q)) ||
        (app.destination && app.destination.toLowerCase().includes(q)) ||
        (app.countryName && app.countryName.toLowerCase().includes(q)) ||
        (app.travellers &&
          app.travellers.some(
            (t) =>
              (t.name && t.name.toLowerCase().includes(q)) ||
              (t.email && t.email.toLowerCase().includes(q)) ||
              (t.passportNumber && t.passportNumber.toLowerCase().includes(q))
          ));

      // 2. Status filter
      const appStatusCfg = getStatusConfig(app.status);
      const matchesStatus =
        statusFilter === 'All' ||
        app.status === statusFilter ||
        appStatusCfg.label.toLowerCase() === statusFilter.toLowerCase();

      // 3. Country filter
      const appCountry = app.destination || app.countryName;
      const matchesCountry = countryFilter === 'All' || appCountry === countryFilter;

      return matchesSearch && matchesStatus && matchesCountry;
    });
  }, [applications, queueTab, searchQuery, statusFilter, countryFilter]);

  return (
    <div className="space-y-5">
      {/* Small Success Notification */}
      {deleteSuccessNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold flex items-center justify-between shadow-2xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 flex-shrink-0" />
            <span>{deleteSuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteSuccessNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 1. PAGE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200/80">
        <div>
          <h1 className="text-2xl font-black text-[#082B61] tracking-tight">
            Applications
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Review and manage customer visa applications and document queues.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadApplications}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors cursor-pointer shadow-2xs"
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin text-[#2563EB]' : 'text-slate-400'} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 2. OPERATIONAL SUMMARY BLOCKS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 block">
            Total Applications
          </span>
          <span className="text-2xl font-black text-[#082B61] mt-0.5 block">
            {metrics.total}
          </span>
        </div>

        <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-600 block">
            Docs Under Review
          </span>
          <span className="text-2xl font-black text-[#082B61] mt-0.5 block">
            {metrics.docsReview}
          </span>
        </div>

        <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-indigo-600 block">
            In Processing
          </span>
          <span className="text-2xl font-black text-[#082B61] mt-0.5 block">
            {metrics.processing}
          </span>
        </div>

        <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-600 block">
            Approved / Issued
          </span>
          <span className="text-2xl font-black text-[#082B61] mt-0.5 block">
            {metrics.completed}
          </span>
        </div>

        <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-600 block">
            Unpaid Gov / Srv Due
          </span>
          <span className="text-2xl font-black text-[#082B61] mt-0.5 block">
            {metrics.unpaid} <span className="text-xs font-bold text-slate-400">/ {metrics.serviceDue} due</span>
          </span>
        </div>
      </div>

      {/* QUEUE SEGMENTATION TABS */}
      <div className="flex flex-wrap items-center gap-2">
        {QUEUE_TABS.map((tab) => {
          const isActive = queueTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setQueueTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#082B61] text-white border-[#082B61]'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-[#2563EB]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 3. SEARCH & HOVER DROPDOWN FILTERS */}
      <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          {/* Search Bar */}
          <div className="relative flex-grow">
            <Search size={15} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by application ID, traveller name, email, or destination..."
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-100 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Hover Status Filter Dropdown */}
          <div className="flex items-center gap-2 flex-wrap">
            <AdminDropdown
              value={statusFilter}
              onChange={setStatusFilter}
              options={STATUS_FILTER_OPTIONS}
              labelPrefix="Status"
              icon={Filter}
            />

            {/* Hover Country Filter Dropdown */}
            <AdminDropdown
              value={countryFilter}
              onChange={setCountryFilter}
              options={countryOptions}
              labelPrefix="Country"
              icon={MapPin}
            />

            {(searchQuery || statusFilter !== 'All' || countryFilter !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('All');
                  setCountryFilter('All');
                }}
                className="text-xs font-bold text-[#2563EB] hover:underline px-2 py-1 cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>

        {/* Counter Info */}
        <div className="text-[11px] text-slate-400 font-medium">
          Showing <strong className="text-[#082B61] font-bold">{filteredApplications.length}</strong> of{' '}
          <strong className="text-[#082B61] font-bold">{applications.length}</strong> total records
        </div>
      </div>

      {/* 4. APPLICATIONS TABLE */}
      {isLoading ? (
        <div className="bg-white rounded-xl p-12 border border-slate-200/80 text-center space-y-2">
          <Loader2 size={24} className="animate-spin text-[#2563EB] mx-auto" />
          <p className="text-xs font-bold text-[#082B61]">Loading customer applications...</p>
        </div>
      ) : loadError ? (
        <div className="bg-white rounded-xl p-8 border border-red-200 text-center space-y-2">
          <AlertCircle size={24} className="text-red-500 mx-auto" />
          <p className="text-xs font-bold text-red-700">{loadError}</p>
          <button
            type="button"
            onClick={loadApplications}
            className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filteredApplications.length === 0 ? (
        <div className="bg-white rounded-xl p-10 text-center border border-slate-200/80 space-y-2">
          <FileText size={28} className="text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-[#082B61]">No applications match criteria</h3>
          <p className="text-xs text-slate-400 font-medium">
            Try adjusting your search query or clear the active filters.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/90 text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
                  <th className="py-2.5 px-3.5">Application ID</th>
                  <th className="py-2.5 px-3.5">Applicant</th>
                  <th className="py-2.5 px-3.5">Visa / Country</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5">Documents</th>
                  <th className="py-2.5 px-3.5">Payment</th>
                  <th className="py-2.5 px-3.5">Submitted</th>
                  <th className="py-2.5 px-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-[#082B61]">
                {filteredApplications.map((app) => {
                  const primaryName = app.travellers?.[0]?.name || app.customer?.name || 'Applicant';
                  const primaryEmail = app.customer?.email || app.travellers?.[0]?.email || app.customer?.phone || app.travellers?.[0]?.phone || '—';
                  const govSatisfied = isGovFeeSatisfied(app);
                  const srvSatisfied = isServiceFeeSatisfied(app);
                  const srvDue = (app.status === APPLICATION_STATUS.VISA_ISSUED || app.status === APPLICATION_STATUS.COMPLETED) && !srvSatisfied;
                  const docCount = Array.isArray(app.documents) ? app.documents.length : 0;
                  const verifiedDocs = Array.isArray(app.documents)
                    ? app.documents.filter((d) => String(d.status || d.verificationStatus || '').toUpperCase() === 'VERIFIED').length
                    : 0;
                  const isSelected = selectedApp?.id === app.id;

                  return (
                    <tr
                      key={app.id}
                      onClick={() => handleOpenDetails(app)}
                      className={`hover:bg-[#F8FAFC] transition-colors cursor-pointer ${
                        isSelected ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      {/* Application ID */}
                      <td className="py-3 px-3.5 font-mono font-bold text-[#2563EB] whitespace-nowrap">
                        {app.id}
                      </td>

                      {/* Customer Name & Email */}
                      <td className="py-3 px-3.5">
                        <div className="font-bold text-[#082B61] leading-tight">
                          {primaryName}
                          {(app.travellerCount || app.travellers?.length || 1) > 1 && (
                            <span className="ml-1.5 text-[10px] font-bold text-[#2563EB] bg-blue-50 px-1.5 py-0.5 rounded">
                              {app.travellerCount || app.travellers?.length}T
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 font-normal truncate max-w-[160px]">
                          {primaryEmail}
                        </div>
                      </td>

                      {/* Destination / Visa Type */}
                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-1.5 leading-tight">
                          <span className="text-sm select-none">{app.flagEmoji}</span>
                          <span className="font-bold text-[#082B61]">{app.destination || app.countryName}</span>
                        </div>
                        <div className="text-[10px] text-slate-400">{app.visaType}</div>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <AdminStatusBadge status={app.status} />
                      </td>

                      {/* Documents Status */}
                      <td className="py-3 px-3.5 whitespace-nowrap text-[11px] text-slate-600">
                        {docCount > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <FileCheck size={13} className="text-[#2563EB]" />
                            <span>{verifiedDocs}/{docCount} Verified</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">0 Uploaded</span>
                        )}
                      </td>

                      {/* Payment */}
                      <td className="py-3 px-3.5 whitespace-nowrap text-xs">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-slate-400 font-bold">Gov:</span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                              govSatisfied
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                                : 'bg-amber-50 text-amber-700 border border-amber-200/60'
                            }`}>
                              {app.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' ? '₹0 Waived' : govSatisfied ? 'Paid' : 'Unpaid'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-slate-400 font-bold">Srv:</span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                              srvSatisfied
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                                : srvDue
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200/60'
                                  : 'bg-slate-100 text-slate-500'
                            }`}>
                              {app.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ? '₹0 Waived' : srvSatisfied ? 'Paid' : srvDue ? 'Due' : 'Pending'}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Submitted Date */}
                      <td className="py-3 px-3.5 text-slate-500 whitespace-nowrap text-[11px]">
                        {app.submittedDate}
                      </td>

                      {/* Action */}
                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenDetails(app);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:text-[#2563EB] hover:border-blue-200 text-slate-600 text-xs font-semibold transition-colors cursor-pointer shadow-2xs"
                          >
                            <Eye size={12} />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setApplicationToDelete(app);
                              setDeleteError(null);
                            }}
                            title="Delete Application"
                            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-400 text-xs font-semibold transition-colors cursor-pointer shadow-2xs"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. APPLICATION DETAILS MODAL */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl border border-slate-200 flex flex-col animate-in fade-in zoom-in-95 duration-150">
            
            {/* Modal Header */}
            <div className="sticky top-0 z-20 bg-white p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-2xl select-none">{selectedApp.flagEmoji}</span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded-md border border-blue-200/60">
                      {selectedApp.id}
                    </span>
                    <AdminStatusBadge status={selectedApp.status} />
                  </div>
                  <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                    {selectedApp.destination || selectedApp.countryName} • {selectedApp.visaType} • Submitted on {selectedApp.submittedDate}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseDetails}
                className="w-7 h-7 rounded-lg border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-[#082B61] transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-5 space-y-5 flex-grow">
              
              {/* Save Success & Error Alerts */}
              {saveSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600 flex-shrink-0" />
                  <span>Application updated successfully. Customer will see the updated status immediately.</span>
                </div>
              )}
              {saveError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle size={15} className="text-red-600 flex-shrink-0" />
                    <span>{saveError}</span>
                  </div>
                  <button type="button" onClick={() => setSaveError('')} className="text-red-600 hover:text-red-800 cursor-pointer">
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* SECTION 1: CUSTOMER ACCOUNT OWNER & ALL TRAVELLERS */}
              <div className="space-y-2.5">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <User size={13} className="text-[#2563EB]" />
                    <span>Customer Account & Travellers ({selectedApp.travellers?.length || selectedApp.travellerCount || 1})</span>
                  </span>
                </h4>

                {selectedApp.customer && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-blue-50/40 rounded-xl p-3 border border-blue-200/70 text-xs">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Account Owner</span>
                      <span className="font-bold text-[#082B61]">{selectedApp.customer.name || 'Customer'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Account Email</span>
                      <span className="font-medium text-slate-700 truncate block">{selectedApp.customer.email || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Verified Mobile</span>
                      <span className="font-medium text-slate-700">{selectedApp.customer.canonicalPhone || selectedApp.customer.phone || '—'}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {(selectedApp.travellers || []).map((t, tIdx) => (
                    <div key={t.travellerId || t.id || tIdx} className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 text-xs">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Traveller {tIdx + 1}</span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">{t.name || `${t.firstName || ''} ${t.lastName || ''}`.trim() || '—'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Passport No.</span>
                        <span className="font-mono font-medium text-slate-700 mt-0.5 block">{t.passportNumber || '—'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">DOB / Gender</span>
                        <span className="font-medium text-slate-600 mt-0.5 block">{t.dob || t.dateOfBirth || '—'} • {t.gender || '—'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Nationality</span>
                        <span className="font-medium text-slate-600 mt-0.5 block">{t.nationality || '—'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Contact / Issuance</span>
                        <span className="font-medium text-slate-600 mt-0.5 block truncate">{t.email || t.phone || 'Primary contact'}</span>
                        {t.issuanceStatus && t.issuanceStatus !== 'PENDING' && (
                          <span className={`text-[10px] font-bold ${t.issuanceStatus === 'ISSUED' ? 'text-emerald-700' : 'text-rose-700'}`}>
                            Outcome: {t.issuanceStatus}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* SECTION 2: VISA & TRAVEL DETAILS */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Visa Spec */}
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <MapPin size={13} className="text-[#2563EB]" />
                    <span>Visa Details</span>
                  </h4>
                  <div className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 space-y-1 text-xs">
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Destination</span>
                      <span className="font-bold text-[#082B61]">{selectedApp.destination || selectedApp.countryName}</span>
                    </div>
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Visa Type</span>
                      <span className="font-bold text-[#082B61]">{selectedApp.visaType}</span>
                    </div>
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Entry Type</span>
                      <span className="font-medium text-slate-700">{selectedApp.entryType || 'Single Entry'}</span>
                    </div>
                  </div>
                </div>

                {/* Travel & Payment Details */}
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <CreditCard size={13} className="text-emerald-600" />
                    <span>Payment & Schedule</span>
                  </h4>
                  <div className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 space-y-2 text-xs">
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Government Fee</span>
                      <span className="font-bold text-[#082B61]">
                        ₹{Number(selectedApp.pricingSnapshot?.totalGovernmentFee || selectedApp.pricingSnapshot?.governmentFee || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Gov Fee Status</span>
                      <span className={`font-bold flex items-center gap-1 ${
                        isGovFeeSatisfied(selectedApp)
                          ? 'text-emerald-600'
                          : 'text-amber-600'
                      }`}>
                        {selectedApp.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' ? (
                          <><Check size={11} strokeWidth={3} /> ₹0 No Payment Required</>
                        ) : isGovFeeSatisfied(selectedApp) ? (
                          <><Check size={11} strokeWidth={3} /> Paid • Confirmed</>
                        ) : (
                          <><Clock size={11} /> Unpaid / Pending</>
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between py-0.5 border-t border-slate-200/50 pt-1">
                      <span className="text-slate-400">NimuFly Service Fee</span>
                      <span className="font-bold text-[#082B61]">
                        ₹{Number(selectedApp.pricingSnapshot?.totalServiceFee ?? selectedApp.pricingSnapshot?.serviceFee ?? 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Service Fee Status</span>
                      <span className={`font-bold flex items-center gap-1 ${
                        isServiceFeeSatisfied(selectedApp)
                          ? 'text-emerald-600'
                          : (selectedApp.status === APPLICATION_STATUS.VISA_ISSUED || selectedApp.status === APPLICATION_STATUS.COMPLETED)
                            ? 'text-blue-600'
                            : 'text-slate-400'
                      }`}>
                        {selectedApp.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ? (
                          <><Check size={11} strokeWidth={3} /> ₹0 No Payment Required</>
                        ) : isServiceFeeSatisfied(selectedApp) ? (
                          <><Check size={11} strokeWidth={3} /> Paid • Confirmed</>
                        ) : (selectedApp.status === APPLICATION_STATUS.VISA_ISSUED || selectedApp.status === APPLICATION_STATUS.COMPLETED) ? (
                          <><AlertCircle size={11} /> Due (Visa Issued)</>
                        ) : (
                          'Payable after Visa Issuance'
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between py-0.5 border-t border-slate-200/50 pt-1">
                      <span className="text-slate-400">Expected Delivery</span>
                      <span className="font-medium text-slate-700">{selectedApp.expectedDate || '—'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION: ADDITIONAL INFORMATION & VISA REFUSAL */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Additional Information */}
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <FileText size={13} className="text-[#2563EB]" />
                    <span>Additional Information</span>
                  </h4>
                  <div className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 text-xs">
                    <span className="text-slate-700 font-medium whitespace-pre-wrap block">
                      {selectedApp.additionalInformation && selectedApp.additionalInformation.trim()
                        ? selectedApp.additionalInformation
                        : 'Not provided'}
                    </span>
                  </div>
                </div>

                {/* Previous Visa Refusal */}
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <ShieldCheck size={13} className="text-[#2563EB]" />
                    <span>Previous Visa Refusal</span>
                  </h4>
                  <div className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 space-y-1 text-xs">
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Country</span>
                      <span className="font-bold text-[#082B61]">
                        {selectedApp.previousVisaRefusalCountry || selectedApp.destination || selectedApp.countryName || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between py-0.5">
                      <span className="text-slate-400">Refused</span>
                      <span className={`font-bold ${selectedApp.previousVisaRefusal === true ? 'text-rose-600' : 'text-slate-700'}`}>
                        {selectedApp.previousVisaRefusal === true ? 'Yes' : selectedApp.previousVisaRefusal === false ? 'No' : 'Not provided'}
                      </span>
                    </div>
                    {selectedApp.previousVisaRefusal && selectedApp.previousVisaRefusalReason && (
                      <div className="pt-1 border-t border-slate-200/60 mt-1">
                        <span className="text-[11px] text-slate-400 block mb-0.5">Reason:</span>
                        <span className="font-medium text-slate-700 block whitespace-pre-wrap">
                          {selectedApp.previousVisaRefusalReason}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* SECTION: CUSTOMER FEEDBACK */}
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Star size={13} className="text-amber-500" />
                  <span>Customer Feedback</span>
                </h4>
                <div className="bg-slate-50/70 rounded-xl p-3 border border-slate-200/80 text-xs">
                  {selectedApp.feedback?.rating ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              size={14}
                              className={
                                star <= selectedApp.feedback.rating
                                  ? 'text-amber-400 fill-amber-400'
                                  : 'text-slate-300'
                              }
                            />
                          ))}
                        </div>
                        <span className="font-black text-[#082B61]">
                          {selectedApp.feedback.rating} / 5
                        </span>
                      </div>
                      {selectedApp.feedback.comment && (
                        <p className="text-slate-600 font-medium italic mt-1">
                          "{selectedApp.feedback.comment}"
                        </p>
                      )}
                    </div>
                  ) : (
                    <span className="text-slate-400 italic">No feedback submitted</span>
                  )}
                </div>
              </div>

              {/* SECTION 3: SUBMITTED DOCUMENTS (GROUPED BY TRAVELLER & SHARED) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <FileText size={13} className="text-[#2563EB]" />
                    <span>Customer Documents ({editDocuments.filter((d) => String(d.documentCategory || '').toUpperCase() !== 'ISSUED_VISA').length})</span>
                  </h4>
                  <button
                    type="button"
                    disabled={isSendingCorrections}
                    onClick={handleRequestDocumentCorrections}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSendingCorrections ? <Loader2 size={11} className="animate-spin" /> : <AlertCircle size={11} />}
                    <span>Send Correction Request(s)</span>
                  </button>
                </div>

                {correctionActionError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                    {correctionActionError}
                  </div>
                )}

                {(() => {
                  const customerDocs = editDocuments.filter((d) => String(d.documentCategory || '').toUpperCase() !== 'ISSUED_VISA' && !d.isVisaDoc);
                  if (customerDocs.length === 0) {
                    return <p className="text-xs text-slate-400 p-3 bg-slate-50 rounded-xl">No documents currently uploaded.</p>;
                  }

                  const grouped = [];
                  const sharedGroup = customerDocs.filter((d) => d.documentCategory === 'SHARED_APPLICATION' || d.travellerId === 'SHARED');
                  if (sharedGroup.length > 0) {
                    grouped.push({ key: 'SHARED', label: 'Shared Application Documents', docs: sharedGroup });
                  }
                  const assignedIds = new Set(sharedGroup.map((d) => d.id || d.documentId));
                  (selectedApp.travellers || []).forEach((t, tIdx) => {
                    const tid = t.travellerId || t.id;
                    const tDocs = customerDocs.filter((d) => !assignedIds.has(d.id || d.documentId) && d.travellerId === tid);
                    tDocs.forEach((d) => assignedIds.add(d.id || d.documentId));
                    if (tDocs.length > 0) {
                      grouped.push({
                        key: tid || `t_${tIdx}`,
                        label: `Traveller ${tIdx + 1}: ${t.name || `${t.firstName || ''} ${t.lastName || ''}`.trim() || 'Applicant'}`,
                        docs: tDocs
                      });
                    }
                  });
                  const otherDocs = customerDocs.filter((d) => !assignedIds.has(d.id || d.documentId));
                  if (otherDocs.length > 0) {
                    grouped.push({ key: 'OTHER', label: 'Additional / General Documents', docs: otherDocs });
                  }

                  return (
                    <div className="space-y-3">
                      {grouped.map((group) => (
                        <div key={group.key} className="space-y-2 border border-slate-200/80 rounded-2xl p-3 bg-slate-50/40">
                          <span className="text-[11px] font-black text-[#082B61] block">{group.label}</span>
                          {group.docs.map((doc) => {
                            const docKey = doc.id || doc.documentId;
                            const upperStatus = String(doc.status || doc.verificationStatus || 'PENDING').toUpperCase();
                            const isVerified = upperStatus === 'VERIFIED';
                            const isNeedsReupload = upperStatus === 'NEEDS_REUPLOAD' || upperStatus === 'REJECTED' || upperStatus === 'ACTION_REQUIRED';
                            const docName = doc.name || doc.originalFilename || 'Document';
                            const docType = doc.documentType || doc.category || 'Visa Document';
                            const format = detectDocumentFormat(doc);

                            return (
                              <div key={docKey} className="p-3 rounded-xl border border-slate-200/80 bg-white space-y-2">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-[#082B61] truncate block">{docName}</span>
                                      {format && (
                                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold bg-slate-100 text-slate-600 border border-slate-200 uppercase">
                                          {format}
                                        </span>
                                      )}
                                      {doc.supersedesDocumentId && (
                                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                          Replacement
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className="text-[11px] text-slate-400">{docType}</span>
                                      <span className="text-slate-300">•</span>
                                      <span className={`text-[10px] font-bold px-2 py-0.2 rounded-full ${
                                        isVerified
                                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                          : isNeedsReupload
                                          ? 'bg-rose-50 text-rose-700 border border-rose-200/70'
                                          : 'bg-amber-50 text-amber-700 border border-amber-200/70'
                                      }`}>
                                        {isVerified ? 'Verified' : isNeedsReupload ? 'Needs Reupload' : 'Pending Review'}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenPreview(doc)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[#2563EB] bg-blue-50/60 hover:bg-blue-50 border border-blue-200/70 transition-colors cursor-pointer"
                                    >
                                      <Eye size={12} />
                                      <span>Preview</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={downloadingDocId === docKey}
                                      onClick={() => handleDownloadDoc(doc)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      {downloadingDocId === docKey ? <RefreshCw size={12} className="animate-spin text-[#2563EB]" /> : <Download size={12} />}
                                      <span>Download</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDocumentStatusChange(docKey, 'VERIFIED')}
                                      className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition-colors cursor-pointer ${
                                        isVerified ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                      }`}
                                    >
                                      ✓ Verify
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDocumentStatusChange(docKey, 'NEEDS_REUPLOAD')}
                                      className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition-colors cursor-pointer ${
                                        isNeedsReupload ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                      }`}
                                    >
                                      Needs Reupload
                                    </button>
                                  </div>
                                </div>

                                <input
                                  type="text"
                                  value={docRemarks[docKey] ?? doc.adminRemark ?? ''}
                                  onChange={(e) => setDocRemarks((prev) => ({ ...prev, [docKey]: e.target.value }))}
                                  placeholder="Optional remark or correction reason for this document..."
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] text-slate-700 focus:outline-none focus:border-[#2563EB]"
                                />
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {/* Active / Historical Correction Requests */}
                {Array.isArray(selectedApp.correctionRequests) && selectedApp.correctionRequests.length > 0 && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500 block">
                      Correction Requests History ({selectedApp.correctionRequests.length})
                    </span>
                    {selectedApp.correctionRequests.map((reqItem, rIdx) => (
                      <div key={reqItem.requestId || rIdx} className="text-[11px] flex items-center justify-between gap-2 bg-white p-2 rounded-lg border border-slate-200/70">
                        <div>
                          <span className="font-bold text-[#082B61]">{reqItem.documentType || 'Document'}</span>
                          <span className="text-slate-500"> — {reqItem.reason}</span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          reqItem.status === 'OPEN' ? 'bg-rose-50 text-rose-700' : reqItem.status === 'RESOLVED' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'
                        }`}>
                          {reqItem.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* SECTION 3B: OFFICIAL VISA ISSUANCE & PDF UPLOAD */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck size={13} className="text-emerald-600" />
                    <span>Official Visa PDF Upload & Issuance</span>
                  </span>
                </h4>

                {/* Uploaded Issued Visa PDFs */}
                {(() => {
                  const issuedPdfs = editDocuments.filter((d) => String(d.documentCategory || '').toUpperCase() === 'ISSUED_VISA' || d.isVisaDoc);
                  return (
                    <div className="space-y-2">
                      {issuedPdfs.length === 0 ? (
                        <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 text-xs text-amber-800">
                          No official issued visa PDF uploaded yet. Upload valid issued visa PDF(s) before confirming issuance.
                        </div>
                      ) : (
                        issuedPdfs.map((pdfDoc) => {
                          const pdfKey = pdfDoc.id || pdfDoc.documentId;
                          return (
                            <div key={pdfKey} className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                              <div>
                                <span className="font-bold text-emerald-900 block">{pdfDoc.originalFilename || pdfDoc.name || 'Issued_Visa.pdf'}</span>
                                <span className="text-[10.5px] text-emerald-700">
                                  Covers: {Array.isArray(pdfDoc.applicableTravellerIds) && pdfDoc.applicableTravellerIds.length > 0 ? pdfDoc.applicableTravellerIds.join(', ') : (pdfDoc.travellerId || 'All')}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button type="button" onClick={() => handleOpenPreview(pdfDoc)} className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-700 text-[11px] font-bold cursor-pointer">
                                  Preview
                                </button>
                                <button type="button" onClick={() => handleDownloadDoc(pdfDoc)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer">
                                  Download
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  );
                })()}

                {/* Upload New Issued Visa PDF */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                    <div>
                      <label className="block text-[11px] font-bold text-[#082B61] mb-1">Issued PDF Target</label>
                      <select
                        value={visaPdfTargetScope}
                        onChange={(e) => setVisaPdfTargetScope(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#082B61]"
                      >
                        <option value="SHARED">Shared PDF — Covers All Travellers</option>
                        {(selectedApp.travellers || []).map((t, idx) => {
                          const tid = t.travellerId || t.id || `trav_${idx + 1}`;
                          return (
                            <option key={tid} value={tid}>
                              Traveller {idx + 1}: {t.name || tid}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#082B61] mb-1">Upload Issued Visa PDF (.pdf)</label>
                      <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-white border border-slate-300 hover:border-[#2563EB] text-xs font-bold text-[#082B61] cursor-pointer w-full justify-center">
                        {isUploadingVisaPdf ? <Loader2 size={13} className="animate-spin text-[#2563EB]" /> : <Upload size={13} className="text-[#2563EB]" />}
                        <span>{isUploadingVisaPdf ? 'Uploading PDF...' : 'Select Issued Visa PDF'}</span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          disabled={isUploadingVisaPdf}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadIssuedVisaPdf(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* Metadata + Traveller Outcomes + Confirm Issuance */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200/70">
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Visa Number</label>
                      <input
                        type="text"
                        value={issuanceForm.docNumber}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, docNumber: e.target.value }))}
                        placeholder="Optional / Consulate No."
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Issue Date</label>
                      <input
                        type="text"
                        value={issuanceForm.issueDate}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, issueDate: e.target.value }))}
                        placeholder="YYYY-MM-DD"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Expiry / Valid Until</label>
                      <input
                        type="text"
                        value={issuanceForm.expiryDate}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, expiryDate: e.target.value }))}
                        placeholder="YYYY-MM-DD"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Validity</label>
                      <input
                        type="text"
                        value={issuanceForm.validity}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, validity: e.target.value }))}
                        placeholder="e.g. 60 Days"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Entry Type</label>
                      <input
                        type="text"
                        value={issuanceForm.entryType}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, entryType: e.target.value }))}
                        placeholder="e.g. Single / Multiple"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-500 mb-0.5">Issuance Remarks</label>
                      <input
                        type="text"
                        value={issuanceForm.remarks}
                        onChange={(e) => setIssuanceForm((p) => ({ ...p, remarks: e.target.value }))}
                        placeholder="Optional note"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                    </div>
                  </div>

                  {(selectedApp.travellers || []).length > 1 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                      <span className="text-[10.5px] font-bold text-slate-500 block">Per-Traveller Outcome</span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {(selectedApp.travellers || []).map((t, idx) => {
                          const tid = t.travellerId || t.id || `trav_${idx + 1}`;
                          return (
                            <div key={tid} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                              <span className="text-[11px] font-bold text-[#082B61] truncate">{t.name || `Traveller ${idx + 1}`}</span>
                              <select
                                value={travellerOutcomes[tid] || 'ISSUED'}
                                onChange={(e) => setTravellerOutcomes((prev) => ({ ...prev, [tid]: e.target.value }))}
                                className="text-[11px] font-bold border border-slate-200 rounded px-1.5 py-0.5"
                              >
                                <option value="ISSUED">ISSUED</option>
                                <option value="REJECTED">REJECTED</option>
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {issuanceError && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                      {issuanceError}
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      disabled={isConfirmingIssuance}
                      onClick={handleConfirmVisaIssuance}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isConfirmingIssuance ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      <span>Confirm Visa Issuance</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* SECTION 4: APPLICATION STATUS & ACTION FORM */}
              <form onSubmit={handleSaveChanges} className="space-y-3 pt-3 border-t border-slate-100">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                  Update Application Status
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Status Dropdown (filtered by valid transitions + issuance PDF check) */}
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Current Status *
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-[#082B61] focus:outline-none focus:border-[#2563EB] cursor-pointer"
                    >
                      {Object.values(APPLICATION_STATUS).map((st) => {
                        const allowedNext = ADMIN_TRANSITIONS[selectedApp.status] || [];
                        const isSame = st === selectedApp.status;
                        const isAllowed = isSame || allowedNext.includes(st);
                        const hasIssuedPdf = editDocuments.some((d) => String(d.documentCategory || '').toUpperCase() === 'ISSUED_VISA' || d.isVisaDoc);
                        const blockedVisaIssued = st === APPLICATION_STATUS.VISA_ISSUED && !isSame && !hasIssuedPdf;
                        return (
                          <option key={st} value={st} disabled={!isAllowed || blockedVisaIssued}>
                            {STATUS_CONFIG[st]?.label || st}{blockedVisaIssued ? ' (Upload PDF above)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Required Action Dropdown (strictly valid backend REQUIRED_ACTION enums) */}
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Required Customer Action
                    </label>
                    <select
                      value={editRequiredAction}
                      onChange={(e) => setEditRequiredAction(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white text-[#082B61] focus:outline-none focus:border-[#2563EB] cursor-pointer"
                    >
                      <option value={REQUIRED_ACTION.NONE}>None — Normal Flow</option>
                      <option value={REQUIRED_ACTION.UPLOAD_DOCUMENT}>Upload Replacement Document</option>
                      <option value={REQUIRED_ACTION.UPDATE_PHOTO}>Update Photograph</option>
                      <option value={REQUIRED_ACTION.PAY_SERVICE_FEE}>Pay Service Fee</option>
                      <option value={REQUIRED_ACTION.VIEW_VISA}>View Issued Visa</option>
                      <option value={REQUIRED_ACTION.VIEW_APPLICATION}>View Application</option>
                    </select>
                  </div>
                </div>

                {/* Message to customer */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Message for Customer (Visible in Customer Portal)
                    </label>
                    <textarea
                      rows={2}
                      value={editAdminMessage}
                      onChange={(e) => setEditAdminMessage(e.target.value)}
                      placeholder="e.g. Your passport scan was accepted. Application submitted to consulate."
                      className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Internal Admin Notes (Private)
                    </label>
                    <textarea
                      rows={2}
                      value={editAdminNotes}
                      onChange={(e) => setEditAdminNotes(e.target.value)}
                      placeholder="Internal operations notes (not shown to customer)..."
                      className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                    />
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="flex items-center justify-between gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setApplicationToDelete(selectedApp);
                      setDeleteError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Delete Application</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCloseDetails}
                      className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1d4ed8] text-white text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                    {isSaving ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Save size={13} />
                        <span>Save Changes</span>
                      </>
                    )}
                  </button>
                  </div>
                </div>
              </form>

            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          DOCUMENT PREVIEW MODAL
          ======================================================== */}
      {previewDoc && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-[#F8FAFC]">
              <div className="flex items-center gap-2.5 min-w-0 pr-2">
                <FileText size={18} className="text-[#2563EB] flex-shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#082B61] truncate">
                    {previewDoc.name || previewDoc.originalFilename || 'Document Preview'}
                  </h3>
                  <span className="text-[10px] text-slate-400 block">
                    {previewDoc.documentType || previewDoc.category || 'Customer Document'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadDoc(previewDoc)}
                  disabled={downloadingDocId === (previewDoc.id || previewDoc.documentId)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1d4ed8] transition-colors cursor-pointer disabled:opacity-50"
                  title="Download original file"
                >
                  <Download size={13} />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDoc(null);
                    setPreviewUrl('');
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-4 flex-grow overflow-auto flex items-center justify-center min-h-[300px] bg-slate-50/50">
              {previewLoading ? (
                <div className="flex flex-col items-center gap-2 text-slate-400 text-xs font-medium py-12">
                  <Loader2 size={24} className="animate-spin text-[#2563EB]" />
                  <span>Generating secure presigned preview...</span>
                </div>
              ) : previewError ? (
                <div className="text-center py-10 space-y-3 max-w-sm">
                  <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 mx-auto flex items-center justify-center">
                    <FileText size={24} />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold text-[#082B61]">Preview unavailable</h4>
                    <p className="text-[11px] text-slate-500 font-medium">
                      {previewError}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadDoc(previewDoc)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1d4ed8] transition-colors cursor-pointer"
                  >
                    <Download size={13} />
                    <span>Download Original File</span>
                  </button>
                </div>
              ) : previewUrl ? (
                (() => {
                  const docName = previewDoc.name || previewDoc.originalFilename || '';
                  const format = detectDocumentFormat(previewDoc);
                  const isPdf = format === 'PDF' ||
                                previewDoc.mimeType === 'application/pdf' ||
                                (typeof previewUrl === 'string' && previewUrl.toLowerCase().includes('.pdf'));
                  const isImage = ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF'].includes(format) ||
                                  previewDoc.mimeType?.startsWith('image/') ||
                                  (typeof previewUrl === 'string' && /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(previewUrl)) ||
                                  !isPdf;

                  if (isPdf) {
                    const safeUrl = typeof previewUrl === 'string' && (previewUrl.startsWith('https://') || previewUrl.startsWith('http://localhost') || previewUrl.startsWith('/api/v1/'))
                      ? previewUrl
                      : '';
                    return (
                      <div className="w-full space-y-3">
                        {safeUrl ? (
                          <iframe
                            src={safeUrl}
                            title={docName}
                            sandbox="allow-same-origin allow-popups"
                            className="w-full h-[60vh] rounded-xl border border-slate-200 bg-white"
                          />
                        ) : (
                          <div className="p-6 text-center text-xs text-red-600 font-semibold">
                            Unsupported document URL protocol blocked for security.
                          </div>
                        )}
                        {safeUrl && (
                          <div className="flex justify-center">
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:underline"
                            >
                              <span>Open in new tab</span>
                              <ExternalLink size={12} />
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (isImage) {
                    return (
                      <div className="max-h-[65vh] w-full flex items-center justify-center p-2">
                        <img
                          src={previewUrl}
                          alt={docName}
                          className="max-h-[60vh] max-w-full object-contain rounded-xl shadow-sm border border-slate-200"
                        />
                      </div>
                    );
                  }

                  return (
                    <div className="text-center py-10 space-y-3 max-w-sm">
                      <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
                        <FileText size={24} />
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-xs font-bold text-[#082B61]">Preview unavailable</h4>
                        <p className="text-[11px] text-slate-400">
                          Direct in-browser preview is unavailable for {format || 'this'} file type. Please download the original file to view.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadDoc(previewDoc)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1d4ed8] transition-colors cursor-pointer"
                      >
                        <Download size={13} />
                        <span>Download Original File</span>
                      </button>
                    </div>
                  );
                })()
              ) : (
                <div className="text-center py-10 space-y-3 max-w-sm">
                  <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
                    <FileText size={24} />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold text-[#082B61]">Preview unavailable</h4>
                    <p className="text-[11px] text-slate-400">
                      Could not generate preview link. You can still download the original document.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadDoc(previewDoc)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#2563EB] hover:bg-[#1d4ed8] transition-colors cursor-pointer"
                  >
                    <Download size={13} />
                    <span>Download Original File</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          DELETE CONFIRMATION MODAL
          ======================================================== */}
      {applicationToDelete && (
        <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center flex-shrink-0">
                <Trash2 size={20} />
              </div>
              <div>
                <h3 className="text-base font-black text-[#082B61]">Delete Application?</h3>
                <p className="text-xs font-mono text-slate-500 font-semibold">{applicationToDelete.id || applicationToDelete.referenceNumber || 'Application'}</p>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              This will permanently delete this application and its associated uploaded documents. This action cannot be undone.
            </p>

            {deleteError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle size={15} className="flex-shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setApplicationToDelete(null);
                  setDeleteError(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer shadow-sm flex items-center gap-1.5 disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={13} />
                    <span>Delete Application</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
