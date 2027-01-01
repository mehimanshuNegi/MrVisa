import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  Filter,
  Edit2,
  CheckCircle2,
  AlertCircle,
  FileText,
  X,
  Save,
  Loader2,
  RefreshCw,
  Plus,
  Power,
  Trash2,
  ShieldCheck,
  Tag,
  Clock,
  ListChecks,
  ChevronDown,
  Upload,
  Image as ImageIcon,
  Eye,
  EyeOff,
  Download
} from 'lucide-react';
import { documentationService, adminService, documentService } from '../../services';
import AdminDropdown from '../../components/admin/AdminDropdown';
import AdminStatusBadge from '../../components/admin/AdminStatusBadge';
import DeleteConfirmationModal from '../../components/admin/DeleteConfirmationModal';
import RequirementsBuilder from '../../components/admin/RequirementsBuilder';

const STATUS_FILTER_OPTIONS = [
  { value: 'All', label: 'All Statuses' },
  { value: 'Active', label: 'Active Services' },
  { value: 'Inactive', label: 'Inactive Services' }
];

// Mirrors canonical backend DOCUMENTATION_STATUS_TRANSITIONS for clear admin guidance
// (backend remains the sole authoritative enforcer).
const DOCUMENTATION_ALLOWED_TRANSITIONS = {
  PENDING_PAYMENT: ['IN_REVIEW', 'CANCELLED'],
  PENDING: ['IN_REVIEW', 'ACTION_REQUIRED', 'ADDITIONAL_INFORMATION_REQUIRED', 'PROCESSING', 'REJECTED', 'CANCELLED'],
  IN_REVIEW: ['ACTION_REQUIRED', 'ADDITIONAL_INFORMATION_REQUIRED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  ACTION_REQUIRED: ['IN_REVIEW', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  ADDITIONAL_INFORMATION_REQUIRED: ['IN_REVIEW', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  PROCESSING: ['ACTION_REQUIRED', 'ADDITIONAL_INFORMATION_REQUIRED', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: []
};

const SENSITIVE_KEY_RE = /pan|aadhaa?r|passport|account.*(num|no)|ifsc|iban|swift|routing|tax|tin|gstin|ssn/i;

function maskValuePreview(val) {
  const str = String(val ?? '').trim();
  if (!str) return '—';
  if (str.length <= 4) return '•'.repeat(str.length);
  return `${'•'.repeat(Math.min(10, Math.max(4, str.length - 4)))}${str.slice(-4)}`;
}

function getDocStatusBadgeClasses(status) {
  const up = String(status || 'PENDING').toUpperCase();
  if (up === 'VERIFIED') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (up === 'NEEDS_REUPLOAD') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (up === 'REJECTED') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function formatDateTimeShort(val) {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(val);
  }
}

export default function AdminDocumentationPage() {
  const [adminTab, setAdminTab] = useState('orders'); // 'orders' | 'catalogue'
  const [services, setServices] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Customer Documentation Orders State
  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('ALL');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderDocs, setOrderDocs] = useState([]);
  const [orderDocsLoading, setOrderDocsLoading] = useState(false);
  const [orderStatusDraft, setOrderStatusDraft] = useState('IN_REVIEW');
  const [orderMessageDraft, setOrderMessageDraft] = useState('');
  const [orderAdminNotesDraft, setOrderAdminNotesDraft] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionTitle, setCorrectionTitle] = useState('');
  const [correctionReqKey, setCorrectionReqKey] = useState('');
  const [correctionTargetDocId, setCorrectionTargetDocId] = useState('');
  const [correctionAllowDuplicate, setCorrectionAllowDuplicate] = useState(false);
  const [deliverableNameDraft, setDeliverableNameDraft] = useState('');
  const [completeAfterUpload, setCompleteAfterUpload] = useState(false);
  const [revealedSensitiveKeys, setRevealedSensitiveKeys] = useState({});
  const [docReviewNotes, setDocReviewNotes] = useState({});
  const [docReviewBusyId, setDocReviewBusyId] = useState(null);
  const [docReviewFeedback, setDocReviewFeedback] = useState({});
  const [orderActionLoading, setOrderActionLoading] = useState(false);
  const [orderActionMsg, setOrderActionMsg] = useState('');
  const [orderActionErr, setOrderActionErr] = useState('');

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Delete State
  const [deleteTargetService, setDeleteTargetService] = useState(null);
  const [isDeletingService, setIsDeletingService] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  // Image Upload State
  const editImageInputRef = useRef(null);
  const addImageInputRef = useRef(null);
  const [isUploadingEditImage, setIsUploadingEditImage] = useState(false);
  const [isUploadingAddImage, setIsUploadingAddImage] = useState(false);

  // Edit Modal State
  const [editingService, setEditingService] = useState(null);
  const [editFormData, setEditFormData] = useState({
    title: '',
    category: '',
    shortDescription: '',
    description: '',
    icon: 'FileText',
    image: '',
    processingTime: '24–48 Hours',
    serviceFee: 0,
    governmentFee: 0,
    additionalCharges: 0,
    pricingUnit: 'PER_ORDER',
    displayOrder: 0,
    status: 'ACTIVE',
    isComingSoon: false,
    sections: [],
    requirements: [],
    faqs: [],
    eligibilityNotes: [],
    disclaimers: [],
    sensitiveDataNotice: '',
    changeSummary: '',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [],
    conditionPrompt: '',
    conditionOptions: []
  });
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState(null);

  // Add Service Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addFormData, setAddFormData] = useState({
    title: '',
    category: 'Visa & Travel Documentation',
    shortDescription: '',
    description: '',
    icon: 'FileText',
    image: '',
    processingTime: '24–48 Hours',
    serviceFee: 0,
    governmentFee: 0,
    additionalCharges: 0,
    pricingUnit: 'PER_ORDER',
    displayOrder: 0,
    status: 'ACTIVE',
    isComingSoon: false,
    sections: [],
    requirements: [],
    faqs: [],
    eligibilityNotes: [],
    disclaimers: [],
    sensitiveDataNotice: '',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [],
    conditionPrompt: '',
    conditionOptions: []
  });
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState(null);

  // Notification Banner
  const [bannerMessage, setBannerMessage] = useState(null);

  const loadOrders = async () => {
    setOrdersLoading(true);
    try {
      const res = await documentationService.getAllRequests({
        status: orderStatusFilter === 'ALL' ? undefined : orderStatusFilter,
        query: orderSearch.trim() || undefined
      }, { authContext: 'admin' });
      setOrders(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      console.error('Failed to load documentation orders:', err);
    } finally {
      setOrdersLoading(false);
    }
  };

  const loadData = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [data] = await Promise.all([
        documentationService.getAllServices({}, { authContext: 'admin' }),
        loadOrders()
      ]);
      setServices(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load documentation services:', err);
      setLoadError('Failed to load documentation services from server.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    loadOrders();
  }, [orderStatusFilter]);

  const closeOrderModal = () => {
    setSelectedOrder(null);
    setRevealedSensitiveKeys({});
    setOrderDocs([]);
    setDocReviewNotes({});
    setDocReviewFeedback({});
    setOrderActionMsg('');
    setOrderActionErr('');
  };

  const openOrderModal = async (order) => {
    setRevealedSensitiveKeys({});
    setSelectedOrder(order);
    setOrderStatusDraft(order.status || 'IN_REVIEW');
    setOrderMessageDraft(order.adminMessage || '');
    setOrderAdminNotesDraft(order.adminNotes || '');
    setCorrectionReason('');
    setCorrectionTitle('');
    setCorrectionReqKey('');
    setCorrectionTargetDocId('');
    setCorrectionAllowDuplicate(false);
    setDeliverableNameDraft(`${order.serviceTitle || 'Documentation'} Deliverable PDF`);
    setCompleteAfterUpload(false);
    setDocReviewNotes({});
    setDocReviewFeedback({});
    setOrderActionMsg('');
    setOrderActionErr('');
    setOrderDocs([]);
    setOrderDocsLoading(true);
    try {
      const [fullOrder, docs] = await Promise.all([
        documentationService.getRequestById(order._id || order.id, { authContext: 'admin' }).catch(() => order),
        documentationService.getRequestDocuments(order._id || order.id, { authContext: 'admin' }).catch(() => [])
      ]);
      if (fullOrder) {
        setSelectedOrder(fullOrder);
        setOrderStatusDraft(fullOrder.status || 'IN_REVIEW');
        setOrderMessageDraft(fullOrder.adminMessage || '');
        setOrderAdminNotesDraft(fullOrder.adminNotes || '');
      }
      setOrderDocs(Array.isArray(docs) ? docs : []);
    } catch {
      setOrderDocs([]);
    } finally {
      setOrderDocsLoading(false);
    }
  };

  const refreshSelectedOrderAndDocs = async (orderId) => {
    const [fullOrder, docs] = await Promise.all([
      documentationService.getRequestById(orderId, { authContext: 'admin' }),
      documentationService.getRequestDocuments(orderId, { authContext: 'admin' })
    ]);
    if (fullOrder) {
      setSelectedOrder(fullOrder);
      setOrderStatusDraft(fullOrder.status || 'IN_REVIEW');
      setOrderMessageDraft(fullOrder.adminMessage || '');
      setOrderAdminNotesDraft(fullOrder.adminNotes || '');
      setOrders((prev) => prev.map((o) => ((o._id || o.id) === (fullOrder._id || fullOrder.id) ? fullOrder : o)));
    }
    setOrderDocs(Array.isArray(docs) ? docs : []);
  };

  const handleSaveOrderStatus = async (statusOverride = null) => {
    if (!selectedOrder) return;
    const targetStatus = statusOverride || orderStatusDraft;
    setOrderActionLoading(true);
    setOrderActionErr('');
    setOrderActionMsg('');
    try {
      const updated = await documentationService.updateRequestStatus(
        selectedOrder._id || selectedOrder.id,
        {
          status: targetStatus,
          adminMessage: orderMessageDraft,
          adminNotes: orderAdminNotesDraft
        },
        { authContext: 'admin' }
      );
      setSelectedOrder(updated);
      setOrderStatusDraft(updated.status);
      setOrderMessageDraft(updated.adminMessage || '');
      setOrderAdminNotesDraft(updated.adminNotes || '');
      setOrders((prev) => prev.map((o) => ((o._id || o.id) === (updated._id || updated.id) ? updated : o)));
      setOrderActionMsg(`Order status updated to ${updated.status}.`);
    } catch (err) {
      setOrderActionErr(err?.data?.message || err?.message || 'Unable to update order status.');
    } finally {
      setOrderActionLoading(false);
    }
  };

  const handleReviewSingleDocument = async (doc, nextStatus) => {
    const docId = doc?.documentId || doc?.id || doc?._id;
    if (!docId || !selectedOrder) return;
    const reviewNote = String(docReviewNotes[docId] || '').trim();
    if (nextStatus === 'NEEDS_REUPLOAD' && !reviewNote) {
      setDocReviewFeedback((prev) => ({
        ...prev,
        [docId]: { status: 'error', message: 'Add a short review note explaining why re-upload is needed.' }
      }));
      return;
    }

    setDocReviewBusyId(docId);
    setDocReviewFeedback((prev) => ({ ...prev, [docId]: { status: 'loading', message: 'Saving review...' } }));
    try {
      await documentService.updateDocumentStatus(
        docId,
        {
          status: nextStatus,
          rejectionReason: nextStatus === 'NEEDS_REUPLOAD' ? reviewNote : '',
          note: reviewNote
        },
        { authContext: 'admin' }
      );
      setDocReviewFeedback((prev) => ({
        ...prev,
        [docId]: {
          status: 'success',
          message: nextStatus === 'VERIFIED' ? 'Marked as Verified.' : 'Marked as Needs Re-upload.'
        }
      }));
      await refreshSelectedOrderAndDocs(selectedOrder._id || selectedOrder.id);
    } catch (err) {
      setDocReviewFeedback((prev) => ({
        ...prev,
        [docId]: { status: 'error', message: err?.data?.message || err?.message || 'Failed to update document status.' }
      }));
    } finally {
      setDocReviewBusyId(null);
    }
  };

  const handleSendOrderCorrection = async () => {
    if (!selectedOrder || !correctionReason.trim()) return;
    setOrderActionLoading(true);
    setOrderActionErr('');
    setOrderActionMsg('');
    try {
      const payload = {
        title: correctionTitle.trim() || 'Additional Information / Document',
        documentType: correctionTitle.trim() || correctionReqKey || 'Supporting Document',
        reason: correctionReason.trim(),
        adminMessage: correctionReason.trim(),
        ...(correctionReqKey ? { requirementKey: correctionReqKey } : {}),
        ...(correctionTargetDocId ? { targetDocumentId: correctionTargetDocId } : {}),
        ...(correctionAllowDuplicate ? { allowDuplicate: true } : {})
      };
      const updated = await documentationService.requestCorrections(
        selectedOrder._id || selectedOrder.id,
        payload,
        { authContext: 'admin' }
      );
      setSelectedOrder(updated);
      setOrderStatusDraft(updated.status);
      setOrderMessageDraft(updated.adminMessage || '');
      setOrderAdminNotesDraft(updated.adminNotes || '');
      setOrders((prev) => prev.map((o) => ((o._id || o.id) === (updated._id || updated.id) ? updated : o)));
      setCorrectionReason('');
      setCorrectionTitle('');
      setCorrectionReqKey('');
      setCorrectionTargetDocId('');
      setCorrectionAllowDuplicate(false);
      setOrderActionMsg('Targeted correction request issued to customer.');
    } catch (err) {
      setOrderActionErr(err?.data?.message || err?.message || 'Failed to request corrections.');
    } finally {
      setOrderActionLoading(false);
    }
  };

  const handleUploadDeliverable = async (file) => {
    if (!selectedOrder || !file) return;
    setOrderActionLoading(true);
    setOrderActionErr('');
    setOrderActionMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('documentName', deliverableNameDraft.trim() || `${selectedOrder.serviceTitle} Deliverable PDF`);
      fd.append('markCompleted', completeAfterUpload ? 'true' : 'false');
      const res = await documentationService.uploadDeliverablePdf(selectedOrder._id || selectedOrder.id, fd, { authContext: 'admin' });
      const updated = res?.request || selectedOrder;
      setSelectedOrder(updated);
      setOrderStatusDraft(updated.status);
      setOrderMessageDraft(updated.adminMessage || '');
      setOrderAdminNotesDraft(updated.adminNotes || '');
      setOrders((prev) => prev.map((o) => ((o._id || o.id) === (updated._id || updated.id) ? updated : o)));
      const docs = await documentationService.getRequestDocuments(updated._id || updated.id, { authContext: 'admin' });
      setOrderDocs(Array.isArray(docs) ? docs : []);
      setDeliverableNameDraft(`${selectedOrder.serviceTitle || 'Documentation'} Deliverable PDF`);
      setOrderActionMsg(
        completeAfterUpload
          ? 'Deliverable PDF uploaded and order marked completed.'
          : 'Deliverable PDF uploaded. Upload additional files or click Complete Order when ready.'
      );
    } catch (err) {
      setOrderActionErr(err?.data?.message || err?.message || 'Failed to upload deliverable PDF.');
    } finally {
      setOrderActionLoading(false);
    }
  };

  // Filtered Services List
  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        s.title?.toLowerCase().includes(q) ||
        s.slug?.toLowerCase().includes(q) ||
        s.category?.toLowerCase().includes(q) ||
        s.shortDescription?.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Active' && (s.isActive || s.status === 'ACTIVE')) ||
        (statusFilter === 'Inactive' && (!s.isActive || s.status === 'INACTIVE'));

      return matchesSearch && matchesStatus;
    });
  }, [services, searchQuery, statusFilter]);

  // Open Edit Modal
  const handleEditClick = (service) => {
    setEditingService(service);
    setEditFormData({
      title: service.title || '',
      category: service.category || 'Visa & Travel Documentation',
      shortDescription: service.shortDescription || '',
      description: service.description || '',
      icon: service.icon || 'FileText',
      image: service.image || '',
      processingTime: service.processingTime || '24–48 Hours',
      serviceFee: service.serviceFee !== undefined && service.serviceFee !== null ? Number(service.serviceFee) : 0,
      governmentFee: service.governmentFee !== undefined && service.governmentFee !== null ? Number(service.governmentFee) : 0,
      additionalCharges: service.additionalCharges !== undefined && service.additionalCharges !== null ? Number(service.additionalCharges) : 0,
      pricingUnit: service.pricingUnit || 'PER_ORDER',
      displayOrder: service.displayOrder || 0,
      status: service.isActive || service.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      isComingSoon: Boolean(service.isComingSoon),
      sections: Array.isArray(service.sections) ? service.sections : [],
      requirements: Array.isArray(service.requirements) ? service.requirements : [],
      faqs: Array.isArray(service.faqs) ? service.faqs : [],
      eligibilityNotes: Array.isArray(service.eligibilityNotes) ? service.eligibilityNotes : [],
      disclaimers: Array.isArray(service.disclaimers) ? service.disclaimers : [],
      sensitiveDataNotice: service.sensitiveDataNotice || '',
      changeSummary: '',
      deliverablesHeader: service.deliverablesHeader || 'What NimuFly prepares for you',
      deliverables: Array.isArray(service.deliverables) ? service.deliverables : [],
      conditionPrompt: service.conditionPrompt || '',
      conditionOptions: Array.isArray(service.conditionOptions) ? service.conditionOptions : []
    });
    setSaveSuccess(false);
    setSaveError(null);
  };

  // Submit Edit Form
  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);
    try {
      const idToUpdate = editingService.id || editingService._id;
      const updated = await documentationService.updateService(
        idToUpdate,
        { ...editFormData, publishConfig: true },
        { authContext: 'admin' }
      );
      setServices((prev) =>
        prev.map((s) => ((s.id || s._id) === idToUpdate ? { ...s, ...updated } : s))
      );
      setSaveSuccess(true);
      setBannerMessage(`Service "${updated.title}" saved & published (v${updated.configVersion || 2}).`);
      setTimeout(() => {
        setEditingService(null);
        setSaveSuccess(false);
      }, 700);
    } catch (err) {
      console.error('Failed to update documentation service:', err);
      setSaveError(err.message || 'Failed to update service.');
    } finally {
      setIsSaving(false);
    }
  };

  // Submit Add Service Form
  const handleSaveCreate = async (e) => {
    e.preventDefault();
    setIsCreating(true);
    setCreateError(null);
    try {
      const created = await documentationService.createService(
        { ...addFormData, publishConfig: true },
        { authContext: 'admin' }
      );
      setServices((prev) => [...prev, created]);
      setBannerMessage(`New service "${created.title}" created & published!`);
      setIsAddModalOpen(false);
      setAddFormData({
        title: '',
        category: 'Visa & Travel Documentation',
        shortDescription: '',
        description: '',
        icon: 'FileText',
        image: '',
        processingTime: '24–48 Hours',
        serviceFee: 0,
        governmentFee: 0,
        additionalCharges: 0,
        pricingUnit: 'PER_ORDER',
        displayOrder: 0,
        status: 'ACTIVE',
        isComingSoon: false,
        sections: [],
        requirements: [],
        faqs: [],
        eligibilityNotes: [],
        disclaimers: [],
        sensitiveDataNotice: '',
        deliverablesHeader: 'What NimuFly prepares for you',
        deliverables: [],
        conditionPrompt: '',
        conditionOptions: []
      });
    } catch (err) {
      console.error('Failed to create documentation service:', err);
      setCreateError(err.message || 'Failed to create service.');
    } finally {
      setIsCreating(false);
    }
  };

  // Delete Action Handlers
  const handleOpenDelete = (service) => {
    setDeleteTargetService(service);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetService) return;
    setIsDeletingService(true);
    setDeleteError(null);
    try {
      const idToDelete = deleteTargetService.id || deleteTargetService._id;
      await documentationService.deleteService(idToDelete, { authContext: 'admin' });
      setServices((prev) => prev.filter((s) => (s.id || s._id) !== idToDelete));
      setBannerMessage(`Documentation service "${deleteTargetService.title}" removed safely.`);
      setDeleteTargetService(null);
    } catch (err) {
      console.error('Failed to delete documentation service:', err);
      setDeleteError(err.message || 'Failed to delete documentation service.');
    } finally {
      setIsDeletingService(false);
    }
  };

  // Image Upload Handlers
  const handleImageUpload = async (file, isEdit = true) => {
    if (!file) return;
    if (isEdit) setIsUploadingEditImage(true);
    else setIsUploadingAddImage(true);

    try {
      const res = await adminService.uploadImage(file);
      if (res?.url) {
        if (isEdit) {
          setEditFormData((prev) => ({ ...prev, image: res.url }));
        } else {
          setAddFormData((prev) => ({ ...prev, image: res.url }));
        }
      }
    } catch (err) {
      console.error('Failed to upload service image:', err);
      if (isEdit) setSaveError('Image upload failed: ' + (err.message || ''));
      else setCreateError('Image upload failed: ' + (err.message || ''));
    } finally {
      if (isEdit) setIsUploadingEditImage(false);
      else setIsUploadingAddImage(false);
    }
  };

  // Quick toggle status
  const handleToggleStatus = async (service, e) => {
    e.stopPropagation();
    try {
      const idToUpdate = service.id || service._id;
      const newStatus = (service.status === 'ACTIVE' || service.isActive) ? 'INACTIVE' : 'ACTIVE';
      const updated = await documentationService.updateService(idToUpdate, {
        status: newStatus,
        isActive: newStatus === 'ACTIVE'
      }, { authContext: 'admin' });
      setServices((prev) =>
        prev.map((s) => ((s.id || s._id) === idToUpdate ? { ...s, ...updated } : s))
      );
    } catch (err) {
      console.error('Failed to toggle service status:', err);
    }
  };

  return (
    <div className="space-y-5">
      
      {/* Banner */}
      {bannerMessage && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between">
          <span>{bannerMessage}</span>
          <button
            onClick={() => setBannerMessage(null)}
            className="text-emerald-600 hover:text-emerald-800 p-0.5"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 1. PAGE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200/80">
        <div>
          <h1 className="text-2xl font-black text-[#082B61] tracking-tight">
            Documentation Orders & Services
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Review customer orders, request document corrections, upload deliverables, and manage service pricing.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setAdminTab('orders')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${adminTab === 'orders' ? 'bg-white text-[#2563EB] shadow-2xs' : 'text-slate-600'}`}
            >
              Customer Orders ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('catalogue')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${adminTab === 'catalogue' ? 'bg-white text-[#2563EB] shadow-2xs' : 'text-slate-600'}`}
            >
              Catalogue & Pricing ({services.length})
            </button>
          </div>
          {adminTab === 'catalogue' && (
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1d4ed8] text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
            >
              <Plus size={14} />
              <span>Add Service</span>
            </button>
          )}

          <button
            type="button"
            onClick={loadData}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors cursor-pointer shadow-2xs"
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin text-[#2563EB]' : 'text-slate-400'} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* CUSTOMER ORDERS QUEUE TAB */}
      {adminTab === 'orders' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-3 border border-slate-200 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search size={14} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') loadOrders(); }}
                placeholder="Search DOC-ref, applicant name, phone, service..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={orderStatusFilter}
                onChange={(e) => setOrderStatusFilter(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61]"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING_PAYMENT">PENDING_PAYMENT</option>
                <option value="IN_REVIEW">IN_REVIEW</option>
                <option value="ACTION_REQUIRED">ACTION_REQUIRED</option>
                <option value="ADDITIONAL_INFORMATION_REQUIRED">ADDITIONAL_INFORMATION_REQUIRED</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="COMPLETED">COMPLETED</option>
                <option value="REJECTED">REJECTED</option>
                <option value="CANCELLED">CANCELLED</option>
                <option value="PENDING">PENDING (Legacy)</option>
              </select>
              <button
                type="button"
                onClick={loadOrders}
                className="h-9 px-3 rounded-lg bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
              >
                Search
              </button>
            </div>
          </div>

          {ordersLoading ? (
            <div className="bg-white rounded-xl p-12 border border-slate-200 text-center">
              <Loader2 size={24} className="animate-spin text-[#2563EB] mx-auto" />
            </div>
          ) : orders.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center border border-slate-200 text-xs text-slate-500 font-semibold">
              No documentation orders found.
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold text-slate-400 uppercase">
                    <th className="py-2.5 px-3.5">Order Ref</th>
                    <th className="py-2.5 px-3.5">Service</th>
                    <th className="py-2.5 px-3.5">Applicant</th>
                    <th className="py-2.5 px-3.5">Total / Payment</th>
                    <th className="py-2.5 px-3.5">Status</th>
                    <th className="py-2.5 px-3.5 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map((ord) => {
                    const total = ord.pricingSnapshot?.totalAmount ?? ord.totalAmount ?? ord.price ?? 0;
                    return (
                      <tr key={ord._id || ord.id} className="hover:bg-slate-50">
                        <td className="py-3 px-3.5 font-mono font-bold text-[#2563EB]">{ord.requestId || ord.referenceNumber}</td>
                        <td className="py-3 px-3.5 font-bold text-[#082B61]">{ord.serviceTitle}</td>
                        <td className="py-3 px-3.5">
                          <div className="font-bold text-[#082B61]">{ord.applicant?.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {ord.applicant?.email || '—'}{ord.applicant?.phone ? ` • ${ord.applicant.phone}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3.5">
                          <div className="font-bold text-[#082B61]">₹{Number(total).toLocaleString('en-IN')}</div>
                          <span className="text-[10px] font-semibold text-slate-500">{ord.paymentStatus || 'LEGACY'}</span>
                        </td>
                        <td className="py-3 px-3.5">
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => openOrderModal(ord)}
                            className="px-3 py-1 rounded-lg bg-blue-50 text-[#2563EB] font-bold cursor-pointer"
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 2. SEARCH & HOVER DROPDOWN FILTERS */}
      {adminTab === 'catalogue' && (
      <div className="space-y-4">
      <div className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {/* Search Bar */}
          <div className="relative flex-grow">
            <Search size={15} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search documentation services by title, category, or keyword..."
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

          {/* Hover Status Filter */}
          <div className="flex items-center gap-2">
            <AdminDropdown
              value={statusFilter}
              onChange={setStatusFilter}
              options={STATUS_FILTER_OPTIONS}
              labelPrefix="Status"
              icon={Filter}
            />

            {(searchQuery || statusFilter !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('All');
                }}
                className="text-xs font-bold text-[#2563EB] hover:underline px-2 py-1 cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 3. DOCUMENTATION SERVICES TABLE */}
      {isLoading ? (
        <div className="bg-white rounded-xl p-12 border border-slate-200/80 text-center space-y-2">
          <Loader2 size={24} className="animate-spin text-[#2563EB] mx-auto" />
          <p className="text-xs font-bold text-[#082B61]">Loading services...</p>
        </div>
      ) : loadError ? (
        <div className="bg-white rounded-xl p-8 border border-red-200 text-center space-y-2">
          <AlertCircle size={24} className="text-red-500 mx-auto" />
          <p className="text-xs font-bold text-red-700">{loadError}</p>
          <button
            type="button"
            onClick={loadData}
            className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filteredServices.length === 0 ? (
        <div className="bg-white rounded-xl p-10 text-center border border-slate-200/80 space-y-2">
          <FileText size={28} className="text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-[#082B61]">No documentation services found</h3>
          <p className="text-xs text-slate-400 font-medium">
            Try adjusting your search query or reset the filter.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/90 text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
                  <th className="py-2.5 px-3.5">Service Name</th>
                  <th className="py-2.5 px-3.5">Category</th>
                  <th className="py-2.5 px-3.5">Processing</th>
                  <th className="py-2.5 px-3.5">Service Fee</th>
                  <th className="py-2.5 px-3.5">Govt Fee</th>
                  <th className="py-2.5 px-3.5">Requirements</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-[#082B61]">
                {filteredServices.map((service) => {
                  const reqCount = Array.isArray(service.requirements) ? service.requirements.length : 0;
                  const isActive = service.status === 'ACTIVE' || service.isActive;

                  return (
                    <tr
                      key={service.id || service._id}
                      onClick={() => handleEditClick(service)}
                      className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      {/* Title & Slug */}
                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-blue-50 text-[#2563EB] flex items-center justify-center flex-shrink-0 shadow-2xs">
                            <FileText size={14} />
                          </div>
                          <div>
                            <span className="font-bold text-[#082B61] block leading-tight">
                              {service.title}
                            </span>
                            <span className="text-[10px] text-slate-400 block font-mono">
                              /{service.slug}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Category */}
                      <td className="py-3 px-3.5 text-slate-600">
                        {service.category || 'Documentation'}
                      </td>

                      {/* Processing */}
                      <td className="py-3 px-3.5 text-slate-500 whitespace-nowrap">
                        {service.processingTime || '24–48 Hours'}
                      </td>

                      {/* Service Fee */}
                      <td className="py-3 px-3.5 font-bold text-[#082B61] whitespace-nowrap">
                        ₹{(service.serviceFee !== undefined && service.serviceFee !== null ? Number(service.serviceFee) : 0).toLocaleString('en-IN')}
                      </td>

                      {/* Govt Fee */}
                      <td className="py-3 px-3.5 font-medium text-slate-500 whitespace-nowrap">
                        {service.governmentFee && Number(service.governmentFee) > 0
                          ? `₹${Number(service.governmentFee).toLocaleString('en-IN')}`
                          : '₹0'}
                      </td>

                      {/* Requirements & Version Badge */}
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-[#2563EB] text-[11px] font-bold border border-blue-100">
                            <ListChecks size={12} />
                            <span>{reqCount} {reqCount === 1 ? 'field' : 'fields'}</span>
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono font-bold">
                            v{service.configVersion || 1}
                          </span>
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <AdminStatusBadge status={isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => handleEditClick(service)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:text-[#2563EB] hover:border-blue-200 text-slate-600 text-xs font-semibold transition-colors cursor-pointer shadow-2xs"
                          >
                            <Edit2 size={12} />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={(e) => handleToggleStatus(service, e)}
                            title={isActive ? 'Deactivate Service' : 'Activate Service'}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              isActive
                                ? 'border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                            }`}
                          >
                            <Power size={13} />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenDelete(service)}
                            title="Delete Service"
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer shadow-2xs"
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
      </div>
      )}

      {/* 4. EDIT SERVICE MODAL */}
      {editingService && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl border border-slate-200 flex flex-col animate-in fade-in zoom-in-95 duration-150">
            
            <div className="sticky top-0 z-20 bg-white p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-[#082B61]">Edit Documentation Service</h3>
                <p className="text-[11px] text-slate-400 font-medium">
                  {editingService.title} • Backend slug: /{editingService.slug}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setEditingService(null)}
                className="w-7 h-7 rounded-lg border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-[#082B61] transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-4 sm:p-6 space-y-6 flex-grow">
              {saveSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600 flex-shrink-0" />
                  <span>Service updated successfully!</span>
                </div>
              )}

              {saveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="flex-shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              {/* SECTION 1: Basic Information */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">1. Basic Information</h4>
                  <p className="text-[11px] text-slate-400">Primary service identification and customer-facing name.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Service Title *
                    </label>
                    <input
                      type="text"
                      value={editFormData.title}
                      onChange={(e) => setEditFormData({ ...editFormData, title: e.target.value })}
                      required
                      placeholder="e.g. Income Tax Return (ITR) Filing"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Customer-facing service title</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Category
                    </label>
                    <input
                      type="text"
                      value={editFormData.category}
                      onChange={(e) => setEditFormData({ ...editFormData, category: e.target.value })}
                      placeholder="e.g. Visa & Travel Documentation"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Categorization for navigation filters</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Short Description
                  </label>
                  <input
                    type="text"
                    value={editFormData.shortDescription}
                    onChange={(e) => setEditFormData({ ...editFormData, shortDescription: e.target.value })}
                    placeholder="Concise overview shown on service cards"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Displayed on search results and catalog cards</span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Full Description
                  </label>
                  <textarea
                    rows={2}
                    value={editFormData.description}
                    onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                    placeholder="Full explanation of the service and preparation steps..."
                    className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                  />
                </div>
              </div>

              {/* SECTION 2: Service Details & Turnaround */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">2. Service Details & Turnaround</h4>
                  <p className="text-[11px] text-slate-400">Processing timelines and deliverables prepared by NimuFly.</p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Processing / Turnaround Time
                  </label>
                  <input
                    type="text"
                    value={editFormData.processingTime}
                    onChange={(e) => setEditFormData({ ...editFormData, processingTime: e.target.value })}
                    placeholder="e.g. 24–48 Hours"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Expected turnaround shown on product card and checkout</span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Deliverables (What NimuFly will prepare for you, one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={Array.isArray(editFormData.deliverables) ? editFormData.deliverables.join('\n') : ''}
                    onChange={(e) =>
                      setEditFormData({
                        ...editFormData,
                        deliverables: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean)
                      })
                    }
                    placeholder="Official embassy-standard cover letter&#10;Verified itinerary breakdown"
                    className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                  />
                </div>
              </div>

              {/* SECTION 3: Pricing & Fees */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">3. Pricing & Fees</h4>
                  <p className="text-[11px] text-slate-400">All pricing is backend-authoritative. Transparent breakdown between NimuFly and official fees.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      NimuFly Service Fee (₹) *
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={editFormData.serviceFee}
                      onChange={(e) => setEditFormData({ ...editFormData, serviceFee: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Government / Embassy Fee (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={editFormData.governmentFee}
                      onChange={(e) => setEditFormData({ ...editFormData, governmentFee: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Additional Charges (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={editFormData.additionalCharges || 0}
                      onChange={(e) => setEditFormData({ ...editFormData, additionalCharges: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-blue-50/60 border border-blue-100 text-xs">
                  <span className="font-bold text-[#082B61]">
                    Total Customer Payable: ₹{(Number(editFormData.governmentFee || 0) + Number(editFormData.serviceFee || 0) + Number(editFormData.additionalCharges || 0)).toLocaleString('en-IN')}
                  </span>
                  <span className="text-[11px] text-slate-500">Changes apply to future orders only.</span>
                </div>
              </div>

              {/* SECTION 4: Dynamic Fields, Rules & Document Requirements */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1 flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">4. Dynamic Fields & Document Builder</h4>
                    <p className="text-[11px] text-slate-400">Configure input fields, conditional visibility/required rules, file limits, and live form preview.</p>
                  </div>
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-[#082B61]">
                    Config v{editingService.configVersion || 1}
                  </span>
                </div>

                <RequirementsBuilder
                  requirements={editFormData.requirements}
                  sections={editFormData.sections}
                  onSectionsChange={(secs) => setEditFormData((prev) => ({ ...prev, sections: secs }))}
                  onChange={(reqs) => setEditFormData((prev) => ({ ...prev, requirements: reqs }))}
                  allowFieldTypes={true}
                  enableDynamicBuilder={true}
                  serviceTitle={editFormData.title}
                  previewSlug={editingService?.slug}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Sensitive Data Notice
                    </label>
                    <textarea
                      rows={2}
                      value={editFormData.sensitiveDataNotice}
                      onChange={(e) => setEditFormData({ ...editFormData, sensitiveDataNotice: e.target.value })}
                      placeholder="Privacy notice shown before collecting KYC/financial data..."
                      className="w-full p-2 rounded-lg border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Disclaimers (one per line)
                    </label>
                    <textarea
                      rows={2}
                      value={Array.isArray(editFormData.disclaimers) ? editFormData.disclaimers.join('\n') : ''}
                      onChange={(e) =>
                        setEditFormData({
                          ...editFormData,
                          disclaimers: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean)
                        })
                      }
                      placeholder="Service-specific limitations or notices..."
                      className="w-full p-2 rounded-lg border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    FAQs (Format: Question | Answer, one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={
                      Array.isArray(editFormData.faqs)
                        ? editFormData.faqs.map((f) => `${f.question || ''} | ${f.answer || ''}`).join('\n')
                        : ''
                    }
                    onChange={(e) => {
                      const parsed = e.target.value
                        .split('\n')
                        .map((line) => {
                          const [q, ...rest] = line.split('|');
                          const question = (q || '').trim();
                          const answer = rest.join('|').trim();
                          return question ? { question, answer: answer || question } : null;
                        })
                        .filter(Boolean);
                      setEditFormData({ ...editFormData, faqs: parsed });
                    }}
                    placeholder="Can I edit details later? | Yes, before submitting payment."
                    className="w-full p-2 rounded-lg border border-slate-200 text-xs mb-3"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Publish Change Note (optional, logged to version history)
                  </label>
                  <input
                    type="text"
                    value={editFormData.changeSummary}
                    onChange={(e) => setEditFormData({ ...editFormData, changeSummary: e.target.value })}
                    placeholder="e.g. Added Business Travel conditional fields"
                    className="w-full h-8 px-3 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
              </div>

              {/* SECTION 5: Service Image */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">5. Service Image</h4>
                  <p className="text-[11px] text-slate-400">Upload an image or specify an image URL stored in Cloudflare R2 / media storage.</p>
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3.5 p-3 rounded-xl border border-slate-200/80 bg-slate-50/60">
                  <div className="w-20 h-16 rounded-lg overflow-hidden bg-slate-200 border border-slate-300 flex-shrink-0 relative shadow-2xs">
                    <img
                      src={editFormData.image || 'https://images.unsplash.com/photo-1450133064473-71024230f91b?auto=format&fit=crop&w=600&q=80'}
                      alt="Service preview"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.target.src = 'https://images.unsplash.com/photo-1450133064473-71024230f91b?auto=format&fit=crop&w=600&q=80';
                      }}
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-2 w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="file"
                        ref={editImageInputRef}
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImageUpload(file, true);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => editImageInputRef.current?.click()}
                        disabled={isUploadingEditImage}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[#082B61] text-xs font-bold transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                      >
                        {isUploadingEditImage ? (
                          <>
                            <Loader2 size={13} className="animate-spin text-[#2563EB]" />
                            <span>Uploading to Storage...</span>
                          </>
                        ) : (
                          <>
                            <Upload size={13} />
                            <span>Upload Image</span>
                          </>
                        )}
                      </button>

                      {editFormData.image && (
                        <button
                          type="button"
                          onClick={() => setEditFormData({ ...editFormData, image: '' })}
                          className="text-xs text-rose-600 hover:underline px-1 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={editFormData.image}
                      onChange={(e) => setEditFormData({ ...editFormData, image: e.target.value })}
                      placeholder="Or enter direct image URL (https://...)"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono text-slate-600 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION 6: Visibility & Ordering */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">6. Visibility & Ordering</h4>
                  <p className="text-[11px] text-slate-400">Control active publication status on the customer portal.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Status
                    </label>
                    <select
                      value={editFormData.status}
                      disabled={editFormData.isComingSoon}
                      onChange={(e) => setEditFormData({ ...editFormData, status: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB] cursor-pointer disabled:opacity-50"
                    >
                      <option value="ACTIVE">ACTIVE (Published to Customer Portal)</option>
                      <option value="INACTIVE">INACTIVE (Hidden from Customers)</option>
                    </select>
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(editFormData.isComingSoon)}
                        onChange={(e) =>
                          setEditFormData({
                            ...editFormData,
                            isComingSoon: e.target.checked,
                            status: e.target.checked ? 'INACTIVE' : editFormData.status
                          })
                        }
                      />
                      <span>Mark as Coming Soon (blocks ordering cleanly)</span>
                    </label>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Display Order Rank
                    </label>
                    <input
                      type="number"
                      value={editFormData.displayOrder}
                      onChange={(e) => setEditFormData({ ...editFormData, displayOrder: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Lower numbers appear first on the page</span>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingService(null)}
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
                      <span>Saving to Database...</span>
                    </>
                  ) : (
                    <>
                      <Save size={13} />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* 5. ADD SERVICE MODAL */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl border border-slate-200 flex flex-col animate-in fade-in zoom-in-95 duration-150">
            
            <div className="sticky top-0 z-20 bg-white p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-[#082B61]">Add Documentation Service</h3>
                <p className="text-[11px] text-slate-400 font-medium">
                  Create a new documentation product. Backend automatically generates clean unique slugs.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="w-7 h-7 rounded-lg border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-[#082B61] transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSaveCreate} className="p-4 sm:p-6 space-y-6 flex-grow">
              {createError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle size={15} className="flex-shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              {/* SECTION 1: Basic Information */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">1. Basic Information</h4>
                  <p className="text-[11px] text-slate-400">Primary service identification and customer-facing name.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Service Title *
                    </label>
                    <input
                      type="text"
                      value={addFormData.title}
                      onChange={(e) => setAddFormData({ ...addFormData, title: e.target.value })}
                      required
                      placeholder="e.g. Cover Letter Preparation"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Customer-facing service title</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Category
                    </label>
                    <input
                      type="text"
                      value={addFormData.category}
                      onChange={(e) => setAddFormData({ ...addFormData, category: e.target.value })}
                      placeholder="e.g. Visa & Travel Documentation"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Categorization for navigation filters</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Short Description
                  </label>
                  <input
                    type="text"
                    value={addFormData.shortDescription}
                    onChange={(e) => setAddFormData({ ...addFormData, shortDescription: e.target.value })}
                    placeholder="Concise overview shown on service cards"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Displayed on search results and catalog cards</span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Full Description
                  </label>
                  <textarea
                    rows={2}
                    value={addFormData.description}
                    onChange={(e) => setAddFormData({ ...addFormData, description: e.target.value })}
                    placeholder="Full explanation of the service and preparation steps..."
                    className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                  />
                </div>
              </div>

              {/* SECTION 2: Service Details & Turnaround */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">2. Service Details & Turnaround</h4>
                  <p className="text-[11px] text-slate-400">Processing timelines and deliverables prepared by NimuFly.</p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Processing / Turnaround Time
                  </label>
                  <input
                    type="text"
                    value={addFormData.processingTime}
                    onChange={(e) => setAddFormData({ ...addFormData, processingTime: e.target.value })}
                    placeholder="e.g. 24–48 Hours"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Expected turnaround shown on product card and checkout</span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                    Deliverables (What NimuFly will prepare for you, one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={Array.isArray(addFormData.deliverables) ? addFormData.deliverables.join('\n') : ''}
                    onChange={(e) =>
                      setAddFormData({
                        ...addFormData,
                        deliverables: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean)
                      })
                    }
                    placeholder="Official embassy-standard cover letter&#10;Verified itinerary breakdown"
                    className="w-full p-2.5 rounded-lg border border-slate-200 text-xs font-medium text-[#082B61] focus:outline-none focus:border-[#2563EB] resize-none"
                  />
                </div>
              </div>

              {/* SECTION 3: Pricing & Fees */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">3. Pricing & Fees</h4>
                  <p className="text-[11px] text-slate-400">All pricing is backend-authoritative. Transparent breakdown between NimuFly and official fees.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Service Fee (₹) *
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={addFormData.serviceFee}
                      onChange={(e) => setAddFormData({ ...addFormData, serviceFee: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Amount charged by NimuFly to the customer.</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Government / Embassy Fee (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={addFormData.governmentFee}
                      onChange={(e) => setAddFormData({ ...addFormData, governmentFee: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Official fee charged by the embassy or government. Leave empty if not applicable; the customer portal will show ₹0.</span>
                  </div>
                </div>
              </div>

              {/* SECTION 4: Dynamic Fields & Document Builder */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">4. Dynamic Fields & Document Builder</h4>
                  <p className="text-[11px] text-slate-400">Configure structured form inputs, conditional rules, and accepted file uploads.</p>
                </div>

                <RequirementsBuilder
                  requirements={addFormData.requirements}
                  sections={addFormData.sections}
                  onSectionsChange={(secs) => setAddFormData((prev) => ({ ...prev, sections: secs }))}
                  onChange={(reqs) => setAddFormData((prev) => ({ ...prev, requirements: reqs }))}
                  allowFieldTypes={true}
                  enableDynamicBuilder={true}
                  serviceTitle={addFormData.title || 'New Documentation Service'}
                />
              </div>

              {/* SECTION 5: Service Image */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">5. Service Image</h4>
                  <p className="text-[11px] text-slate-400">Upload an image or specify an image URL stored in Cloudflare R2 / media storage.</p>
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3.5 p-3 rounded-xl border border-slate-200/80 bg-slate-50/60">
                  <div className="w-20 h-16 rounded-lg overflow-hidden bg-slate-200 border border-slate-300 flex-shrink-0 relative shadow-2xs">
                    <img
                      src={addFormData.image || 'https://images.unsplash.com/photo-1450133064473-71024230f91b?auto=format&fit=crop&w=600&q=80'}
                      alt="Service preview"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.target.src = 'https://images.unsplash.com/photo-1450133064473-71024230f91b?auto=format&fit=crop&w=600&q=80';
                      }}
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-2 w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="file"
                        ref={addImageInputRef}
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImageUpload(file, false);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => addImageInputRef.current?.click()}
                        disabled={isUploadingAddImage}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[#082B61] text-xs font-bold transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                      >
                        {isUploadingAddImage ? (
                          <>
                            <Loader2 size={13} className="animate-spin text-[#2563EB]" />
                            <span>Uploading to Storage...</span>
                          </>
                        ) : (
                          <>
                            <Upload size={13} />
                            <span>Upload Image</span>
                          </>
                        )}
                      </button>

                      {addFormData.image && (
                        <button
                          type="button"
                          onClick={() => setAddFormData({ ...addFormData, image: '' })}
                          className="text-xs text-rose-600 hover:underline px-1 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={addFormData.image}
                      onChange={(e) => setAddFormData({ ...addFormData, image: e.target.value })}
                      placeholder="Or enter direct image URL (https://...)"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono text-slate-600 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION 6: Visibility & Ordering */}
              <div className="space-y-3">
                <div className="border-b border-slate-100 pb-1">
                  <h4 className="text-xs font-bold text-[#082B61] uppercase tracking-wider">6. Visibility & Ordering</h4>
                  <p className="text-[11px] text-slate-400">Control active publication status on the customer portal.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Status
                    </label>
                    <select
                      value={addFormData.status}
                      onChange={(e) => setAddFormData({ ...addFormData, status: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB] cursor-pointer"
                    >
                      <option value="ACTIVE">ACTIVE (Published to Customer Portal)</option>
                      <option value="INACTIVE">INACTIVE (Hidden from Customers)</option>
                    </select>
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Inactive services will not be visible to clients</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#082B61] mb-1">
                      Display Order Rank
                    </label>
                    <input
                      type="number"
                      value={addFormData.displayOrder}
                      onChange={(e) => setAddFormData({ ...addFormData, displayOrder: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Lower numbers appear first on the page</span>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isCreating}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1d4ed8] text-white text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isCreating ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Creating in Database...</span>
                    </>
                  ) : (
                    <>
                      <Plus size={13} />
                      <span>Create Service</span>
                    </>
                  )}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* ORDER REVIEW & DELIVERABLE MODAL */}
      {selectedOrder && (() => {
        const snapshotFields = Array.isArray(selectedOrder.requirementsSnapshot) ? selectedOrder.requirementsSnapshot : [];
        const snapshotMetaMap = new Map(
          snapshotFields.map((s) => [s.fieldId || s._id || s.title, s])
        );
        const embeddedSupersededIds = new Set(
          (Array.isArray(selectedOrder.documents) ? selectedOrder.documents : [])
            .filter((d) => d?.isSuperseded && d?.documentId)
            .map((d) => String(d.documentId))
        );

        const canonicalDocs = Array.isArray(orderDocs) ? orderDocs : [];
        const deliverableDocs = canonicalDocs.filter((d) => d.documentCategory === 'DELIVERABLE');
        const customerDocs = canonicalDocs.filter((d) => d.documentCategory !== 'DELIVERABLE');
        const activeCustomerDocs = customerDocs.filter(
          (d) => !d.isSuperseded && !d.supersededBy && !embeddedSupersededIds.has(String(d.documentId || d.id))
        );
        const supersededCustomerDocs = customerDocs.filter(
          (d) => d.isSuperseded || Boolean(d.supersededBy) || embeddedSupersededIds.has(String(d.documentId || d.id))
        );

        const allCorrections = Array.isArray(selectedOrder.correctionRequests) ? selectedOrder.correctionRequests : [];
        const openCorrections = allCorrections.filter((c) => c && c.status === 'OPEN');
        const pastCorrections = allCorrections.filter((c) => c && c.status !== 'OPEN');

        const isTerminalOrder = ['CANCELLED', 'REJECTED'].includes(String(selectedOrder.status || '').toUpperCase());
        const isPaidOrFree =
          selectedOrder.paymentStatus === 'SUCCESS' ||
          selectedOrder.paymentStatus === 'NO_PAYMENT_REQUIRED' ||
          Number(selectedOrder.pricingSnapshot?.totalAmount ?? selectedOrder.totalAmount ?? selectedOrder.price ?? 0) === 0;
        const canUploadDeliverable = !isTerminalOrder && isPaidOrFree;
        const allowedNextStatuses = DOCUMENTATION_ALLOWED_TRANSITIONS[selectedOrder.status] || [];
        const statusOptions = Array.from(new Set([selectedOrder.status, ...allowedNextStatuses].filter(Boolean)));
        const canCompleteNow =
          canUploadDeliverable &&
          selectedOrder.status !== 'COMPLETED' &&
          deliverableDocs.length > 0 &&
          openCorrections.length === 0 &&
          allowedNextStatuses.includes('COMPLETED');

        const docNameById = new Map(
          canonicalDocs.map((d) => [String(d.documentId || d.id), d.originalFilename || d.name || d.documentType])
        );

        return (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-xl border border-slate-200 p-6 space-y-5 text-xs">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono font-bold text-[#2563EB]">{selectedOrder.requestId || selectedOrder.referenceNumber}</span>
                <h3 className="text-base font-extrabold text-[#082B61]">{selectedOrder.serviceTitle}</h3>
              </div>
              <button type="button" onClick={closeOrderModal} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close modal">
                <X size={16} />
              </button>
            </div>

            {orderActionMsg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">{orderActionMsg}</div>}
            {orderActionErr && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">{orderActionErr}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div><span className="text-[10px] text-slate-400 block">Applicant</span><strong>{selectedOrder.applicant?.name}</strong></div>
              <div><span className="text-[10px] text-slate-400 block">Email / Contact Phone</span><strong>{selectedOrder.applicant?.email || '—'}{selectedOrder.applicant?.phone ? ` • ${selectedOrder.applicant.phone}` : ''}</strong></div>
              <div>
                <span className="text-[10px] text-slate-400 block">Payment / Config Snapshot</span>
                <strong>{selectedOrder.paymentStatus || 'LEGACY'} • v{selectedOrder.configVersionSnapshot || 1}</strong>
              </div>
            </div>

            {selectedOrder.legalConsent?.accepted && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Legal Consent Recorded: Terms ({selectedOrder.legalConsent.termsVersion}), Privacy ({selectedOrder.legalConsent.privacyVersion}), Refund ({selectedOrder.legalConsent.refundVersion})
                </span>
                <span className="font-mono text-[10px]">
                  {formatDateTimeShort(selectedOrder.legalConsent.acceptedAt)}
                </span>
              </div>
            )}

            {/* PART D: Sensitive Customer Details (Masked by default with deliberate reveal) */}
            {(() => {
              const staffDetails = selectedOrder.detailsForStaff || selectedOrder.details || {};
              const maskedFallback = selectedOrder.detailsMasked || {};
              const entries = Object.entries(staffDetails);
              if (entries.length === 0) return null;

              const renderStaffEntry = (fieldKey, val) => {
                const meta = snapshotMetaMap.get(fieldKey);
                const label = meta?.title || fieldKey.replace(/_/g, ' ');
                const isGroup = val && typeof val === 'object' && !Array.isArray(val) && !(val.startDate || val.endDate);
                const isSensitiveField = Boolean(meta?.isSensitive) || SENSITIVE_KEY_RE.test(fieldKey);
                const isRevealed = Boolean(revealedSensitiveKeys[fieldKey]);

                if (isGroup) {
                  const subMetaMap = new Map((meta?.subFields || []).map((sf) => [sf.fieldId, sf]));
                  return (
                    <div key={fieldKey} className="text-[11px] bg-slate-50/70 p-2.5 rounded-lg border border-slate-100 sm:col-span-2 space-y-1.5">
                      <span className="text-slate-500 block font-semibold">{label}</span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {Object.entries(val).map(([subK, subV]) => {
                          const subMeta = subMetaMap.get(subK);
                          const subKeyPath = `${fieldKey}.${subK}`;
                          const subSensitive = Boolean(subMeta?.isSensitive) || isSensitiveField || SENSITIVE_KEY_RE.test(subK);
                          const subRevealed = Boolean(revealedSensitiveKeys[subKeyPath]);
                          const maskedSub = maskedFallback?.[fieldKey]?.[subK] || maskValuePreview(subV);
                          return (
                            <div key={subK} className="flex items-center justify-between gap-2 bg-white px-2 py-1 rounded border border-slate-100">
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-400 block">{subMeta?.title || subK.replace(/_/g, ' ')}</span>
                                <strong className="text-[#082B61] break-words">
                                  {subSensitive && !subRevealed ? String(maskedSub) : String(subV ?? '—')}
                                </strong>
                              </div>
                              {subSensitive && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedSensitiveKeys((prev) => ({ ...prev, [subKeyPath]: !prev[subKeyPath] }))
                                  }
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2563EB] hover:underline cursor-pointer shrink-0"
                                >
                                  {subRevealed ? <EyeOff size={11} /> : <Eye size={11} />}
                                  <span>{subRevealed ? 'Hide' : 'Reveal'}</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                const formatted = (() => {
                  if (val === undefined || val === null || val === '') return '—';
                  if (Array.isArray(val)) return val.join(', ') || '—';
                  if (typeof val === 'object' && (val.startDate || val.endDate)) {
                    return `${val.startDate || '—'} to ${val.endDate || '—'}`;
                  }
                  return String(val);
                })();
                const maskedVal = maskedFallback?.[fieldKey] || maskValuePreview(formatted);

                return (
                  <div key={fieldKey} className="text-[11px] bg-slate-50/70 p-2 rounded-lg border border-slate-100 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-slate-500 block font-semibold">{label}</span>
                      <strong className="text-[#082B61] break-words">
                        {isSensitiveField && !isRevealed ? String(maskedVal) : formatted}
                      </strong>
                    </div>
                    {isSensitiveField && (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedSensitiveKeys((prev) => ({ ...prev, [fieldKey]: !prev[fieldKey] }))
                        }
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-[#2563EB] hover:underline cursor-pointer shrink-0"
                      >
                        {isRevealed ? <EyeOff size={11} /> : <Eye size={11} />}
                        <span>{isRevealed ? 'Hide' : 'Reveal'}</span>
                      </button>
                    )}
                  </div>
                );
              };

              return (
                <div className="p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-[#082B61]">Submitted Details (Frozen Snapshot)</h4>
                    <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                      {selectedOrder.detailsForStaff ? 'Sensitive fields masked by default (Reveal on demand)' : 'Masked summary'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {entries.map(([k, v]) => renderStaffEntry(k, v))}
                  </div>
                </div>
              );
            })()}

            {/* PART A: Individual Canonical Customer Document Review */}
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-[#082B61]">
                  Customer Documents — Authoritative Review ({activeCustomerDocs.length} active)
                </h4>
                {orderDocsLoading && <Loader2 size={14} className="animate-spin text-[#2563EB]" />}
              </div>

              {orderDocsLoading ? (
                <p className="text-slate-400">Loading canonical document records...</p>
              ) : activeCustomerDocs.length === 0 ? (
                <p className="text-slate-400 italic">No active customer-uploaded documents found.</p>
              ) : (
                <div className="space-y-2.5">
                  {activeCustomerDocs.map((d) => {
                    const docId = d.documentId || d.id;
                    const isBusy = docReviewBusyId === docId;
                    const fb = docReviewFeedback[docId];
                    const reqLabel = d.requirementKey ? (snapshotMetaMap.get(d.requirementKey)?.title || d.requirementKey) : d.documentType;
                    return (
                      <div key={docId} className="p-3 rounded-xl bg-slate-50/70 border border-slate-200 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-[#082B61]">{d.name || d.originalFilename || 'Uploaded Document'}</span>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getDocStatusBadgeClasses(d.status)}`}>
                                {d.status || 'PENDING'}
                              </span>
                            </div>
                            <p className="text-[10.5px] text-slate-500">
                              Requirement: <strong className="text-slate-700">{reqLabel || 'Supporting'}</strong> • Uploaded: {formatDateTimeShort(d.uploadedAt)}
                              {d.verifiedAt ? ` • Reviewed: ${formatDateTimeShort(d.verifiedAt)}` : ''}
                            </p>
                            {(d.rejectionReason || d.note) && (
                              <p className="text-[10.5px] text-slate-600">
                                Review note: <em>{d.rejectionReason || d.note}</em>
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const url = await documentService.getDocumentPreviewUrl(d, '', { authContext: 'admin' });
                                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                } catch (err) {
                                  setOrderActionErr(err?.message || 'Unable to preview document.');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[#2563EB] font-bold hover:border-[#2563EB] cursor-pointer"
                            >
                              <Eye size={12} /> Preview
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await documentService.downloadDocument(d, '', { authContext: 'admin' });
                                } catch (err) {
                                  setOrderActionErr(err?.message || 'Unable to download document.');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[#082B61] font-bold hover:border-[#082B61] cursor-pointer"
                            >
                              <Download size={12} /> Download
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <input
                            type="text"
                            value={docReviewNotes[docId] || ''}
                            onChange={(e) => setDocReviewNotes((prev) => ({ ...prev, [docId]: e.target.value }))}
                            placeholder="Review note / reason (required for Needs Re-upload)"
                            className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                          />
                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewSingleDocument(d, 'VERIFIED')}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                            >
                              {isBusy ? 'Saving...' : 'Mark Verified'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewSingleDocument(d, 'NEEDS_REUPLOAD')}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                            >
                              Needs Re-upload
                            </button>
                            {canUploadDeliverable && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrectionTargetDocId(docId);
                                  setCorrectionReqKey(d.requirementKey || '');
                                  setCorrectionTitle(reqLabel || d.name || 'Replacement Document');
                                  setCorrectionReason((prev) => prev || docReviewNotes[docId] || '');
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-800 text-[11px] font-bold cursor-pointer"
                              >
                                Request Correction
                              </button>
                            )}
                          </div>
                        </div>

                        {fb?.message && (
                          <p className={`text-[11px] font-semibold ${
                            fb.status === 'error' ? 'text-rose-600' : fb.status === 'success' ? 'text-emerald-700' : 'text-[#2563EB]'
                          }`}>
                            {fb.message}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {supersededCustomerDocs.length > 0 && (
                <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <summary className="cursor-pointer font-bold text-slate-600">
                    Previous Superseded Uploads ({supersededCustomerDocs.length})
                  </summary>
                  <div className="mt-2 space-y-1.5 pt-2 border-t border-slate-200">
                    {supersededCustomerDocs.map((d) => {
                      const docId = d.documentId || d.id;
                      return (
                        <div key={docId} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <div>
                            <span className="font-semibold text-slate-700">{d.originalFilename || d.name}</span>
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">Superseded</span>
                            <span className="ml-2">Status: {d.status} • {formatDateTimeShort(d.uploadedAt)}</span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const url = await documentService.getDocumentPreviewUrl(d, '', { authContext: 'admin' });
                              if (url) window.open(url, '_blank', 'noopener,noreferrer');
                            }}
                            className="text-[#2563EB] font-bold hover:underline cursor-pointer"
                          >
                            Preview Historical
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}
            </div>

            {/* PART B & C: Targeted Correction Requests & Complete History */}
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/40 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-amber-900">Correction Requests &amp; History ({allCorrections.length})</h4>
                <span className="text-[10px] font-semibold text-amber-800">
                  {openCorrections.length} open • {pastCorrections.length} submitted/closed
                </span>
              </div>

              {allCorrections.length > 0 && (
                <div className="space-y-1.5">
                  {allCorrections.map((corr, idx) => {
                    const repName = corr.replacementDocumentId ? docNameById.get(String(corr.replacementDocumentId)) : '';
                    return (
                      <div key={corr.correctionId || idx} className="bg-white rounded-lg border border-amber-200/80 p-2.5 text-[11px] space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[#082B61]">
                            {corr.title || corr.documentType || 'Correction Request'}
                            {corr.requirementKey ? <span className="ml-1.5 font-mono text-[10px] text-slate-400">({corr.requirementKey})</span> : null}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            corr.status === 'OPEN' ? 'bg-amber-100 text-amber-900' : 'bg-blue-50 text-blue-700'
                          }`}>
                            {corr.status}
                          </span>
                        </div>
                        <p className="text-slate-600">{corr.reason}</p>
                        <p className="text-[10px] text-slate-400">
                          Requested: {formatDateTimeShort(corr.requestedAt)}
                          {corr.resolvedAt ? ` • Submitted: ${formatDateTimeShort(corr.resolvedAt)}` : ''}
                          {repName ? ` • Replacement: ${repName}` : ''}
                        </p>
                        {corr.customerNote && (
                          <p className="text-[10.5px] text-slate-600">Customer note: <em>{corr.customerNote}</em></p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!isTerminalOrder && isPaidOrFree ? (
                <div className="space-y-2 pt-2 border-t border-amber-200/70">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={correctionTargetDocId ? `doc:${correctionTargetDocId}` : (correctionReqKey ? `req:${correctionReqKey}` : 'additional')}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'additional') {
                          setCorrectionTargetDocId('');
                          setCorrectionReqKey('');
                        } else if (val.startsWith('doc:')) {
                          const id = val.slice(4);
                          const target = activeCustomerDocs.find((x) => String(x.documentId || x.id) === id);
                          setCorrectionTargetDocId(id);
                          setCorrectionReqKey(target?.requirementKey || '');
                          setCorrectionTitle(target?.name || target?.documentType || 'Replacement Document');
                        } else if (val.startsWith('req:')) {
                          const rk = val.slice(4);
                          const meta = snapshotMetaMap.get(rk);
                          setCorrectionTargetDocId('');
                          setCorrectionReqKey(rk);
                          setCorrectionTitle(meta?.title || rk);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
                    >
                      <option value="additional">Additional info / new document (no existing file)</option>
                      {activeCustomerDocs.map((d) => {
                        const id = String(d.documentId || d.id);
                        return (
                          <option key={`opt-doc-${id}`} value={`doc:${id}`}>
                            Replace uploaded: {d.name || d.originalFilename}
                          </option>
                        );
                      })}
                      {snapshotFields
                        .filter((f) => f.fieldId && !activeCustomerDocs.some((d) => d.requirementKey === f.fieldId))
                        .map((f) => (
                          <option key={`opt-req-${f.fieldId}`} value={`req:${f.fieldId}`}>
                            Requirement: {f.title || f.fieldId}
                          </option>
                        ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Requested document / title"
                      value={correctionTitle}
                      onChange={(e) => setCorrectionTitle(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Customer-facing correction instructions *"
                    value={correctionReason}
                    onChange={(e) => setCorrectionReason(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={correctionAllowDuplicate}
                        onChange={(e) => setCorrectionAllowDuplicate(e.target.checked)}
                      />
                      <span>Allow duplicate open correction for same requirement</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleSendOrderCorrection}
                      disabled={orderActionLoading || !correctionReason.trim()}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Issue Correction Request
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-amber-800/80">
                  Correction requests are disabled until payment is confirmed and while order is not cancelled/rejected.
                </p>
              )}
            </div>

            {/* PART F: Multiple Deliverables & Explicit Completion */}
            <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-emerald-900">Final Deliverables ({deliverableDocs.length})</h4>
                {openCorrections.length > 0 && (
                  <span className="text-[10.5px] font-bold text-amber-800">
                    Resolve {openCorrections.length} open correction(s) before completing
                  </span>
                )}
              </div>

              {deliverableDocs.length === 0 ? (
                <p className="text-slate-500 italic">No deliverable PDFs uploaded yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {deliverableDocs.map((d) => (
                    <div key={d.documentId || d.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-emerald-200/80 px-3 py-2 rounded-lg">
                      <div className="min-w-0">
                        <span className="font-bold text-[#082B61] block truncate">{d.name || d.originalFilename}</span>
                        <span className="text-[10px] text-slate-400">
                          {d.originalFilename} • Uploaded {formatDateTimeShort(d.uploadedAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const url = await documentService.getDocumentPreviewUrl(d, '', { authContext: 'admin' });
                            if (url) window.open(url, '_blank', 'noopener,noreferrer');
                          }}
                          className="inline-flex items-center gap-1 text-[#2563EB] font-bold hover:underline cursor-pointer"
                        >
                          <Eye size={12} /> Preview
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await documentService.downloadDocument(d, '', { authContext: 'admin' });
                          }}
                          className="inline-flex items-center gap-1 text-[#082B61] font-bold hover:underline cursor-pointer"
                        >
                          <Download size={12} /> Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canUploadDeliverable ? (
                <div className="space-y-2 pt-2 border-t border-emerald-200/70">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="text"
                      value={deliverableNameDraft}
                      onChange={(e) => setDeliverableNameDraft(e.target.value)}
                      placeholder="Deliverable name (e.g. Signed Cover Letter PDF)"
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer shrink-0">
                      <Upload size={13} />
                      <span>{orderActionLoading ? 'Uploading...' : 'Upload PDF Deliverable'}</span>
                      <input
                        type="file"
                        accept="application/pdf"
                        className="hidden"
                        disabled={orderActionLoading}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadDeliverable(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-emerald-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={completeAfterUpload}
                        onChange={(e) => setCompleteAfterUpload(e.target.checked)}
                      />
                      <span>Mark order completed automatically after this upload</span>
                    </label>
                    {selectedOrder.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={orderActionLoading || !canCompleteNow}
                        onClick={() => handleSaveOrderStatus('COMPLETED')}
                        className="px-3 py-1.5 rounded-lg bg-[#082B61] hover:bg-[#123B7A] text-white font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Complete Order
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  {isTerminalOrder
                    ? `Deliverable uploads are disabled because this order is ${selectedOrder.status}.`
                    : 'Deliverable uploads require confirmed payment (no manual payment-success override).'}
                </p>
              )}
            </div>

            {/* PART E: Lifecycle Status & Separate Customer Message vs Private Admin Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="font-bold block mb-1">Order Status (Allowed Transitions)</label>
                <select
                  value={orderStatusDraft}
                  onChange={(e) => setOrderStatusDraft(e.target.value)}
                  disabled={statusOptions.length <= 1}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 font-bold disabled:opacity-60"
                >
                  {statusOptions.map((st) => (
                    <option key={st} value={st}>
                      {st}{st === selectedOrder.status ? ' (current)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">Customer-Visible Message</label>
                <input
                  type="text"
                  value={orderMessageDraft}
                  onChange={(e) => setOrderMessageDraft(e.target.value)}
                  placeholder="Shown to the customer in My Account"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold block mb-1">Private Admin Notes (Internal Only — Never Shown to Customer)</label>
                <textarea
                  rows={2}
                  value={orderAdminNotesDraft}
                  onChange={(e) => setOrderAdminNotesDraft(e.target.value)}
                  placeholder="Internal staff remarks..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 resize-y"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={closeOrderModal} className="px-4 py-2 rounded-lg bg-slate-100 font-bold cursor-pointer">Close</button>
              <button type="button" onClick={() => handleSaveOrderStatus()} disabled={orderActionLoading} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-bold cursor-pointer">
                {orderActionLoading ? 'Saving...' : 'Save Order Status'}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 6. DELETE CONFIRMATION MODAL */}
      <DeleteConfirmationModal
        isOpen={Boolean(deleteTargetService)}
        onClose={() => setDeleteTargetService(null)}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeletingService}
        title="Remove Documentation Service"
        entityName={deleteTargetService?.title}
        entityType="Documentation Service"
        warningMessage={deleteError || undefined}
      />

    </div>
  );
}
