import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Lock,
  ShieldCheck,
  Clock
} from 'lucide-react';
import {
  documentationService,
  countryService,
  authService,
  paymentService,
  settingsService,
  applicationService
} from '../../services';
import { useAuth } from '../../context/AuthContext';
import { validateName } from '../../utils/nameValidator';
import { validateEmail } from '../../utils/emailValidator';
import { validatePhone } from '../../utils/phoneValidator';
import { sanitizeCustomerDocCopy } from '../../utils/docDisplayCopy';
import {
  normalizeDocumentationField,
  buildFieldLookupMap,
  isFieldVisible,
  isFieldRequired,
  validateDynamicDetailsAndDocs,
  stripHiddenConditionalDetails
} from '../../utils/documentationEngine';
import { hydrateServiceWithPhase7Template } from '../../constants/documentationTemplates';
import DynamicFieldRenderer from '../../components/documentation/DynamicFieldRenderer';
import SupportingDocumentsStep from '../../components/documentation/SupportingDocumentsStep';
import DocumentationReviewStep from '../../components/documentation/DocumentationReviewStep';

const STEPS = [
  { id: 'details', number: 1, title: 'Application Details', shortTitle: 'Details' },
  { id: 'documents', number: 2, title: 'Supporting Documents', shortTitle: 'Documents' },
  { id: 'review', number: 3, title: 'Review & Payment', shortTitle: 'Review' }
];
const STEP_INDEX_TO_DRAFT_KEY = ['details', 'documents', 'review'];
const DRAFT_KEY_TO_STEP_INDEX = { details: 0, documents: 1, review: 2, payment: 2 };

const CHECKOUT_SID_STORAGE_PREFIX = 'nimufly_doc_checkout_sid:';

function generateOpaqueCheckoutSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getCheckoutSessionStorageKey(slug, userId = '') {
  const safeSlug = String(slug || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const safeUser = String(userId || 'guest').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'guest';
  return `${CHECKOUT_SID_STORAGE_PREFIX}${safeSlug}:${safeUser}`;
}

function loadOrCreateCheckoutSessionId(slug, userId = '') {
  const storageKey = getCheckoutSessionStorageKey(slug, userId);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem(storageKey);
      if (existing && /^doc_[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
        return existing;
      }
      const created = generateOpaqueCheckoutSessionId();
      window.sessionStorage.setItem(storageKey, created);
      return created;
    }
  } catch {
    // Fallback to in-memory opaque session ID if sessionStorage is unavailable.
  }
  return generateOpaqueCheckoutSessionId();
}

function clearCheckoutSessionId(slug, userId = '') {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(getCheckoutSessionStorageKey(slug, userId));
      // Also clear any guest-scoped key for this slug if the user authenticated during checkout.
      window.sessionStorage.removeItem(getCheckoutSessionStorageKey(slug, 'guest'));
    }
  } catch {
    // non-fatal
  }
}

export default function DocumentationApplyPlaceholderPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user, refreshProfile } = useAuth();
  const userScopeId = user?._id || user?.id || '';

  const [checkoutSessionId, setCheckoutSessionId] = useState(() =>
    loadOrCreateCheckoutSessionId(slug, userScopeId)
  );
  const activeSlugRef = useRef(slug);
  const [service, setService] = useState(null);
  const [liveQuote, setLiveQuote] = useState(null);
  const [publicSettings, setPublicSettings] = useState(null);
  const [countryNames, setCountryNames] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [currentStep, setCurrentStep] = useState(0);
  const [applicant, setApplicant] = useState({ name: '', email: '', phone: '' });
  const [applicantErrors, setApplicantErrors] = useState({});
  const [details, setDetails] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [step1Error, setStep1Error] = useState('');
  const [uploadedDocs, setUploadedDocs] = useState({});
  const [step2Error, setStep2Error] = useState('');

  const [consentState, setConsentState] = useState({
    termsAccepted: false,
    dataProcessingAccepted: false
  });

  const [configOrPriceChangeNotice, setConfigOrPriceChangeNotice] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState(null);
  const [submissionSuccess, setSubmissionSuccess] = useState(null);

  // OTP Modal State
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [verifiedTokenState, setVerifiedTokenState] = useState({ phone: '', token: '' });

  const hasUnsavedWorkRef = useRef(false);
  const draftRevisionRef = useRef(null);
  const draftInitializedRef = useRef(false);
  const draftSaveInFlightRef = useRef(false);
  const draftDirtyWhileSavingRef = useRef(false);
  const draftSaveSeqRef = useRef(0);
  const preserveExistingSensitiveRef = useRef(false);
  const lastSavedDigestRef = useRef('');
  const [draftStatus, setDraftStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [recoverableDraft, setRecoverableDraft] = useState(null);
  const [draftMissingDocsCount, setDraftMissingDocsCount] = useState(0);
  const [draftRecoveredBanner, setDraftRecoveredBanner] = useState('');
  const [sensitiveDecryptionWarning, setSensitiveDecryptionWarning] = useState('');

  useEffect(() => {
    if (user) {
      setApplicant((prev) => ({
        name: prev.name || user.name || '',
        email: prev.email || user.email || '',
        phone: prev.phone || user.phone || ''
      }));
    }
  }, [user]);

  useEffect(() => {
    if (otpCooldown <= 0) return undefined;
    const t = setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [otpCooldown]);

  useEffect(() => {
    if (!userScopeId || !checkoutSessionId || submissionSuccess) return;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        // Carry the opaque session ID across guest -> authenticated transition without storing any PII
        window.sessionStorage.setItem(getCheckoutSessionStorageKey(slug, userScopeId), checkoutSessionId);
      }
    } catch {
      // non-fatal
    }
  }, [slug, userScopeId, checkoutSessionId, submissionSuccess]);

  useEffect(() => {
    if (activeSlugRef.current === slug) return;
    activeSlugRef.current = slug;
    // Rotate checkout session and clear in-memory state when switching to a different service.
    setCheckoutSessionId(loadOrCreateCheckoutSessionId(slug, userScopeId));
    setCurrentStep(0);
    setDetails({});
    setFieldErrors({});
    setStep1Error('');
    setUploadedDocs({});
    setStep2Error('');
    setCreatedOrder(null);
    setSubmissionSuccess(null);
    setConfigOrPriceChangeNotice('');
    setSubmitError('');
    setVerifiedTokenState({ phone: '', token: '' });
    setConsentState({ termsAccepted: false, dataProcessingAccepted: false });
    preserveExistingSensitiveRef.current = false;
    setSensitiveDecryptionWarning('');
  }, [slug, userScopeId]);

  useEffect(() => {
    const dirty =
      !submissionSuccess &&
      (Object.keys(details).length > 0 ||
        Object.keys(uploadedDocs).length > 0 ||
        Boolean(applicant.name.trim()));
    hasUnsavedWorkRef.current = dirty;
  }, [details, uploadedDocs, applicant.name, submissionSuccess]);

  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedWorkRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadAll() {
      setIsLoading(true);
      setLoadError('');
      try {
        const [rawService, quoteRes, settingsRes, countriesRes] = await Promise.all([
          documentationService.getServiceBySlug(slug),
          documentationService.quoteRequest({ serviceSlug: slug }).catch(() => null),
          settingsService.getPublicSettings().catch(() => null),
          countryService.getAllCountries({ status: 'ACTIVE' }).catch(() => [])
        ]);
        if (!active) return;

        if (!rawService) {
          setLoadError('Requested documentation service was not found.');
          return;
        }
        const hydrated = hydrateServiceWithPhase7Template(rawService);
        setService(hydrated);
        if (quoteRes?.quote) setLiveQuote(quoteRes.quote);
        if (settingsRes) setPublicSettings(settingsRes);

        const list = Array.isArray(countriesRes) ? countriesRes : [];
        setCountryNames(list.map((c) => c.name || c.countryName).filter(Boolean));

        // Populate explicit defaultValues cleanly without overriding restored edits
        const defaults = {};
        for (const req of hydrated.requirements || []) {
          const norm = normalizeDocumentationField(req);
          if (norm.defaultValue !== undefined) {
            defaults[norm.fieldId] = norm.defaultValue;
          }
        }
        if (Object.keys(defaults).length > 0) {
          setDetails((prev) => ({ ...defaults, ...prev }));
        }

        // Check for an existing server-side draft (strictly authorized; zero sensitive browser storage)
        try {
          const draftRes = await applicationService.getApplicationDraft({
            serviceType: 'DOCUMENTATION',
            serviceSlug: String(hydrated.slug || slug).toLowerCase(),
            checkoutSessionId
          });
          if (!active) return;
          if (draftRes?.draft && (draftRes.draft.formData || Object.keys(draftRes.draft.uploadedDocuments || {}).length > 0 || draftRes.draft.pendingOrderRef)) {
            setRecoverableDraft(draftRes.draft);
            setDraftMissingDocsCount(Number(draftRes.missingDocumentsCount || 0));
            if (draftRes.sensitiveDecryptionFailed) {
              preserveExistingSensitiveRef.current = true;
              setSensitiveDecryptionWarning(
                'Some previously saved sensitive fields could not be decrypted. Please re-enter them before checkout — your previously saved encrypted data has not been overwritten.'
              );
            }
          } else {
            draftInitializedRef.current = true;
          }
        } catch {
          draftInitializedRef.current = true;
        }
      } catch (err) {
        if (active) {
          setLoadError(err?.message || 'Unable to load service configuration right now.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    loadAll();
    return () => {
      active = false;
    };
  }, [slug]);

  const normalizedFields = useMemo(() => {
    const raw = Array.isArray(service?.requirements) ? service.requirements : [];
    return raw
      .map((r, i) => normalizeDocumentationField(r, i))
      .filter((r) => r.isActive !== false)
      .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));
  }, [service]);

  const fieldMap = useMemo(() => buildFieldLookupMap(normalizedFields), [normalizedFields]);

  const duplicateEmailField = useMemo(
    () => normalizedFields.find((f) => f.fieldId === 'email_id' && f.inputType === 'email' && isFieldVisible(f, details, fieldMap)),
    [normalizedFields, details, fieldMap]
  );
  const duplicatePhoneField = useMemo(
    () => normalizedFields.find((f) => f.fieldId === 'mobile_number' && f.inputType === 'phone' && isFieldVisible(f, details, fieldMap)),
    [normalizedFields, details, fieldMap]
  );
  const isApplicantEmailRequired = Boolean(
    duplicateEmailField && isFieldRequired(duplicateEmailField, details, fieldMap)
  );

  // Merge single-source Applicant Contact values into mirrored legacy detail keys before validation/submission
  const buildMergedDetails = () => {
    const merged = { ...details };
    if (duplicatePhoneField && applicant.phone.trim()) {
      merged.mobile_number = applicant.phone.trim();
    }
    if (duplicateEmailField && applicant.email.trim()) {
      merged.email_id = applicant.email.trim();
    }
    return merged;
  };

  const {
    visibleDetailFields,
    groupedSections,
    fileFields,
    hybridFields,
    requiredMap
  } = useMemo(() => {
    const visDetails = [];
    const files = [];
    const hybrids = [];
    const reqStatusMap = {};

    for (const f of normalizedFields) {
      if (!isFieldVisible(f, details, fieldMap)) continue;
      reqStatusMap[f.fieldId] = isFieldRequired(f, details, fieldMap);
      if (f.inputType === 'file') {
        files.push(f);
      } else if (f.inputType === 'text-or-file') {
        visDetails.push(f);
        hybrids.push(f);
      } else {
        // Hide duplicate mobile_number / email_id inputs; Applicant Contact Info is the single entry point
        if ((f.fieldId === 'mobile_number' && f.inputType === 'phone') || (f.fieldId === 'email_id' && f.inputType === 'email')) {
          continue;
        }
        visDetails.push(f);
      }
    }

    const sectionOrder = new Map();
    (service?.sections || []).forEach((s, idx) => {
      if (s?.name) sectionOrder.set(s.name, s.order ?? idx + 1);
    });

    const groups = new Map();
    for (const f of visDetails) {
      const secName = sanitizeCustomerDocCopy(f.section || f.category || 'Service Details');
      if (!groups.has(secName)) groups.set(secName, []);
      groups.get(secName).push(f);
    }

    const orderedSections = Array.from(groups.entries()).sort((a, b) => {
      const oa = sectionOrder.get(a[0]) ?? 999;
      const ob = sectionOrder.get(b[0]) ?? 999;
      return oa - ob;
    });

    return {
      visibleDetailFields: visDetails,
      groupedSections: orderedSections,
      fileFields: files,
      hybridFields: hybrids,
      requiredMap: reqStatusMap
    };
  }, [normalizedFields, details, fieldMap, service?.sections]);

  const uploadedDocsList = useMemo(() => {
    const visibleDocIds = new Set([...fileFields, ...hybridFields].map((f) => f.fieldId));
    return Object.entries(uploadedDocs)
      .filter(([key, doc]) => visibleDocIds.has(key) && doc && (doc.storageKey || doc.documentId))
      .map(([, doc]) => doc);
  }, [uploadedDocs, fileFields, hybridFields]);

  // Server-side debounced draft autosave (zero sensitive browser storage)
  const buildSanitizedDraftPayload = () => {
    const docMeta = {};
    for (const [k, d] of Object.entries(uploadedDocs || {})) {
      if (d && (d.storageKey || d.documentId)) {
        docMeta[k] = {
          name: d.name || '',
          originalFilename: d.originalFilename || d.name || '',
          storageKey: d.storageKey || '',
          documentId: d.documentId || d._id || d.id || '',
          requirementKey: d.requirementKey || k,
          documentType: d.documentType || d.name || '',
          mimeType: d.mimeType || '',
          fileSize: Number(d.fileSize) || 0
        };
      }
    }
    return {
      serviceType: 'DOCUMENTATION',
      serviceSlug: String(service?.slug || slug || '').toLowerCase(),
      configVersion: Number(service?.configVersion || 1),
      checkoutSessionId,
      currentStep: STEP_INDEX_TO_DRAFT_KEY[currentStep] || 'details',
      expectedRevision: draftRevisionRef.current,
      pendingOrderRef: createdOrder?.requestId || createdOrder?.referenceNumber || '',
      ...(preserveExistingSensitiveRef.current ? { preserveExistingSensitive: true } : {}),
      formData: {
        applicant,
        details: buildMergedDetails(),
        consentState
      },
      uploadedDocuments: docMeta
    };
  };

  const flushDraftSave = async ({ keepalive = false } = {}) => {
    if (!draftInitializedRef.current || !service || submissionSuccess) return;
    const hasAnyContent =
      Boolean(applicant.name.trim()) ||
      Boolean(applicant.phone.trim()) ||
      Object.keys(details).length > 0 ||
      Object.keys(uploadedDocs).length > 0 ||
      Boolean(createdOrder);
    if (!hasAnyContent) return;

    const payload = buildSanitizedDraftPayload();
    const digest = JSON.stringify({
      step: payload.currentStep,
      formData: payload.formData,
      docs: payload.uploadedDocuments,
      pendingOrderRef: payload.pendingOrderRef
    });
    if (digest === lastSavedDigestRef.current && !keepalive) return;
    if (draftSaveInFlightRef.current) {
      draftDirtyWhileSavingRef.current = true;
      return;
    }

    draftSaveInFlightRef.current = true;
    const seq = ++draftSaveSeqRef.current;
    setDraftStatus('saving');
    try {
      const res = await applicationService.saveApplicationDraft(payload, { keepalive });
      if (seq === draftSaveSeqRef.current) {
        if (res?.draft?.revision) {
          draftRevisionRef.current = res.draft.revision;
        }
        lastSavedDigestRef.current = digest;
        setDraftStatus('saved');
      }
    } catch (err) {
      if (seq === draftSaveSeqRef.current) {
        if (err?.status === 409 && err?.data?.data?.latestRevision) {
          draftRevisionRef.current = err.data.data.latestRevision;
        }
        setDraftStatus('error');
      }
    } finally {
      draftSaveInFlightRef.current = false;
      if (draftDirtyWhileSavingRef.current) {
        draftDirtyWhileSavingRef.current = false;
        setTimeout(() => { flushDraftSave(); }, 500);
      }
    }
  };

  useEffect(() => {
    if (!draftInitializedRef.current || !service || submissionSuccess || recoverableDraft) return undefined;
    const timer = setTimeout(() => {
      flushDraftSave();
    }, 2500);
    return () => clearTimeout(timer);
  }, [applicant, details, uploadedDocs, currentStep, consentState, createdOrder, service, submissionSuccess, recoverableDraft]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushDraftSave({ keepalive: true });
      }
    };
    const handlePageHide = () => {
      flushDraftSave({ keepalive: true });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  });

  const handleResumeDraft = async () => {
    const d = recoverableDraft;
    if (!d) return;
    draftRevisionRef.current = d.revision || 1;
    if (d.checkoutSessionId && /^doc_[a-zA-Z0-9_-]{8,64}$/.test(d.checkoutSessionId)) {
      setCheckoutSessionId(d.checkoutSessionId);
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          window.sessionStorage.setItem(getCheckoutSessionStorageKey(slug, userScopeId), d.checkoutSessionId);
        }
      } catch {
        // non-fatal
      }
    }
    if (d.formData?.applicant) setApplicant((p) => ({ ...p, ...d.formData.applicant }));
    if (d.formData?.details) setDetails((p) => ({ ...p, ...d.formData.details }));
    if (d.formData?.consentState) setConsentState((p) => ({ ...p, ...d.formData.consentState }));
    if (d.uploadedDocuments && typeof d.uploadedDocuments === 'object') {
      setUploadedDocs(d.uploadedDocuments);
    }
    if (d.configVersion && service?.configVersion && Number(d.configVersion) !== Number(service.configVersion)) {
      setConfigOrPriceChangeNotice(
        'This service configuration was updated since you saved your draft. Please review your restored fields carefully.'
      );
    }
    if (d.pendingOrderRef) {
      try {
        const existing = await documentationService.getRequestById(d.pendingOrderRef);
        if (existing && !['CANCELLED', 'REJECTED'].includes(existing.status)) {
          setCreatedOrder(existing);
          if (existing.paymentStatus === 'SUCCESS' || existing.paymentStatus === 'NO_PAYMENT_REQUIRED') {
            setSubmissionSuccess(existing);
            setRecoverableDraft(null);
            return;
          }
        }
      } catch {
        // Fall through to form recovery if order cannot be fetched without auth
      }
    }
    const targetStep = DRAFT_KEY_TO_STEP_INDEX[d.currentStep];
    if (typeof targetStep === 'number') setCurrentStep(targetStep);
    setDraftRecoveredBanner(
      draftMissingDocsCount > 0
        ? `Progress restored. ${draftMissingDocsCount} previously uploaded file(s) expired or are missing — please re-upload before checkout.`
        : 'Your saved progress and uploaded documents have been restored.'
    );
    setRecoverableDraft(null);
    draftInitializedRef.current = true;
    setDraftStatus('saved');
  };

  const handleStartFreshDraft = async () => {
    const confirmed = window.confirm('Discard your saved draft and start fresh? Uploaded files will need to be re-attached.');
    if (!confirmed) return;
    try {
      await applicationService.deleteApplicationDraft({
        serviceType: 'DOCUMENTATION',
        serviceSlug: String(service?.slug || slug || '').toLowerCase()
      });
    } catch {
      // non-fatal
    }
    draftRevisionRef.current = null;
    lastSavedDigestRef.current = '';
    setRecoverableDraft(null);
    setDraftMissingDocsCount(0);
    setDraftRecoveredBanner('');
    preserveExistingSensitiveRef.current = false;
    setSensitiveDecryptionWarning('');
    setCurrentStep(0);
    setDetails({});
    setUploadedDocs({});
    setCreatedOrder(null);
    setDraftStatus('idle');
    draftInitializedRef.current = true;
  };

  const handleFieldChange = (fieldId, val) => {
    setDetails((prev) => ({ ...prev, [fieldId]: val }));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[fieldId];
      for (const k of Object.keys(next)) {
        if (k.startsWith(`${fieldId}.`)) delete next[k];
      }
      return next;
    });
  };

  const validateStep1 = () => {
    const mergedDetails = buildMergedDetails();
    const appErrs = {};
    const nameCheck = validateName(applicant.name);
    if (!nameCheck.isValid) appErrs.name = nameCheck.error || 'Please enter your full name.';
    if (!applicant.email.trim()) {
      appErrs.email = 'Email address is required for verification and updates.';
    } else {
      const emailCheck = validateEmail(applicant.email);
      if (!emailCheck.isValid) appErrs.email = emailCheck.error || 'Please enter a valid email address.';
    }
    const phoneCheck = validatePhone(applicant.phone);
    if (!phoneCheck.isValid) appErrs.phone = phoneCheck.error || 'Please enter a valid 10-digit mobile number.';
    setApplicantErrors(appErrs);

    // Allow required text-or-file fields to proceed from Step 1 when text is empty so
    // customers can satisfy them by uploading a supporting file in Step 2. Still validate
    // format/length if the customer entered text. Final satisfaction is enforced in Step 2 & checkout.
    const step1Fields = normalizedFields
      .filter((f) => f.inputType !== 'file')
      .map((f) => {
        if (f.inputType !== 'text-or-file') return f;
        return {
          ...f,
          required: false,
          isRequired: false,
          requiredRules: { logic: 'AND', rules: [] }
        };
      });

    const dynCheck = validateDynamicDetailsAndDocs({
      fields: step1Fields,
      details: mergedDetails,
      documents: uploadedDocsList,
      validateEmailFn: validateEmail,
      validatePhoneFn: validatePhone
    });
    setFieldErrors(dynCheck.fieldErrors);

    const hasErrors = Object.keys(appErrs).length > 0 || Object.keys(dynCheck.fieldErrors).length > 0;
    if (hasErrors) {
      setStep1Error('Please fix the highlighted fields before continuing to Supporting Documents.');
    } else {
      setStep1Error('');
    }
    return !hasErrors;
  };

  const validateStep2 = () => {
    const docFields = [...fileFields, ...hybridFields];
    const dynCheck = validateDynamicDetailsAndDocs({
      fields: docFields,
      details,
      documents: uploadedDocsList,
      validateEmailFn: validateEmail,
      validatePhoneFn: validatePhone
    });
    if (dynCheck.missingDocs.length > 0 || dynCheck.missingFields.length > 0) {
      const names = [...dynCheck.missingDocs, ...dynCheck.missingFields];
      setStep2Error(`Please provide details or upload the required document(s): ${names.join(', ')}.`);
      return false;
    }
    if (Object.keys(dynCheck.fieldErrors || {}).length > 0) {
      setStep2Error(Object.values(dynCheck.fieldErrors)[0]);
      return false;
    }
    setStep2Error('');
    return true;
  };

  const validateStep3 = () => {
    if (!consentState.termsAccepted) {
      setSubmitError('Please accept the Terms & Conditions, Privacy Policy, and Refund Policy to continue.');
      return false;
    }
    const needsDataConsent =
      visibleDetailFields.some((f) => f.isSensitive) ||
      uploadedDocsList.some((d) => /pan|aadhaa?r|passport|bank|cheque/i.test(`${d.documentType} ${d.name}`));
    if (needsDataConsent && !consentState.dataProcessingAccepted) {
      setSubmitError('Please confirm data processing consent for your uploaded documents before proceeding.');
      return false;
    }
    setSubmitError('');
    return true;
  };

  const handleNext = () => {
    if (currentStep === 0) {
      if (!validateStep1()) return;
      flushDraftSave();
      setCurrentStep(1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (currentStep === 1) {
      if (!validateStep2()) return;
      flushDraftSave();
      setCurrentStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBack = () => {
    setSubmitError('');
    setStep2Error('');
    if (currentStep > 0) {
      setCurrentStep((s) => s - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const totalPayableAmount = liveQuote
    ? Number(liveQuote.totalAmount || 0)
    : (Number(service?.governmentFee || 0) + Number(service?.serviceFee || 0) + Number(service?.additionalCharges || 0));

  const openPaymentCheckout = async (order) => {
    const orderIdRef = order._id || order.id || order.requestId;
    if (order.paymentStatus === 'NO_PAYMENT_REQUIRED' || order.paymentStatus === 'SUCCESS' || totalPayableAmount === 0) {
      clearCheckoutSessionId(slug, userScopeId);
      setSubmissionSuccess(order);
      return;
    }

    const paymentInit = await paymentService.createPaymentOrder({
      resourceType: 'DOCUMENTATION_REQUEST',
      resourceId: orderIdRef,
      paymentMethod: 'UPI',
      paymentStage: 'FULL_ORDER'
    });

    if (paymentInit?.noPaymentRequired) {
      clearCheckoutSessionId(slug, userScopeId);
      setSubmissionSuccess(order);
      return;
    }

    if (paymentInit?.provider === 'MOCK' || String(paymentInit?.orderId || '').startsWith('order_mock_')) {
      const verifyRes = await paymentService.verifyPayment({
        orderId: paymentInit.orderId,
        paymentId: `pay_mock_${Date.now()}`,
        signature: `sig_mock_${Date.now()}`,
        resourceType: 'DOCUMENTATION_REQUEST',
        resourceId: orderIdRef
      });
      clearCheckoutSessionId(slug, userScopeId);
      setSubmissionSuccess(verifyRes?.order ? { ...order, ...verifyRes.order } : order);
      return;
    }

    const loaded = await paymentService.loadRazorpayScript();
    if (!loaded || !window.Razorpay) {
      throw new Error('Unable to load Razorpay Checkout. Please retry from Review & Payment.');
    }

    await new Promise((resolve, reject) => {
      const rzp = new window.Razorpay({
        key: paymentInit.keyId,
        amount: paymentInit.amountPaise,
        currency: paymentInit.currency || 'INR',
        name: 'NimuFly',
        description: `${service?.title || 'Documentation'} (${order.requestId || order.referenceNumber})`,
        order_id: paymentInit.orderId,
        prefill: {
          name: applicant.name.trim(),
          email: applicant.email.trim(),
          contact: applicant.phone.trim()
        },
        handler: async (response) => {
          try {
            const verifyRes = await paymentService.verifyPayment({
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              resourceType: 'DOCUMENTATION_REQUEST',
              resourceId: orderIdRef
            });
            clearCheckoutSessionId(slug, userScopeId);
            setSubmissionSuccess(verifyRes?.order ? { ...order, ...verifyRes.order } : { ...order, paymentStatus: 'SUCCESS' });
            resolve();
          } catch (vErr) {
            reject(vErr);
          }
        },
        modal: {
          ondismiss: () => reject(new Error('Payment cancelled before completion. Click Continue to Payment to retry safely.'))
        }
      });
      rzp.on('payment.failed', (resp) => {
        reject(new Error(resp?.error?.description || 'Payment failed at gateway. Please retry safely.'));
      });
      rzp.open();
    });
  };

  const finalizeOrderAndPay = async (verificationTokenOverride = '') => {
    setSubmitError('');
    setConfigOrPriceChangeNotice('');
    setIsSubmitting(true);

    try {
      if (createdOrder) {
        await openPaymentCheckout(createdOrder);
        return;
      }

      const stripped = stripHiddenConditionalDetails(normalizedFields, buildMergedDetails(), uploadedDocsList);
      const policies = publicSettings?.legalPolicies || {};

      const payload = {
        serviceId: service?._id || undefined,
        serviceSlug: service?.slug || slug,
        checkoutSessionId,
        verificationToken: verificationTokenOverride || verifiedTokenState.token,
        expectedTotalAmount: liveQuote ? liveQuote.totalAmount : totalPayableAmount,
        expectedPricingUpdatedAt: liveQuote?.pricingUpdatedAt || service?.updatedAt || undefined,
        expectedConfigVersion: Number(service?.configVersion || 1),
        legalConsent: {
          accepted: true,
          termsAccepted: Boolean(consentState.termsAccepted),
          privacyAccepted: Boolean(consentState.termsAccepted),
          refundAccepted: Boolean(consentState.termsAccepted),
          dataProcessingAccepted: Boolean(consentState.dataProcessingAccepted || consentState.termsAccepted),
          termsVersion: policies?.termsAndConditions?.version || '1.0-draft',
          privacyVersion: policies?.privacyPolicy?.version || '1.0-draft',
          refundVersion: policies?.refundPolicy?.version || '1.0-draft'
        },
        applicant: {
          name: applicant.name.trim(),
          email: applicant.email.trim(),
          phone: applicant.phone.trim()
        },
        details: stripped.details,
        documents: stripped.documents.map((d) => ({
          requirementKey: d.requirementKey,
          documentId: d.documentId || d._id || d.id || '',
          documentType: d.documentType || d.name,
          name: d.name || d.originalFilename,
          originalFilename: d.originalFilename || d.name,
          storageKey: d.storageKey,
          mimeType: d.mimeType,
          fileSize: d.fileSize
        }))
      };

      const order = await documentationService.submitRequest(payload);
      setCreatedOrder(order);
      clearCheckoutSessionId(slug, userScopeId);
      await openPaymentCheckout(order);
    } catch (err) {
      const apiErrors = err?.errors || err?.response?.data?.errors;
      if (err?.status === 409 && Array.isArray(apiErrors) && apiErrors[0]) {
        const conflict = apiErrors[0];
        if (conflict.code === 'PRICE_CHANGED' && conflict.quote) {
          setLiveQuote(conflict.quote);
          setConfigOrPriceChangeNotice(
            `Service fee updated to ₹${Number(conflict.quote.totalAmount || 0).toLocaleString('en-IN')}. All your entered information is preserved.`
          );
          return;
        }
        if (conflict.code === 'CONFIG_CHANGED' && conflict.latestService) {
          setService(hydrateServiceWithPhase7Template(conflict.latestService));
          if (conflict.latestQuote) setLiveQuote(conflict.latestQuote);
          setConfigOrPriceChangeNotice(
            'Requirements for this service were updated. Your compatible answers and uploaded files have been preserved — please review before paying.'
          );
          return;
        }
      }
      setSubmitError(err?.response?.data?.message || err?.data?.message || err?.message || 'Unable to submit request. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendCheckoutOtp = async () => {
    setOtpError('');
    const emailCheck = validateEmail(applicant.email);
    if (!emailCheck.isValid) {
      setOtpError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }
    setOtpLoading(true);
    try {
      await authService.sendVerificationOtp({
        target: applicant.email.trim().toLowerCase(),
        type: 'EMAIL',
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DOCUMENTATION'
      });
      setOtpSent(true);
      setOtpCooldown(60);
    } catch (err) {
      setOtpError(err?.message || 'Failed to send verification code.');
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyCheckoutOtp = async (e) => {
    e?.preventDefault();
    setOtpError('');
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpError('Please enter the 6-digit verification code.');
      return;
    }
    setOtpLoading(true);
    const targetEmail = applicant.email.trim().toLowerCase();
    try {
      const verifyRes = await authService.verifyOtp({
        target: targetEmail,
        type: 'EMAIL',
        code: otpCode.trim(),
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DOCUMENTATION',
        applicantName: applicant.name.trim(),
        contactName: applicant.name.trim(),
        applicantPhone: applicant.phone.trim(),
        applicantEmail: targetEmail
      });
      const token = verifyRes?.verificationToken;
      if (!token) throw new Error('Verification token was not returned.');
      setVerifiedTokenState({ email: targetEmail, token });
      setOtpModalOpen(false);
      await refreshProfile?.();
      await applicationService.claimApplicationDraft({
        serviceType: 'DOCUMENTATION',
        serviceSlug: String(service?.slug || slug || '').toLowerCase(),
        checkoutSessionId
      }).catch(() => {});
      await finalizeOrderAndPay(token);
    } catch (err) {
      setOtpError(err?.message || 'Invalid or expired verification code.');
    } finally {
      setOtpLoading(false);
    }
  };

  const handleSubmitCheckout = async () => {
    if (!validateStep1()) {
      setCurrentStep(0);
      return;
    }
    if (!validateStep2()) {
      setCurrentStep(1);
      return;
    }
    if (!validateStep3()) return;

    if (createdOrder) {
      await finalizeOrderAndPay(verifiedTokenState.token);
      return;
    }

    if (verifiedTokenState.token && verifiedTokenState.email === applicant.email.trim().toLowerCase()) {
      await finalizeOrderAndPay(verifiedTokenState.token);
      return;
    }

    setOtpModalOpen(true);
    if (!otpSent && otpCooldown === 0) {
      handleSendCheckoutOtp();
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-6">
        <Loader2 size={32} className="text-[#2563EB] animate-spin mb-3" />
        <p className="text-sm font-semibold text-slate-600">Loading documentation application form...</p>
      </div>
    );
  }

  if (loadError || !service) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-3xl p-8 text-center space-y-4">
          <AlertCircle size={36} className="text-red-500 mx-auto" />
          <h1 className="text-xl font-black text-[#082B61]">Service Unavailable</h1>
          <p className="text-sm text-slate-600">{loadError || 'Unable to load this documentation service.'}</p>
          <Link
            to="/documentation"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#082B61] text-white text-sm font-bold"
          >
            <ArrowLeft size={15} />
            <span>Back to Documentation</span>
          </Link>
        </div>
      </div>
    );
  }

  if (service.isComingSoon || !service.isActive || service.slug === 'gst') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-3xl p-8 text-center space-y-4 shadow-xs">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
            <Clock size={14} />
            <span>Coming Soon</span>
          </div>
          <h1 className="text-2xl font-black text-[#082B61]">{service.title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Requirements and pricing for {service.title} are currently being finalized. Online submissions are not yet open.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Link
              to="/documentation"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#082B61] text-white text-sm font-bold"
            >
              <ArrowLeft size={15} />
              <span>Browse Active Services</span>
            </Link>
            <Link
              to="/contact?ask=true"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-slate-200 text-[#082B61] text-sm font-bold hover:border-[#2563EB]"
            >
              <span>Contact Support</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (submissionSuccess) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] py-12 px-4 sm:px-6">
        <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-3xl p-7 sm:p-9 text-center space-y-5 shadow-xs">
          <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 size={30} />
          </div>
          <div>
            <h1 className="text-2xl font-black text-[#082B61]">Documentation Request Confirmed</h1>
            <p className="text-sm text-slate-600 mt-1">
              Your order for <strong>{service.title}</strong> has been received and assigned reference:
            </p>
            <p className="mt-2 inline-block px-4 py-1.5 rounded-full bg-blue-50 text-[#082B61] font-mono font-bold text-sm border border-blue-200">
              {submissionSuccess.requestId || submissionSuccess.referenceNumber}
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Our specialists will review your details and uploaded files shortly. Track progress, upload any requested clarifications, or download your completed PDF from your customer account.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => navigate('/account?tab=documentation')}
              className="px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-bold cursor-pointer"
            >
              Track in My Account
            </button>
            <Link
              to="/documentation"
              className="px-5 py-2.5 rounded-full border border-slate-200 text-sm font-bold text-[#082B61] hover:border-[#2563EB]"
            >
              Back to Documentation
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] pb-16">
      {/* Focused Application Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              to={`/documentation/${service.slug}`}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#082B61] shrink-0"
            >
              <ArrowLeft size={15} />
              <span className="hidden sm:inline">Service Info</span>
            </Link>
            <span className="hidden sm:inline text-slate-300">|</span>
            <h1 className="text-sm sm:text-base font-black text-[#082B61] truncate">{service.title}</h1>
          </div>
          <div className="flex items-center gap-2.5 shrink-0 pr-1">
            {draftStatus === 'saving' && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-full">
                <Loader2 size={11} className="animate-spin" />
                <span>Saving progress...</span>
              </span>
            )}
            {draftStatus === 'saved' && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full">
                <CheckCircle2 size={11} />
                <span>Progress saved</span>
              </span>
            )}
            {draftStatus === 'error' && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                <AlertCircle size={11} />
                <span>Unable to save — retrying</span>
              </span>
            )}
            <div className="text-right">
              <span className="text-[10.5px] sm:text-xs text-slate-400 block leading-tight">Total Fee</span>
              <span className="text-sm font-black text-[#082B61] leading-tight whitespace-nowrap">₹{totalPayableAmount.toLocaleString('en-IN')}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 sm:pt-7 space-y-5 sm:space-y-6">
        {recoverableDraft && (
          <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs sm:text-[13px] text-[#082B61] space-y-0.5">
              <p className="font-extrabold">Unfinished draft found</p>
              <p className="text-slate-600">
                Resume your saved {service.title} progress{draftMissingDocsCount > 0 ? ` (${draftMissingDocsCount} expired file(s) will need re-upload)` : ''}.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleStartFreshDraft}
                className="px-3.5 py-2 rounded-full border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:border-red-300 cursor-pointer"
              >
                Start Fresh
              </button>
              <button
                type="button"
                onClick={handleResumeDraft}
                className="px-4 py-2 rounded-full bg-[#2563EB] hover:bg-blue-700 text-xs font-bold text-white cursor-pointer"
              >
                Resume Application
              </button>
            </div>
          </div>
        )}

        {sensitiveDecryptionWarning && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center justify-between gap-2" role="alert">
            <span>{sensitiveDecryptionWarning}</span>
            <button type="button" onClick={() => setSensitiveDecryptionWarning('')} className="text-amber-800 hover:underline font-bold cursor-pointer shrink-0">
              Dismiss
            </button>
          </div>
        )}

        {draftRecoveredBanner && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between gap-2">
            <span>{draftRecoveredBanner}</span>
            <button type="button" onClick={() => setDraftRecoveredBanner('')} className="text-emerald-700 hover:underline font-bold cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* Clean Step Progress Bar */}
        <nav aria-label="Application steps" className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4">
          <ol className="grid grid-cols-3 gap-2 sm:gap-4">
            {STEPS.map((st, idx) => {
              const isActive = idx === currentStep;
              const isDone = idx < currentStep;
              return (
                <li key={st.id} className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (idx < currentStep && !isSubmitting) setCurrentStep(idx);
                    }}
                    disabled={idx > currentStep || isSubmitting}
                    className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[11px] sm:text-xs font-black shrink-0 transition-colors ${
                      isDone
                        ? 'bg-emerald-600 text-white cursor-pointer'
                        : isActive
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {isDone ? <CheckCircle2 size={13} /> : st.number}
                  </button>
                  <span
                    className={`text-[11.5px] sm:text-[13px] font-bold leading-tight ${
                      isActive ? 'text-[#082B61]' : isDone ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  >
                    <span className="sm:hidden">{st.shortTitle}</span>
                    <span className="hidden sm:inline">{st.title}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Step 1: Application Details */}
        {currentStep === 0 && (
          <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-8 space-y-7 shadow-2xs">
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
                Application Details
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Provide your contact details and the service information needed for preparation.
              </p>
            </div>

            {service.sensitiveDataNotice && (
              <div className="p-3.5 rounded-xl bg-blue-50/60 border border-blue-200/80 flex items-start gap-2.5 text-xs text-[#082B61]">
                <ShieldCheck size={16} className="text-[#2563EB] shrink-0 mt-0.5" />
                <span>{sanitizeCustomerDocCopy(service.sensitiveDataNotice)}</span>
              </div>
            )}

            {step1Error && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-700" role="alert">
                <AlertCircle size={17} className="shrink-0 mt-0.5" />
                <span>{step1Error}</span>
              </div>
            )}

            {/* Applicant Contact Section */}
            <section className="space-y-4">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                Applicant Contact Information
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="doc-app-name" className="block text-[13.5px] font-bold text-[#082B61] mb-1.5">
                    Full Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="doc-app-name"
                    type="text"
                    value={applicant.name}
                    onChange={(e) => {
                      setApplicant((p) => ({ ...p, name: e.target.value }));
                      setApplicantErrors((p) => ({ ...p, name: '' }));
                    }}
                    placeholder="Full name as on passport / official ID"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none ${
                      applicantErrors.name ? 'border-red-400' : 'border-slate-200 focus:border-[#2563EB]'
                    }`}
                  />
                  {applicantErrors.name && <p className="mt-1 text-xs font-medium text-red-600">{applicantErrors.name}</p>}
                </div>

                <div>
                  <label htmlFor="doc-app-phone" className="block text-[13.5px] font-bold text-[#082B61] mb-1.5">
                    Contact Mobile Number <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="doc-app-phone"
                    type="tel"
                    value={applicant.phone}
                    onChange={(e) => {
                      setApplicant((p) => ({ ...p, phone: e.target.value }));
                      setApplicantErrors((p) => ({ ...p, phone: '' }));
                    }}
                    placeholder="10-digit mobile number"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none ${
                      applicantErrors.phone ? 'border-red-400' : 'border-slate-200 focus:border-[#2563EB]'
                    }`}
                  />
                  {applicantErrors.phone && <p className="mt-1 text-xs font-medium text-red-600">{applicantErrors.phone}</p>}
                </div>

                <div>
                  <label htmlFor="doc-app-email" className="block text-[13.5px] font-bold text-[#082B61] mb-1.5">
                    Email Address {isApplicantEmailRequired && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="doc-app-email"
                    type="email"
                    value={applicant.email}
                    onChange={(e) => {
                      setApplicant((p) => ({ ...p, email: e.target.value }));
                      setApplicantErrors((p) => ({ ...p, email: '' }));
                    }}
                    placeholder="name@example.com"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none ${
                      applicantErrors.email ? 'border-red-400' : 'border-slate-200 focus:border-[#2563EB]'
                    }`}
                  />
                  {applicantErrors.email && <p className="mt-1 text-xs font-medium text-red-600">{applicantErrors.email}</p>}
                </div>
              </div>
            </section>

            {/* Grouped Dynamic Sections */}
            {groupedSections.map(([sectionName, sectionFields]) => (
              <section key={sectionName} className="space-y-4">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-2">
                  {sectionName}
                </h3>
                <div className="space-y-5">
                  {sectionFields.map((field) => {
                    const purposeVal = String(details?.purpose_of_travel || '').trim();
                    const visaTypeVal = (() => {
                      const raw = details?.visa_type;
                      if (typeof raw === 'string') return raw.trim();
                      if (raw && typeof raw === 'object' && typeof raw.text === 'string') return raw.text.trim();
                      return '';
                    })();
                    let contextualHint = '';
                    if (field.fieldId === 'visa_type' && purposeVal && visaTypeVal) {
                      const vLower = visaTypeVal.toLowerCase();
                      if (purposeVal === 'Business' && vLower.includes('tourist')) {
                        contextualHint = 'Note: Your travel purpose is set to Business, while the selected visa type mentions Tourist. Please review if you intended Business Visa.';
                      } else if (purposeVal === 'Tourism' && (vLower.includes('business') || vLower.includes('student'))) {
                        contextualHint = `Note: Your travel purpose is set to Tourism, while the selected visa type is "${visaTypeVal}". Please double-check your selection.`;
                      } else if (purposeVal === 'Study' && (vLower.includes('tourist') || vLower.includes('business'))) {
                        contextualHint = `Note: Your travel purpose is set to Study, while the selected visa type is "${visaTypeVal}". Please double-check your selection.`;
                      } else if (purposeVal === 'Family Visit' && vLower.includes('business')) {
                        contextualHint = 'Note: Your travel purpose is set to Family Visit, while the selected visa type mentions Business. Please review if needed.';
                      }
                    }
                    return (
                      <div key={field.fieldId} className="space-y-1.5">
                        <DynamicFieldRenderer
                          field={{
                            ...field,
                            title: sanitizeCustomerDocCopy(field.title),
                            helpText: sanitizeCustomerDocCopy(field.helpText || field.description || '')
                          }}
                          value={details[field.fieldId]}
                          onChange={(val) => handleFieldChange(field.fieldId, val)}
                          requiredNow={Boolean(requiredMap[field.fieldId])}
                          error={fieldErrors[field.fieldId] || ''}
                          fieldErrors={fieldErrors}
                          countryOptions={countryNames}
                          allDetails={details}
                          attachedDoc={uploadedDocs[field.fieldId] || null}
                        />
                        {contextualHint && (
                          <p className="text-[11.5px] font-medium text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-3 py-1.5">
                            {contextualHint}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}

            {Array.isArray(service.disclaimers) && service.disclaimers.length > 0 && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 space-y-1">
                {service.disclaimers.map((d, idx) => (
                  <p key={idx}>{d}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Step 2: Supporting Documents */}
        {currentStep === 1 && (
          <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-8 shadow-2xs">
            <SupportingDocumentsStep
              fileFields={fileFields}
              hybridFields={hybridFields}
              requiredMap={requiredMap}
              uploadedDocs={uploadedDocs}
              details={details}
              checkoutSessionId={checkoutSessionId}
              sensitiveDataNotice={service.sensitiveDataNotice}
              stepError={step2Error}
              onDocUploaded={(key, doc) => {
                setUploadedDocs((prev) => ({ ...prev, [key]: doc }));
                setStep2Error('');
              }}
              onDocRemoved={(key) => {
                setUploadedDocs((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
              }}
            />
          </div>
        )}

        {/* Step 3: Review & Payment */}
        {currentStep === 2 && (
          <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-8 shadow-2xs">
            <DocumentationReviewStep
              service={service}
              applicant={applicant}
              visibleDetailFields={visibleDetailFields}
              details={details}
              uploadedDocsList={uploadedDocsList}
              quote={liveQuote}
              publicSettings={publicSettings}
              consentState={consentState}
              onConsentChange={(key, val) => setConsentState((prev) => ({ ...prev, [key]: val }))}
              checkoutSessionId={checkoutSessionId}
              configOrPriceChangeNotice={configOrPriceChangeNotice}
              onAcceptUpdatedConfig={() => setConfigOrPriceChangeNotice('')}
              onEditStep={(idx) => setCurrentStep(idx)}
              errorMessage={submitError}
              isSubmitting={isSubmitting}
            />
          </div>
        )}

        {/* Step Navigation Bar */}
        <div className="flex items-center justify-between gap-4 pt-2">
          {currentStep > 0 ? (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleBack}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-white border border-slate-200 hover:border-[#082B61] text-sm font-bold text-[#082B61] cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft size={16} />
              <span>Back</span>
            </button>
          ) : (
            <Link
              to={`/documentation/${service.slug}`}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-white border border-slate-200 hover:border-[#082B61] text-sm font-bold text-[#082B61]"
            >
              <ArrowLeft size={16} />
              <span>Back</span>
            </Link>
          )}

          {currentStep < 2 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-2 px-7 py-3 rounded-full bg-[#2563EB] hover:bg-blue-700 text-sm font-bold text-white shadow-sm cursor-pointer"
            >
              <span>Continue</span>
              <ArrowRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSubmitCheckout}
              className="inline-flex items-center gap-2 px-7 py-3 rounded-full bg-[#082B61] hover:bg-[#123B7A] text-sm font-bold text-white shadow-sm cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <Lock size={15} />
                  <span>
                    {createdOrder
                      ? `Proceed to Payment (₹${totalPayableAmount.toLocaleString('en-IN')})`
                      : `Verify & Pay ₹${totalPayableAmount.toLocaleString('en-IN')}`}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Email OTP Modal */}
      {otpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs px-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#082B61]">Verify Your Email Address</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enter the 6-digit code sent to <strong className="text-[#082B61]">{applicant.email}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOtpModalOpen(false)}
                className="text-xs font-bold text-slate-400 hover:text-slate-700 px-2 py-1 cursor-pointer"
              >
                Close
              </button>
            </div>

            {otpError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {otpError}
              </div>
            )}

            <form onSubmit={handleVerifyCheckoutOtp} className="space-y-4">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit code"
                className="w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-lg tracking-[0.4em] font-mono font-bold text-[#082B61] focus:outline-none focus:border-[#2563EB]"
              />
              <p className="text-[11px] text-slate-500 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200/70">
                Your verified email address associates this order securely with your NimuFly customer account and delivers order updates.
              </p>
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  disabled={otpLoading || otpCooldown > 0}
                  onClick={handleSendCheckoutOtp}
                  className="font-bold text-[#2563EB] hover:underline disabled:text-slate-400 cursor-pointer"
                >
                  {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : otpSent ? 'Resend Code' : 'Send Code'}
                </button>
                <button
                  type="submit"
                  disabled={otpLoading || otpCode.length !== 6}
                  className="px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  {otpLoading ? 'Verifying...' : 'Verify & Proceed'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
