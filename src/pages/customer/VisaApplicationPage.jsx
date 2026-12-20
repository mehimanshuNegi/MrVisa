import React, { useState, useEffect, useRef } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Plus,
  Trash2,
  Upload,
  Check,
  Clock,
  AlertCircle,
  X,
  RefreshCw,
  Lock,
  Edit3,
  Loader2,
  Star,
  Smartphone,
  Shield
} from 'lucide-react';
import { visaService, countryService, applicationService, documentService, authService, paymentService, settingsService } from '../../services';
import { clearUploadSessionToken } from '../../services/documentService';
import { useAuth } from '../../context/AuthContext';
import PassportPhotoUploadCard from '../../components/visa/PassportPhotoUploadCard';
import { getSafePhotoUploadErrorMessage } from '../../utils/photoUploadError';
import {
  DEFAULT_VISA_PROCESSING_FALLBACK,
  formatVisaProcessingTime
} from '../../utils/visaTimeline';
import {
  validateName,
  validateFullName,
  validateFirstName,
  validateLastName,
  validateOptionalName
} from '../../utils/nameValidator';
import { validateEmail } from '../../utils/emailValidator';
import { validatePhone } from '../../utils/phoneValidator';
import { APPLICATION_STATUS, REQUIRED_ACTION } from '../../constants/status';
import {
  validatePassportDates,
  validatePassportIssueDate,
  validateMinimumPassportValidity,
  calculateAge,
  validateDateOfBirth,
  validateAgeEligibility,
  formatDateToISO,
  validatePassportNumberByNationality,
  findDuplicatePassportTraveller
} from '../../utils';
import {
  determinePassportUploadFlow,
  getNextPassportStep,
  shouldShowBackUploadStep,
  isPdfPassport
} from '../../utils/passportFlow';

const createEmptyTravellerOcrState = () => ({
  passportFile: null,
  passportPreviewUrl: '',
  passportBackFile: null,
  passportBackPreviewUrl: '',
  isProcessingPassport: false,
  frontDetectedSuccess: false,
  passportUploadError: null,
  passportBackUploadError: null,
  consistencyMismatches: [],
  isOcrNameAuthoritative: false,
  ocrEditedFields: {},
  ocrStages: [
    { id: 'image_checked', label: 'Image quality checked', status: 'pending' },
    { id: 'passport_detected', label: 'Passport detected', status: 'pending' },
    { id: 'mrz_detected', label: 'Document format verified', status: 'pending' },
    { id: 'extracting_details', label: 'Extracting details', status: 'pending' },
    { id: 'verifying_details', label: 'Verifying information', status: 'pending' }
  ],
  ocrExtractedData: {
    fullName: '',
    firstName: '',
    lastName: '',
    passportNumber: '',
    dateOfBirth: '',
    nationality: '',
    gender: '',
    issueDate: '',
    expiryDate: '',
    placeOfIssue: '',
    fatherName: '',
    motherName: '',
    spouseName: '',
    address: '',
    fileNumber: ''
  },
  ocrFieldStatus: {},
  ocrUploadedDoc: null,
  ocrBackUploadedDoc: null,
  ocrReviewErrors: {},
  ocrBlurredFields: {},
  savedStep: 'passport_upload',
  passportPhotoFile: null,
  passportPhotoPreviewUrl: '',
  isUploadingPassportPhoto: false,
  passportPhotoValidation: null,
  passportPhotoDoc: null,
  passportPhotoError: null
});

export default function VisaApplicationPage() {
  const { country: countryParam, visaId: visaParam } = useParams();
  const location = useLocation();
  const { isLoading: isAuthLoading, isAuthenticated, hostedTestingStatus } = useAuth();
  const checkoutStorageKey = `nimufly_checkout_session_${String(visaParam || countryParam || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;
  const [checkoutSessionId, setCheckoutSessionId] = useState(() => {
    try {
      const hasResumeParam =
        typeof window !== 'undefined' &&
        Boolean(new URLSearchParams(window.location.search).get('resumeRef'));
      if (!hasResumeParam && typeof sessionStorage !== 'undefined') {
        const existing = sessionStorage.getItem(checkoutStorageKey);
        if (existing && /^chk_[a-z0-9_-]{6,}$/i.test(existing)) {
          return existing;
        }
      }
    } catch {
      // ignore storage failure
    }
    let generated;
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        generated = `chk_${crypto.randomUUID()}`;
      }
    } catch {
      // fallback
    }
    if (!generated) {
      generated = `chk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(checkoutStorageKey, generated);
      }
    } catch {
      // ignore
    }
    return generated;
  });

  const clearCheckoutContinuity = () => {
    clearUploadSessionToken(checkoutSessionId);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(checkoutStorageKey);
      }
    } catch {
      // ignore
    }
  };

  // Find destination matching URL param via visaService
  const [destination, setDestination] = useState(null);
  const [isLoadingVisa, setIsLoadingVisa] = useState(true);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    let isMounted = true;
    async function loadVisaData() {
      setIsLoadingVisa(true);
      setLoadError(null);
      try {
        let found = null;
        // 1. Try explicit visaParam if provided
        if (visaParam) {
          found = await visaService.getVisaById(visaParam);
        }
        // 2. Try countryParam directly as visa ID or countryId
        if (!found && countryParam) {
          found = await visaService.getVisaById(countryParam);
        }
        // 3. Try finding all visas for this country
        if (!found && countryParam) {
          const countryVisas = await visaService.getVisasByCountry(countryParam);
          if (countryVisas && countryVisas.length > 0) {
            found = countryVisas[0];
          }
        }
        // 4. Fallback: check if countryParam matches a country record with linked visas
        if (!found && countryParam) {
          const countryData = await countryService.getCountryById(countryParam);
          if (countryData && Array.isArray(countryData.visas) && countryData.visas.length > 0) {
            found = await visaService.getVisaById(countryData.visas[0]);
          }
        }

        if (isMounted) {
          if (found) {
            setDestination(found);
          } else {
            setLoadError(`We couldn't locate visa details for "${countryParam || visaParam}".`);
          }
        }
      } catch (e) {
        console.warn('Failed to load visa in application page:', e);
        if (isMounted) {
          setLoadError('Failed to load visa details. Please try again.');
        }
      } finally {
        if (isMounted) {
          setIsLoadingVisa(false);
        }
      }
    }
    loadVisaData();
    return () => { isMounted = false; };
  }, [countryParam, visaParam]);

  // Extract initial traveller count if provided from Visa Details page
  const queryParams = new URLSearchParams(location.search);
  const initialTravellerCount = parseInt(
    queryParams.get('travellers') || location.state?.travellerCount || '1',
    10
  );
  const validCount = isNaN(initialTravellerCount) || initialTravellerCount < 1 ? 1 : Math.min(8, initialTravellerCount);

  // Navigation steps: 'name' | 'passport_upload' | 'passport_processing' | 'passport_back_upload' | 'passport_back_processing' | 'passport_review' | 'passport_photo' | 'travellers' | 'documents' | 'review' | 'payment'
  const [currentStep, setCurrentStep] = useState('name');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [referenceId, setReferenceId] = useState('');
  const [applicationId] = useState(() => 'MV-' + Math.floor(100000 + Math.random() * 900000));

  // Passport-First OCR & Photograph Flow States (Isolated per Traveller via travellerOcrMap)
  const [applicantFullName, setApplicantFullName] = useState('');
  const [nameStepError, setNameStepError] = useState('');
  const passportFileInputRef = useRef(null);
  const passportBackInputRef = useRef(null);
  const ocrInFlightRef = useRef(false);
  const ocrRunIdRef = useRef(0);
  const photoUploadInFlightRef = useRef({});
  const photoUploadRunIdRef = useRef({});
  const ocrObjectUrlsRef = useRef({});
  const travellersRef = useRef([]);
  const activeOcrTargetRef = useRef('');
  const [travellerOcrMap, setTravellerOcrMap] = useState({});
  const [resumedPricingSnapshot, setResumedPricingSnapshot] = useState(null);

  const [paymentErrors, setPaymentErrors] = useState({});
  const [createdApplicationRef, setCreatedApplicationRef] = useState('');
  const createdAppRefStore = useRef('');
  const [paymentStatus, setPaymentStatus] = useState('idle'); // 'idle' | 'order_creating' | 'awaiting_payment' | 'verifying' | 'failed' | 'cancelled' | 'success'
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [visaConsentAccepted, setVisaConsentAccepted] = useState(false);
  const [visaConsentError, setVisaConsentError] = useState('');
  const [publicPolicyMeta, setPublicPolicyMeta] = useState(null);

  // Flag set to true when user presses Continue and there are errors
  const [submittedAttempted, setSubmittedAttempted] = useState(false);
  const [blurredEmailMap, setBlurredEmailMap] = useState({});
  const [blurredPhoneMap, setBlurredPhoneMap] = useState({});
  const [blurredTravellerFields, setBlurredTravellerFields] = useState({});
  const [travellerToRemove, setTravellerToRemove] = useState(null);

  // Server-side ApplicationDraft persistence state (no PII or signed URLs in localStorage)
  const draftInitializedRef = useRef(false);
  const draftRevisionRef = useRef(null);
  const draftSaveInFlightRef = useRef(false);
  const draftDirtyWhileSavingRef = useRef(false);
  const lastSavedDigestRef = useRef('');
  const [draftStatus, setDraftStatus] = useState('idle'); // 'idle' | 'saving' | 'saved'
  const [draftNotice, setDraftNotice] = useState('');
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);

  // Stage C & D: Final Confirmation Mobile OTP states
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpValue, setOtpValue] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpSuccessMsg, setOtpSuccessMsg] = useState('');
  const [otpDeliverySimulated, setOtpDeliverySimulated] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpAttempts, setOtpAttempts] = useState(0);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [otpSessionPhone, setOtpSessionPhone] = useState('');
  const [phoneVerificationToken, setPhoneVerificationToken] = useState('');
  const [isPhoneVerified, setIsPhoneVerified] = useState(false);

  // Mobile OTP Resend Cooldown Timer
  useEffect(() => {
    let timer = null;
    if (otpCooldown > 0) {
      timer = setInterval(() => {
        setOtpCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [otpCooldown]);

  // Revoke any temporary object URLs on unmount to avoid memory leaks
  useEffect(() => {
    const urlsByTraveller = ocrObjectUrlsRef.current;
    return () => {
      Object.values(urlsByTraveller).forEach((entry) => {
        if (!entry || typeof entry !== 'object') return;
        Object.values(entry).forEach((u) => {
          if (u) {
            try { URL.revokeObjectURL(u); } catch { /* ignore */ }
          }
        });
      });
    };
  }, []);

  // Upload progress animation states: { [`${travellerId}_${docType}`]: progressNumber (0-100) }
  const [uploadingProgress, setUploadingProgress] = useState({});

  // Application-level shared documents map: { [docId]: docEntry }
  const [sharedDocs, setSharedDocs] = useState({});

  // Additional information & Previous refusal states
  const [additionalInformation, setAdditionalInformation] = useState('');
  const [previousVisaRefusal, setPreviousVisaRefusal] = useState(false);
  const [previousVisaRefusalReason, setPreviousVisaRefusalReason] = useState('');
  const [previousRefusalError, setPreviousRefusalError] = useState('');

  // Post-submission Feedback / Rating states
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackHoverRating, setFeedbackHoverRating] = useState(0);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [feedbackSkipped, setFeedbackSkipped] = useState(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  // Field refs for smooth scroll & focus
  const fieldRefs = useRef({});
  const docCardRefs = useRef({});
  const docInputRefs = useRef({});

  // Travellers list state (zero silent defaults for gender/nationality)
  const [travellers, setTravellers] = useState(() => {
    return Array.from({ length: validCount }, (_, i) => ({
      id: `t_${Date.now()}_${i}`,
      firstName: '',
      lastName: '',
      dob: '',
      gender: '',
      nationality: '',
      email: '',
      phone: '',
      passportNumber: '',
      issueDate: '',
      expiryDate: '',
      placeOfIssue: '',
      docs: {}
    }));
  });

  const [activeTravellerId, setActiveTravellerId] = useState(travellers[0]?.id || '');
  const [ocrTargetTravellerId, setOcrTargetTravellerId] = useState(travellers[0]?.id || '');

  const effectiveOcrTargetId =
    ocrTargetTravellerId && travellers.some((t) => t.id === ocrTargetTravellerId)
      ? ocrTargetTravellerId
      : travellers[0]?.id || '';
  const ocrTargetIndex = Math.max(0, travellers.findIndex((t) => t.id === effectiveOcrTargetId));
  const ocrTargetTraveller = travellers[ocrTargetIndex] || travellers[0] || {};
  const currentOcr = travellerOcrMap[effectiveOcrTargetId] || createEmptyTravellerOcrState();

  travellersRef.current = travellers;
  activeOcrTargetRef.current = effectiveOcrTargetId;

  const {
    passportFile,
    passportPreviewUrl,
    passportBackFile,
    passportBackPreviewUrl,
    frontDetectedSuccess,
    passportUploadError,
    passportBackUploadError,
    consistencyMismatches,
    isOcrNameAuthoritative,
    ocrEditedFields,
    ocrStages,
    ocrExtractedData,
    ocrFieldStatus,
    ocrUploadedDoc,
    ocrBackUploadedDoc,
    ocrReviewErrors,
    ocrBlurredFields,
    passportPhotoFile,
    passportPhotoPreviewUrl,
    isUploadingPassportPhoto,
    passportPhotoValidation,
    passportPhotoDoc,
    passportPhotoError
  } = currentOcr;

  const updateTravellerOcrState = (targetId, updater) => {
    const resolvedId = targetId || activeOcrTargetRef.current || travellersRef.current[0]?.id;
    if (!resolvedId) return;
    setTravellerOcrMap((prev) => {
      const current = prev[resolvedId] || createEmptyTravellerOcrState();
      const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      return { ...prev, [resolvedId]: next };
    });
  };

  // Resume existing pending application if requested via URL (waits for auth restoration)
  useEffect(() => {
    if (isAuthLoading) return;
    const rawResumeParam = new URLSearchParams(location.search).get('resumeRef');
    if (!rawResumeParam) return;
    const resumeParam = decodeURIComponent(rawResumeParam).trim();
    if (!resumeParam) return;

    let isMounted = true;
    async function resumeApp() {
      if (!isAuthenticated && !authService.isAuthenticated()) {
        if (isMounted) {
          setLoadError('Please sign in to resume your saved application.');
        }
        return;
      }

      try {
        const app = await applicationService.getApplicationById(resumeParam);
        if (!app) {
          if (isMounted) {
            setLoadError(`Application "${resumeParam}" could not be found.`);
          }
          return;
        }

        if (isMounted) {
          const isGovDone =
            app.governmentPaymentStatus === 'SUCCESS' ||
            app.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' ||
            app.paymentStatus === 'SUCCESS' ||
            app.paymentStatus === 'NO_PAYMENT_REQUIRED';
          if (isGovDone) {
            clearCheckoutContinuity();
            setIsSubmitted(true);
            setReferenceId(app.referenceNumber || app.id);
            setCreatedApplicationRef(app.referenceNumber || app.id);
            setCurrentStep('success');
            return;
          }

          // Authoritative application reuse (already finalized for this authenticated customer)
          const ref = app.referenceNumber || app.id;
          createdAppRefStore.current = ref;
          setCreatedApplicationRef(ref);
          if (app.pricingSnapshot) {
            setResumedPricingSnapshot(app.pricingSnapshot);
          }
          setAdditionalInformation(app.additionalInformation || '');
          setPreviousVisaRefusal(Boolean(app.previousVisaRefusal));
          setPreviousVisaRefusalReason(app.previousVisaRefusalReason || '');

          // Populate destination if not already set
          if (!destination && (app.visa || app.visaId)) {
            const visaInfo = typeof app.visa === 'object' && app.visa !== null ? app.visa : null;
            if (visaInfo) {
              setDestination(visaInfo);
            }
          }

          const appDocsList = Array.isArray(app.documents) ? app.documents : [];
          const sharedMap = {};
          appDocsList
            .filter((d) => d.documentCategory === 'SHARED_APPLICATION')
            .forEach((d) => {
              const k = d.requirementKey || d.documentType || d.id;
              sharedMap[k] = {
                name: d.originalFilename || d.name,
                originalFilename: d.originalFilename || d.name,
                storageKey: d.storageKey || '',
                documentId: d.documentId || d.id,
                mimeType: d.mimeType || ''
              };
            });
          if (Object.keys(sharedMap).length > 0) {
            setSharedDocs(sharedMap);
          }

          if (Array.isArray(app.travellers) && app.travellers.length > 0) {
            const nextOcrMap = {};
            const mappedTravellers = app.travellers.map((t, idx) => {
              const tId = t.travellerId || t.id || `trav_${idx + 1}`;
              const docsMap = {};
              appDocsList
                .filter((d) => d.travellerId === tId && d.documentCategory !== 'SHARED_APPLICATION')
                .forEach((d) => {
                  const k = d.requirementKey || d.documentType || d.id;
                  docsMap[k] = {
                    name: d.originalFilename || d.name,
                    originalFilename: d.originalFilename || d.name,
                    storageKey: d.storageKey || '',
                    documentId: d.documentId || d.id,
                    mimeType: d.mimeType || ''
                  };
                });
              const mergedDocs = { ...(t.docs || {}), ...docsMap };
              nextOcrMap[tId] = {
                ...createEmptyTravellerOcrState(),
                savedStep: 'travellers',
                ocrUploadedDoc: mergedDocs.passport_front || null,
                ocrBackUploadedDoc: mergedDocs.passport_back || null,
                passportPhotoDoc: mergedDocs.passport_photo || null
              };
              return { ...t, id: tId, travellerId: tId, docs: mergedDocs };
            });
            setTravellers(mappedTravellers);
            setTravellerOcrMap(nextOcrMap);
            setActiveTravellerId(mappedTravellers[0]?.id || '');
            setOcrTargetTravellerId(mappedTravellers[0]?.id || '');
            const primaryName =
              app.travellers[0]?.name ||
              `${app.travellers[0]?.firstName || ''} ${app.travellers[0]?.lastName || ''}`.trim();
            if (primaryName) setApplicantFullName(primaryName);
            if (app.travellers[0]?.phone) {
              setOtpSessionPhone(app.travellers[0].phone);
              setIsPhoneVerified(true);
            }
          }

          if (app.paymentStatus === 'FAILED') {
            setPaymentErrors({
              submit: 'Your previous payment attempt was not completed. You can safely retry payment now.'
            });
          }

          setCurrentStep('payment');
        }
      } catch (e) {
        console.warn('Could not resume application:', e);
        if (isMounted) {
          if (
            e?.status === 401 ||
            e?.status === 403 ||
            e?.response?.status === 403 ||
            e?.message?.toLowerCase().includes('access') ||
            e?.message?.toLowerCase().includes('authorized')
          ) {
            setLoadError('Please sign in with the customer account that owns this application to resume.');
          } else if (e?.status === 404 || e?.response?.status === 404) {
            setLoadError(`Application "${resumeParam}" not found.`);
          } else {
            setLoadError(e.message || 'Unable to resume application. Please check your credentials.');
          }
        }
      }
    }
    resumeApp();
    return () => {
      isMounted = false;
    };
  }, [isAuthLoading, isAuthenticated, location.search, destination]);

  // Restore server-side ApplicationDraft on mount when NOT resuming a finalized ?resumeRef=
  useEffect(() => {
    if (isAuthLoading || !destination) return;
    const rawResumeParam = new URLSearchParams(location.search).get('resumeRef');
    if (rawResumeParam && rawResumeParam.trim()) {
      draftInitializedRef.current = true;
      return;
    }

    let isMounted = true;
    async function loadExistingDraft() {
      try {
        const res = await applicationService.getApplicationDraft({
          visaSlug: destination.slug || '',
          countrySlug: destination.countryId || '',
          checkoutSessionId
        });
        if (!isMounted) return;

        if (res?.expiredNotice) {
          setDraftNotice('Your previous unfinished draft expired after 24 hours of inactivity. Starting fresh.');
        }

        const draft = res?.draft;
        if (!draft) {
          draftInitializedRef.current = true;
          return;
        }

        if (draft.checkoutSessionId) {
          setCheckoutSessionId(draft.checkoutSessionId);
          try {
            if (typeof sessionStorage !== 'undefined') {
              sessionStorage.setItem(checkoutStorageKey, draft.checkoutSessionId);
            }
          } catch {
            // ignore
          }
        }
        if (draft.revision) {
          draftRevisionRef.current = draft.revision;
        }

        const restoredTravellers = Array.isArray(draft.travellers) && draft.travellers.length > 0
          ? draft.travellers.map((t, idx) => ({
              id: t.id || t.travellerId || `trav_restored_${idx + 1}`,
              travellerId: t.travellerId || t.id || `trav_restored_${idx + 1}`,
              firstName: t.firstName || '',
              lastName: t.lastName || '',
              name: t.name || '',
              dob: t.dob || '',
              gender: t.gender || '',
              nationality: t.nationality || '',
              email: t.email || '',
              phone: t.phone || '',
              passportNumber: t.passportNumber || '',
              issueDate: t.issueDate || '',
              expiryDate: t.expiryDate || '',
              placeOfIssue: t.placeOfIssue || '',
              fatherName: t.fatherName || '',
              motherName: t.motherName || '',
              spouseName: t.spouseName || '',
              address: t.address || '',
              docs: t.docs || {}
            }))
          : null;

        if (restoredTravellers) {
          setTravellers(restoredTravellers);
        }
        if (draft.applicantFullName) {
          setApplicantFullName(draft.applicantFullName);
        }
        if (draft.activeTravellerId) {
          setActiveTravellerId(draft.activeTravellerId);
        } else if (restoredTravellers?.[0]?.id) {
          setActiveTravellerId(restoredTravellers[0].id);
        }
        if (draft.ocrTargetTravellerId) {
          setOcrTargetTravellerId(draft.ocrTargetTravellerId);
        } else if (restoredTravellers?.[0]?.id) {
          setOcrTargetTravellerId(restoredTravellers[0].id);
        }

        const rawOcrMap = draft.travellerOcrMap && typeof draft.travellerOcrMap === 'object' ? draft.travellerOcrMap : {};
        const hydratedOcrMap = {};
        const previewFetchTasks = [];

        for (const [travKey, rawOcr] of Object.entries(rawOcrMap)) {
          const base = {
            ...createEmptyTravellerOcrState(),
            ...rawOcr,
            savedStep:
              rawOcr?.savedStep === 'passport_processing'
                ? (rawOcr?.ocrUploadedDoc ? 'passport_review' : 'passport_upload')
                : rawOcr?.savedStep === 'passport_back_processing'
                  ? 'passport_back_upload'
                  : rawOcr?.savedStep || 'passport_upload'
          };
          hydratedOcrMap[travKey] = base;

          const previewFields = [
            ['ocrUploadedDoc', 'passportPreviewUrl'],
            ['ocrBackUploadedDoc', 'passportBackPreviewUrl'],
            ['passportPhotoDoc', 'passportPhotoPreviewUrl']
          ];
          for (const [docField, urlField] of previewFields) {
            const docId = base?.[docField]?.documentId;
            if (docId) {
              previewFetchTasks.push(
                applicationService.getDraftDocumentPreviewUrl(docId, destination.slug || '').then((url) => {
                  if (url && isMounted) {
                    updateTravellerOcrState(travKey, { [urlField]: url });
                  }
                }).catch(() => {})
              );
            }
          }
        }
        setTravellerOcrMap(hydratedOcrMap);

        if (draft.sharedDocs && typeof draft.sharedDocs === 'object') {
          setSharedDocs(draft.sharedDocs);
        }
        if (draft.additionalInformation !== undefined) {
          setAdditionalInformation(draft.additionalInformation || '');
        }
        setPreviousVisaRefusal(Boolean(draft.previousVisaRefusal));
        setPreviousVisaRefusalReason(draft.previousVisaRefusalReason || '');

        let recoveredStep = draft.currentStep || 'name';
        if (recoveredStep === 'passport_processing') {
          const targetId = draft.ocrTargetTravellerId || restoredTravellers?.[0]?.id || '';
          const targetOcr = hydratedOcrMap[targetId];
          recoveredStep = targetOcr?.ocrUploadedDoc ? 'passport_review' : 'passport_upload';
        } else if (recoveredStep === 'passport_back_processing') {
          recoveredStep = 'passport_back_upload';
        } else if (recoveredStep === 'payment') {
          // Do not cache verified OTP across reloads; return safely to review to complete OTP or create app
          recoveredStep = 'review';
        }
        setCurrentStep(recoveredStep);
        setRestoredFromDraft(true);

        if (res?.missingDocumentsCount > 0) {
          setDraftNotice('Some previously uploaded files expired or were missing. Please re-upload them before continuing.');
        }

        // Mark initial digest so load itself does not immediately trigger an unnecessary PUT
        lastSavedDigestRef.current = JSON.stringify({
          currentStep: recoveredStep,
          applicantFullName: draft.applicantFullName || '',
          travellers: restoredTravellers || [],
          sharedDocs: draft.sharedDocs || {},
          additionalInformation: draft.additionalInformation || '',
          previousVisaRefusal: Boolean(draft.previousVisaRefusal),
          previousVisaRefusalReason: draft.previousVisaRefusalReason || '',
          activeTravellerId: draft.activeTravellerId || '',
          ocrTargetTravellerId: draft.ocrTargetTravellerId || ''
        });

        Promise.allSettled(previewFetchTasks);
      } catch (err) {
        console.warn('Draft restoration notice:', err?.message || err);
      } finally {
        if (isMounted) {
          draftInitializedRef.current = true;
        }
      }
    }

    loadExistingDraft();
    return () => {
      isMounted = false;
    };
  }, [isAuthLoading, destination, location.search]);

  // Build sanitized draft payload (strictly strips File objects, blob URLs, signed URLs, and raw OTPs)
  const buildSanitizedDraftPayload = React.useCallback(() => {
    const cleanMeta = (doc) => {
      if (!doc || typeof doc !== 'object' || doc.error) return null;
      if (!doc.storageKey && !doc.documentId) return null;
      return {
        name: doc.name || doc.originalFilename || '',
        originalFilename: doc.originalFilename || doc.name || '',
        storageKey: doc.storageKey || '',
        documentId: doc.documentId || doc.id || '',
        mimeType: doc.mimeType || '',
        fileFormat: doc.fileFormat || doc.format || '',
        format: doc.format || doc.fileFormat || ''
      };
    };

    const sanitizedTravellers = travellers.map((t) => {
      const cleanDocs = {};
      if (t.docs && typeof t.docs === 'object') {
        for (const [k, d] of Object.entries(t.docs)) {
          const safe = cleanMeta(d);
          if (safe) cleanDocs[k] = safe;
        }
      }
      return {
        id: t.id,
        travellerId: t.travellerId || t.id,
        firstName: t.firstName || '',
        lastName: t.lastName || '',
        name: t.name || '',
        dob: t.dob || '',
        gender: t.gender || '',
        nationality: t.nationality || '',
        email: t.email || '',
        phone: t.phone || '',
        passportNumber: t.passportNumber || '',
        issueDate: t.issueDate || '',
        expiryDate: t.expiryDate || '',
        placeOfIssue: t.placeOfIssue || '',
        fatherName: t.fatherName || '',
        motherName: t.motherName || '',
        spouseName: t.spouseName || '',
        address: t.address || '',
        docs: cleanDocs
      };
    });

    const sanitizedShared = {};
    for (const [k, d] of Object.entries(sharedDocs || {})) {
      const safe = cleanMeta(d);
      if (safe) sanitizedShared[k] = safe;
    }

    const sanitizedOcrMap = {};
    for (const [tId, ocr] of Object.entries(travellerOcrMap || {})) {
      sanitizedOcrMap[tId] = {
        savedStep:
          ocr.savedStep === 'passport_processing'
            ? 'passport_upload'
            : ocr.savedStep === 'passport_back_processing'
              ? 'passport_back_upload'
              : ocr.savedStep || 'passport_upload',
        frontDetectedSuccess: Boolean(ocr.frontDetectedSuccess),
        isOcrNameAuthoritative: Boolean(ocr.isOcrNameAuthoritative),
        ocrEditedFields: ocr.ocrEditedFields || {},
        ocrStages: ocr.ocrStages || {},
        ocrExtractedData: ocr.ocrExtractedData || null,
        ocrFieldStatus: ocr.ocrFieldStatus || {},
        ocrUploadedDoc: cleanMeta(ocr.ocrUploadedDoc),
        ocrBackUploadedDoc: cleanMeta(ocr.ocrBackUploadedDoc),
        passportPhotoDoc: cleanMeta(ocr.passportPhotoDoc),
        passportPhotoValidation: ocr.passportPhotoValidation || null,
        consistencyMismatches: Array.isArray(ocr.consistencyMismatches) ? ocr.consistencyMismatches : []
      };
    }

    return {
      visaSlug: destination?.slug || '',
      countrySlug: destination?.countryId || '',
      visaId: destination?._id || destination?.id || '',
      checkoutSessionId,
      currentStep:
        currentStep === 'passport_processing'
          ? 'passport_upload'
          : currentStep === 'passport_back_processing'
            ? 'passport_back_upload'
            : currentStep,
      applicantFullName: applicantFullName || '',
      activeTravellerId: activeTravellerId || '',
      ocrTargetTravellerId: ocrTargetTravellerId || '',
      expectedRevision: draftRevisionRef.current,
      travellers: sanitizedTravellers,
      travellerOcrMap: sanitizedOcrMap,
      sharedDocs: sanitizedShared,
      additionalInformation: additionalInformation || '',
      previousVisaRefusal: Boolean(previousVisaRefusal),
      previousVisaRefusalReason: previousVisaRefusal ? (previousVisaRefusalReason || '') : ''
    };
  }, [
    travellers,
    sharedDocs,
    travellerOcrMap,
    destination,
    checkoutSessionId,
    currentStep,
    applicantFullName,
    activeTravellerId,
    ocrTargetTravellerId,
    additionalInformation,
    previousVisaRefusal,
    previousVisaRefusalReason
  ]);

  const flushApplicationDraftSave = React.useCallback(async () => {
    if (!draftInitializedRef.current || !destination || createdAppRefStore.current || createdApplicationRef || isSubmitted) {
      return;
    }
    if (hostedTestingStatus?.hostedTestingEnabled && !hostedTestingStatus?.unlocked) {
      return;
    }
    if (currentStep === 'passport_processing' || currentStep === 'passport_back_processing') {
      return;
    }
    const payload = buildSanitizedDraftPayload();
    const hasMeaningfulProgress =
      Boolean(payload.applicantFullName.trim()) ||
      payload.currentStep !== 'name' ||
      Object.keys(payload.sharedDocs).length > 0 ||
      Object.keys(payload.travellerOcrMap).length > 0 ||
      payload.travellers.some((t) => Boolean(t.firstName || t.lastName || t.passportNumber || t.email || t.phone || Object.keys(t.docs || {}).length > 0));
    if (!hasMeaningfulProgress) return;

    const digest = JSON.stringify({
      currentStep: payload.currentStep,
      applicantFullName: payload.applicantFullName,
      travellers: payload.travellers,
      sharedDocs: payload.sharedDocs,
      additionalInformation: payload.additionalInformation,
      previousVisaRefusal: payload.previousVisaRefusal,
      previousVisaRefusalReason: payload.previousVisaRefusalReason,
      activeTravellerId: payload.activeTravellerId,
      ocrTargetTravellerId: payload.ocrTargetTravellerId
    });
    if (digest === lastSavedDigestRef.current) return;

    if (draftSaveInFlightRef.current) {
      draftDirtyWhileSavingRef.current = true;
      return;
    }

    draftSaveInFlightRef.current = true;
    setDraftStatus('saving');
    try {
      const res = await applicationService.saveApplicationDraft(payload);
      if (res?.draft?.revision) {
        draftRevisionRef.current = res.draft.revision;
      }
      lastSavedDigestRef.current = digest;
      setDraftStatus('saved');
    } catch (err) {
      if (err?.status === 409 && err?.data?.data?.latestRevision) {
        draftRevisionRef.current = err.data.data.latestRevision;
      }
      setDraftStatus('error');
    } finally {
      draftSaveInFlightRef.current = false;
      if (draftDirtyWhileSavingRef.current) {
        draftDirtyWhileSavingRef.current = false;
        setTimeout(() => {
          flushApplicationDraftSave();
        }, 400);
      }
    }
  }, [
    destination,
    createdApplicationRef,
    isSubmitted,
    hostedTestingStatus,
    currentStep,
    buildSanitizedDraftPayload
  ]);

  // Debounced automatic draft save (2.5 seconds) on progress changes
  useEffect(() => {
    if (!draftInitializedRef.current || !destination || createdApplicationRef || isSubmitted) {
      return;
    }
    const timer = setTimeout(() => {
      flushApplicationDraftSave();
    }, 2500);
    return () => clearTimeout(timer);
  }, [
    destination,
    createdApplicationRef,
    isSubmitted,
    currentStep,
    applicantFullName,
    travellers,
    travellerOcrMap,
    sharedDocs,
    additionalInformation,
    previousVisaRefusal,
    previousVisaRefusalReason,
    activeTravellerId,
    ocrTargetTravellerId,
    flushApplicationDraftSave
  ]);

  const handleDiscardDraftAndRestart = async () => {
    try {
      await applicationService.deleteApplicationDraft({
        visaSlug: destination?.slug || '',
        countrySlug: destination?.countryId || ''
      });
    } catch {
      // ignore
    }
    clearCheckoutContinuity();
    draftRevisionRef.current = null;
    lastSavedDigestRef.current = '';
    setRestoredFromDraft(false);
    setDraftNotice('');
    setDraftStatus('idle');
    setApplicantFullName('');
    setTravellerOcrMap({});
    setSharedDocs({});
    setAdditionalInformation('');
    setPreviousVisaRefusal(false);
    setPreviousVisaRefusalReason('');
    setTravellers([
      {
        id: `t_${Date.now()}_0`,
        firstName: '',
        lastName: '',
        dob: '',
        gender: '',
        nationality: '',
        email: '',
        phone: '',
        passportNumber: '',
        issueDate: '',
        expiryDate: '',
        placeOfIssue: '',
        docs: {}
      }
    ]);
    setCurrentStep('name');
  };

  // Scroll to top on step or submission change
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [currentStep, isSubmitted]);

  // Safety guard: Ensure PDF path cannot accidentally trigger back-side upload screen
  useEffect(() => {
    if (currentStep === 'passport_back_upload' && isPdfPassport(passportFile)) {
      const timer = setTimeout(() => {
        setCurrentStep('passport_review');
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [currentStep, passportFile]);

  // Dynamic document requirements per selected visa destination (Admin-configured in MongoDB, no hardcoded fallbacks!)
  const requiredDocs = React.useMemo(() => {
    const rawList = destination?.requiredDocuments || destination?.documentsRequired || destination?.documents;
    if (!Array.isArray(rawList) || rawList.length === 0) {
      return [];
    }

    return rawList.map((doc, idx) => {
      const docName = typeof doc === 'string' ? doc : (doc?.name || doc?.title || `Document ${idx + 1}`);
      const lower = docName.toLowerCase();
      const isReq = typeof doc === 'object' && doc !== null
        ? (doc.required !== false && doc.isRequired !== false)
        : true;

      // Identify whether requirement is photograph or passport scan
      const isPhoto = lower.includes('photo') || lower.includes('photograph') || lower.includes('portrait');
      const isPassport = !isPhoto && lower.includes('passport');

      let id = (typeof doc === 'object' && doc?.id) ? doc.id : null;
      if (!id) {
        if (isPhoto) id = 'passport_photo';
        else if (isPassport) id = 'passport';
        else id = `doc_${idx}_${docName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      }

      const rawScope = String(doc?.scope || '').trim().toUpperCase();
      const isShared = Boolean(doc?.shared === true || rawScope === 'APPLICATION' || rawScope === 'SHARED' || rawScope === 'SHARED_APPLICATION');
      const conditionalOn = typeof doc === 'object' && doc !== null ? String(doc.conditionalOn || doc.condition || '').trim() : '';
      const isConditionallyActive = !conditionalOn ||
        (conditionalOn.toLowerCase() === 'previousvisarefusal' ? Boolean(previousVisaRefusal) : true);
      const maxSizeMb = Number(doc?.maxSize || doc?.maxFileSize || 15);

      const title = (typeof doc === 'object' && (doc?.title || doc?.name)) ? (doc.title || doc.name) : docName;
      const acceptedFormats = Array.isArray(doc?.acceptedFormats) && doc.acceptedFormats.length > 0
        ? doc.acceptedFormats.map((f) => String(f).toUpperCase())
        : (isPhoto ? ['JPG', 'JPEG', 'PNG'] : ['PDF', 'JPG', 'PNG']);
      const formatsLabel = acceptedFormats.join(', ');
      const readableFormats = acceptedFormats.length === 1
        ? acceptedFormats[0]
        : `${acceptedFormats.slice(0, -1).join(', ')} or ${acceptedFormats[acceptedFormats.length - 1]}`;

      const subtitle = (typeof doc === 'object' && (doc?.subtitle || doc?.description))
        ? (doc.subtitle || doc.description)
        : `${formatsLabel} (Max ${maxSizeMb} MB)`;
      const guidance = (typeof doc === 'object' && (doc?.guidance || doc?.detail || doc?.description))
        ? (doc.guidance || doc.detail || doc.description)
        : (
          isPhoto
            ? 'Recent colored photo with white background, 35mm x 45mm.'
            : isPassport
            ? 'Clear scan of bio and address page. All 4 corners visible.'
            : 'Upload a clear, readable copy.'
        );
      const errorMsg = `Please upload a valid ${readableFormats} file.`;

      return {
        id,
        name: docName,
        title,
        subtitle,
        guidance,
        errorMsg,
        acceptedFormats,
        formatsLabel,
        maxSizeMb,
        isShared,
        conditionalOn,
        isConditionallyActive,
        required: isReq && isConditionallyActive,
        isRequired: isReq && isConditionallyActive,
        isPhoto,
        isPassport
      };
    });
  }, [destination, previousVisaRefusal]);

  const isPhotoMandatory = React.useMemo(() => {
    if (!destination) return true;
    return destination.passportPhotoRequired !== false && destination.photoRequirements?.required !== false;
  }, [destination]);

  // Loading State Guard
  if (isLoadingVisa) {
    return (
      <div className="bg-[#F8FAFC] min-h-[70vh] flex flex-col items-center justify-center text-center px-6">
        <Loader2 size={36} className="animate-spin text-[#2563EB] mb-3" />
        <p className="text-sm font-bold text-[#082B61]">Loading visa application...</p>
      </div>
    );
  }

  // Not Found State Guard
  if (!destination) {
    return (
      <div className="bg-white min-h-[70vh] flex flex-col items-center justify-center text-center px-6">
        <div className="w-16 h-16 rounded-full bg-blue-50 text-[#2563EB] flex items-center justify-center mb-4">
          <AlertCircle size={32} />
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#082B61]">Destination Not Found</h2>
        <p className="text-sm text-[#64748B] mt-2 mb-6 max-w-md">
          {loadError || `We couldn't locate visa details for "${countryParam || visaParam}". Please choose a destination from our visa catalogue.`}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {countryParam && (
            <Link
              to={`/visa/${countryParam}`}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#082B61] text-white text-xs sm:text-sm font-bold shadow-md hover:bg-[#123B7A] transition-colors"
            >
              <ArrowLeft size={16} />
              <span>Return to Visa Details</span>
            </Link>
          )}
          <Link
            to="/visa"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#2563EB] text-white text-xs sm:text-sm font-bold shadow-md hover:bg-[#123B7A] transition-colors"
          >
            <span>Browse All Visa Destinations</span>
          </Link>
        </div>
      </div>
    );
  }

  const {
    displayName = destination?.countryName || countryParam || 'Visa',
    flagUrl = '',
    flagEmoji = '🌍',
    visaType = 'E-Visa',
    stayPeriod = '60 Days'
  } = destination || {};
  const processingTimeDisplay = formatVisaProcessingTime(destination?.processingTime);
  const hasSpecificProcessingTime = processingTimeDisplay !== DEFAULT_VISA_PROCESSING_FALLBACK;

  const visaBackLink = countryParam && visaParam
    ? `/visa/${countryParam}/${visaParam}`
    : (countryParam ? `/visa/${countryParam}` : `/visa/${destination.id}`);

  // Authoritative pricing display: uses resumed frozen snapshot if present, otherwise current visa fees
  const hasAuthoritativePricing =
    resumedPricingSnapshot ||
    (destination?.governmentFee !== undefined && destination?.governmentFee !== null && !isNaN(Number(destination.governmentFee)));
  const embassyFeePerPerson = resumedPricingSnapshot
    ? Number(resumedPricingSnapshot.governmentFee || 0)
    : (destination?.governmentFee !== undefined && destination?.governmentFee !== null && !isNaN(Number(destination.governmentFee))
        ? Number(destination.governmentFee)
        : 0);
  const serviceFeePerPerson = resumedPricingSnapshot
    ? Number(resumedPricingSnapshot.serviceFee || 0)
    : (destination?.serviceFee !== undefined && destination?.serviceFee !== null && !isNaN(Number(destination.serviceFee))
        ? Number(destination.serviceFee)
        : 0);
  const totalEmbassyFee = resumedPricingSnapshot?.totalGovernmentFee !== undefined
    ? Number(resumedPricingSnapshot.totalGovernmentFee)
    : Math.round(embassyFeePerPerson * travellers.length);
  const totalServiceFee = resumedPricingSnapshot?.totalServiceFee !== undefined
    ? Number(resumedPricingSnapshot.totalServiceFee)
    : Math.round(serviceFeePerPerson * travellers.length);
  const totalFee = totalEmbassyFee + totalServiceFee;
  const isZeroEmbassyFee = Boolean(hasAuthoritativePricing && totalEmbassyFee === 0);

  const effectiveActiveId = travellers.some((t) => t.id === activeTravellerId)
    ? activeTravellerId
    : travellers[0]?.id || '';
  const activeTraveller = travellers.find((t) => t.id === effectiveActiveId) || travellers[0] || {};
  const activeIndex = travellers.findIndex((t) => t.id === effectiveActiveId);

  // ------------------------------------------------------------------
  // FIELD VALIDATION RULES (Precise, readable messages)
  // ------------------------------------------------------------------
  const getFieldError = (t, field, isPrimary = false) => {
    const val = (t[field] || '').trim();

    if (field === 'firstName') {
      const check = validateFirstName(val);
      if (!check.isValid) return check.error;
      return null;
    }

    if (field === 'lastName') {
      if (!val) return null;
      const check = validateLastName(val);
      if (!check.isValid) return check.error;
      return null;
    }

    if (field === 'gender') {
      if (!val) return 'Gender is required';
      return null;
    }

    if (field === 'nationality') {
      if (!val) return 'Nationality is required';
      return null;
    }

    if (field === 'dob') {
      if (!val) return 'Please enter your date of birth';
      const dobCheck = validateDateOfBirth(val);
      if (!dobCheck.isValid) return dobCheck.error;
      if (destination?.minimumAge != null || destination?.maximumAge != null) {
        const ageCheck = validateAgeEligibility(val, destination.minimumAge, destination.maximumAge);
        if (!ageCheck.isValid) return ageCheck.error;
      }
      return null;
    }

    if (field === 'email' && isPrimary) {
      if (!val) return 'Email address is required';
      const check = validateEmail(val);
      if (!check.isValid) return check.error;
      return null;
    }

    if (field === 'phone' && isPrimary) {
      const check = validatePhone(val, {
        nationality: t.nationality,
        country: destination?.countryName || 'India'
      });
      if (!check.isValid) return check.error;
      return null;
    }

    if (field === 'passportNumber') {
      const passCheck = validatePassportNumberByNationality(val, t.nationality);
      if (!passCheck.isValid) return passCheck.error;
      const dupMatch = findDuplicatePassportTraveller(travellers, t.id, val);
      if (dupMatch) {
        return `Passport number matches Traveller ${dupMatch.index + 1}. Each traveller needs a unique passport.`;
      }
      return null;
    }

    if (field === 'placeOfIssue') {
      if (!val) return 'Place of issue is required';
      if (val.length < 2) return 'Enter at least 2 characters';
      return null;
    }

    if (field === 'issueDate') {
      if (!val) return 'Passport issue date is required';
      const issueCheck = validatePassportIssueDate(val, t.dob || null);
      if (!issueCheck.isValid) return issueCheck.error;
      if (t.expiryDate) {
        const dateCheck = validatePassportDates(val, t.expiryDate);
        if (!dateCheck.isValid) return dateCheck.error;
      }
      return null;
    }

    if (field === 'expiryDate') {
      if (!val) return 'Passport expiry date is required';
      const reqMonths = Number(destination?.passportValidityRequiredMonths) > 0
        ? Number(destination.passportValidityRequiredMonths)
        : 0;
      const expCheck = validateMinimumPassportValidity(val, null, reqMonths);
      if (expCheck.isExpired) return expCheck.warning;
      if (!expCheck.isValid && reqMonths > 0) return expCheck.warning;
      if (t.issueDate) {
        const dateCheck = validatePassportDates(t.issueDate, val);
        if (!dateCheck.isValid) return dateCheck.error;
      }
      return null;
    }

    return null;
  };

  const isFieldValid = (t, field, isPrimary = false) => {
    const error = getFieldError(t, field, isPrimary);
    if (error) return false;
    if (field === 'lastName') return true;
    const val = (t[field] || '').trim();
    return val.length > 0;
  };

  // Section-level checks
  const hasValidPassportPhoto = (t) => {
    const photoDoc = t?.docs?.passport_photo || t?.docs?.photo || t?.docs?.photograph;
    if (!photoDoc || photoDoc.error) return false;
    if (!photoDoc.storageKey && !photoDoc.documentId) return false;
    const valRes = photoDoc.validationResult;
    if (valRes && (valRes.status === 'INVALID' || valRes.canContinue === false)) return false;
    return true;
  };

  const getPersonalInfoStatus = (t, isPrimary = false) => {
    const fields = ['firstName', 'dob', 'gender', 'nationality'];
    if ((t.lastName || '').trim()) fields.push('lastName');
    if (isPrimary) fields.push('email', 'phone');
    const validCount = fields.filter((f) => isFieldValid(t, f, isPrimary)).length;
    return {
      completed: validCount === fields.length,
      count: validCount,
      total: fields.length
    };
  };

  const getPassportInfoStatus = (t) => {
    const fields = ['passportNumber', 'placeOfIssue', 'issueDate', 'expiryDate'];
    const validCount = fields.filter((f) => isFieldValid(t, f, false)).length;
    return {
      completed: validCount === fields.length,
      count: validCount,
      total: fields.length
    };
  };

  const isTravellerComplete = (t, isPrimary = false) => {
    return (
      getPersonalInfoStatus(t, isPrimary).completed &&
      getPassportInfoStatus(t).completed &&
      (!isPhotoMandatory || hasValidPassportPhoto(t))
    );
  };

  // Helper to resolve the matching uploaded document object for a given requirement definition
  const getDocForRequirement = (traveller, docDef) => {
    if (!docDef) return null;
    if (docDef.isShared) {
      return sharedDocs[docDef.id] || null;
    }
    if (!traveller?.docs) return null;
    const docs = traveller.docs;

    // 1. Direct match by exact ID
    if (docs[docDef.id]) {
      return docs[docDef.id];
    }

    // 2. Photo requirement match
    if (docDef.isPhoto || docDef.id === 'photo' || docDef.id === 'passport_photo') {
      if (docs.passport_photo) return docs.passport_photo;
      if (docs.photo) return docs.photo;
      if (docs.photograph) return docs.photograph;
    }

    // 3. Passport scan requirement match
    if (docDef.isPassport || docDef.id === 'passport' || docDef.id === 'passport_scan') {
      if (docs.passport) return docs.passport;
      if (docs.passport_front) return docs.passport_front;
    }

    // 4. Case-insensitive key/title search
    const lowerDocTitle = (docDef.title || docDef.name || '').toLowerCase();
    for (const [key, val] of Object.entries(docs)) {
      if (!val) continue;
      const lowerKey = key.toLowerCase();
      if (lowerKey === lowerDocTitle) return val;
      if (docDef.isPhoto && (lowerKey.includes('photo') || lowerKey.includes('portrait'))) return val;
      if (docDef.isPassport && lowerKey.includes('passport') && !lowerKey.includes('photo')) return val;
    }

    return null;
  };

  const getDocsStatus = (t) => {
    const activeDocs = (requiredDocs || []).filter((d) => d.isConditionallyActive !== false);
    if (activeDocs.length === 0) {
      return { completed: true, count: 0, total: 0, missingMandatoryDocs: [] };
    }
    if (!t?.docs) {
      const missingMandatoryDocs = activeDocs.filter((d) => d.required !== false && !(d.isShared && sharedDocs[d.id] && !sharedDocs[d.id].error));
      return {
        completed: missingMandatoryDocs.length === 0,
        count: activeDocs.filter((d) => d.isShared && sharedDocs[d.id] && !sharedDocs[d.id].error).length,
        total: activeDocs.length,
        missingMandatoryDocs
      };
    }

    const uploadedDocs = activeDocs.filter((d) => {
      const docData = getDocForRequirement(t, d);
      return docData && !docData.error;
    });

    const missingMandatoryDocs = activeDocs.filter((d) => {
      if (d.required === false) return false;
      const docData = getDocForRequirement(t, d);
      return !docData || docData.error;
    });

    return {
      completed: missingMandatoryDocs.length === 0,
      count: uploadedDocs.length,
      total: activeDocs.length,
      missingMandatoryDocs
    };
  };

  const getTravellerErrorsCount = (t, isPrimary = false, step = 'travellers') => {
    let errCount = 0;
    if (step === 'travellers') {
      const pFields = ['firstName', 'lastName', 'dob', 'gender', 'nationality'];
      if (isPrimary) pFields.push('email', 'phone');
      pFields.forEach((f) => {
        if (!isFieldValid(t, f, isPrimary)) errCount++;
      });

      const passFields = ['passportNumber', 'placeOfIssue', 'issueDate', 'expiryDate'];
      passFields.forEach((f) => {
        if (!isFieldValid(t, f, false)) errCount++;
      });

      if (isPhotoMandatory && !hasValidPassportPhoto(t)) {
        errCount++;
      }
    }

    if (step === 'documents') {
      const dStatus = getDocsStatus(t);
      return dStatus.missingMandatoryDocs?.length || 0;
    }

    return errCount;
  };

  // ------------------------------------------------------------------
  // REAL-TIME PROGRESS PERCENTAGE CALCULATION
  // ------------------------------------------------------------------
  const calculateRealProgress = () => {
    if (isSubmitted) return 100;
    if (currentStep === 'payment') return 90;
    if (currentStep === 'review') return 75;
    if (currentStep === 'name') return 10;
    if (currentStep === 'passport_upload') return 14;
    if (currentStep === 'passport_processing') return 18;
    if (currentStep === 'passport_back_upload') return 20;
    if (currentStep === 'passport_back_processing') return 23;
    if (currentStep === 'passport_review') return 25;
    if (currentStep === 'passport_photo') return 28;

    let totalPoints = 0;
    let earnedPoints = 0;

    travellers.forEach((t, i) => {
      const isPrimary = i === 0;
      const pFields = ['firstName', 'lastName', 'dob', 'gender', 'nationality'];
      if (isPrimary) pFields.push('email', 'phone');
      pFields.forEach((f) => {
        totalPoints++;
        if (isFieldValid(t, f, isPrimary)) earnedPoints++;
      });

      const passFields = ['passportNumber', 'placeOfIssue', 'issueDate', 'expiryDate'];
      passFields.forEach((f) => {
        totalPoints++;
        if (isFieldValid(t, f, false)) earnedPoints++;
      });

      requiredDocs.forEach((d) => {
        totalPoints++;
        const docData = getDocForRequirement(t, d);
        if (docData && !docData.error) earnedPoints++;
      });
    });

    if (totalPoints === 0) return 20;
    const pct = Math.round((earnedPoints / totalPoints) * 50);
    return Math.min(50, Math.max(20, pct));
  };

  const progressPercentage = calculateRealProgress();

  // Total error count for current step
  const totalStepErrors = travellers.reduce(
    (acc, t, idx) => acc + getTravellerErrorsCount(t, idx === 0, currentStep),
    0
  );

  // ------------------------------------------------------------------
  // PASSPORT-FIRST OCR INTERACTION HANDLERS (Per-Traveller Isolated)
  // ------------------------------------------------------------------
  const validatePassportReviewFields = (data, targetId) => {
    const errors = {};
    const nameCheck = validateFullName(data.fullName);
    if (!nameCheck.isValid) {
      errors.fullName = nameCheck.error;
    }

    if (!data.dateOfBirth) {
      errors.dateOfBirth = 'Date of birth is required';
    } else {
      const dobCheck = validateDateOfBirth(data.dateOfBirth);
      if (!dobCheck.isValid) {
        errors.dateOfBirth = dobCheck.error;
      } else {
        const ageCheck = validateAgeEligibility(
          data.dateOfBirth,
          destination?.minimumAge,
          destination?.maximumAge
        );
        if (!ageCheck.isValid) {
          errors.dateOfBirth = ageCheck.error;
          errors.ageRule = ageCheck.error;
        }
      }
    }

    if (!String(data.gender || '').trim()) {
      errors.gender = 'Gender is required';
    }

    if (!String(data.nationality || '').trim()) {
      errors.nationality = 'Nationality is required';
    }

    if (String(data.fatherName || '').trim()) {
      const fatherCheck = validateOptionalName(data.fatherName, "Father's / Guardian's name");
      if (!fatherCheck.isValid) errors.fatherName = fatherCheck.error;
    }

    if (String(data.motherName || '').trim()) {
      const motherCheck = validateOptionalName(data.motherName, "Mother's name");
      if (!motherCheck.isValid) errors.motherName = motherCheck.error;
    }

    const passCheck = validatePassportNumberByNationality(data.passportNumber, data.nationality);
    if (!passCheck.isValid) {
      errors.passportNumber = passCheck.error;
    } else {
      const dupMatch = findDuplicatePassportTraveller(travellersRef.current, targetId, data.passportNumber);
      if (dupMatch) {
        errors.passportNumber = `Passport number matches Traveller ${dupMatch.index + 1}. Each traveller needs a unique passport.`;
      }
    }

    if (!data.issueDate) {
      errors.issueDate = 'Passport issue date is required';
    } else {
      const issueCheck = validatePassportIssueDate(data.issueDate, data.dateOfBirth || null);
      if (!issueCheck.isValid) {
        errors.issueDate = issueCheck.error;
      }
    }

    if (!data.expiryDate) {
      errors.expiryDate = 'Passport expiry date is required';
    } else {
      const reqMonths = Number(destination?.passportValidityRequiredMonths) > 0
        ? Number(destination.passportValidityRequiredMonths)
        : 0;
      const expCheck = validateMinimumPassportValidity(data.expiryDate, null, reqMonths);
      if (expCheck.isExpired) {
        errors.expiryDate = expCheck.warning;
      } else if (!expCheck.isValid && reqMonths > 0) {
        errors.expiryDate = expCheck.warning;
      }
    }

    if (data.issueDate && data.expiryDate) {
      const dateCheck = validatePassportDates(data.issueDate, data.expiryDate);
      if (!dateCheck.isValid) {
        errors.dateRule = dateCheck.error;
      }
    }

    if (!String(data.placeOfIssue || '').trim()) {
      errors.placeOfIssue = 'Place of issue is required';
    } else if (String(data.placeOfIssue).trim().length < 2) {
      errors.placeOfIssue = 'Enter at least 2 characters';
    }

    return errors;
  };

  const handleNameContinue = () => {
    const check = validateName(applicantFullName);
    if (!check.isValid) {
      setNameStepError(check.error);
      return;
    }
    setApplicantFullName(check.normalized);
    setNameStepError('');
    const firstId = travellersRef.current[0]?.id;
    if (firstId) {
      setOcrTargetTravellerId(firstId);
      setActiveTravellerId(firstId);
    }
    setCurrentStep('passport_upload');
  };

  // STAGE 1: FRONT / PHOTO PAGE UPLOAD (Isolated to targetId)
  const handlePassportFrontUpload = async (file) => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId || travellersRef.current[0]?.id;
    if (!file || !targetId || ocrInFlightRef.current) return;

    const isSupported =
      ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) ||
      /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
    if (!isSupported) {
      updateTravellerOcrState(targetId, {
        passportUploadError: {
          type: 'format',
          message: 'Please upload your passport in PDF, JPG, JPEG, PNG, or WEBP format.'
        }
      });
      return;
    }

    ocrInFlightRef.current = true;
    const runId = ++ocrRunIdRef.current;

    const urlBucket = ocrObjectUrlsRef.current[targetId] || {};
    if (urlBucket.front) {
      try { URL.revokeObjectURL(urlBucket.front); } catch { /* ignore */ }
    }
    if (urlBucket.back) {
      try { URL.revokeObjectURL(urlBucket.back); } catch { /* ignore */ }
    }
    const previewUrl = URL.createObjectURL(file);
    ocrObjectUrlsRef.current[targetId] = { ...urlBucket, front: previewUrl, back: '' };

    const targetIndex = travellersRef.current.findIndex((t) => t.id === targetId);
    const seedFullName = targetIndex === 0 && !travellerOcrMap[targetId]?.passportFile ? applicantFullName : '';
    const seedParts = String(seedFullName || '').trim().split(/\s+/).filter(Boolean);
    const previousStorageKey = travellerOcrMap[targetId]?.ocrUploadedDoc?.storageKey || '';

    // Reset stale extracted fields for this traveller before running new OCR
    updateTravellerOcrState(targetId, {
      passportUploadError: null,
      passportBackUploadError: null,
      passportFile: file,
      passportPreviewUrl: previewUrl,
      passportBackFile: null,
      passportBackPreviewUrl: '',
      ocrBackUploadedDoc: null,
      isProcessingPassport: true,
      frontDetectedSuccess: false,
      consistencyMismatches: [],
      isOcrNameAuthoritative: false,
      ocrEditedFields: {},
      ocrFieldStatus: {},
      ocrReviewErrors: {},
      ocrBlurredFields: {},
      ocrExtractedData: {
        ...createEmptyTravellerOcrState().ocrExtractedData,
        fullName: seedFullName,
        firstName: seedParts[0] || '',
        lastName: seedParts.slice(1).join(' ') || ''
      },
      ocrStages: [
        { id: 'image_checked', label: 'Image quality checked', status: 'completed' },
        { id: 'passport_detected', label: 'Passport detected', status: 'in_progress' },
        { id: 'mrz_detected', label: 'Document format verified', status: 'pending' },
        { id: 'extracting_details', label: 'Extracting details', status: 'pending' },
        { id: 'verifying_details', label: 'Verifying information', status: 'pending' }
      ]
    });
    setCurrentStep('passport_processing');

    const flow = determinePassportUploadFlow(file);

    try {
      const [result] = await Promise.all([
        applicationService.processPassportOcr(file, {
          fullName: targetIndex === 0 ? applicantFullName : '',
          pageType: 'front',
          previousStorageKey,
          checkoutSessionId
        }),
        new Promise((resolve) => setTimeout(resolve, 600))
      ]);

      // Ignore stale OCR result if user switched traveller, skipped, or started a newer scan
      if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) {
        if (result?.uploadedDocument) {
          updateTravellerOcrState(targetId, (cur) => ({
            ...cur,
            ocrUploadedDoc: cur.ocrUploadedDoc || result.uploadedDocument
          }));
        }
        return;
      }

      if (result?.uploadFailed) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, {
          isProcessingPassport: false,
          passportUploadError: {
            type: 'upload_failed',
            message: result.errorMessage || 'Failed to upload passport scan. Please retry or enter details manually.'
          }
        });
        setCurrentStep('passport_upload');
        return;
      }

      if (result?.ocrUnavailable || result?.manualEntryRequired) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, (cur) => ({
          ...cur,
          uploadedDocument: undefined,
          ocrUploadedDoc: result?.uploadedDocument || cur.ocrUploadedDoc,
          isProcessingPassport: false,
          frontDetectedSuccess: false,
          passportUploadError: {
            type: 'ocr_unavailable',
            message: result.message || 'Automatic passport scanning is temporarily unavailable. Your passport scan is saved—please enter details manually.'
          },
          ocrStages: result?.stages || cur.ocrStages.map((s) => ({ ...s, status: 'completed' }))
        }));
        handleSkipToManualDetails({ keepUploadNotice: true, targetId });
        return;
      }

      if (result?.wrongPage || result?.qualityFailed) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, (cur) => ({
          ...cur,
          ocrUploadedDoc: result?.uploadedDocument || cur.ocrUploadedDoc,
          isProcessingPassport: false,
          passportUploadError: {
            type: result.wrongPage ? 'wrong_page' : 'quality',
            message: result.message || (
              flow === 'pdf'
                ? "We couldn't read this PDF. Please upload a clearer passport scan."
                : result.wrongPage
                  ? "We couldn't identify a passport page in this image."
                  : 'Image quality is too low to reliably read this passport.'
            )
          }
        }));
        setCurrentStep('passport_upload');
        return;
      }

      const extracted = result?.extractedData || {};
      const statusMap = result?.fieldStatus || {};
      const ocrFullName = (extracted.fullName || '').trim();
      const hasValidOcrName = ocrFullName.length >= 2;

      if (hasValidOcrName && targetIndex === 0) {
        setApplicantFullName(ocrFullName);
      }

      updateTravellerOcrState(targetId, (cur) => {
        const nextFull = hasValidOcrName ? ocrFullName : (cur.ocrExtractedData.fullName || seedFullName || '');
        const fallbackParts = String(nextFull || '').trim().split(/\s+/).filter(Boolean);
        return {
          ...cur,
          ocrStages: result?.stages || cur.ocrStages.map((s) => ({ ...s, status: 'completed' })),
          ocrUploadedDoc: result?.uploadedDocument || cur.ocrUploadedDoc,
          isOcrNameAuthoritative: hasValidOcrName,
          ocrEditedFields: {},
          frontDetectedSuccess: true,
          ocrExtractedData: {
            fullName: nextFull,
            firstName: (hasValidOcrName && extracted.firstName) ? extracted.firstName : (extracted.firstName || fallbackParts[0] || ''),
            lastName: (hasValidOcrName && extracted.lastName !== undefined) ? extracted.lastName : (extracted.lastName ?? (fallbackParts.slice(1).join(' ') || '')),
            passportNumber: extracted.passportNumber || '',
            dateOfBirth: formatDateToISO(extracted.dateOfBirth) || extracted.dateOfBirth || '',
            nationality: extracted.nationality || '',
            gender: extracted.gender || '',
            issueDate: formatDateToISO(extracted.issueDate || extracted.passportIssuedOn) || extracted.issueDate || extracted.passportIssuedOn || '',
            expiryDate: formatDateToISO(extracted.expiryDate) || extracted.expiryDate || '',
            placeOfIssue: extracted.placeOfIssue || '',
            fatherName: extracted.fatherName || '',
            motherName: extracted.motherName || '',
            spouseName: extracted.spouseName || '',
            address: extracted.address || '',
            fileNumber: extracted.fileNumber || ''
          },
          ocrFieldStatus: {
            ...statusMap,
            issueDate: statusMap.issueDate || statusMap.passportIssuedOn
          }
        };
      });

      const nextStep = getNextPassportStep({ flow, ocrSuccess: true });
      setTimeout(() => {
        if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) return;
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, { isProcessingPassport: false, savedStep: nextStep });
        setCurrentStep(nextStep);
      }, 600);
    } catch (err) {
      if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) return;
      console.warn('OCR front processing notice:', err);
      ocrInFlightRef.current = false;
      updateTravellerOcrState(targetId, {
        isProcessingPassport: false,
        passportUploadError: {
          type: 'error',
          message: err?.message || 'Unable to process passport scan right now. Please retry or enter details manually.'
        }
      });
      setCurrentStep('passport_upload');
    }
  };

  // STAGE 2: BACK / SECOND PAGE UPLOAD (Isolated to targetId)
  const handlePassportBackUpload = async (file) => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId || travellersRef.current[0]?.id;
    if (!file || !targetId || ocrInFlightRef.current) return;

    const isSupported =
      ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) ||
      /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
    if (!isSupported) {
      updateTravellerOcrState(targetId, {
        passportBackUploadError: {
          type: 'format',
          message: 'Please upload your passport second page in PDF, JPG, JPEG, PNG, or WEBP format.'
        }
      });
      return;
    }

    ocrInFlightRef.current = true;
    const runId = ++ocrRunIdRef.current;

    const urlBucket = ocrObjectUrlsRef.current[targetId] || {};
    if (urlBucket.back) {
      try { URL.revokeObjectURL(urlBucket.back); } catch { /* ignore */ }
    }
    const previewUrl = URL.createObjectURL(file);
    ocrObjectUrlsRef.current[targetId] = { ...urlBucket, back: previewUrl };

    const curSnapshot = travellerOcrMap[targetId] || createEmptyTravellerOcrState();
    const previousStorageKey = curSnapshot.ocrBackUploadedDoc?.storageKey || '';

    // Clear stale back-extracted metadata before applying new back scan
    updateTravellerOcrState(targetId, (cur) => ({
      ...cur,
      passportBackUploadError: null,
      passportBackFile: file,
      passportBackPreviewUrl: previewUrl,
      isProcessingPassport: true,
      consistencyMismatches: [],
      ocrExtractedData: {
        ...cur.ocrExtractedData,
        fatherName: '',
        motherName: '',
        spouseName: '',
        address: '',
        fileNumber: ''
      }
    }));
    setCurrentStep('passport_back_processing');

    try {
      const [result] = await Promise.all([
        applicationService.processPassportOcr(file, {
          pageType: 'back',
          frontExtractedData: curSnapshot.ocrExtractedData,
          previousStorageKey,
          checkoutSessionId
        }),
        new Promise((resolve) => setTimeout(resolve, 600))
      ]);

      if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) {
        if (result?.uploadedDocument) {
          updateTravellerOcrState(targetId, (cur) => ({
            ...cur,
            ocrBackUploadedDoc: cur.ocrBackUploadedDoc || result.uploadedDocument
          }));
        }
        return;
      }

      if (result?.uploadFailed) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, {
          isProcessingPassport: false,
          passportBackUploadError: {
            type: 'upload_failed',
            message: result.errorMessage || 'Failed to upload back page scan. Please retry or enter details manually.'
          }
        });
        setCurrentStep('passport_back_upload');
        return;
      }

      if (result?.ocrUnavailable || result?.manualEntryRequired) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, (cur) => ({
          ...cur,
          ocrBackUploadedDoc: result?.uploadedDocument || cur.ocrBackUploadedDoc,
          isProcessingPassport: false,
          passportBackUploadError: {
            type: 'ocr_unavailable',
            message: result.message || 'Automatic passport scanning is temporarily unavailable. Your scan is saved—please review and enter details manually.'
          }
        }));
        setCurrentStep('passport_review');
        return;
      }

      if (result?.wrongPage || result?.qualityFailed) {
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, (cur) => ({
          ...cur,
          ocrBackUploadedDoc: result?.uploadedDocument || cur.ocrBackUploadedDoc,
          isProcessingPassport: false,
          passportBackUploadError: {
            type: result.wrongPage ? 'wrong_page' : 'quality',
            message: result.message || 'We could not clearly read this back page image. You can upload another scan or enter details manually.'
          }
        }));
        setCurrentStep('passport_back_upload');
        return;
      }

      const backExtracted = result?.extractedData || {};
      const merged = result?.mergedData || {};
      const statusMap = result?.fieldStatus || {};

      updateTravellerOcrState(targetId, (cur) => {
        const prevData = cur.ocrExtractedData || createEmptyTravellerOcrState().ocrExtractedData;
        const rawIssue = merged.issueDate || merged.passportIssuedOn || prevData.issueDate || prevData.passportIssuedOn || '';
        return {
          ...cur,
          savedStep: 'passport_review',
          ocrBackUploadedDoc: result?.uploadedDocument || cur.ocrBackUploadedDoc,
          ocrExtractedData: {
            ...prevData,
            ...merged,
            nationality: merged.nationality || prevData.nationality || '',
            gender: merged.gender || prevData.gender || '',
            issueDate: formatDateToISO(rawIssue) || rawIssue,
            expiryDate: formatDateToISO(merged.expiryDate) || merged.expiryDate || prevData.expiryDate || '',
            dateOfBirth: formatDateToISO(merged.dateOfBirth) || merged.dateOfBirth || prevData.dateOfBirth || '',
            passportNumber: merged.passportNumber || prevData.passportNumber || '',
            placeOfIssue: merged.placeOfIssue || prevData.placeOfIssue || '',
            fatherName: backExtracted.fatherName || merged.fatherName || '',
            motherName: backExtracted.motherName || merged.motherName || '',
            spouseName: backExtracted.spouseName || merged.spouseName || '',
            address: backExtracted.address || merged.address || '',
            fileNumber: backExtracted.fileNumber || merged.fileNumber || ''
          },
          ocrFieldStatus: {
            ...cur.ocrFieldStatus,
            ...statusMap,
            issueDate: cur.ocrFieldStatus?.issueDate || statusMap.issueDate || statusMap.passportIssuedOn || 'MEDIUM'
          },
          consistencyMismatches: result?.consistency?.mismatches?.length > 0 ? result.consistency.mismatches : []
        };
      });

      setTimeout(() => {
        if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) return;
        ocrInFlightRef.current = false;
        updateTravellerOcrState(targetId, { isProcessingPassport: false });
        setCurrentStep('passport_review');
      }, 400);
    } catch (err) {
      if (ocrRunIdRef.current !== runId || activeOcrTargetRef.current !== targetId) return;
      console.warn('OCR back processing notice:', err);
      ocrInFlightRef.current = false;
      updateTravellerOcrState(targetId, {
        isProcessingPassport: false,
        passportBackUploadError: {
          type: 'error',
          message: err?.message || 'Unable to process back page scan. Please retry or skip to manual entry.'
        }
      });
      setCurrentStep('passport_back_upload');
    }
  };

  const handleSkipBackPage = () => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId;
    ocrRunIdRef.current += 1;
    ocrInFlightRef.current = false;
    updateTravellerOcrState(targetId, { isProcessingPassport: false, savedStep: 'passport_review' });
    setCurrentStep('passport_review');
  };

  const handleSkipToManualDetails = ({ keepUploadNotice = false, targetId: explicitTargetId } = {}) => {
    const targetId = explicitTargetId || activeOcrTargetRef.current || effectiveOcrTargetId;
    const targetIdx = travellersRef.current.findIndex((t) => t.id === targetId);
    ocrRunIdRef.current += 1;
    ocrInFlightRef.current = false;

    updateTravellerOcrState(targetId, (cur) => {
      const seedName = cur.ocrExtractedData?.fullName || (targetIdx === 0 ? applicantFullName : '') || '';
      const seedParts = seedName.trim().split(/\s+/).filter(Boolean);
      return {
        ...cur,
        isProcessingPassport: false,
        isOcrNameAuthoritative: false,
        savedStep: 'passport_review',
        ...(keepUploadNotice ? {} : { passportUploadError: null, passportBackUploadError: null }),
        ocrExtractedData: {
          ...cur.ocrExtractedData,
          fullName: seedName,
          firstName: cur.ocrExtractedData?.firstName || seedParts[0] || '',
          lastName: cur.ocrExtractedData?.lastName || seedParts.slice(1).join(' ') || ''
        }
      };
    });
    setCurrentStep('passport_review');
  };

  const handleReviewFieldChange = (field, value) => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId;
    updateTravellerOcrState(targetId, (cur) => {
      const nextData = { ...cur.ocrExtractedData, [field]: value };
      if (field === 'fullName') {
        const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
        nextData.firstName = parts[0] || '';
        nextData.lastName = parts.slice(1).join(' ') || '';
      }

      const nextErrors = { ...(cur.ocrReviewErrors || {}) };
      if (cur.ocrBlurredFields?.[field] || nextErrors[field] || nextErrors.dateRule || nextErrors.ageRule) {
        const recomputed = validatePassportReviewFields(nextData, targetId);
        if (cur.ocrBlurredFields?.[field] || nextErrors[field]) {
          if (recomputed[field]) nextErrors[field] = recomputed[field];
          else delete nextErrors[field];
        }
        if (recomputed.dateRule && (nextErrors.dateRule || cur.ocrBlurredFields?.issueDate || cur.ocrBlurredFields?.expiryDate)) {
          nextErrors.dateRule = recomputed.dateRule;
        } else {
          delete nextErrors.dateRule;
        }
        if (field === 'dateOfBirth') {
          if (recomputed.ageRule) nextErrors.ageRule = recomputed.ageRule;
          else delete nextErrors.ageRule;
        }
      }

      return {
        ...cur,
        ocrExtractedData: nextData,
        ocrEditedFields: { ...(cur.ocrEditedFields || {}), [field]: true },
        ocrReviewErrors: nextErrors
      };
    });
  };

  const handleReviewFieldBlur = (field) => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId;
    updateTravellerOcrState(targetId, (cur) => {
      const nextBlurred = { ...(cur.ocrBlurredFields || {}), [field]: true };
      const allErrors = validatePassportReviewFields(cur.ocrExtractedData, targetId);
      const nextErrors = { ...(cur.ocrReviewErrors || {}) };
      if (allErrors[field]) nextErrors[field] = allErrors[field];
      else delete nextErrors[field];
      if (field === 'issueDate' || field === 'expiryDate') {
        if (allErrors.dateRule) nextErrors.dateRule = allErrors.dateRule;
        else delete nextErrors.dateRule;
      }
      if (field === 'dateOfBirth') {
        if (allErrors.ageRule) nextErrors.ageRule = allErrors.ageRule;
        else delete nextErrors.ageRule;
      }
      return {
        ...cur,
        ocrBlurredFields: nextBlurred,
        ocrReviewErrors: nextErrors
      };
    });
  };

  const handleConfirmPassportReview = () => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId;
    const cur = travellerOcrMap[targetId] || createEmptyTravellerOcrState();
    const errors = validatePassportReviewFields(cur.ocrExtractedData, targetId);

    if (Object.keys(errors).length > 0) {
      updateTravellerOcrState(targetId, {
        ocrReviewErrors: errors,
        ocrBlurredFields: {
          fullName: true,
          dateOfBirth: true,
          gender: true,
          nationality: true,
          fatherName: true,
          motherName: true,
          passportNumber: true,
          issueDate: true,
          expiryDate: true,
          placeOfIssue: true
        }
      });
      return;
    }

    const extracted = cur.ocrExtractedData;
    const authoritativeFullName = (extracted.fullName || '').trim();
    const parts = authoritativeFullName.split(/\s+/);
    const firstName = extracted.firstName || parts[0] || '';
    const lastName = extracted.lastName !== undefined ? extracted.lastName : parts.slice(1).join(' ');

    const targetIndex = travellersRef.current.findIndex((t) => t.id === targetId);
    if (targetIndex === 0 && authoritativeFullName) {
      setApplicantFullName(authoritativeFullName);
    }

    setTravellers((prev) =>
      prev.map((t) => {
        if (t.id !== targetId) return t;
        const docName = cur.passportBackFile
          ? `${cur.passportFile?.name || 'Passport Front'}, ${cur.passportBackFile.name}`
          : (cur.passportFile?.name || 'Passport Front Page');
        const totalSize = (cur.passportFile?.size || 0) + (cur.passportBackFile?.size || 0);

        return {
          ...t,
          firstName,
          lastName,
          passportNumber: (extracted.passportNumber || '').trim().toUpperCase(),
          dob: extracted.dateOfBirth || '',
          gender: extracted.gender || '',
          nationality: (extracted.nationality || '').trim(),
          issueDate: extracted.issueDate || '',
          passportIssuedOn: extracted.issueDate || '',
          expiryDate: extracted.expiryDate || '',
          placeOfIssue: (extracted.placeOfIssue || t.placeOfIssue || '').trim(),
          fatherName: (extracted.fatherName || '').trim(),
          motherName: (extracted.motherName || '').trim(),
          spouseName: (extracted.spouseName || '').trim(),
          address: (extracted.address || '').trim(),
          fileNumber: (extracted.fileNumber || '').trim(),
          docs: {
            ...t.docs,
            ...((cur.ocrUploadedDoc?.storageKey || cur.ocrBackUploadedDoc?.storageKey)
              ? {
                  passport: {
                    name: docName,
                    size: formatFileSize(totalSize),
                    uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    storageKey: cur.ocrUploadedDoc?.storageKey || cur.ocrBackUploadedDoc?.storageKey || '',
                    documentId: cur.ocrUploadedDoc?.documentId || cur.ocrBackUploadedDoc?.documentId || '',
                    frontStorageKey: cur.ocrUploadedDoc?.storageKey || '',
                    frontDocumentId: cur.ocrUploadedDoc?.documentId || '',
                    backStorageKey: cur.ocrBackUploadedDoc?.storageKey || '',
                    backDocumentId: cur.ocrBackUploadedDoc?.documentId || '',
                    error: null
                  }
                }
              : {})
          }
        };
      })
    );
    setActiveTravellerId(targetId);

    const nextStepAfterReview = isPhotoMandatory ? 'passport_photo' : 'travellers';
    updateTravellerOcrState(targetId, { savedStep: nextStepAfterReview });
    setCurrentStep(nextStepAfterReview);
  };

  // Photograph Upload Handlers (Isolated to targetId with duplicate-request prevention)
  const handlePassportPhotoUpload = async (file) => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId || travellersRef.current[0]?.id;
    if (!file || !targetId) return;
    if (photoUploadInFlightRef.current[targetId]) return;

    const isPhotoAllowed =
      ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      /\.(jpe?g|png|webp)$/i.test(file.name || '');
    if (!isPhotoAllowed) {
      updateTravellerOcrState(targetId, {
        passportPhotoError: 'Please upload a valid JPG, JPEG, PNG, or WEBP photograph.'
      });
      return;
    }

    if (file.size === 0) {
      updateTravellerOcrState(targetId, {
        passportPhotoError: 'Unable to read this photograph. Please upload a valid image.'
      });
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      updateTravellerOcrState(targetId, {
        passportPhotoError: 'Photograph size exceeds the 10 MB limit. Please upload a smaller image.'
      });
      return;
    }

    const curSnapshot = travellerOcrMap[targetId] || createEmptyTravellerOcrState();
    const urlBucket = ocrObjectUrlsRef.current[targetId] || {};
    let previewUrl = curSnapshot.passportPhotoPreviewUrl;
    if (!previewUrl || curSnapshot.passportPhotoFile !== file) {
      if (urlBucket.photo) {
        try { URL.revokeObjectURL(urlBucket.photo); } catch { /* ignore */ }
      }
      previewUrl = URL.createObjectURL(file);
      ocrObjectUrlsRef.current[targetId] = { ...urlBucket, photo: previewUrl };
    }

    photoUploadInFlightRef.current[targetId] = true;
    const runId = (photoUploadRunIdRef.current[targetId] || 0) + 1;
    photoUploadRunIdRef.current[targetId] = runId;

    updateTravellerOcrState(targetId, {
      passportPhotoFile: file,
      passportPhotoError: null,
      passportPhotoValidation: null,
      passportPhotoDoc: null,
      isUploadingPassportPhoto: true,
      passportPhotoPreviewUrl: previewUrl
    });

    try {
      const result = await applicationService.processPassportPhoto(file, {
        visaId: destination?._id || destination?.id || '',
        previousStorageKey: curSnapshot.passportPhotoDoc?.storageKey || '',
        frontStorageKey: curSnapshot.ocrUploadedDoc?.storageKey || '',
        checkoutSessionId
      });

      if (photoUploadRunIdRef.current[targetId] !== runId) {
        return;
      }

      const validationObj = result?.validation || result || null;
      const isRejected =
        !result ||
        result.status === 'INVALID' ||
        validationObj?.status === 'INVALID' ||
        result.canContinue === false ||
        validationObj?.canContinue === false ||
        !result.uploadedDocument;

      if (isRejected) {
        const rejectionMessage =
          validationObj?.errors?.[0] ||
          result?.messages?.[0] ||
          result?.message ||
          'Unable to read this photograph. Please upload a valid image.';
        updateTravellerOcrState(targetId, {
          passportPhotoDoc: null,
          passportPhotoValidation: {
            ...(validationObj || {}),
            status: 'INVALID',
            canContinue: false,
            errors: [rejectionMessage]
          },
          passportPhotoError: rejectionMessage,
          isUploadingPassportPhoto: false
        });
        setTravellers((prev) =>
          prev.map((t) => {
            if (t.id !== targetId || !t.docs?.passport_photo) return t;
            const cleaned = { ...t.docs };
            delete cleaned.passport_photo;
            delete cleaned.photo;
            return { ...t, docs: cleaned };
          })
        );
        return;
      }

      const mergedVal = {
        ...validationObj,
        faceConsistency: result.faceConsistency || null,
        status: 'VALID',
        canContinue: true
      };
      updateTravellerOcrState(targetId, {
        passportPhotoDoc: result.uploadedDocument,
        passportPhotoValidation: mergedVal,
        passportPhotoError: null,
        isUploadingPassportPhoto: false
      });

      const photoEntry = {
        name: result.uploadedDocument?.originalFilename || file.name || 'Passport Photograph',
        size: formatFileSize(file.size || 0),
        uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        storageKey: result.uploadedDocument?.storageKey || '',
        documentId: result.uploadedDocument?.documentId || '',
        mimeType: result.uploadedDocument?.mimeType || file.type || 'image/jpeg',
        validationResult: mergedVal
      };
      setTravellers((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? { ...t, docs: { ...t.docs, passport_photo: photoEntry, photo: photoEntry } }
            : t
        )
      );
    } catch (err) {
      if (photoUploadRunIdRef.current[targetId] !== runId) {
        return;
      }
      console.warn('Passport photo upload notice:', { status: err?.status, code: err?.code });
      const safeMessage = getSafePhotoUploadErrorMessage(err, {
        hostedTestingEnabled: hostedTestingStatus?.hostedTestingEnabled,
        hostedTestingUnlocked: hostedTestingStatus?.unlocked
      });
      updateTravellerOcrState(targetId, {
        passportPhotoDoc: null,
        passportPhotoValidation: null,
        passportPhotoError: safeMessage,
        isUploadingPassportPhoto: false
      });
      setTravellers((prev) =>
        prev.map((t) => {
          if (t.id !== targetId || (!t.docs?.passport_photo && !t.docs?.photo)) return t;
          const cleaned = { ...t.docs };
          delete cleaned.passport_photo;
          delete cleaned.photo;
          return { ...t, docs: cleaned };
        })
      );
    } finally {
      if (photoUploadRunIdRef.current[targetId] === runId) {
        photoUploadInFlightRef.current[targetId] = false;
      }
    }
  };

  const handleConfirmPassportPhoto = () => {
    const targetId = activeOcrTargetRef.current || effectiveOcrTargetId;
    const cur = travellerOcrMap[targetId] || createEmptyTravellerOcrState();
    const isRejected =
      cur.isUploadingPassportPhoto ||
      Boolean(cur.passportPhotoError) ||
      cur.passportPhotoValidation?.status === 'INVALID' ||
      cur.passportPhotoValidation?.canContinue === false;

    if (isPhotoMandatory && (!cur.passportPhotoDoc || isRejected)) {
      if (!cur.passportPhotoError) {
        updateTravellerOcrState(targetId, {
          passportPhotoError: 'Please upload a clear passport photograph before continuing.'
        });
      }
      return;
    }

    if (cur.passportPhotoDoc && !isRejected) {
      setTravellers((prev) =>
        prev.map((t) => {
          if (t.id !== targetId) return t;
          const photoEntry = {
            name: cur.passportPhotoDoc?.originalFilename || cur.passportPhotoFile?.name || 'Passport Photograph',
            size: formatFileSize(cur.passportPhotoFile?.size || 0),
            uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            storageKey: cur.passportPhotoDoc?.storageKey || '',
            documentId: cur.passportPhotoDoc?.documentId || '',
            mimeType: cur.passportPhotoDoc?.mimeType || 'image/jpeg',
            validationResult: cur.passportPhotoValidation || null
          };
          return {
            ...t,
            docs: {
              ...t.docs,
              passport_photo: photoEntry,
              photo: photoEntry
            }
          };
        })
      );
    }
    updateTravellerOcrState(targetId, { savedStep: 'travellers' });
    setActiveTravellerId(targetId);
    setCurrentStep('travellers');
  };

  const startTravellerPassportFlow = (targetId) => {
    if (!targetId) return;
    ocrRunIdRef.current += 1;
    ocrInFlightRef.current = false;
    setActiveTravellerId(targetId);
    setOcrTargetTravellerId(targetId);
    setTravellerOcrMap((prev) => ({
      ...prev,
      [targetId]: {
        ...(prev[targetId] || createEmptyTravellerOcrState()),
        isProcessingPassport: false,
        savedStep: 'passport_upload'
      }
    }));
    setCurrentStep('passport_upload');
  };

  const handleSelectTravellerCard = (targetTraveller) => {
    if (!targetTraveller?.id) return;
    const targetId = targetTraveller.id;
    const idx = travellers.findIndex((x) => x.id === targetId);
    const isPrimary = idx === 0;

    // Safely invalidate any in-flight OCR request before switching traveller context
    if (ocrInFlightRef.current || activeOcrTargetRef.current !== targetId) {
      ocrRunIdRef.current += 1;
      ocrInFlightRef.current = false;
      if (activeOcrTargetRef.current) {
        updateTravellerOcrState(activeOcrTargetRef.current, { isProcessingPassport: false });
      }
    }

    setActiveTravellerId(targetId);
    setOcrTargetTravellerId(targetId);

    // If user is already editing details in 'travellers' or target is complete, stay cleanly in 'travellers'
    const ocrState = travellerOcrMap[targetId] || createEmptyTravellerOcrState();
    const passportReady = getPassportInfoStatus(targetTraveller).completed;
    const photoReady = !isPhotoMandatory || hasValidPassportPhoto(targetTraveller);

    if (isTravellerComplete(targetTraveller, isPrimary) || (passportReady && photoReady)) {
      setCurrentStep('travellers');
      return;
    }

    if ((passportReady || ocrState.savedStep === 'passport_photo') && isPhotoMandatory && !photoReady) {
      setCurrentStep('passport_photo');
      return;
    }

    if (
      ocrState.savedStep === 'passport_review' ||
      Boolean(ocrState.ocrExtractedData?.passportNumber) ||
      Boolean(ocrState.passportFile)
    ) {
      setCurrentStep('passport_review');
      return;
    }

    if (ocrState.savedStep === 'passport_back_upload') {
      setCurrentStep('passport_back_upload');
      return;
    }

    if (ocrState.savedStep === 'travellers' || currentStep === 'travellers') {
      setCurrentStep(passportReady ? 'travellers' : 'passport_upload');
      return;
    }

    setCurrentStep('passport_upload');
  };

  // ------------------------------------------------------------------
  // INTERACTION HANDLERS
  // ------------------------------------------------------------------
  const handleAddTraveller = () => {
    if (travellers.length >= 8) return;
    const newId = `t_${Date.now()}_${travellers.length}_${Math.random().toString(36).slice(2, 6)}`;
    const newTraveller = {
      id: newId,
      travellerId: newId,
      firstName: '',
      lastName: '',
      dob: '',
      gender: '',
      nationality: '',
      email: '',
      phone: '',
      passportNumber: '',
      issueDate: '',
      expiryDate: '',
      placeOfIssue: '',
      docs: {}
    };
    ocrRunIdRef.current += 1;
    ocrInFlightRef.current = false;
    setTravellers((prev) => [...prev, newTraveller]);
    setTravellerOcrMap((prev) => ({
      ...prev,
      [newId]: createEmptyTravellerOcrState()
    }));
    setActiveTravellerId(newId);
    setOcrTargetTravellerId(newId);
    setSubmittedAttempted(false);
    setCurrentStep('passport_upload');
  };

  const performRemoveTraveller = (idToRemove) => {
    const idxToRemove = travellers.findIndex((t) => t.id === idToRemove);
    if (travellers.length <= 1 || idxToRemove <= 0) return;
    const remaining = travellers.filter((t) => t.id !== idToRemove);
    setTravellers(remaining);

    // Clean up isolated OCR state, blob URLs, blur markers, and upload progress for the removed traveller
    const urlBucket = ocrObjectUrlsRef.current[idToRemove];
    if (urlBucket) {
      Object.values(urlBucket).forEach((u) => {
        if (u) {
          try { URL.revokeObjectURL(u); } catch { /* ignore */ }
        }
      });
      delete ocrObjectUrlsRef.current[idToRemove];
    }
    setTravellerOcrMap((prev) => {
      if (!prev[idToRemove]) return prev;
      const next = { ...prev };
      delete next[idToRemove];
      return next;
    });
    setBlurredTravellerFields((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(`${idToRemove}_`)) delete next[k];
      });
      return next;
    });
    setUploadingProgress((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(`${idToRemove}_`)) delete next[k];
      });
      return next;
    });

    const fallbackId = remaining[0]?.id || '';
    if (activeTravellerId === idToRemove) {
      setActiveTravellerId(fallbackId);
    }
    if (ocrTargetTravellerId === idToRemove) {
      ocrRunIdRef.current += 1;
      ocrInFlightRef.current = false;
      setOcrTargetTravellerId(fallbackId);
      if (['passport_upload', 'passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review', 'passport_photo'].includes(currentStep)) {
        setCurrentStep('travellers');
      }
    }
  };

  const hasTravellerEnteredData = (t, ocrState) => {
    if (!t) return false;
    const hasFields = Boolean(
      (t.firstName || '').trim() ||
      (t.lastName || '').trim() ||
      (t.dob || '').trim() ||
      (t.gender || '').trim() ||
      (t.nationality || '').trim() ||
      (t.passportNumber || '').trim() ||
      (t.issueDate || '').trim() ||
      (t.expiryDate || '').trim() ||
      (t.placeOfIssue || '').trim()
    );
    const hasDocs = Object.values(t.docs || {}).some((d) => d && !d.error);
    const hasOcr = Boolean(
      ocrState?.passportFile ||
      ocrState?.passportBackFile ||
      ocrState?.passportPhotoFile ||
      ocrState?.ocrUploadedDoc ||
      ocrState?.ocrExtractedData?.passportNumber ||
      ocrState?.ocrExtractedData?.fullName
    );
    return hasFields || hasDocs || hasOcr;
  };

  const handleRemoveTraveller = (e, idToRemove) => {
    e.stopPropagation();
    const idxToRemove = travellers.findIndex((t) => t.id === idToRemove);
    if (travellers.length <= 1 || idxToRemove <= 0) return;

    const target = travellers[idxToRemove];
    const ocrState = travellerOcrMap[idToRemove];
    if (hasTravellerEnteredData(target, ocrState)) {
      const label = (target.firstName || '').trim()
        ? `${target.firstName} ${target.lastName || ''}`.trim()
        : `Traveller ${idxToRemove + 1}`;
      setTravellerToRemove({ id: idToRemove, label });
      return;
    }
    performRemoveTraveller(idToRemove);
  };

  const handleFieldChange = (field, value) => {
    setTravellers((prev) =>
      prev.map((t) => {
        if (t.id === effectiveActiveId) {
          const updated = { ...t, [field]: value };
          if (field === 'email') {
            updated.isEmailVerified = false;
            updated.emailVerificationToken = '';
          }
          if (field === 'phone') {
            updated.isPhoneVerified = false;
            updated.phoneVerificationToken = '';
            setPhoneVerificationToken('');
            setIsPhoneVerified(false);
            setOtpSessionPhone('');
            setOtpValue('');
            setOtpError('');
            setOtpSuccessMsg('');
          }
          return updated;
        }
        return t;
      })
    );
  };

  const scrollToField = (travellerId, fieldKey) => {
    setActiveTravellerId(travellerId);
    setTimeout(() => {
      const el = fieldRefs.current[`${travellerId}_${fieldKey}`];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus?.();
      }
    }, 100);
  };

  // Helper to format file sizes
  const formatFileSize = (bytes) => {
    if (!bytes || bytes <= 0) return '0 B';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    const kb = bytes / 1024;
    if (kb >= 1) return `${Math.round(kb)} KB`;
    return `${bytes} B`;
  };

  // Handle real document upload with strict format, size validation, and backend R2 persistence
  const handleProcessSelectedFile = async (travellerId, docId, file) => {
    if (!file) return;

    const docDef = requiredDocs.find((d) => d.id === docId);
    const isSharedDoc = Boolean(docDef?.isShared);

    const setDocErrorState = (errorMessage) => {
      if (isSharedDoc) {
        setSharedDocs((prev) => ({
          ...prev,
          [docId]: { name: file.name, error: errorMessage }
        }));
      } else {
        setTravellers((all) =>
          all.map((t) => (t.id === travellerId ? {
            ...t,
            docs: {
              ...t.docs,
              [docId]: { name: file.name, error: errorMessage }
            }
          } : t))
        );
      }
    };

    if (file.size === 0) {
      setDocErrorState('The selected file is empty (0 bytes). Please upload a valid document.');
      return;
    }

    const maxMb = docDef?.maxSizeMb || docDef?.maxSize || docDef?.maxFileSize || 15;
    const maxSizeBytes = maxMb * 1024 * 1024;
    const isTooLarge = file.size > maxSizeBytes;

    const acceptedFormats = (docDef?.acceptedFormats && docDef.acceptedFormats.length > 0)
      ? docDef.acceptedFormats.map((f) => f.toUpperCase())
      : ['PDF', 'JPG', 'PNG', 'WEBP'];
    const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);
    const fileExt = extMatch ? extMatch[1].toUpperCase() : '';
    const isPdfMimeFallback = !fileExt && file.type === 'application/pdf' && acceptedFormats.includes('PDF');
    const isAllowedExt = isPdfMimeFallback || acceptedFormats.some((fmt) => {
      const f = fmt.toUpperCase();
      if (f === fileExt) return true;
      if ((f === 'JPG' || f === 'JPEG') && (fileExt === 'JPG' || fileExt === 'JPEG')) return true;
      return false;
    });

    if (isTooLarge || !isAllowedExt) {
      setDocErrorState(
        isTooLarge
          ? `File too large. Maximum allowed size is ${maxMb} MB.`
          : 'Please upload a supported file format.'
      );
      return;
    }

    const effectiveScopeId = isSharedDoc ? 'SHARED' : travellerId;
    const key = `${effectiveScopeId}_${docId}`;
    setUploadingProgress((prev) => ({ ...prev, [key]: 20 }));

    try {
      // Find any previously uploaded document for this scope/doc to clean up old files in R2
      const currentTraveller = travellers.find((t) => t.id === travellerId);
      const existingDoc = isSharedDoc ? sharedDocs?.[docId] : currentTraveller?.docs?.[docId];

      const formData = new FormData();
      formData.append('file', file);
      formData.append('documentType', docDef?.title || docDef?.name || docId);
      formData.append('travellerId', effectiveScopeId);
      formData.append('documentCategory', isSharedDoc ? 'SHARED_APPLICATION' : 'TRAVELLER');
      formData.append('requirementKey', docDef?.id || docId);
      if (existingDoc?.storageKey) {
        formData.append('previousStorageKey', existingDoc.storageKey);
      }
      if (destination?._id || destination?.id) {
        formData.append('visaId', destination._id || destination.id);
      }
      if (checkoutSessionId) {
        formData.append('checkoutSessionId', checkoutSessionId);
      }

      setUploadingProgress((prev) => ({ ...prev, [key]: 55 }));

      const uploadResult = await documentService.uploadDocumentDirect(formData, '', { checkoutSessionId });

      setUploadingProgress((prev) => ({ ...prev, [key]: 100 }));

      setTimeout(() => {
        setUploadingProgress((prev) => {
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
      }, 300);

      const newDocEntry = {
        name: file.name,
        originalFilename: file.name,
        size: formatFileSize(file.size),
        fileSize: file.size,
        mimeType: uploadResult?.mimeType || file.type || 'application/pdf',
        storageKey: uploadResult?.storageKey || '',
        documentId: uploadResult?.documentId || uploadResult?.id || `doc_${Date.now()}`,
        signedUrl: uploadResult?.signedUrl || uploadResult?.fileUrl || '',
        requirementKey: docDef?.id || docId,
        documentCategory: isSharedDoc ? 'SHARED_APPLICATION' : 'TRAVELLER',
        travellerId: effectiveScopeId,
        uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        error: null
      };

      if (isSharedDoc) {
        setSharedDocs((prev) => ({ ...prev, [docId]: newDocEntry }));
      } else {
        setTravellers((all) =>
          all.map((t) => {
            if (t.id === travellerId) {
              const updatedDocs = {
                ...t.docs,
                [docId]: newDocEntry
              };
              if (docDef?.isPhoto || docId === 'photo' || docId === 'passport_photo') {
                updatedDocs.passport_photo = newDocEntry;
                updatedDocs.photo = newDocEntry;
              }
              if (docDef?.isPassport || docId === 'passport') {
                updatedDocs.passport = newDocEntry;
              }
              return {
                ...t,
                docs: updatedDocs
              };
            }
            return t;
          })
        );
        if (docDef?.isPhoto || docId === 'photo' || docId === 'passport_photo') {
          updateTravellerOcrState(travellerId, {
            passportPhotoDoc: uploadResult,
            passportPhotoValidation: null,
            passportPhotoError: null
          });
        }
      }
    } catch (err) {
      console.error(`Document upload failed for ${docId}:`, err);
      setUploadingProgress((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      const rawErrMsg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        '';
      const isPdfCandidate = /\.pdf$/i.test(file.name || '') || file.type === 'application/pdf';
      let customerMessage = 'Upload failed. Please try again.';
      if (/unable to read this pdf|expected valid pdf|%pdf|malicious/i.test(rawErrMsg)) {
        customerMessage = 'Unable to read this PDF. Please upload a valid PDF document.';
      } else if (/signature mismatch|magic byte/i.test(rawErrMsg)) {
        customerMessage = isPdfCandidate
          ? 'Unable to read this PDF. Please upload a valid PDF document.'
          : 'Please upload a supported file format.';
      } else if (/format|extension|mime|not allowed|not permitted|unsupported/i.test(rawErrMsg)) {
        customerMessage = 'Please upload a supported file format.';
      } else if (/size|exceed|limit|large|mb/i.test(rawErrMsg)) {
        customerMessage = rawErrMsg;
      }

      setDocErrorState(customerMessage);
    }
  };

  const handleTriggerFileSelect = (travellerId, docId) => {
    const inputEl = docInputRefs.current[`${travellerId}_${docId}`];
    if (inputEl) {
      inputEl.click();
    }
  };

  const handleRemoveDoc = (travellerId, docId) => {
    const docDef = requiredDocs.find((d) => d.id === docId);
    if (docDef?.isShared || travellerId === 'SHARED') {
      setSharedDocs((prev) => {
        const next = { ...prev };
        delete next[docId];
        return next;
      });
      return;
    }
    setTravellers((prev) =>
      prev.map((t) => {
        if (t.id === travellerId) {
          const updatedDocs = { ...t.docs };
          delete updatedDocs[docId];
          if (docDef?.isPhoto || docId === 'photo' || docId === 'passport_photo') {
            delete updatedDocs.passport_photo;
            delete updatedDocs.photo;
            delete updatedDocs.photograph;
            updateTravellerOcrState(travellerId, {
              passportPhotoDoc: null,
              passportPhotoFile: null,
              passportPhotoPreviewUrl: '',
              passportPhotoValidation: null,
              passportPhotoError: null
            });
          }
          if (docDef?.isPassport || docId === 'passport') {
            delete updatedDocs.passport;
            delete updatedDocs.passport_front;
          }
          return {
            ...t,
            docs: updatedDocs
          };
        }
        return t;
      })
    );
  };

  // Step continuation: User CAN press Continue even if incomplete!
  const handleContinueClick = () => {
    if (currentStep === 'travellers') {
      // Validate all traveller fields across all travellers and previous refusal explanation
      const refusalMissing = previousVisaRefusal && !previousVisaRefusalReason.trim();
      setPreviousRefusalError(refusalMissing ? 'Please provide details about the previous visa refusal.' : '');
      const hasErrors = totalStepErrors > 0 || refusalMissing;
      if (hasErrors) {
        setSubmittedAttempted(true);

        // Find first traveller with error
        const firstTravellerWithError = travellers.find(
          (t, idx) => getTravellerErrorsCount(t, idx === 0, 'travellers') > 0
        );

        if (firstTravellerWithError) {
          setActiveTravellerId(firstTravellerWithError.id);
          const isPrimary = travellers[0].id === firstTravellerWithError.id;
          const fields = [
            'firstName', 'lastName', 'dob', 'gender', 'nationality',
            ...(isPrimary ? ['email', 'phone'] : []),
            'passportNumber', 'placeOfIssue', 'issueDate', 'expiryDate'
          ];
          const firstFieldWithError = fields.find((f) => !isFieldValid(firstTravellerWithError, f, isPrimary));
          if (firstFieldWithError) {
            scrollToField(firstTravellerWithError.id, firstFieldWithError);
          }
        }
        return;
      }

      // Enforce mandatory photograph independently per traveller before allowing continuation from Travellers step
      if (isPhotoMandatory) {
        const missingPhotoTraveller = travellers.find((t) => !hasValidPassportPhoto(t));
        if (missingPhotoTraveller) {
          setActiveTravellerId(missingPhotoTraveller.id);
          setOcrTargetTravellerId(missingPhotoTraveller.id);
          updateTravellerOcrState(missingPhotoTraveller.id, {
            savedStep: 'passport_photo',
            passportPhotoError: 'Please upload a clear passport photograph before continuing.'
          });
          setCurrentStep('passport_photo');
          return;
        }
      }

      setSubmittedAttempted(false);
      setCurrentStep('documents');
      return;
    }

    if (currentStep === 'documents') {
      const hasDocErrors = travellers.some((t) => !getDocsStatus(t).completed);
      if (hasDocErrors) {
        setSubmittedAttempted(true);

        // Find first traveller with incomplete documents
        const firstTravellerWithDocError = travellers.find(
          (t) => !getDocsStatus(t).completed
        );

        if (firstTravellerWithDocError) {
          setActiveTravellerId(firstTravellerWithDocError.id);

          // Find first missing or errored mandatory doc for this traveller
          const activeRequiredDocs = requiredDocs.filter((d) => d.isConditionallyActive !== false);
          const firstMissingDoc = activeRequiredDocs.find((d) => {
            if (d.required === false) return false;
            const docData = getDocForRequirement(firstTravellerWithDocError, d);
            return !docData || docData.error;
          });

          if (firstMissingDoc) {
            setTimeout(() => {
              const scopeKey = firstMissingDoc.isShared ? 'SHARED' : firstTravellerWithDocError.id;
              const el = docCardRefs.current[`${scopeKey}_${firstMissingDoc.id}`];
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }, 100);
          }
        }
        return;
      }

      setSubmittedAttempted(false);
      setCurrentStep('review');
      return;
    }

    if (currentStep === 'review') {
      handleContinueToPaymentFromReview();
      return;
    }
  };

  // Stage C: Initiate Mobile OTP verification only on explicit "Continue to Payment" action after review
  const handleContinueToPaymentFromReview = async () => {
    const isResumedApp = Boolean(createdAppRefStore.current || createdApplicationRef);
    if (!isResumedApp && !visaConsentAccepted) {
      setVisaConsentError('Please accept NimuFly’s Terms & Conditions, Privacy Policy, and Refund Policy before proceeding.');
      return;
    }
    setVisaConsentError('');

    const primaryTraveller = travellers[0] || {};
    const primaryPhone = (primaryTraveller.phone || '').trim();
    const primaryEmail = (primaryTraveller.email || '').trim();

    // Verify format of primary traveller contact before initiating OTP
    const phoneCheck = validatePhone(primaryPhone, {
      nationality: primaryTraveller.nationality || 'Indian',
      country: destination?.countryName || 'India'
    });
    const emailCheck = validateEmail(primaryEmail);

    if (!emailCheck.isValid || !phoneCheck.isValid) {
      setSubmittedAttempted(true);
      setCurrentStep('travellers');
      return;
    }

    // If mobile number has ALREADY been verified in this session (or app was resumed) and hasn't changed, advance to payment directly!
    if (
      otpSessionPhone === primaryPhone &&
      ((isPhoneVerified && phoneVerificationToken) ||
        createdAppRefStore.current ||
        createdApplicationRef)
    ) {
      setCurrentStep('payment');
      return;
    }

    setShowOtpModal(true);
    setOtpError('');
    setOtpValue('');

    // If OTP was already requested for this phone and cooldown is running, do not re-request immediately
    if (otpSessionPhone === primaryPhone && otpCooldown > 0) {
      return;
    }

    setIsSendingOtp(true);
    setOtpSuccessMsg('');
    try {
      const res = await authService.sendVerificationOtp({
        target: primaryPhone,
        type: 'PHONE',
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId
      });
      const isSimulated = Boolean(res?.simulated || res?.deliveryMode === 'SIMULATION');
      setOtpDeliverySimulated(isSimulated);
      setOtpSuccessMsg(
        isSimulated
          ? (res?.message || 'Verification code generated in simulation mode (no SMS dispatched).')
          : (res?.message || '')
      );
      setOtpCooldown(res?.cooldownSeconds || 60);
      setOtpSessionPhone(primaryPhone);
    } catch (err) {
      setOtpDeliverySimulated(false);
      setOtpSuccessMsg('');
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Unable to send verification code. Please try again.';
      setOtpError(msg);
    } finally {
      setIsSendingOtp(false);
    }
  };

  // Resend OTP handler with attempt tracking and cooldown enforcement
  const handleResendOtp = async () => {
    if (otpCooldown > 0 || isSendingOtp) return;
    if (otpAttempts >= 5) {
      setOtpError('Maximum resend attempts reached. Please return to the form and verify your phone number.');
      return;
    }

    const primaryTraveller = travellers[0] || {};
    const primaryPhone = (primaryTraveller.phone || '').trim();

    setIsSendingOtp(true);
    setOtpError('');
    setOtpSuccessMsg('');
    try {
      const res = await authService.sendVerificationOtp({
        target: primaryPhone,
        type: 'PHONE',
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId
      });
      const isSimulated = Boolean(res?.simulated || res?.deliveryMode === 'SIMULATION');
      setOtpDeliverySimulated(isSimulated);
      setOtpSuccessMsg(
        isSimulated
          ? (res?.message || 'Verification code generated in simulation mode (no SMS dispatched).')
          : (res?.message || '')
      );
      setOtpCooldown(res?.cooldownSeconds || 60);
      setOtpAttempts((prev) => prev + 1);
      setOtpSessionPhone(primaryPhone);
    } catch (err) {
      setOtpDeliverySimulated(false);
      setOtpSuccessMsg('');
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Unable to resend verification code. Please try again.';
      setOtpError(msg);
    } finally {
      setIsSendingOtp(false);
    }
  };

  // Stage D: Verify OTP code on the backend and advance to Payment step (do not create application yet)
  const handleVerifyOtpCode = async (e) => {
    if (e) e.preventDefault();
    const cleanOtp = otpValue.replace(/\D/g, '');
    if (!cleanOtp || cleanOtp.length !== 6) {
      setOtpError('Please enter the 6-digit numeric verification code.');
      return;
    }

    const primaryTraveller = travellers[0] || {};
    const primaryPhone = (primaryTraveller.phone || '').trim();
    const primaryFullName =
      `${primaryTraveller.firstName || ''} ${primaryTraveller.lastName || ''}`.trim() ||
      primaryTraveller.name ||
      applicantFullName ||
      '';
    const primaryEmail = (primaryTraveller.email || '').trim();

    setIsVerifyingOtp(true);
    setOtpError('');

    try {
      const res = await authService.verifyOtp({
        target: primaryPhone,
        type: 'PHONE',
        code: cleanOtp,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        applicantName: primaryFullName,
        applicantEmail: primaryEmail
      });

      const token = res.verificationToken || res.data?.verificationToken || '';
      if (!token) {
        throw new Error('Verification token not received from server.');
      }

      setPhoneVerificationToken(token);
      setIsPhoneVerified(true);
      setOtpSessionPhone(primaryPhone);
      setShowOtpModal(false);
      setOtpError('');
      // Transfer guest draft ownership to newly authenticated customer session before finalizing
      await applicationService.claimApplicationDraft({
        checkoutSessionId,
        visaSlug: destination?.slug || ''
      }).catch(() => {});
      // Successfully verified! Now proceed to Payment step & immediately open Razorpay Checkout!
      setCurrentStep('payment');
      await handleProceedToPayment(token);
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Verification failed. Please check the code and try again.';
      setOtpError(msg);
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  // Stage E: On Payment step, ensure OTP was verified, create backend application & initiate Razorpay payment directly
  const handleProceedToPayment = async (tokenOverride = null) => {
    if (isSubmitting) return;
    setPaymentErrors({});

    const primaryTraveller = travellers[0] || {};
    const primaryPhone = (primaryTraveller.phone || '').trim();
    const effectiveToken = tokenOverride || phoneVerificationToken;
    const existingFinalRef = createdAppRefStore.current || createdApplicationRef;

    // Security check: Ensure mobile OTP has been verified & customer authenticated before submission
    if (!existingFinalRef && (!effectiveToken || (otpSessionPhone && otpSessionPhone !== primaryPhone))) {
      setCurrentStep('review');
      handleContinueToPaymentFromReview();
      return;
    }

    setIsSubmitting(true);
    setPaymentStatus('order_creating');

    try {
      // 1. Resolve or create Application record with initial PENDING payment state
      let finalRef = createdAppRefStore.current || createdApplicationRef;

      if (!finalRef) {
        const activeRequiredDocs = requiredDocs.filter((d) => d.isConditionallyActive !== false);
        const aggregatedDocuments = [];
        const seenDocKeys = new Set();

        // Shared application documents
        activeRequiredDocs
          .filter((d) => d.isShared)
          .forEach((d) => {
            const docData = sharedDocs?.[d.id];
            if (docData && !docData.error && (docData.storageKey || docData.documentId)) {
              const uniqueKey = `SHARED_${d.id}_${docData.storageKey || docData.documentId}`;
              if (!seenDocKeys.has(uniqueKey)) {
                seenDocKeys.add(uniqueKey);
                aggregatedDocuments.push({
                  id: docData.documentId || `shared_${d.id}`,
                  documentId: docData.documentId || `shared_${d.id}`,
                  travellerId: 'SHARED',
                  documentCategory: 'SHARED_APPLICATION',
                  requirementKey: d.id,
                  name: docData.originalFilename || docData.name || d.title,
                  documentType: d.title || d.name,
                  storageKey: docData.storageKey || '',
                  status: 'PENDING',
                  verificationStatus: 'PENDING'
                });
              }
            }
          });

        // Traveller-specific required and supplementary documents across ALL travellers (1..8)
        travellers.forEach((t, tIdx) => {
          const tId = t.id || `trav_${tIdx + 1}`;
          activeRequiredDocs
            .filter((d) => !d.isShared)
            .forEach((d) => {
              const docData = getDocForRequirement(t, d);
              if (docData && !docData.error && (docData.storageKey || docData.documentId)) {
                const uniqueKey = `${tId}_${d.id}_${docData.storageKey || docData.documentId}`;
                if (!seenDocKeys.has(uniqueKey)) {
                  seenDocKeys.add(uniqueKey);
                  aggregatedDocuments.push({
                    id: docData.documentId || `doc_${tId}_${d.id}`,
                    documentId: docData.documentId || `doc_${tId}_${d.id}`,
                    travellerId: tId,
                    documentCategory: 'TRAVELLER',
                    requirementKey: d.id,
                    name: docData.originalFilename || docData.name || d.title,
                    documentType: d.title || d.name,
                    storageKey: docData.storageKey || '',
                    status: 'PENDING',
                    verificationStatus: 'PENDING'
                  });
                }
              }
            });
        });

        const newApp = {
          id: applicationId,
          applicationId: applicationId,
          visaId: destination?._id || destination?.id || destination?.slug,
          countryId: destination?.countryId || destination?.countrySlug || destination?.country || '',
          countryName: displayName,
          destination: displayName,
          flagEmoji: flagEmoji || '✈️',
          visaType: visaType,
          travellerCount: travellers.length,
          applicantName: `${primaryTraveller.firstName || ''} ${primaryTraveller.lastName || ''}`.trim() || primaryTraveller.name || 'Applicant',
          applicantEmail: primaryTraveller.email || '',
          applicantPhone: primaryPhone || '',
          travellers: travellers.map((t, idx) => ({
            id: t.id || `trav_${idx + 1}`,
            travellerId: t.id || `trav_${idx + 1}`,
            name: `${t.firstName || ''} ${t.lastName || ''}`.trim() || t.name || 'Applicant',
            firstName: t.firstName || '',
            lastName: t.lastName || '',
            email: t.email || (idx === 0 ? primaryTraveller.email : ''),
            phone: t.phone || (idx === 0 ? primaryTraveller.phone : ''),
            passportNumber: (t.passportNumber && t.passportNumber !== 'Pending' && t.passportNumber !== '—') ? t.passportNumber.trim() : '',
            placeOfIssue: (t.placeOfIssue && t.placeOfIssue !== '—') ? t.placeOfIssue.trim() : '',
            issueDate: (t.issueDate && t.issueDate !== '—') ? t.issueDate.trim() : '',
            expiryDate: (t.expiryDate && t.expiryDate !== '—') ? t.expiryDate.trim() : '',
            nationality: t.nationality || '',
            dob: (t.dob && t.dob !== '—') ? t.dob.trim() : '',
            dateOfBirth: (t.dob && t.dob !== '—') ? t.dob.trim() : '',
            gender: (t.gender && t.gender !== '—') ? t.gender : '',
            fatherName: t.fatherName || '',
            motherName: t.motherName || '',
            spouseName: t.spouseName || '',
            address: t.address || '',
            fileNumber: t.fileNumber || '',
            docs: t.docs || {}
          })),
          documents: aggregatedDocuments,
          passportOcr: (() => {
            const primaryOcr = travellerOcrMap[travellers[0]?.id] || currentOcr;
            return {
              frontStorageKey: primaryOcr.ocrUploadedDoc?.storageKey || '',
              backStorageKey: primaryOcr.ocrBackUploadedDoc?.storageKey || '',
              extractedData: primaryOcr.ocrExtractedData || ocrExtractedData,
              fieldsConfirmed: true,
              photoStorageKey: primaryOcr.passportPhotoDoc?.storageKey || '',
              photoValidationResult: primaryOcr.passportPhotoValidation || null
            };
          })(),
          passportPhoto: (() => {
            const primaryOcr = travellerOcrMap[travellers[0]?.id] || currentOcr;
            return primaryOcr.passportPhotoDoc ? {
              documentId: primaryOcr.passportPhotoDoc.documentId,
              storageKey: primaryOcr.passportPhotoDoc.storageKey,
              originalFilename: primaryOcr.passportPhotoDoc.originalFilename,
              fileSize: primaryOcr.passportPhotoDoc.fileSize || (primaryOcr.passportPhotoFile?.size || 0),
              mimeType: primaryOcr.passportPhotoDoc.mimeType || 'image/jpeg',
              validationResult: primaryOcr.passportPhotoValidation || null
            } : null;
          })(),
          submittedDate: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
          status: APPLICATION_STATUS.APPLICATION_RECEIVED,
          requiredAction: REQUIRED_ACTION.NONE,
          adminMessage: 'Application submitted.',
          expectedDate: processingTimeDisplay,
          expectedCompletion: processingTimeDisplay,
          amountPaid: `₹${totalEmbassyFee.toLocaleString('en-IN')}`,
          amount: `₹${totalFee.toLocaleString('en-IN')}`,
          additionalInformation: additionalInformation.trim(),
          previousVisaRefusal: !!previousVisaRefusal,
          previousVisaRefusalCountry: displayName,
          previousVisaRefusalReason: previousVisaRefusal ? previousVisaRefusalReason.trim() : '',
          verificationToken: effectiveToken,
          checkoutSessionId,
          paymentMethod: 'UPI',
          ...(visaConsentAccepted
            ? {
                legalConsent: {
                  accepted: true,
                  termsAccepted: true,
                  privacyAccepted: true,
                  refundAccepted: true,
                  dataProcessingAccepted: true,
                  termsVersion: publicPolicyMeta?.termsAndConditions?.version || '1.0-draft',
                  privacyVersion: publicPolicyMeta?.privacyPolicy?.version || '1.0-draft',
                  refundVersion: publicPolicyMeta?.refundPolicy?.version || '1.0-draft'
                }
              }
            : {})
        };

        const result = await applicationService.createApplication(newApp);
        finalRef = result?.referenceNumber || result?.data?.referenceNumber;
        if (!finalRef) {
          throw new Error('Server failed to allocate an application reference.');
        }
        createdAppRefStore.current = finalRef;
        setCreatedApplicationRef(finalRef);
        draftRevisionRef.current = null;
        applicationService.deleteApplicationDraft({
          visaSlug: destination?.slug || '',
          countrySlug: destination?.countryId || ''
        }).catch(() => {});
        try {
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            const nextUrl = new URL(window.location.href);
            if (nextUrl.searchParams.get('resumeRef') !== finalRef) {
              nextUrl.searchParams.set('resumeRef', finalRef);
              window.history.replaceState(window.history.state, '', `${nextUrl.pathname}${nextUrl.search}`);
            }
          }
        } catch {
          // ignore
        }

        if (result?.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED') {
          clearCheckoutContinuity();
          setPaymentStatus('success');
          setReferenceId(finalRef);
          setIsSubmitted(true);
          setIsSubmitting(false);
          return;
        }
      }

      // 2. Request backend order creation (Authoritative amount from pricing snapshot)
      const orderData = await paymentService.createPaymentOrder({
        applicationId: finalRef,
        paymentMethod: 'UPI',
        paymentStage: 'GOVERNMENT_FEE'
      });

      if (orderData?.noPaymentRequired || orderData?.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED') {
        clearCheckoutContinuity();
        setPaymentStatus('success');
        setReferenceId(finalRef);
        setIsSubmitted(true);
        setIsSubmitting(false);
        return;
      }

      // 3. Handle Gateway Checkout or Dev Mock
      if (orderData.provider === 'RAZORPAY') {
        const isLoaded = await paymentService.loadRazorpayScript();
        if (!isLoaded || typeof window === 'undefined' || !window.Razorpay) {
          throw new Error('Razorpay Checkout SDK failed to load. Please check your internet connection and try again.');
        }

        setPaymentStatus('awaiting_payment');

        const razorpayOptions = {
          key: orderData.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
          amount: Math.round(orderData.amount * 100),
          currency: orderData.currency || 'INR',
          name: 'NimuFly',
          description: `Government / Embassy Fee - ${displayName} (${visaType})`,
          order_id: orderData.orderId,
          prefill: {
            name: primaryTraveller.name || `${primaryTraveller.firstName} ${primaryTraveller.lastName}`.trim(),
            email: primaryTraveller.email,
            contact: primaryTraveller.phone
          },
          theme: {
            color: '#082B61'
          },
          modal: {
            ondismiss: () => {
              setIsSubmitting(false);
              setPaymentStatus('cancelled');
              setPaymentErrors({ submit: 'Payment checkout was dismissed. You can retry whenever you are ready.' });
            }
          },
          handler: async (response) => {
            try {
              setIsSubmitting(true);
              setPaymentStatus('verifying');

              const verifyResult = await paymentService.verifyPayment({
                orderId: response.razorpay_order_id || orderData.orderId,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
                applicationId: finalRef
              });

              if (verifyResult?.success || verifyResult?.payment?.status === 'SUCCESS') {
                clearCheckoutContinuity();
                setPaymentStatus('success');
                setReferenceId(finalRef);
                setIsSubmitted(true);
              } else {
                throw new Error(verifyResult?.message || 'Payment verification failed at server.');
              }
            } catch (verifyErr) {
              setIsSubmitting(false);
              setPaymentStatus('failed');
              const msg =
                verifyErr?.response?.data?.message ||
                verifyErr?.data?.message ||
                verifyErr?.message ||
                'Payment verification failed. Please contact support.';
              setPaymentErrors({ submit: msg });
            }
          }
        };

        const rzp = new window.Razorpay(razorpayOptions);
        rzp.on('payment.failed', (failedRes) => {
          setIsSubmitting(false);
          setPaymentStatus('failed');
          const reason =
            failedRes?.error?.description ||
            failedRes?.error?.reason ||
            'Payment failed at the gateway. You can retry safely.';
          setPaymentErrors({ submit: reason });
        });
        rzp.open();
      } else {
        // Development Mock Payment verification
        setPaymentStatus('verifying');
        const verifyResult = await paymentService.verifyPayment({
          orderId: orderData.orderId,
          paymentId: `pay_mock_${Date.now()}`,
          signature: `mock_sig_${Date.now()}`,
          applicationId: finalRef
        });

        if (verifyResult?.success || verifyResult?.payment?.status === 'SUCCESS') {
          clearCheckoutContinuity();
          setPaymentStatus('success');
          setReferenceId(finalRef);
          setIsSubmitted(true);
        } else {
          throw new Error(verifyResult?.message || 'Payment verification failed.');
        }
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Submission or payment processing failed. Please try again.';
      setPaymentStatus('failed');
      setPaymentErrors({ submit: msg });
      setIsSubmitting(false);
    }
  };

  // Post-submission feedback submission handler (non-blocking)
  const handleSubmitFeedback = async () => {
    if (feedbackRating < 1 || feedbackRating > 5) return;
    setFeedbackSubmitting(true);
    try {
      await applicationService.submitFeedback(referenceId || createdApplicationRef || applicationId, {
        rating: feedbackRating,
        comment: feedbackComment.trim()
      });
      setFeedbackSubmitted(true);
    } catch (e) {
      console.warn('Feedback submission notice:', e);
      setFeedbackSubmitted(true);
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  // Helper to determine field styling state (minimal: neutral default, red border only on error)
  const getFieldStyleClass = (t, field, isPrimary = false) => {
    const error = getFieldError(t, field, isPrimary);
    const isBlurred =
      Boolean(blurredTravellerFields[`${t.id}_${field}`]) ||
      (field === 'email' && blurredEmailMap[effectiveActiveId]) ||
      (field === 'phone' && blurredPhoneMap[effectiveActiveId]);

    if ((submittedAttempted || isBlurred) && error) {
      return 'border-red-400 bg-red-50/15 focus:border-red-500 focus:ring-2 focus:ring-red-100';
    }
    return 'border-slate-200 bg-white hover:border-slate-300 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15';
  };

  const personalStatus = getPersonalInfoStatus(activeTraveller, activeIndex === 0);
  const passportStatus = getPassportInfoStatus(activeTraveller);
  const docsStatus = getDocsStatus(activeTraveller);

  return (
    <div className="bg-[#FAFBFD] min-h-screen text-[#082B61] selection:bg-[#2563EB]/15 selection:text-[#082B61] flex flex-col justify-between">
      
      <div>
        {/* ========================================================
            1. DEDICATED WORKSPACE TOP BAR (Exact logo from Header.jsx)
            ======================================================== */}
        <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-[0_1px_4px_rgba(0,0,0,0.02)]">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
            
            {/* Left: Exact Mascot Logo & Back Button */}
            <div className="flex items-center gap-3 sm:gap-4">
              {/* Official NimuFly Brand Lockup (Exactly matching Header.jsx) */}
              <Link
                to="/"
                className="flex items-center gap-2 sm:gap-3 focus:outline-none group select-none pr-3 sm:pr-4 border-r border-slate-200"
                aria-label="NimuFly Home"
              >
                <img
                  src="/mrvisa-mascot.webp"
                  alt="NimuFly Mascot"
                  width={44}
                  height={52}
                  decoding="async"
                  className="h-10 sm:h-11 w-auto object-contain flex-shrink-0 transition-all duration-300 group-hover:scale-[1.03]"
                />
                <div className="flex flex-col justify-center select-none">
                  <span className="text-xl sm:text-2xl font-extrabold text-[#2563EB] tracking-tight leading-none">
                    NimuFly
                  </span>
                  <span className="text-[10px] sm:text-[11px] font-bold tracking-[0.03em] text-[#2563EB] mt-1 leading-none">
                    On Time, Every Time.
                  </span>
                </div>
              </Link>

              {/* ← Back Button */}
              {currentStep === 'name' ? (
                <Link
                  to={visaBackLink}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </Link>
              ) : currentStep === 'passport_upload' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep(ocrTargetIndex > 0 ? 'travellers' : 'name')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : ['passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review'].includes(currentStep) ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('passport_upload')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'passport_photo' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('passport_review')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'travellers' ? (
                <button
                  type="button"
                  onClick={() => {
                    const lastOcrTargetId = activeTraveller?.id || travellers[0]?.id;
                    if (lastOcrTargetId) setOcrTargetTravellerId(lastOcrTargetId);
                    setCurrentStep(destination?.passportPhotoRequired !== false ? 'passport_photo' : 'passport_review');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'documents' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('travellers')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'review' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('documents')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCurrentStep('review')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors py-1 px-2 rounded-lg hover:bg-slate-100/70 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              )}

              {/* Selected Destination Pill */}
              <div className="hidden md:flex items-center gap-2 pl-1 text-xs font-bold text-[#082B61]">
                <div className="w-5 h-5 rounded-full overflow-hidden border border-slate-200 flex-shrink-0 flex items-center justify-center bg-slate-50">
                  {flagUrl ? (
                    <img src={flagUrl} alt={`${displayName} flag`} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs">{flagEmoji}</span>
                  )}
                </div>
                <span>{displayName} — {visaType}</span>
              </div>
            </div>

            {/* Right: Draft Status & Calculated Progress Indicator */}
            <div className="flex items-center gap-3">
              {!isSubmitted && !createdApplicationRef && draftStatus === 'saving' && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-full">
                  <Loader2 size={11} className="animate-spin" />
                  <span>Saving progress...</span>
                </span>
              )}
              {!isSubmitted && !createdApplicationRef && draftStatus === 'saved' && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full">
                  <Check size={11} strokeWidth={2.5} />
                  <span>Progress saved</span>
                </span>
              )}
              {!isSubmitted && !createdApplicationRef && draftStatus === 'error' && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                  <AlertCircle size={11} />
                  <span>Unable to save — retrying</span>
                </span>
              )}
              <span className="text-[11px] font-black tracking-wider text-[#2563EB] uppercase">
                {progressPercentage}% COMPLETED
              </span>
            </div>

          </div>

          {/* Thin Progress Bar Underneath */}
          <div className="w-full h-[2.5px] bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-[#2563EB] transition-all duration-300 ease-out"
              style={{ width: `${progressPercentage}%` }}
            />
          </div>
        </header>

        {/* ========================================================
            SUBMITTED SUCCESS CONFIRMATION VIEW
            ======================================================== */}
        {isSubmitted ? (
          <main className="max-w-xl mx-auto px-4 sm:px-6 py-12">
            <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
              
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center">
                <Check size={30} strokeWidth={3} />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-2xl sm:text-3xl font-black text-[#082B61]">
                  Application Submitted
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 font-medium max-w-sm mx-auto">
                  Your application has been successfully submitted.
                </p>
              </div>

              {/* Minimal Application Status Card */}
              <div className="p-4 rounded-2xl bg-[#F5F9FF] border border-[#2563EB]/20 text-left space-y-2.5">
                <div className="flex items-center justify-between pb-2.5 border-b border-blue-100">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Application ID
                    </span>
                    <span className="text-base font-mono font-black text-[#082B61]">
                      {referenceId || applicationId}
                    </span>
                  </div>
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200/60">
                    Application Received
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px]">Destination</span>
                    <span className="font-bold text-[#082B61]">{displayName} ({visaType})</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Government Fee Paid</span>
                    <span className="font-bold text-[#082B61]">₹{totalEmbassyFee.toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              {/* POST-APPLICATION FEEDBACK / RATING */}
              {!feedbackSubmitted && !feedbackSkipped ? (
                <div className="p-5 rounded-2xl bg-white border border-slate-200/90 text-left space-y-3.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs sm:text-sm font-bold text-[#082B61]">
                        How was your application experience?
                      </h3>
                      <p className="text-[11px] text-slate-400 font-medium">
                        Your feedback helps us improve our visa service.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFeedbackSkipped(true)}
                      className="text-[11px] font-medium text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                    >
                      Skip for now
                    </button>
                  </div>

                  {/* 1–5 Star Rating Buttons */}
                  <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Experience Rating">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = (feedbackHoverRating || feedbackRating) >= star;
                      return (
                        <button
                          key={star}
                          type="button"
                          aria-label={`${star} star${star > 1 ? 's' : ''}`}
                          onClick={() => setFeedbackRating(star)}
                          onMouseEnter={() => setFeedbackHoverRating(star)}
                          onMouseLeave={() => setFeedbackHoverRating(0)}
                          className="p-1 rounded-lg hover:bg-slate-50 focus:outline-none transition-colors cursor-pointer"
                        >
                          <Star
                            size={24}
                            className={`transition-colors ${
                              active ? 'text-amber-400 fill-amber-400' : 'text-slate-300'
                            }`}
                          />
                        </button>
                      );
                    })}
                    {feedbackRating > 0 && (
                      <span className="text-xs font-bold text-[#082B61] ml-2">
                        {feedbackRating} / 5
                      </span>
                    )}
                  </div>

                  {/* Optional Comment Textarea */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-400 block">
                      Anything you'd like to share? (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={feedbackComment}
                      onChange={(e) => setFeedbackComment(e.target.value)}
                      placeholder="Tell us what went well or how we can improve..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-[#082B61] placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]/20 focus:outline-none resize-none"
                    />
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={handleSubmitFeedback}
                      disabled={feedbackRating === 0 || feedbackSubmitting}
                      className={`px-4 py-2 rounded-full text-xs font-bold transition-all ${
                        feedbackRating > 0 && !feedbackSubmitting
                          ? 'bg-[#2563EB] text-white hover:bg-[#123B7A] cursor-pointer shadow-xs'
                          : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      {feedbackSubmitting ? 'Submitting...' : 'Submit Feedback'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeedbackSkipped(true)}
                      className="text-xs font-medium text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                    >
                      Skip for now
                    </button>
                  </div>
                </div>
              ) : feedbackSubmitted ? (
                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 text-center space-y-1">
                  <div className="flex items-center justify-center gap-1.5 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 size={16} />
                    <span>Thank you for your feedback!</span>
                  </div>
                  <p className="text-[11px] text-emerald-600/90 font-medium">
                    Your rating helps us continually improve the visa experience.
                  </p>
                </div>
              ) : null}

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link
                  to={`/account?appId=${referenceId || applicationId}`}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold transition-all shadow-sm cursor-pointer"
                >
                  <span>Track in My Account</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={() => setShowReviewModal(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-white border border-slate-200 hover:border-[#2563EB] text-[#082B61] hover:text-[#2563EB] text-xs font-bold transition-all cursor-pointer shadow-2xs"
                >
                  <span>View Details</span>
                </button>
                <Link
                  to={visaBackLink}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-white border border-slate-200 hover:border-slate-300 text-slate-500 hover:text-[#082B61] text-xs font-bold transition-all cursor-pointer"
                >
                  <span>Back to Visa</span>
                </Link>
              </div>

            </div>
          </main>
        ) : (
          /* ========================================================
              2. MAIN APPLICATION CONTENT (Clean Centered Workspace)
              ======================================================== */
          <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 pb-28">
            
            {/* 5-Step Progress Header: Passport → Traveller → Documents → Review → Payment */}
            <div className="flex items-center justify-center gap-1.5 sm:gap-3 py-1 text-xs font-bold text-slate-400 select-none overflow-x-auto">
              {/* Step 1: Passport */}
              <button
                type="button"
                onClick={() => {
                  const firstId = travellers[0]?.id;
                  const firstOcr = travellerOcrMap[firstId];
                  if (firstId) setOcrTargetTravellerId(firstId);
                  if (firstOcr?.ocrExtractedData?.passportNumber || travellers[0]?.passportNumber) {
                    setCurrentStep('passport_review');
                  } else {
                    setCurrentStep('name');
                  }
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-colors cursor-pointer ${
                  ['name', 'passport_upload', 'passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review', 'passport_photo'].includes(currentStep)
                    ? 'text-[#2563EB] font-black'
                    : 'text-slate-600 hover:text-[#082B61]'
                }`}
              >
                {travellers[0]?.passportNumber ? (
                  <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
                    <Check size={12} strokeWidth={3} />
                  </span>
                ) : (
                  <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center ${['name', 'passport_upload', 'passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review', 'passport_photo'].includes(currentStep) ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-500'}`}>1</span>
                )}
                <span>Passport</span>
              </button>

              <span className="text-slate-300">→</span>

              {/* Step 2: Traveller */}
              <button
                type="button"
                onClick={() => {
                  if (ocrExtractedData.passportNumber || travellers[0]?.passportNumber) {
                    setCurrentStep('travellers');
                  }
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-colors ${
                  currentStep === 'travellers'
                    ? 'text-[#2563EB] font-black'
                    : 'text-slate-500 hover:text-[#082B61]'
                } ${ocrExtractedData.passportNumber || travellers[0]?.passportNumber ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
              >
                {travellers.every((t, i) => isTravellerComplete(t, i === 0)) ? (
                  <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
                    <Check size={12} strokeWidth={3} />
                  </span>
                ) : (
                  <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center ${currentStep === 'travellers' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-500'}`}>2</span>
                )}
                <span>Traveller</span>
              </button>

              <span className="text-slate-300">→</span>

              {/* Step 3: Documents */}
              <button
                type="button"
                onClick={() => {
                  if (travellers.every((t, i) => isTravellerComplete(t, i === 0))) {
                    setCurrentStep('documents');
                  }
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-colors ${
                  currentStep === 'documents'
                    ? 'text-[#2563EB] font-black'
                    : 'text-slate-500 hover:text-[#082B61]'
                } ${travellers.every((t, i) => isTravellerComplete(t, i === 0)) ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
              >
                {travellers.every((t) => getDocsStatus(t).completed) ? (
                  <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
                    <Check size={12} strokeWidth={3} />
                  </span>
                ) : (
                  <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center ${currentStep === 'documents' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-500'}`}>3</span>
                )}
                <span>Documents</span>
              </button>

              <span className="text-slate-300">→</span>

              {/* Step 4: Review */}
              <button
                type="button"
                onClick={() => {
                  if (
                    travellers.every((t, i) => getPersonalInfoStatus(t, i === 0).completed && getPassportInfoStatus(t).completed) &&
                    travellers.every((t) => getDocsStatus(t).completed)
                  ) {
                    setCurrentStep('review');
                  }
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-colors ${
                  currentStep === 'review'
                    ? 'text-[#2563EB] font-black'
                    : 'text-slate-500 hover:text-[#082B61]'
                } ${travellers.every((t) => getDocsStatus(t).completed) ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
              >
                {currentStep === 'payment' ? (
                  <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
                    <Check size={12} strokeWidth={3} />
                  </span>
                ) : (
                  <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center ${currentStep === 'review' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-500'}`}>4</span>
                )}
                <span>Review</span>
              </button>

              <span className="text-slate-300">→</span>

              {/* Step 5: Payment */}
              <button
                type="button"
                onClick={() => {
                  if (
                    travellers.every((t, i) => getPersonalInfoStatus(t, i === 0).completed && getPassportInfoStatus(t).completed) &&
                    travellers.every((t) => getDocsStatus(t).completed)
                  ) {
                    if (isPhoneVerified && phoneVerificationToken) {
                      setCurrentStep('payment');
                    } else {
                      setCurrentStep('review');
                      handleContinueToPaymentFromReview();
                    }
                  }
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-colors ${
                  currentStep === 'payment'
                    ? 'text-[#2563EB] font-black'
                    : 'text-slate-400 hover:text-[#082B61]'
                } cursor-pointer`}
              >
                <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center ${currentStep === 'payment' ? 'bg-[#2563EB] text-white' : 'bg-slate-100 text-slate-500'}`}>5</span>
                <span>Payment</span>
              </button>
            </div>

            {/* ====================================================
                HOSTED TESTING RESTRICTION & DRAFT RECOVERY BANNERS
                ==================================================== */}
            {hostedTestingStatus?.hostedTestingEnabled && !hostedTestingStatus?.unlocked && (
              <div className="mb-4 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle size={15} className="text-amber-600 flex-shrink-0" />
                  <span>
                    NimuFly is currently in restricted owner testing mode. Public submissions and payments are temporarily paused.
                  </span>
                </div>
              </div>
            )}

            {draftNotice && (
              <div className="mb-4 p-3 rounded-2xl bg-blue-50 border border-blue-200 text-[#082B61] text-xs flex items-center justify-between gap-3">
                <span className="font-medium">{draftNotice}</span>
                <button
                  type="button"
                  onClick={() => setDraftNotice('')}
                  className="text-slate-500 hover:text-[#082B61] font-bold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {restoredFromDraft && !createdApplicationRef && !isSubmitted && (
              <div className="mb-4 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-3">
                <span className="font-semibold text-[#082B61]">
                  Resumed your saved visa application draft.
                </span>
                <button
                  type="button"
                  onClick={handleDiscardDraftAndRestart}
                  className="text-xs font-bold text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                >
                  Start fresh
                </button>
              </div>
            )}

            {/* ====================================================
                STEP 1: FULL NAME (Simple & Minimal)
                ==================================================== */}
            {currentStep === 'name' && (
              <div className="max-w-xl mx-auto py-8 sm:py-10">
                <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
                  <div className="space-y-2">
                    <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#2563EB] bg-[#2563EB]/10 px-3 py-1 rounded-full">
                      Step 1 of 5
                    </span>
                    <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                      Let's get started
                    </h1>
                    <p className="text-sm sm:text-base text-slate-500 font-medium">
                      What's your full name?
                    </p>
                  </div>

                  <div className="space-y-2 text-left max-w-md mx-auto">
                    <input
                      type="text"
                      value={applicantFullName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setApplicantFullName(val);
                        if (val.trim()) {
                          const check = validateName(val);
                          if (!check.isValid) {
                            setNameStepError(check.error);
                          } else {
                            setNameStepError('');
                          }
                        } else {
                          setNameStepError('');
                        }
                      }}
                      onBlur={() => {
                        if (applicantFullName) {
                          const check = validateName(applicantFullName);
                          if (!check.isValid) {
                            setNameStepError(check.error);
                          } else {
                            setApplicantFullName(check.normalized);
                            setNameStepError('');
                          }
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleNameContinue();
                      }}
                      placeholder="e.g. Rahul Sharma"
                      autoFocus
                      className={`w-full px-4 py-3.5 rounded-2xl border text-base font-semibold text-[#082B61] placeholder:text-slate-400 focus:outline-none transition-all shadow-2xs ${
                        nameStepError
                          ? 'border-rose-400 bg-rose-50/20 focus:border-rose-500 focus:ring-2 focus:ring-rose-200'
                          : 'border-slate-200 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20'
                      }`}
                    />
                    <p className="text-xs text-slate-400 font-medium pl-1">
                      This should match your passport.
                    </p>
                    {nameStepError && (
                      <p className="text-xs font-semibold text-rose-600 pl-1 flex items-center gap-1">
                        <AlertCircle size={13} />
                        {nameStepError}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 max-w-md mx-auto">
                    <button
                      type="button"
                      onClick={handleNameContinue}
                      className="w-full py-3.5 px-6 rounded-full bg-[#2563EB] hover:bg-[#1d4ed8] text-white font-bold text-sm shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <span>Continue</span>
                      <ArrowRight size={16} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Persistent Multi-Traveller Navigation Bar across Passport & Traveller Steps */}
            {['passport_upload', 'passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review', 'passport_photo', 'travellers'].includes(currentStep) && (
              <div className="flex overflow-x-auto sm:flex-wrap items-stretch gap-2.5 sm:gap-3 pb-1">
                {travellers.map((t, index) => {
                  const isPassportWorkflow = currentStep !== 'travellers';
                  const isSelected = isPassportWorkflow
                    ? t.id === effectiveOcrTargetId
                    : t.id === effectiveActiveId;
                  const hasName = (t.firstName || '').trim().length > 0;
                  const label = hasName ? `${t.firstName} ${t.lastName || ''}`.trim() : `Traveller ${index + 1}`;
                  const isPrimary = index === 0;
                  const pDone = isTravellerComplete(t, isPrimary);
                  const errorCount = getTravellerErrorsCount(t, isPrimary, 'travellers');
                  const hasErrors = currentStep === 'travellers' && submittedAttempted && errorCount > 0;

                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelectTravellerCard(t)}
                      className={`flex-shrink-0 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-left transition-all cursor-pointer select-none min-w-[185px] sm:min-w-[210px] ${
                        isSelected
                          ? 'bg-white border-[#2563EB] ring-2 ring-[#2563EB]/20 shadow-xs'
                          : hasErrors
                          ? 'bg-red-50/20 border-red-300 hover:border-red-400'
                          : pDone
                          ? 'bg-emerald-50/20 border-emerald-300/80 hover:border-emerald-400'
                          : 'bg-white/80 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          {isPrimary ? 'Primary Traveller' : `Traveller ${index + 1}`}
                        </span>
                        <span className={`text-xs font-black truncate max-w-[120px] ${isSelected ? 'text-[#2563EB]' : 'text-[#082B61]'}`}>
                          {label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {hasErrors ? (
                          <span className="text-red-600 bg-red-50 px-2 py-0.5 rounded-full text-[10px] font-bold border border-red-200/60 flex items-center gap-0.5">
                            <AlertCircle size={11} />
                            <span>{errorCount} {errorCount === 1 ? 'error' : 'errors'}</span>
                          </span>
                        ) : pDone ? (
                          <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full text-[10px] font-bold border border-emerald-200/60 flex items-center gap-0.5">
                            <Check size={11} strokeWidth={3} />
                            <span>Complete</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 bg-slate-50 px-2 py-0.5 rounded-full text-[10px] font-medium border border-slate-200/60">
                            Incomplete
                          </span>
                        )}

                        {travellers.length > 1 && !isPrimary && (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => handleRemoveTraveller(e, t.id)}
                            className="text-slate-300 hover:text-red-500 p-1 rounded-md transition-colors ml-0.5 cursor-pointer"
                            title="Remove traveller"
                          >
                            <X size={13} />
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}

                {travellers.length < 8 && (
                  <button
                    type="button"
                    onClick={handleAddTraveller}
                    className="flex-shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-2xl border border-dashed border-slate-300 hover:border-[#2563EB] hover:bg-blue-50/30 text-xs font-bold text-[#2563EB] transition-all cursor-pointer whitespace-nowrap min-h-[54px]"
                  >
                    <Plus size={15} />
                    <span>Add another traveller</span>
                  </button>
                )}
              </div>
            )}

            {/* Always-mounted hidden file inputs so Change Front / Back buttons on passport_review work reliably */}
            <input
              type="file"
              ref={passportFileInputRef}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePassportFrontUpload(file);
                e.target.value = '';
              }}
              accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
              className="hidden"
            />
            <input
              type="file"
              ref={passportBackInputRef}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePassportBackUpload(file);
                e.target.value = '';
              }}
              accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
              className="hidden"
            />

            {/* ====================================================
                STEP 2: PASSPORT UPLOAD
                ==================================================== */}
            {/* ====================================================
                STEP 2A: PASSPORT FRONT / PHOTO PAGE UPLOAD
                ==================================================== */}
            {currentStep === 'passport_upload' && (
              <div className="max-w-xl mx-auto py-8 sm:py-10">
                <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
                  <div className="space-y-2">
                    <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#2563EB] bg-[#2563EB]/10 px-3 py-1 rounded-full">
                      {ocrTargetIndex > 0 || travellers.length > 1
                        ? `Traveller ${ocrTargetIndex + 1} of ${travellers.length} — Front Page`
                        : 'Step 2 of 5 — Front Page'}
                    </span>
                    <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight leading-tight">
                      Passport,<br />photo page up
                    </h1>
                    <p className="text-sm sm:text-base text-slate-500 font-medium max-w-sm mx-auto">
                      {ocrTargetIndex > 0
                        ? `Upload the front photo page of Traveller ${ocrTargetIndex + 1}'s passport.`
                        : 'Upload the front photo page of your passport to begin verification.'}
                    </p>
                  </div>

                  {/* Image quality or wrong page alert */}
                  {passportUploadError && (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-left space-y-2.5">
                      <div className="flex items-center gap-2 text-rose-700 font-bold text-xs sm:text-sm">
                        <AlertCircle size={16} className="flex-shrink-0" />
                        <span>{passportUploadError.message}</span>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => passportFileInputRef.current?.click()}
                          className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 cursor-pointer shadow-2xs"
                        >
                          Upload Again
                        </button>
                        <button
                          type="button"
                          onClick={handleSkipToManualDetails}
                          className="px-3.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold text-xs hover:bg-rose-100 cursor-pointer"
                        >
                          Enter Details Manually
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sensitive Document Collection Privacy Notice */}
                  <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/80 text-left text-xs text-[#082B61] flex items-start gap-2 max-w-md mx-auto">
                    <Shield size={15} className="text-[#2563EB] shrink-0 mt-0.5" />
                    <span>
                      Your passport and photograph are uploaded via encrypted transport to private cloud storage strictly for visa application processing.
                    </span>
                  </div>

                  {/* Upload Dropzone */}
                  <div
                    onClick={() => passportFileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file) handlePassportFrontUpload(file);
                    }}
                    className="border-2 border-dashed border-slate-200 hover:border-[#2563EB] rounded-3xl p-8 sm:p-10 transition-all cursor-pointer group bg-slate-50/50 hover:bg-[#2563EB]/5 max-w-md mx-auto"
                  >
                    <div className="w-14 h-14 rounded-full bg-white border border-slate-200 group-hover:border-[#2563EB]/40 flex items-center justify-center mx-auto text-[#2563EB] shadow-xs transition-transform group-hover:scale-105">
                      <Upload size={24} />
                    </div>
                    <div className="mt-4 space-y-1">
                      <span className="text-sm font-bold text-[#082B61] group-hover:text-[#2563EB] transition-colors block">
                        Upload front / photo page
                      </span>
                      <span className="text-xs text-slate-400 font-medium block">
                        or drag & drop your image or PDF here
                      </span>
                    </div>
                    <div className="mt-4 inline-block text-[11px] font-bold text-slate-500 bg-white border border-slate-200/80 px-3 py-1 rounded-full shadow-2xs">
                      Accepted: PDF / JPG / JPEG / PNG / WEBP
                    </div>
                  </div>

                  {/* Back & Manual Fallback Footer */}
                  <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setCurrentStep(ocrTargetIndex > 0 ? 'travellers' : 'name')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                    >
                      <ArrowLeft size={14} />
                      <span>{ocrTargetIndex > 0 ? 'Back to Travellers' : 'Back'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSkipToManualDetails()}
                      className="text-xs font-semibold text-slate-500 hover:text-[#2563EB] transition-colors cursor-pointer inline-flex items-center gap-1"
                    >
                      Having trouble? <span className="underline">Enter details manually</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ====================================================
                STEP 2B: FRONT OCR PROCESSING ANIMATION
                ==================================================== */}
            {currentStep === 'passport_processing' && (
              <div className="max-w-xl mx-auto py-8 sm:py-10">
                <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
                  
                  {/* Passport Front Preview with Animated Scanning Line */}
                  <div className="relative w-full max-w-sm mx-auto aspect-[16/10] rounded-2xl overflow-hidden border border-slate-200 bg-slate-900 shadow-md">
                    {passportFile?.type === 'application/pdf' || passportFile?.name?.toLowerCase().endsWith('.pdf') ? (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-white gap-2 p-4">
                        <FileText size={42} className="text-[#3B82F6]" />
                        <span className="text-sm font-bold tracking-tight">Passport PDF</span>
                        <span className="text-[11px] text-slate-400 truncate max-w-[200px]">{passportFile.name}</span>
                      </div>
                    ) : passportPreviewUrl ? (
                      <img src={passportPreviewUrl} alt="Passport front preview" className="w-full h-full object-cover opacity-85" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-slate-900 text-slate-400">
                        <FileText size={36} />
                      </div>
                    )}
                    {/* Animated scanning line with blue glow */}
                    <div
                      className="absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#3B82F6] to-transparent shadow-[0_0_14px_#3B82F6]"
                      style={{
                        animation: 'nimuPassportScan 2.2s ease-in-out infinite'
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    {frontDetectedSuccess ? (
                      <div className="space-y-1">
                        <div className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-3.5 py-1 rounded-full text-xs font-bold mb-1">
                          <Check size={14} strokeWidth={3} className="text-emerald-600" />
                          <span>{isPdfPassport(passportFile) ? 'Passport verified' : 'Front side detected'}</span>
                        </div>
                        <h2 className="text-lg sm:text-xl font-black text-[#082B61] tracking-tight">
                          {isPdfPassport(passportFile) ? 'Passport verified' : 'Front side detected'}
                        </h2>
                        <p className="text-xs text-slate-400 font-medium">
                          {isPdfPassport(passportFile) ? 'Opening details review...' : 'Next, flip your passport for the second page...'}
                        </p>
                      </div>
                    ) : (
                      <>
                        <h2 className="text-lg sm:text-xl font-black text-[#082B61] tracking-tight">
                          {isPdfPassport(passportFile) ? 'Reading passport document...' : 'Reading passport photo page...'}
                        </h2>
                        <p className="text-xs text-slate-500 font-medium">
                          Scanning passport fields (typically takes 10–20 seconds)...
                        </p>
                      </>
                    )}
                  </div>

                  {/* Backend Stages Checklist */}
                  <div className="bg-slate-50/70 border border-slate-200/80 rounded-2xl p-4 max-w-sm mx-auto space-y-2.5 text-left">
                    {ocrStages.map((stage) => {
                      const isDone = stage.status === 'completed';
                      const isWarning = stage.status === 'warning';
                      const isInProgress = stage.status === 'in_progress';

                      return (
                        <div key={stage.id} className="flex items-center gap-2.5 text-xs font-semibold">
                          {isDone ? (
                            <CheckCircle2 size={16} className="text-emerald-600 flex-shrink-0" />
                          ) : isWarning ? (
                            <AlertCircle size={16} className="text-amber-500 flex-shrink-0" />
                          ) : isInProgress ? (
                            <span className="w-4 h-4 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin flex-shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-slate-300 ml-0.5 mr-0.5 flex-shrink-0" />
                          )}
                          <span className={isDone ? 'text-slate-700' : isInProgress ? 'text-[#2563EB] font-bold' : 'text-slate-400'}>
                            {stage.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Fallback Action */}
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => handleSkipToManualDetails()}
                      className="text-xs font-semibold text-slate-500 hover:text-[#2563EB] transition-colors cursor-pointer"
                    >
                      Taking too long? <span className="underline">Enter details manually</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ====================================================
                STEP 2C: PASSPORT BACK / SECOND PAGE UPLOAD
                ==================================================== */}
            {currentStep === 'passport_back_upload' && shouldShowBackUploadStep(passportFile, currentStep) && (
              <div className="max-w-xl mx-auto py-8 sm:py-10">
                <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
                  
                  {/* Status header with front confirmed pill */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-center gap-2">
                      <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#2563EB] bg-[#2563EB]/10 px-3 py-1 rounded-full">
                        {ocrTargetIndex > 0 || travellers.length > 1
                          ? `Traveller ${ocrTargetIndex + 1} of ${travellers.length} — Flip Passport`
                          : 'Step 2 of 5 — Flip Passport'}
                      </span>
                      {passportFile && (
                        <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
                          <Check size={12} strokeWidth={3} className="text-emerald-600" />
                          Front Saved
                        </span>
                      )}
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                      Now flip {ocrTargetIndex > 0 ? `Traveller ${ocrTargetIndex + 1}'s` : 'your'} passport
                    </h1>
                    <p className="text-sm sm:text-base text-slate-500 font-medium">
                      Upload the back side / second page
                    </p>
                  </div>

                  {/* Error banner if back page failed detection */}
                  {passportBackUploadError && (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-left space-y-2.5">
                      <div className="flex items-center gap-2 text-rose-700 font-bold text-xs sm:text-sm">
                        <AlertCircle size={16} className="flex-shrink-0" />
                        <span>{passportBackUploadError.message}</span>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => passportBackInputRef.current?.click()}
                          className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 cursor-pointer shadow-2xs"
                        >
                          Upload Again
                        </button>
                        <button
                          type="button"
                          onClick={handleSkipBackPage}
                          className="px-3.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold text-xs hover:bg-rose-100 cursor-pointer"
                        >
                          Enter Details Manually
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Dropzone for Back Page */}
                  <div
                    onClick={() => passportBackInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file) handlePassportBackUpload(file);
                    }}
                    className="border-2 border-dashed border-slate-200 hover:border-[#2563EB] rounded-3xl p-8 sm:p-10 transition-all cursor-pointer group bg-slate-50/50 hover:bg-[#2563EB]/5 max-w-md mx-auto"
                  >
                    <div className="w-14 h-14 rounded-full bg-white border border-slate-200 group-hover:border-[#2563EB]/40 flex items-center justify-center mx-auto text-[#2563EB] shadow-xs transition-transform group-hover:scale-105">
                      <Upload size={24} />
                    </div>
                    <div className="mt-4 space-y-1">
                      <span className="text-sm font-bold text-[#082B61] group-hover:text-[#2563EB] transition-colors block">
                        Upload back / second page
                      </span>
                      <span className="text-xs text-slate-400 font-medium block">
                        or drag & drop your image or PDF here
                      </span>
                    </div>
                    <div className="mt-4 inline-block text-[11px] font-bold text-slate-500 bg-white border border-slate-200/80 px-3 py-1 rounded-full shadow-2xs">
                      Accepted: PDF / JPG / JPEG / PNG / WEBP
                    </div>
                  </div>

                  {/* Back & Skip Footer */}
                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setCurrentStep('passport_upload')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                    >
                      <ArrowLeft size={14} />
                      <span>Back</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSkipBackPage}
                      className="text-xs font-semibold text-slate-500 hover:text-[#2563EB] transition-colors cursor-pointer inline-flex items-center gap-1"
                    >
                      Skip this step
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ====================================================
                STEP 2D: BACK OCR PROCESSING ANIMATION
                ==================================================== */}
            {currentStep === 'passport_back_processing' && (
              <div className="max-w-xl mx-auto py-8 sm:py-10">
                <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm text-center space-y-6">
                  
                  {/* Passport Back Preview with Animated Scanning Line */}
                  <div className="relative w-full max-w-sm mx-auto aspect-[16/10] rounded-2xl overflow-hidden border border-slate-200 bg-slate-900 shadow-md">
                    {passportBackFile?.type === 'application/pdf' || passportBackFile?.name?.toLowerCase().endsWith('.pdf') ? (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-white gap-2 p-4">
                        <FileText size={42} className="text-[#3B82F6]" />
                        <span className="text-sm font-bold tracking-tight">Passport PDF</span>
                        <span className="text-[11px] text-slate-400 truncate max-w-[200px]">{passportBackFile.name}</span>
                      </div>
                    ) : passportBackPreviewUrl ? (
                      <img src={passportBackPreviewUrl} alt="Passport back preview" className="w-full h-full object-cover opacity-85" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-slate-900 text-slate-400">
                        <FileText size={36} />
                      </div>
                    )}
                    {/* Animated scanning line with blue glow */}
                    <div
                      className="absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#3B82F6] to-transparent shadow-[0_0_14px_#3B82F6]"
                      style={{
                        animation: 'nimuPassportScan 2.2s ease-in-out infinite'
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <h2 className="text-lg sm:text-xl font-black text-[#082B61] tracking-tight">
                      Processing back page...
                    </h2>
                    <p className="text-xs text-slate-400 font-medium">
                      Verifying passport details...
                    </p>
                  </div>

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={handleSkipBackPage}
                      className="text-xs font-semibold text-slate-400 hover:text-[#2563EB] transition-colors cursor-pointer"
                    >
                      Taking too long? <span className="underline">Skip to review</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ====================================================
                STEP 4: REVIEW AUTO-FILLED PASSPORT DETAILS
                ==================================================== */}
            {currentStep === 'passport_review' && (() => {
              const reqMonths = Number(destination?.passportValidityRequiredMonths) > 0
                ? Number(destination.passportValidityRequiredMonths)
                : 0;
              const validityCheck = validateMinimumPassportValidity(
                ocrExtractedData.expiryDate,
                null,
                reqMonths
              );
              const applicantAge = calculateAge(ocrExtractedData.dateOfBirth);
              const reviewInputCls = (hasErr, extra = '') =>
                `w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold text-[#082B61] focus:outline-none transition-all ${
                  hasErr
                    ? 'border-red-400 bg-red-50/15 focus:border-red-500 focus:ring-2 focus:ring-red-100'
                    : 'border-slate-200 bg-white focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]/20'
                } ${extra}`;

              return (
                <div className="max-w-4xl mx-auto py-8 sm:py-10">
                  <div className="bg-white rounded-3xl p-6 sm:p-10 border border-slate-200/90 shadow-sm space-y-7">
                    
                    {/* Header */}
                    <div className="text-left space-y-1.5">
                      <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#2563EB] bg-[#2563EB]/10 px-3 py-1 rounded-full">
                        {ocrTargetIndex > 0 || travellers.length > 1
                          ? `Traveller ${ocrTargetIndex + 1} of ${travellers.length} — Passport Review`
                          : 'Step 3 of 5'}
                      </span>
                      <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                        {ocrTargetIndex > 0 ? `Passport details — Traveller ${ocrTargetIndex + 1}` : 'Passport details'}
                      </h1>
                      <p className="text-xs sm:text-sm text-slate-500 font-medium">
                        Please review your passport details and complete any missing information.
                      </p>
                    </div>


                    {/* Degraded / Manual Fallback Notice inside Passport Review */}
                    {(passportUploadError?.type === 'ocr_unavailable' || passportBackUploadError?.type === 'ocr_unavailable') && (
                      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-left flex items-start gap-3">
                        <AlertCircle size={18} className="text-amber-600 flex-shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-900 space-y-0.5">
                          <span className="font-bold block">Automatic scanning paused — scan saved safely</span>
                          <p className="font-medium text-amber-800">
                            {passportUploadError?.message || passportBackUploadError?.message}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Front + Back Consistency Mismatch Warning (Requirement 2) */}
                    {consistencyMismatches.length > 0 && (
                      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-left space-y-2.5">
                        <div className="flex items-center gap-1.5 font-bold text-amber-800 text-xs sm:text-sm">
                          <AlertCircle size={16} className="flex-shrink-0" />
                          <span>Some passport details could not be matched.</span>
                        </div>
                        <div className="space-y-2">
                          {consistencyMismatches.map((m, idx) => (
                            <div key={idx} className="p-3 rounded-xl bg-white border border-amber-200 text-xs text-slate-700 space-y-1">
                              <span className="font-bold text-[#082B61]">{m.label || m.field} discrepancy:</span>
                              <div className="flex flex-wrap gap-4 text-[11px]">
                                <span>Front extracted: <strong className="text-[#082B61]">{m.frontValue || '—'}</strong></span>
                                <span>Back extracted: <strong className="text-[#082B61]">{m.backValue || '—'}</strong></span>
                              </div>
                            </div>
                          ))}
                        </div>
                        <p className="text-[11px] text-amber-700 font-medium">
                          Please verify the values in the fields below and correct them manually if needed.
                        </p>
                      </div>
                    )}

                    {/* Two-Column Review Layout: LEFT = Passport Images, RIGHT = Extracted Form */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-left">
                      
                      {/* LEFT: Passport Images Cards */}
                      <div className="lg:col-span-4 space-y-4">
                        <span className="text-xs font-extrabold uppercase tracking-wider text-slate-400 block border-b border-slate-100 pb-2">
                          Uploaded Passport
                        </span>

                        {/* Front Page Card */}
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-[#082B61]">Front / Photo Page</span>
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                              ✓ Attached
                            </span>
                          </div>
                          <div className="w-full aspect-[16/10] rounded-xl overflow-hidden border border-slate-200 bg-slate-900 shadow-2xs">
                            {isPdfPassport(passportFile) ? (
                              <div className="w-full h-full flex flex-col items-center justify-center text-white gap-1.5 p-3">
                                <FileText size={28} className="text-[#3B82F6]" />
                                <span className="text-[11px] font-bold">PDF Passport Attached</span>
                                <span className="text-[10px] text-slate-400 truncate max-w-[170px]">{passportFile?.name}</span>
                              </div>
                            ) : passportPreviewUrl ? (
                              <img src={passportPreviewUrl} alt="Passport Front" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-500 text-xs">No preview</div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => passportFileInputRef.current?.click()}
                            className="w-full py-1.5 px-3 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] text-xs font-bold text-slate-600 hover:text-[#2563EB] transition-colors cursor-pointer shadow-2xs"
                          >
                            Change Front Document
                          </button>
                        </div>

                        {/* Back Page Card */}
                        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-[#082B61]">Back / Second Page</span>
                            {passportBackFile ? (
                              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                ✓ Attached
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                                Optional
                              </span>
                            )}
                          </div>
                          <div className="w-full aspect-[16/10] rounded-xl overflow-hidden border border-slate-200 bg-slate-900 shadow-2xs">
                            {isPdfPassport(passportBackFile) ? (
                              <div className="w-full h-full flex flex-col items-center justify-center text-white gap-1.5 p-3">
                                <FileText size={26} className="text-[#3B82F6]" />
                                <span className="text-[11px] font-bold">PDF Back Page</span>
                                <span className="text-[10px] text-slate-400 truncate max-w-[170px]">{passportBackFile?.name}</span>
                              </div>
                            ) : passportBackPreviewUrl ? (
                              <img src={passportBackPreviewUrl} alt="Passport Back" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                                <FileText size={20} />
                                <span>No back page</span>
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => passportBackInputRef.current?.click()}
                            className="w-full py-1.5 px-3 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] text-xs font-bold text-slate-600 hover:text-[#2563EB] transition-colors cursor-pointer shadow-2xs"
                          >
                            {passportBackFile ? 'Change Back Document' : '+ Upload Back Page'}
                          </button>
                        </div>
                      </div>

                      {/* RIGHT: Extracted Editable Details */}
                      <div className="lg:col-span-8 space-y-6">
                        
                        {/* Section 1: Personal Details */}
                        <div className="space-y-4">
                          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-100 pb-2">
                            Personal Details
                          </h2>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {/* Full Name */}
                            <div className="sm:col-span-2 space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Full name<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.fullName}
                                onChange={(e) => handleReviewFieldChange('fullName', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('fullName')}
                                placeholder="e.g. Rahul Sharma"
                                className={reviewInputCls(Boolean(ocrReviewErrors.fullName))}
                              />
                              {ocrReviewErrors.fullName && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.fullName}</p>
                              )}
                            </div>

                            {/* Date of Birth with Calculated Age */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Date of birth<span className="text-rose-500 ml-0.5">*</span>
                                {applicantAge !== null && (
                                  <span className="text-[11px] font-semibold text-slate-500 ml-1.5 font-normal">
                                    ({applicantAge} yrs old)
                                  </span>
                                )}
                              </label>
                              <input
                                type="date"
                                max={new Date().toISOString().split('T')[0]}
                                value={ocrExtractedData.dateOfBirth}
                                onChange={(e) => handleReviewFieldChange('dateOfBirth', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('dateOfBirth')}
                                className={reviewInputCls(Boolean(ocrReviewErrors.dateOfBirth))}
                              />
                              {ocrReviewErrors.dateOfBirth && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.dateOfBirth}</p>
                              )}
                            </div>

                            {/* Gender */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Gender<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <select
                                value={ocrExtractedData.gender || ''}
                                onChange={(e) => handleReviewFieldChange('gender', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('gender')}
                                className={reviewInputCls(Boolean(ocrReviewErrors.gender), 'cursor-pointer')}
                              >
                                <option value="">Select gender</option>
                                <option value="Male">Male</option>
                                <option value="Female">Female</option>
                                <option value="Other">Other</option>
                              </select>
                              {ocrReviewErrors.gender && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.gender}</p>
                              )}
                            </div>

                            {/* Nationality */}
                            <div className="sm:col-span-2 space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Nationality<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.nationality || ''}
                                onChange={(e) => handleReviewFieldChange('nationality', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('nationality')}
                                placeholder="e.g. Indian"
                                className={reviewInputCls(Boolean(ocrReviewErrors.nationality))}
                              />
                              {ocrReviewErrors.nationality && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.nationality}</p>
                              )}
                            </div>

                            {/* Father's Name (Optional) */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Father&apos;s / Guardian&apos;s Name
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.fatherName}
                                onChange={(e) => handleReviewFieldChange('fatherName', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('fatherName')}
                                placeholder="Optional"
                                className={reviewInputCls(Boolean(ocrReviewErrors.fatherName))}
                              />
                              {ocrReviewErrors.fatherName && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.fatherName}</p>
                              )}
                            </div>

                            {/* Mother's Name (Optional) */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Mother&apos;s Name
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.motherName}
                                onChange={(e) => handleReviewFieldChange('motherName', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('motherName')}
                                placeholder="Optional"
                                className={reviewInputCls(Boolean(ocrReviewErrors.motherName))}
                              />
                              {ocrReviewErrors.motherName && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.motherName}</p>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Section 2: Passport Details */}
                        <div className="space-y-4 pt-2">
                          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-100 pb-2">
                            Passport Details
                          </h2>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {/* Passport Number */}
                            <div className="sm:col-span-2 space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Passport number<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.passportNumber}
                                onChange={(e) => handleReviewFieldChange('passportNumber', e.target.value.toUpperCase())}
                                onBlur={() => handleReviewFieldBlur('passportNumber')}
                                placeholder="e.g. Z9876543"
                                className={reviewInputCls(Boolean(ocrReviewErrors.passportNumber), 'uppercase')}
                              />
                              {ocrReviewErrors.passportNumber && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.passportNumber}</p>
                              )}
                            </div>

                            {/* Date of Issue */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Date of issue<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="date"
                                max={new Date().toISOString().split('T')[0]}
                                value={ocrExtractedData.issueDate}
                                onChange={(e) => handleReviewFieldChange('issueDate', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('issueDate')}
                                className={reviewInputCls(Boolean(ocrReviewErrors.issueDate))}
                              />
                              {ocrReviewErrors.issueDate && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.issueDate}</p>
                              )}
                            </div>

                            {/* Date of Expiry */}
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Date of expiry<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="date"
                                value={ocrExtractedData.expiryDate}
                                onChange={(e) => handleReviewFieldChange('expiryDate', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('expiryDate')}
                                className={reviewInputCls(Boolean(ocrReviewErrors.expiryDate))}
                              />
                              {ocrReviewErrors.expiryDate && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.expiryDate}</p>
                              )}
                            </div>

                            {/* Place of Issue */}
                            <div className="sm:col-span-2 space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Place of issue<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                              <input
                                type="text"
                                value={ocrExtractedData.placeOfIssue || ''}
                                onChange={(e) => handleReviewFieldChange('placeOfIssue', e.target.value)}
                                onBlur={() => handleReviewFieldBlur('placeOfIssue')}
                                placeholder="e.g. Amritsar"
                                className={reviewInputCls(Boolean(ocrReviewErrors.placeOfIssue))}
                              />
                              {ocrReviewErrors.placeOfIssue && (
                                <p className="text-[11px] font-semibold text-red-600">{ocrReviewErrors.placeOfIssue}</p>
                              )}
                            </div>

                            {/* Permanent Address (Optional) */}
                            <div className="sm:col-span-2 space-y-1.5">
                              <label className="text-xs font-bold text-[#082B61] block">
                                Permanent Address
                              </label>
                              <textarea
                                rows={2}
                                value={ocrExtractedData.address || ''}
                                onChange={(e) => handleReviewFieldChange('address', e.target.value)}
                                placeholder="Optional"
                                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-[#082B61] focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]/20 focus:outline-none resize-none"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Cross-field date rule error */}
                        {ocrReviewErrors.dateRule && (
                          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700 flex items-center gap-2">
                            <AlertCircle size={16} className="flex-shrink-0" />
                            <span>{ocrReviewErrors.dateRule}</span>
                          </div>
                        )}

                        {/* Minimum Passport Validity Warning */}
                        {!validityCheck.isValid && ocrExtractedData.expiryDate && !ocrReviewErrors.expiryDate && (
                          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 flex items-center gap-2.5">
                            <AlertCircle size={16} className="flex-shrink-0 text-amber-600" />
                            <span>{validityCheck.warning}</span>
                          </div>
                        )}

                      </div>
                    </div>

                    {/* Actions */}
                    <div className="pt-4 flex items-center justify-between gap-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setCurrentStep('passport_upload')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Back</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleConfirmPassportReview}
                        className="py-3 px-7 sm:px-8 rounded-full bg-[#2563EB] hover:bg-[#1d4ed8] text-white font-bold text-xs sm:text-sm shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2"
                      >
                        <span>Looks correct — Continue</span>
                        <ArrowRight size={16} />
                      </button>
                    </div>

                    <style>{`
                      @keyframes nimuPassportScan {
                        0% { top: 4%; opacity: 0.9; }
                        50% { top: 92%; opacity: 1; }
                        100% { top: 4%; opacity: 0.9; }
                      }
                    `}</style>
                  </div>
                </div>
              );
            })()}

            {/* ====================================================
                STEP 1.5: PASSPORT-SIZE PHOTOGRAPH (Simplified Mandatory Upload)
                ==================================================== */}
            {currentStep === 'passport_photo' && (
              <PassportPhotoUploadCard
                travellerLabel={
                  ocrTargetIndex > 0 || travellers.length > 1
                    ? `Traveller ${ocrTargetIndex + 1} of ${travellers.length} — Photograph`
                    : ''
                }
                isMandatory={isPhotoMandatory}
                photoFile={passportPhotoFile}
                previewUrl={passportPhotoPreviewUrl}
                isUploading={isUploadingPassportPhoto}
                validation={passportPhotoValidation}
                uploadedDoc={passportPhotoDoc}
                error={passportPhotoError}
                onUpload={handlePassportPhotoUpload}
                onRetry={() => passportPhotoFile && handlePassportPhotoUpload(passportPhotoFile)}
                onConfirm={handleConfirmPassportPhoto}
                onBack={() => setCurrentStep('passport_review')}
              />
            )}

            {/* ====================================================
                STEP 2: TRAVELLERS (Existing Interactive Form)
                ==================================================== */}
            {currentStep === 'travellers' && (
              <div className="space-y-6">
                
                {/* Heading Area */}
                <div className="space-y-1 text-left pt-1">
                  <h1 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
                    Traveller Details
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 font-medium">
                    Tell us a few details about the traveller.
                  </p>
                </div>

                {/* Central Traveller Card */}
                <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-7 transition-all">
                  
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div>
                      <span className="text-[10px] font-extrabold text-[#2563EB] uppercase tracking-wider block">
                        {activeIndex === 0 ? 'Primary Applicant' : `Applicant ${activeIndex + 1}`}
                      </span>
                      <h2 className="text-base sm:text-lg font-black text-[#082B61] tracking-tight mt-0.5">
                        Traveller {activeIndex + 1}
                        {activeTraveller.firstName && ` — ${activeTraveller.firstName} ${activeTraveller.lastName || ''}`}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => startTravellerPassportFlow(activeTraveller.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#2563EB] bg-slate-50 hover:bg-blue-50/40 text-xs font-bold text-[#2563EB] transition-colors cursor-pointer"
                    >
                      <Upload size={13} />
                      <span>{activeTraveller.docs?.passport || activeTraveller.passportNumber ? 'Re-scan Passport' : 'Upload Passport'}</span>
                    </button>
                  </div>

                  {/* Section 1: Personal Information */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100/70">
                      <h3 className="text-sm font-black text-[#082B61]">Personal Information</h3>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                      {/* First Name */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          First Name<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_firstName`] = el)}
                            type="text"
                            placeholder=""
                            value={activeTraveller.firstName}
                            onChange={(e) => handleFieldChange('firstName', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_firstName`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium transition-all focus:outline-none ${getFieldStyleClass(activeTraveller, 'firstName', activeIndex === 0)}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_firstName`]) && getFieldError(activeTraveller, 'firstName', activeIndex === 0) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_firstName`]) && getFieldError(activeTraveller, 'firstName', activeIndex === 0) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'firstName', activeIndex === 0)}
                          </span>
                        )}
                      </div>

                      {/* Last Name */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Last Name
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_lastName`] = el)}
                            type="text"
                            placeholder=""
                            value={activeTraveller.lastName}
                            onChange={(e) => handleFieldChange('lastName', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_lastName`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium transition-all focus:outline-none ${getFieldStyleClass(activeTraveller, 'lastName', activeIndex === 0)}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_lastName`]) && getFieldError(activeTraveller, 'lastName', activeIndex === 0) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_lastName`]) && getFieldError(activeTraveller, 'lastName', activeIndex === 0) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'lastName', activeIndex === 0)}
                          </span>
                        )}
                      </div>

                      {/* Date of Birth */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Date of Birth<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_dob`] = el)}
                            type="date"
                            placeholder=""
                            max={new Date().toISOString().split('T')[0]}
                            value={activeTraveller.dob}
                            onChange={(e) => handleFieldChange('dob', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_dob`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                              activeTraveller,
                              'dob',
                              activeIndex === 0
                            )}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_dob`]) && getFieldError(activeTraveller, 'dob', activeIndex === 0) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_dob`]) && getFieldError(activeTraveller, 'dob', activeIndex === 0) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'dob', activeIndex === 0)}
                          </span>
                        )}
                      </div>

                      {/* Gender */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Gender<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <select
                          ref={(el) => (fieldRefs.current[`${effectiveActiveId}_gender`] = el)}
                          value={activeTraveller.gender || ''}
                          onChange={(e) => handleFieldChange('gender', e.target.value)}
                          onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_gender`]: true }))}
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] focus:outline-none transition-all ${getFieldStyleClass(
                            activeTraveller,
                            'gender',
                            activeIndex === 0
                          )}`}
                        >
                          <option value="">Select gender</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Other">Other</option>
                        </select>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_gender`]) && getFieldError(activeTraveller, 'gender', activeIndex === 0) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'gender', activeIndex === 0)}
                          </span>
                        )}
                      </div>

                      {/* Nationality */}
                      <div className="sm:col-span-2">
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Nationality<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <select
                          ref={(el) => (fieldRefs.current[`${effectiveActiveId}_nationality`] = el)}
                          value={activeTraveller.nationality || ''}
                          onChange={(e) => handleFieldChange('nationality', e.target.value)}
                          onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_nationality`]: true }))}
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] focus:outline-none transition-all ${getFieldStyleClass(
                            activeTraveller,
                            'nationality',
                            activeIndex === 0
                          )}`}
                        >
                          <option value="">Select nationality</option>
                          <option value="Indian">Indian</option>
                          <option value="Emirati">Emirati</option>
                          <option value="British">British</option>
                          <option value="American">American</option>
                          <option value="Canadian">Canadian</option>
                          <option value="Australian">Australian</option>
                          <option value="Singaporean">Singaporean</option>
                          <option value="German">German</option>
                          <option value="French">French</option>
                          {activeTraveller.nationality &&
                            !['Indian', 'Emirati', 'British', 'American', 'Canadian', 'Australian', 'Singaporean', 'German', 'French', 'Other'].includes(activeTraveller.nationality) && (
                              <option value={activeTraveller.nationality}>{activeTraveller.nationality}</option>
                            )}
                          <option value="Other">Other Nationality</option>
                        </select>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_nationality`]) && getFieldError(activeTraveller, 'nationality', activeIndex === 0) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'nationality', activeIndex === 0)}
                          </span>
                        )}
                      </div>

                      {/* Contact details if Primary Traveller */}
                      {activeIndex === 0 && (
                        <>
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <label className="text-xs font-bold text-[#082B61] block leading-none">
                                Email Address<span className="text-rose-500 ml-0.5">*</span>
                              </label>
                            </div>
                            <div className="relative">
                              <input
                                ref={(el) => (fieldRefs.current[`${effectiveActiveId}_email`] = el)}
                                type="email"
                                placeholder="name@example.com"
                                value={activeTraveller.email}
                                onChange={(e) => {
                                  handleFieldChange('email', e.target.value);
                                }}
                                onBlur={() => {
                                  setBlurredEmailMap((prev) => ({ ...prev, [effectiveActiveId]: true }));
                                }}
                                className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                                  activeTraveller,
                                  'email',
                                  true
                                )}`}
                              />
                              {(submittedAttempted || blurredEmailMap[effectiveActiveId]) && getFieldError(activeTraveller, 'email', true) && (
                                <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              )}
                            </div>
                            {(submittedAttempted || blurredEmailMap[effectiveActiveId]) && getFieldError(activeTraveller, 'email', true) && (
                              <span className="text-[11px] font-medium text-red-600 mt-1 block">
                                {getFieldError(activeTraveller, 'email', true)}
                              </span>
                            )}
                          </div>

                          <div>
                            <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                              Phone Number<span className="text-rose-500 ml-0.5">*</span>
                            </label>
                            <div className="relative">
                              <input
                                ref={(el) => (fieldRefs.current[`${effectiveActiveId}_phone`] = el)}
                                type="tel"
                                inputMode="numeric"
                                maxLength={10}
                                placeholder="Enter 10-digit phone number"
                                value={activeTraveller.phone}
                                onChange={(e) => {
                                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 10);
                                  handleFieldChange('phone', digitsOnly);
                                  // Invalidate previous OTP session if phone changes
                                  if (otpSessionPhone && otpSessionPhone !== digitsOnly) {
                                    setOtpSessionPhone('');
                                    setOtpValue('');
                                    setOtpError('');
                                  }
                                }}
                                onBlur={() => {
                                  setBlurredPhoneMap((prev) => ({ ...prev, [effectiveActiveId]: true }));
                                }}
                                className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                                  activeTraveller,
                                  'phone',
                                  true
                                )}`}
                              />
                              {(submittedAttempted || blurredPhoneMap[effectiveActiveId]) && getFieldError(activeTraveller, 'phone', true) && (
                                <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              )}
                            </div>
                            {(submittedAttempted || blurredPhoneMap[effectiveActiveId]) && getFieldError(activeTraveller, 'phone', true) && (
                              <span className="text-[11px] font-medium text-red-600 mt-1 block">
                                {getFieldError(activeTraveller, 'phone', true)}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Section 2: Passport Information */}
                  <div className="space-y-4 pt-6 border-t border-slate-100">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100/70">
                      <h3 className="text-sm font-black text-[#082B61]">Passport Information</h3>
                      <span className="text-[11px] text-slate-400 font-medium hidden sm:inline">
                        {Number(destination?.passportValidityRequiredMonths) > 0
                          ? `Passport must be valid for at least ${destination.passportValidityRequiredMonths} months`
                          : 'Passport must be valid for travel'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                      {/* Passport Number */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Passport Number<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_passportNumber`] = el)}
                            type="text"
                            placeholder=""
                            value={activeTraveller.passportNumber}
                            onChange={(e) =>
                              handleFieldChange('passportNumber', e.target.value.toUpperCase())
                            }
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_passportNumber`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-mono font-bold uppercase text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                              activeTraveller,
                              'passportNumber',
                              false
                            )}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_passportNumber`]) && getFieldError(activeTraveller, 'passportNumber', false) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_passportNumber`]) && getFieldError(activeTraveller, 'passportNumber', false) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'passportNumber', false)}
                          </span>
                        )}
                      </div>

                      {/* Place of Issue */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Place of Issue<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_placeOfIssue`] = el)}
                            type="text"
                            placeholder=""
                            value={activeTraveller.placeOfIssue}
                            onChange={(e) => handleFieldChange('placeOfIssue', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_placeOfIssue`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                              activeTraveller,
                              'placeOfIssue',
                              false
                            )}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_placeOfIssue`]) && getFieldError(activeTraveller, 'placeOfIssue', false) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_placeOfIssue`]) && getFieldError(activeTraveller, 'placeOfIssue', false) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'placeOfIssue', false)}
                          </span>
                        )}
                      </div>

                      {/* Issue Date */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Passport Issue Date<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_issueDate`] = el)}
                            type="date"
                            placeholder=""
                            max={new Date().toISOString().split('T')[0]}
                            value={activeTraveller.issueDate}
                            onChange={(e) => handleFieldChange('issueDate', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_issueDate`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                              activeTraveller,
                              'issueDate',
                              false
                            )}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_issueDate`]) && getFieldError(activeTraveller, 'issueDate', false) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_issueDate`]) && getFieldError(activeTraveller, 'issueDate', false) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'issueDate', false)}
                          </span>
                        )}
                      </div>

                      {/* Expiry Date */}
                      <div>
                        <label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">
                          Passport Expiry Date<span className="text-rose-500 ml-0.5">*</span>
                        </label>
                        <div className="relative">
                          <input
                            ref={(el) => (fieldRefs.current[`${effectiveActiveId}_expiryDate`] = el)}
                            type="date"
                            placeholder=""
                            value={activeTraveller.expiryDate}
                            onChange={(e) => handleFieldChange('expiryDate', e.target.value)}
                            onBlur={() => setBlurredTravellerFields((prev) => ({ ...prev, [`${effectiveActiveId}_expiryDate`]: true }))}
                            className={`w-full px-3.5 py-2.5 pr-9 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${getFieldStyleClass(
                              activeTraveller,
                              'expiryDate',
                              false
                            )}`}
                          />
                          {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_expiryDate`]) && getFieldError(activeTraveller, 'expiryDate', false) && (
                            <AlertCircle size={15} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          )}
                        </div>
                        {(submittedAttempted || blurredTravellerFields[`${effectiveActiveId}_expiryDate`]) && getFieldError(activeTraveller, 'expiryDate', false) && (
                          <span className="text-[11px] font-medium text-red-600 mt-1 block">
                            {getFieldError(activeTraveller, 'expiryDate', false)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                </div>

                {/* Below current traveller: + Add another traveller */}
                {travellers.length < 8 && (
                  <div className="flex items-center justify-center pt-1">
                    <button
                      type="button"
                      onClick={handleAddTraveller}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-dashed border-[#2563EB]/40 hover:border-[#2563EB] bg-blue-50/20 hover:bg-blue-50/50 text-xs font-bold text-[#2563EB] transition-all cursor-pointer shadow-xs"
                    >
                      <Plus size={14} />
                      <span>+ Add another traveller</span>
                    </button>
                  </div>
                )}

                {/* Additional Information & Previous Visa Refusal Card */}
                <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-6">
                  
                  {/* Previous Visa Refusal Question (Country-Specific) */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-black text-[#082B61]">Previous Visa Refusal</h3>
                        <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                          Country-specific declaration for your application
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold text-[#082B61] block">
                        Have you previously had a visa refused for {displayName}? *
                      </label>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setPreviousVisaRefusal(false)}
                          className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            !previousVisaRefusal
                              ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          No
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviousVisaRefusal(true)}
                          className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            previousVisaRefusal
                              ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          Yes
                        </button>
                      </div>
                    </div>

                    {previousVisaRefusal && (
                      <div className="pt-2 space-y-1.5 animate-in fade-in duration-200">
                        <label className="text-xs font-bold text-[#082B61] block leading-none">
                          Please tell us about the previous visa refusal *
                        </label>
                        <span className="text-[11px] text-slate-400 font-medium block">
                          Provide details such as approximate date, reason given, or application reference
                        </span>
                        <textarea
                          rows={3}
                          value={previousVisaRefusalReason}
                          onChange={(e) => {
                            setPreviousVisaRefusalReason(e.target.value);
                            if (previousRefusalError) setPreviousRefusalError('');
                          }}
                          placeholder="Provide details about the previous refusal..."
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 focus:outline-none resize-none ${
                            previousRefusalError ? 'border-red-400 bg-red-50/20' : 'border-slate-200'
                          }`}
                        />
                        {previousRefusalError && (
                          <span className="text-[11px] font-medium text-red-600 block">
                            {previousRefusalError}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Additional Information (Optional) */}
                  <div className="space-y-3 pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-black text-[#082B61]">Additional Information</h3>
                        <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                          Optional notes or information for your visa application
                        </p>
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                        Optional
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#082B61] block leading-none">
                        Is there anything else you'd like us to know about your application?
                      </label>
                      <span className="text-[11px] text-slate-400 font-medium block">
                        Provide any additional context or details you wish to share with the visa team
                      </span>
                      <textarea
                        rows={3}
                        value={additionalInformation}
                        onChange={(e) => setAdditionalInformation(e.target.value)}
                        placeholder="Type any additional information or comments here..."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-[#082B61] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 focus:outline-none resize-none"
                      />
                    </div>
                  </div>

                </div>

                {/* Bottom Navigation in page */}
                <div className="flex items-center justify-between pt-6 border-t border-slate-200/80">
                  <Link
                    to={`/visa/${destination.id}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors"
                  >
                    <ArrowLeft size={14} />
                    <span>Back</span>
                  </Link>

                  <button
                    type="button"
                    onClick={handleContinueClick}
                    className="inline-flex items-center gap-2 px-7 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight size={15} strokeWidth={2.5} />
                  </button>
                </div>

              </div>
            )}

                {/* ====================================================
                    STEP 2: DOCUMENTS (Minimal, Friendly Document Upload)
                    ==================================================== */}
                {currentStep === 'documents' && (
                  <div className="space-y-6">
                    
                    {/* Heading Area */}
                    <div className="space-y-1 text-left pt-1">
                      <h1 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
                        Documents
                      </h1>
                      <p className="text-xs sm:text-sm text-slate-500 font-medium">
                        Attach required documents for {activeTraveller.firstName ? `${activeTraveller.firstName} ${activeTraveller.lastName || ''}`.trim() : `Traveller ${activeIndex + 1}`}.
                      </p>
                    </div>

                    {/* Multi-Traveller Switcher (Clean Stack/Grid) */}
                    {travellers.length > 1 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {travellers.map((t, index) => {
                          const isSelected = t.id === effectiveActiveId;
                          const hasName = t.firstName.trim().length > 0;
                          const travellerLabel = hasName ? `${t.firstName} ${t.lastName || ''}`.trim() : `Traveller ${index + 1}`;
                          const dStatus = getDocsStatus(t);
                          const hasDocErrors = submittedAttempted && !dStatus.completed;

                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setActiveTravellerId(t.id)}
                              className={`p-4 rounded-2xl border text-left transition-all cursor-pointer select-none flex items-center justify-between gap-3 ${
                                isSelected
                                  ? 'bg-[#F5F9FF] border-[#2563EB] ring-2 ring-[#2563EB]/20 shadow-xs'
                                  : hasDocErrors
                                  ? 'bg-red-50/20 border-red-300 hover:border-red-400'
                                  : dStatus.completed
                                  ? 'bg-emerald-50/20 border-emerald-300/80 hover:border-emerald-400'
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="min-w-0">
                                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block mb-0.5">
                                  Traveller {index + 1}
                                </span>
                                <div className={`text-xs sm:text-sm font-black truncate ${isSelected ? 'text-[#2563EB]' : 'text-[#082B61]'}`}>
                                  {travellerLabel}
                                </div>
                              </div>

                              <div className="flex-shrink-0">
                                {dStatus.completed ? (
                                  <span className="text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full text-[11px] font-bold border border-emerald-200/60 flex items-center gap-1">
                                    <Check size={12} strokeWidth={3} />
                                    <span>Documents complete</span>
                                  </span>
                                ) : hasDocErrors ? (
                                  <span className="text-red-600 bg-red-50 px-2.5 py-1 rounded-full text-[11px] font-bold border border-red-200/60 flex items-center gap-1">
                                    <AlertCircle size={12} />
                                    <span>{dStatus.missingMandatoryDocs?.length || (requiredDocs.length - dStatus.count)} required</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-500 bg-slate-50 px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200/60">
                                    {dStatus.missingMandatoryDocs?.length || (requiredDocs.length - dStatus.count)} {(dStatus.missingMandatoryDocs?.length || (requiredDocs.length - dStatus.count)) === 1 ? 'document' : 'documents'} required
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Shared Application Documents (uploaded once for all travellers) */}
                    {requiredDocs.some((d) => d.isShared && d.isConditionallyActive !== false) && (
                      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-4">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                          <div>
                            <span className="text-[10px] font-extrabold text-[#2563EB] uppercase tracking-wider block">
                              Application-Wide Documents
                            </span>
                            <h2 className="text-base sm:text-lg font-black text-[#082B61] tracking-tight mt-0.5">
                              Shared Documents (Applies to all travellers)
                            </h2>
                          </div>
                        </div>

                        <div className="space-y-4">
                          {requiredDocs
                            .filter((d) => d.isShared && d.isConditionallyActive !== false)
                            .map((doc) => {
                              const docData = sharedDocs?.[doc.id] || null;
                              const isUploading = uploadingProgress[`SHARED_${doc.id}`] !== undefined;
                              const uploadPct = uploadingProgress[`SHARED_${doc.id}`] || 0;
                              const isError = Boolean(docData?.error);
                              const isUploaded = Boolean(docData?.name && !docData?.error && !isUploading);
                              const isRequired = doc.required !== false;
                              const hasFieldError = submittedAttempted && isRequired && (!docData || isError);

                              return (
                                <div
                                  key={`shared_${doc.id}`}
                                  ref={(el) => (docCardRefs.current[`SHARED_${doc.id}`] = el)}
                                  className={`rounded-2xl p-5 border transition-all ${
                                    isError || hasFieldError
                                      ? 'border-red-400 bg-red-50/15 ring-1 ring-red-300/40'
                                      : isUploaded
                                      ? 'border-emerald-300 bg-emerald-50/15 ring-1 ring-emerald-300/40'
                                      : isUploading
                                      ? 'border-[#2563EB]/40 bg-[#F5F9FF]'
                                      : 'border-slate-200/90 bg-white hover:border-slate-300'
                                  }`}
                                >
                                  <input
                                    type="file"
                                    ref={(el) => (docInputRefs.current[`SHARED_${doc.id}`] = el)}
                                    accept={doc.acceptedFormats?.map((f) => '.' + f.toLowerCase()).join(',') || '.pdf,.jpg,.jpeg,.png'}
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) {
                                        handleProcessSelectedFile(effectiveActiveId, doc.id, file);
                                      }
                                      e.target.value = '';
                                    }}
                                  />

                                  {isUploading ? (
                                    <div className="space-y-2 py-2 text-center">
                                      <div className="flex items-center justify-center gap-2 text-xs font-bold text-[#2563EB]">
                                        <RefreshCw size={15} className="animate-spin" />
                                        <span>Uploading {doc.title}... {uploadPct}%</span>
                                      </div>
                                    </div>
                                  ) : isUploaded ? (
                                    <div className="flex items-center justify-between gap-3">
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <FileText size={18} className="text-emerald-600 flex-shrink-0" />
                                        <div className="min-w-0">
                                          <span className="text-xs font-black text-[#082B61] block">{doc.title}</span>
                                          <span className="text-[11px] text-slate-500 truncate block">
                                            {docData.name} • {docData.size} • {docData.uploadedAt || 'Uploaded'}
                                          </span>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-2 flex-shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => handleTriggerFileSelect('SHARED', doc.id)}
                                          className="px-3 py-1.5 rounded-lg border border-slate-200 hover:border-[#2563EB] bg-white text-xs font-bold text-[#2563EB] cursor-pointer"
                                        >
                                          Replace
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveDoc('SHARED', doc.id)}
                                          className="text-slate-400 hover:text-red-500 p-1.5 rounded-lg cursor-pointer"
                                          title="Remove file"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                      <div>
                                        <div className="flex items-center gap-2">
                                          <h4 className="text-xs sm:text-sm font-black text-[#082B61]">{doc.title}</h4>
                                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                            isRequired ? 'text-red-600 bg-red-50 border-red-200/80' : 'text-slate-500 bg-slate-100 border-slate-200'
                                          }`}>
                                            {isRequired ? 'Required' : 'Optional'}
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-slate-400 font-medium mt-0.5">{doc.subtitle}</p>
                                        {isError && (
                                          <p className="text-[11px] font-semibold text-red-600 mt-1">{docData.error}</p>
                                        )}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleTriggerFileSelect('SHARED', doc.id)}
                                        className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] text-xs font-bold text-[#082B61] shadow-2xs transition-all cursor-pointer flex-shrink-0"
                                      >
                                        {isError ? 'Replace' : 'Choose File'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    {/* Central Document Card for Active Traveller */}
                    <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-6">
                      
                      {/* Section Header */}
                      <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                        <div>
                          <span className="text-[10px] font-extrabold text-[#2563EB] uppercase tracking-wider block">
                            Required Documents
                          </span>
                          <h2 className="text-base sm:text-lg font-black text-[#082B61] tracking-tight mt-0.5">
                            {activeTraveller.firstName
                              ? `${activeTraveller.firstName} ${activeTraveller.lastName || ''}`.trim()
                              : `Traveller ${activeIndex + 1}`}
                          </h2>
                        </div>

                        {/* Completion badge */}
                        {docsStatus.completed ? (
                          <span className="text-emerald-700 bg-emerald-50 text-xs font-bold px-3 py-1 rounded-full border border-emerald-200/70 flex items-center gap-1.5">
                            <Check size={13} strokeWidth={3} />
                            <span>All Documents Uploaded</span>
                          </span>
                        ) : (
                          <span className="text-slate-500 text-xs font-medium bg-slate-50 px-3 py-1 rounded-full border border-slate-200/70">
                            {docsStatus.count} of {requiredDocs.length} uploaded
                          </span>
                        )}
                      </div>

                      {/* Document Upload Cards */}
                      {requiredDocs.filter((d) => !d.isShared && d.isConditionallyActive !== false).length === 0 ? (
                        <div className="text-center py-10 px-4 bg-slate-50/60 rounded-2xl border border-dashed border-slate-200">
                          <Check className="mx-auto text-emerald-600 mb-2" size={32} />
                          <h4 className="text-sm font-bold text-[#082B61]">No Individual Documents Required</h4>
                          <p className="text-xs text-slate-500 mt-1">No per-traveller documents are required for this visa. You may continue to review.</p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {requiredDocs
                            .filter((d) => !d.isShared && d.isConditionallyActive !== false)
                            .map((doc) => {
                            const docData = getDocForRequirement(activeTraveller, doc);
                            const isUploading = uploadingProgress[`${effectiveActiveId}_${doc.id}`] !== undefined;
                            const uploadPct = uploadingProgress[`${effectiveActiveId}_${doc.id}`] || 0;
                            const isError = Boolean(docData?.error);
                            const isUploaded = Boolean(docData?.name && !docData?.error && !isUploading);
                            const isRequired = doc.required !== false;
                            const isMissing = !docData || docData?.error;
                            const hasFieldError = submittedAttempted && isRequired && isMissing;

                            return (
                              <div
                                key={doc.id}
                                ref={(el) => (docCardRefs.current[`${effectiveActiveId}_${doc.id}`] = el)}
                                className={`rounded-2xl p-5 border transition-all ${
                                  isError
                                    ? 'border-red-400 bg-red-50/15 ring-1 ring-red-300/40'
                                    : isUploaded
                                    ? 'border-emerald-300 bg-emerald-50/15 ring-1 ring-emerald-300/40'
                                    : isUploading
                                    ? 'border-[#2563EB]/40 bg-[#F5F9FF]'
                                    : hasFieldError
                                    ? 'border-red-400 bg-red-50/15 ring-1 ring-red-300/40'
                                    : 'border-slate-200/90 bg-white hover:border-slate-300'
                                }`}
                              >
                                {/* Hidden File Input for Native File Selection */}
                                <input
                                  type="file"
                                  ref={(el) => (docInputRefs.current[`${effectiveActiveId}_${doc.id}`] = el)}
                                  accept={doc.acceptedFormats?.map((f) => '.' + f.toLowerCase()).join(',') || '.pdf,.jpg,.jpeg,.png'}
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                      handleProcessSelectedFile(effectiveActiveId, doc.id, file);
                                    }
                                    e.target.value = '';
                                  }}
                                />

                                {/* STATE 1: UPLOADING */}
                                {isUploading ? (
                                  <div className="space-y-3 py-2 text-center">
                                    <div className="flex items-center justify-center gap-2 text-xs font-bold text-[#2563EB]">
                                      <RefreshCw size={15} className="animate-spin" />
                                      <span>Uploading {doc.title}... {uploadPct}%</span>
                                    </div>
                                    <div className="w-full max-w-xs mx-auto h-1.5 bg-blue-100 rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-[#2563EB] transition-all duration-150 rounded-full"
                                        style={{ width: `${uploadPct}%` }}
                                      />
                                    </div>
                                    <p className="text-[11px] text-slate-400 font-medium">
                                      Uploading file securely...
                                    </p>
                                  </div>
                                ) : isUploaded ? (
                                  /* STATE 2: UPLOADED / APPROVED (Subtle Green Outline) */
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                                          <Check size={13} strokeWidth={3} />
                                        </span>
                                        <span className="text-xs sm:text-sm font-black text-[#082B61]">
                                          {doc.title}
                                        </span>
                                      </div>
                                      <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200/60 flex items-center gap-1">
                                        <span>Uploaded</span>
                                        <Check size={12} strokeWidth={3} />
                                      </span>
                                    </div>

                                    <div className="p-3.5 rounded-xl bg-white border border-emerald-200/80 flex items-center justify-between gap-3 shadow-2xs">
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <FileText size={20} className="text-emerald-600 flex-shrink-0" />
                                        <div className="min-w-0">
                                          <span className="text-xs font-bold text-[#082B61] truncate block">
                                            {docData.name}
                                          </span>
                                          <span className="text-[10px] text-slate-400 font-medium block">
                                            {docData.size} • {docData.uploadedAt || 'Uploaded'}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 flex-shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => handleTriggerFileSelect(effectiveActiveId, doc.id)}
                                          className="px-3.5 py-1.5 rounded-lg border border-slate-200 hover:border-[#2563EB] bg-white hover:bg-blue-50/50 text-xs font-bold text-[#2563EB] transition-colors cursor-pointer shadow-2xs"
                                        >
                                          Replace
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveDoc(effectiveActiveId, doc.id)}
                                          className="text-slate-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                                          title="Remove file"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </div>
                                    </div>

                                    {doc.guidance && (
                                      <p className="text-[11px] text-slate-400 font-medium italic">
                                        "{doc.guidance}"
                                      </p>
                                    )}
                                  </div>
                                ) : isError ? (
                                  /* STATE 3: ERROR (Subtle Red Outline) */
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-2 text-red-600">
                                        <AlertCircle size={16} />
                                        <span className="text-xs sm:text-sm font-black">{doc.title}</span>
                                      </div>
                                      <span className="text-[11px] font-bold text-red-600 bg-red-50 px-2.5 py-0.5 rounded-full border border-red-200/80">
                                        Upload failed
                                      </span>
                                    </div>

                                    <div className="p-3.5 rounded-xl bg-white border border-red-200 flex items-center justify-between gap-3 shadow-2xs">
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <AlertCircle size={20} className="text-red-500 flex-shrink-0" />
                                        <div className="min-w-0">
                                          <span className="text-xs font-bold text-red-700 truncate block">
                                            {docData.name}
                                          </span>
                                          <span className="text-[11px] text-red-600 font-medium block">
                                            {docData.error || 'File type or size is not supported.'}
                                          </span>
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => handleTriggerFileSelect(effectiveActiveId, doc.id)}
                                        className="px-3.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-xs font-bold text-red-700 border border-red-200 transition-colors cursor-pointer flex-shrink-0"
                                      >
                                        Replace
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  /* STATE 4: DEFAULT (BEFORE UPLOAD) */
                                  <div className="space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                      <div>
                                        <div className="flex items-center gap-2">
                                          <h4 className="text-xs sm:text-sm font-black text-[#082B61]">
                                            {doc.title}
                                          </h4>
                                          {isRequired ? (
                                            <span className="text-[10px] font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded-full border border-red-200/80">
                                              Required
                                            </span>
                                          ) : (
                                            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                                              Optional
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                                          {doc.subtitle || `${doc.formatsLabel || 'PDF, JPG or PNG'} (Max ${doc.maxSizeMb || 15} MB)`}
                                        </p>
                                      </div>
                                      {doc.guidance && (
                                        <span className="text-[11px] text-slate-500 font-medium italic bg-slate-50 border border-slate-100 px-2.5 py-1 rounded-lg hidden sm:inline-block flex-shrink-0">
                                          "{doc.guidance}"
                                        </span>
                                      )}
                                    </div>

                                    {/* Minimal Drop/Upload Box */}
                                    <div
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        const file = e.dataTransfer.files?.[0];
                                        if (file) handleProcessSelectedFile(effectiveActiveId, doc.id, file);
                                      }}
                                      className={`p-5 rounded-xl border border-dashed text-center flex flex-col items-center justify-center gap-2 transition-all ${
                                        hasFieldError
                                          ? 'border-red-300 bg-red-50/20'
                                          : 'border-slate-200/90 bg-slate-50/50 hover:bg-slate-50 hover:border-[#2563EB]/50'
                                      }`}
                                    >
                                      <div className="w-8 h-8 rounded-full bg-white shadow-2xs border border-slate-200 flex items-center justify-center text-slate-500">
                                        <Upload size={14} />
                                      </div>

                                      <div>
                                        <span className="text-xs font-bold text-[#082B61] block">
                                          Upload {doc.title}
                                        </span>
                                        <span className="text-[10px] text-slate-400 font-medium block">
                                          {doc.formatsLabel || 'PDF, JPG or PNG'} (Max {doc.maxSizeMb || 15} MB)
                                        </span>
                                      </div>

                                      <div className="pt-1 flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => handleTriggerFileSelect(effectiveActiveId, doc.id)}
                                          className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] text-xs font-bold text-[#082B61] shadow-2xs transition-all cursor-pointer"
                                        >
                                          Choose File
                                        </button>
                                      </div>
                                    </div>

                                    {/* Short error message if Continue was pressed and document is missing */}
                                    {hasFieldError && (
                                      <div className="flex items-center gap-1.5 text-xs font-medium text-red-600 pt-0.5">
                                        <AlertCircle size={13} className="text-red-500 flex-shrink-0" />
                                        <span>{doc.errorMsg}</span>
                                      </div>
                                    )}

                                    {doc.guidance && (
                                      <p className="text-[11px] text-slate-400 font-medium italic sm:hidden">
                                        "{doc.guidance}"
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                    </div>

                    {/* In-page Bottom Navigation */}
                    <div className="flex items-center justify-between pt-6 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => setCurrentStep('travellers')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Back</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleContinueClick}
                        className="inline-flex items-center gap-2 px-7 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                      >
                        <span>Continue</span>
                        <ArrowRight size={15} strokeWidth={2.5} />
                      </button>
                    </div>

                  </div>
                )}

                {/* ====================================================
                    STEP 3: REVIEW APPLICATION (No payment fields)
                    ==================================================== */}
                {currentStep === 'review' && (
                  <div className="space-y-6">
                    
                    {/* Header Intro */}
                    <div className="space-y-1 text-left pt-1">
                      <h2 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
                        Review Application
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 font-medium">
                        Verify your traveller details and uploaded documents before continuing to payment.
                      </p>
                    </div>

                    {/* Destination & Trip Summary Banner */}
                    <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                        <div className="flex items-center gap-3.5">
                          <div className="w-11 h-11 rounded-full overflow-hidden border border-slate-200 shadow-xs flex items-center justify-center bg-slate-50 flex-shrink-0">
                            {flagUrl ? (
                              <img src={flagUrl} alt={`${displayName} flag`} className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-lg">{flagEmoji}</span>
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm sm:text-base font-black text-[#082B61]">
                                {displayName}
                              </h3>
                              <span className="text-[11px] font-bold text-[#2563EB] bg-[#F5F9FF] px-2.5 py-0.5 rounded-full border border-[#2563EB]/20">
                                {visaType}
                              </span>
                            </div>
                            <span className="text-xs text-slate-500 font-semibold block mt-0.5">
                              {stayPeriod} stay • {hasSpecificProcessingTime ? `Est. processing time: ${processingTimeDisplay}` : processingTimeDisplay}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          <span className="text-xs font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-200/60 flex items-center gap-1.5">
                            <CheckCircle2 size={13} />
                            <span>Ready for Submission</span>
                          </span>
                        </div>
                      </div>

                      {/* Compact Quick Stats */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Destination</span>
                          <span className="font-black text-[#082B61] mt-0.5 block truncate">{displayName}</span>
                        </div>
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Visa Type</span>
                          <span className="font-black text-[#082B61] mt-0.5 block truncate">{visaType}</span>
                        </div>
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Total Travellers</span>
                          <span className="font-black text-[#082B61] mt-0.5 block">{travellers.length} {travellers.length === 1 ? 'Person' : 'Persons'}</span>
                        </div>
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Reference ID</span>
                          <span className="font-mono font-black text-[#2563EB] mt-0.5 block">{createdApplicationRef || applicationId}</span>
                        </div>
                      </div>
                    </div>

                    {/* Detailed Applicant Breakdown */}
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-black text-[#082B61] uppercase tracking-wider">
                          Applicant Details ({travellers.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => setCurrentStep('travellers')}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                        >
                          <Edit3 size={13} />
                          <span>Edit Travellers</span>
                        </button>
                      </div>

                      {travellers.map((t, idx) => {
                        const isPrimary = idx === 0;
                        const seenKeys = new Set();
                        const docEntries = Object.entries(t.docs || {}).filter(([, d]) => {
                          if (!d || d.error) return false;
                          const dedupId = d.storageKey || d.documentId || d.name;
                          if (!dedupId || seenKeys.has(dedupId)) return false;
                          seenKeys.add(dedupId);
                          return true;
                        });

                        return (
                          <div
                            key={t.id}
                            className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4"
                          >
                            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                              <div className="flex items-center gap-2.5">
                                <span className="w-6 h-6 rounded-full bg-[#2563EB] text-white text-xs font-extrabold flex items-center justify-center">
                                  {idx + 1}
                                </span>
                                <div>
                                  <span className="text-sm font-black text-[#082B61]">
                                    {t.firstName || 'Traveller'} {t.lastName || ''}
                                  </span>
                                  {isPrimary && (
                                    <span className="ml-2 text-[10px] font-extrabold text-[#2563EB] bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200/60">
                                      Primary Applicant
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveTravellerId(t.id);
                                  setCurrentStep('travellers');
                                }}
                                className="text-xs font-bold text-slate-400 hover:text-[#2563EB] transition-colors cursor-pointer inline-flex items-center gap-1"
                              >
                                <span>Edit</span>
                              </button>
                            </div>

                            {/* Info Columns */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                              <div>
                                <span className="text-slate-400 block text-[11px]">Date of Birth</span>
                                <span className="font-bold text-[#082B61] mt-0.5 block">{t.dob || '—'}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 block text-[11px]">Gender</span>
                                <span className="font-bold text-[#082B61] mt-0.5 block">{t.gender || '—'}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 block text-[11px]">Nationality</span>
                                <span className="font-bold text-[#082B61] mt-0.5 block">{t.nationality || '—'}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 block text-[11px]">Passport Number</span>
                                <span className="font-mono font-bold text-[#082B61] mt-0.5 block">{t.passportNumber || '—'}</span>
                              </div>
                            </div>

                            {isPrimary && (t.email || t.phone) && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
                                <div>
                                  <span className="text-slate-400 block text-[11px]">Email Address</span>
                                  <span className="font-bold text-[#082B61] mt-0.5 block truncate">{t.email || '—'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[11px]">Phone Number</span>
                                  <span className="font-bold text-[#082B61] mt-0.5 block">{t.phone || '—'}</span>
                                </div>
                              </div>
                            )}

                            {/* Documents Attached Box */}
                            <div className="pt-3 border-t border-slate-100">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                                  Attached Documents ({docEntries.length})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTravellerId(t.id);
                                    setCurrentStep('documents');
                                  }}
                                  className="text-[11px] font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                                >
                                  Edit Docs
                                </button>
                              </div>

                              <div className="flex flex-wrap gap-2">
                                {docEntries.map(([docKey, docData]) => (
                                  <span
                                    key={docKey}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-[11px] font-bold text-emerald-800"
                                  >
                                    <CheckCircle2 size={12} className="text-emerald-600 flex-shrink-0" />
                                    <span className="truncate max-w-[150px]">{docData.name || docKey}</span>
                                  </span>
                                ))}
                                {docEntries.length === 0 && (
                                  <span className="text-xs text-slate-400 italic">No documents attached</span>
                                )}
                              </div>
                            </div>

                          </div>
                        );
                      })}
                    </div>

                    {/* Shared Application Documents Review Card */}
                    {Object.values(sharedDocs || {}).some((d) => d && !d.error) && (
                      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-3">
                        <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                          <h3 className="text-sm font-black text-[#082B61] uppercase tracking-wider">
                            Shared Application Documents
                          </h3>
                          <button
                            type="button"
                            onClick={() => setCurrentStep('documents')}
                            className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                          >
                            <Edit3 size={13} />
                            <span>Edit Docs</span>
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {Object.entries(sharedDocs)
                            .filter(([, d]) => d && !d.error)
                            .map(([docKey, docData]) => (
                              <span
                                key={docKey}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-[11px] font-bold text-emerald-800"
                              >
                                <CheckCircle2 size={12} className="text-emerald-600 flex-shrink-0" />
                                <span className="truncate max-w-[180px]">{docData.originalFilename || docData.name || docKey}</span>
                              </span>
                            ))}
                        </div>
                      </div>
                    )}

                    {/* Declarations & Additional Information Review Card */}
                    <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <h3 className="text-sm font-black text-[#082B61] uppercase tracking-wider">
                          Visa History & Additional Notes
                        </h3>
                        <button
                          type="button"
                          onClick={() => setCurrentStep('travellers')}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                        >
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                      </div>

                      <div className="space-y-3 text-xs">
                        <div>
                          <span className="text-slate-400 block text-[11px]">Previous Visa Refusal ({displayName})</span>
                          <span className="font-bold text-[#082B61] mt-0.5 block">
                            {previousVisaRefusal ? `Yes — ${previousVisaRefusalReason.trim() || 'Details provided'}` : 'No'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Additional Information</span>
                          <span className="font-medium text-[#082B61] mt-0.5 block">
                            {additionalInformation.trim() || 'Not provided'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Legal & Data Processing Consent (Un-preselected before OTP/payment) */}
                    {!(createdAppRefStore.current || createdApplicationRef) && (
                      <div className="bg-slate-50/80 rounded-2xl p-5 border border-slate-200 space-y-2.5">
                        <label
                          onMouseEnter={() => {
                            if (!publicPolicyMeta) {
                              settingsService.getPublicSettings().then((s) => s?.legalPolicies && setPublicPolicyMeta(s.legalPolicies)).catch(() => {});
                            }
                          }}
                          className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700 leading-relaxed"
                        >
                          <input
                            type="checkbox"
                            checked={visaConsentAccepted}
                            onChange={(e) => {
                              setVisaConsentAccepted(e.target.checked);
                              if (e.target.checked) setVisaConsentError('');
                            }}
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                          />
                          <span>
                            I confirm all traveller details are accurate, acknowledge that visa issuance is solely decided by the relevant embassy/government, and accept NimuFly’s{' '}
                            <Link to="/terms-and-conditions" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-bold hover:underline">
                              Terms &amp; Conditions
                            </Link>,{' '}
                            <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-bold hover:underline">
                              Privacy Policy
                            </Link>,{' '}
                            <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-bold hover:underline">
                              Refund &amp; Cancellation Policy
                            </Link>, and{' '}
                            <Link to="/disclaimer" target="_blank" rel="noopener noreferrer" className="text-[#2563EB] font-bold hover:underline">
                              Disclaimer
                            </Link>. <span className="text-red-500 font-bold">*</span>
                          </span>
                        </label>
                        {visaConsentError && (
                          <p className="text-xs font-semibold text-red-600 pl-6">{visaConsentError}</p>
                        )}
                      </div>
                    )}

                    {/* In-page Bottom Navigation for Review step */}
                    <div className="flex items-center justify-between pt-6 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => setCurrentStep('documents')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Back to Documents</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleContinueToPaymentFromReview}
                        className="inline-flex items-center gap-2 px-7 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                      >
                        <span>Continue to Payment</span>
                        <ArrowRight size={15} strokeWidth={2.5} />
                      </button>
                    </div>

                  </div>
                )}

                {/* ====================================================
                    STEP 4: FINAL PAYMENT STEP (Separate Dedicated Page)
                    ==================================================== */}
                {currentStep === 'payment' && (
                  <div className="space-y-6">
                    
                    {/* Payment Page Intro */}
                    <div className="space-y-1 text-left pt-1">
                      <h2 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
                        Complete Your Application
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 font-medium">
                        Review your application summary and complete the payment step.
                      </p>
                    </div>

                    {/* Application Summary (Compact near top) */}
                    <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-3.5">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <span className="text-xs font-black text-[#082B61] uppercase tracking-wider">
                          Application Summary
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowReviewModal(true)}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                        >
                          <span>View Application</span>
                          <ArrowRight size={13} />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                        <div>
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Destination</span>
                          <span className="font-bold text-[#082B61] mt-0.5 block truncate">{displayName}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Visa Type</span>
                          <span className="font-bold text-[#082B61] mt-0.5 block truncate">{visaType}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Travellers</span>
                          <span className="font-bold text-[#082B61] mt-0.5 block">{travellers.length}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Verified Mobile</span>
                          <span className="font-bold text-[#082B61] mt-0.5 flex items-center gap-1 truncate">
                            +91 {travellers[0]?.phone}
                            <Check size={12} strokeWidth={3} className="text-emerald-600 inline flex-shrink-0" />
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">Application ID</span>
                          <span className="font-mono font-bold text-[#082B61] mt-0.5 block">{createdApplicationRef || applicationId}</span>
                        </div>
                      </div>
                    </div>

                    {/* Order / Fee Summary Card */}
                    <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <h3 className="text-xs font-black text-[#082B61] uppercase tracking-wider">
                          Fee Summary — Stage 1 Payment
                        </h3>
                        <span className="text-[11px] font-bold text-slate-400">
                          {travellers.length} {travellers.length === 1 ? 'Applicant' : 'Applicants'}
                        </span>
                      </div>

                      <div className="space-y-3 text-xs sm:text-sm">
                        <div className="flex items-center justify-between text-slate-600">
                          <div>
                            <span className="font-semibold text-slate-800 block">Government / Embassy Fee</span>
                            <span className="text-[11px] text-slate-400 font-medium">₹{embassyFeePerPerson.toLocaleString('en-IN')} × {travellers.length} {travellers.length === 1 ? 'traveller' : 'travellers'}</span>
                          </div>
                          <span className="font-bold text-[#082B61]">₹{totalEmbassyFee.toLocaleString('en-IN')}</span>
                        </div>

                        <div className="flex items-center justify-between text-slate-500 bg-slate-50/80 p-3 rounded-2xl border border-slate-100">
                          <div>
                            <span className="font-semibold text-slate-700 block">NimuFly Service Fee</span>
                            <span className="text-[11px] text-slate-400 font-medium">Payable only after your visa is issued</span>
                          </div>
                          <div className="text-right">
                            <span className="font-bold text-slate-400 block line-through text-[11px]">₹{totalServiceFee.toLocaleString('en-IN')}</span>
                            <span className="font-bold text-emerald-600 text-xs">₹0 due now</span>
                          </div>
                        </div>

                        {/* Strong Visual Hierarchy for Total Government Fee Payable Now */}
                        <div className="pt-3 border-t border-slate-200/90 flex items-center justify-between">
                          <div>
                            <span className="text-sm font-black text-[#082B61] block">Total Government Fee Payable Now</span>
                            <span className="text-[11px] text-slate-400 font-medium">Authoritative consulate submission charge</span>
                          </div>
                          <span className="text-xl sm:text-2xl font-black text-[#2563EB]">
                            ₹{totalEmbassyFee.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Payment Failure or Cancellation Notification */}
                    {paymentErrors.submit && (
                      <div
                        className={`p-4 rounded-2xl border text-xs sm:text-sm font-medium flex items-start gap-3 transition-all ${
                          paymentStatus === 'cancelled'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-red-50 border-red-200 text-red-900'
                        }`}
                      >
                        <AlertCircle
                          size={18}
                          className={`flex-shrink-0 mt-0.5 ${
                            paymentStatus === 'cancelled' ? 'text-amber-600' : 'text-red-600'
                          }`}
                        />
                        <div className="flex-1">
                          <span className="font-bold block">
                            {paymentStatus === 'cancelled' ? 'Payment Cancelled' : 'Payment Incomplete'}
                          </span>
                          <p className="mt-0.5">{paymentErrors.submit}</p>
                        </div>
                      </div>
                    )}

                    {/* Security / Trust area */}
                    <div className="flex items-center justify-center gap-2 text-slate-400 text-xs font-medium py-1">
                      <Lock size={13} className="text-slate-400" />
                      <span>
                        <strong className="text-slate-600 font-bold">Secure Checkout</strong> — All payment options (UPI, Cards, Net Banking) are provided directly via encrypted Razorpay gateway.
                      </span>
                    </div>

                    {/* In-page Action Buttons */}
                    <div className="flex items-center justify-between pt-4 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => setCurrentStep('review')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Back to Review</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleProceedToPayment()}
                        disabled={isSubmitting}
                        className={`inline-flex items-center gap-2 px-7 py-2.5 rounded-full text-xs sm:text-sm font-extrabold transition-all cursor-pointer ${
                          isSubmitting
                            ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                            : 'bg-[#2563EB] hover:bg-[#123B7A] text-white shadow-md shadow-[#2563EB]/25 active:scale-98'
                        }`}
                      >
                        {isSubmitting ? (
                          <>
                            <Clock size={15} className="animate-spin" />
                            <span>
                              {paymentStatus === 'order_creating' && 'Initializing Gateway...'}
                              {paymentStatus === 'awaiting_payment' && 'Awaiting Payment...'}
                              {paymentStatus === 'verifying' && 'Verifying Payment...'}
                              {!['order_creating', 'awaiting_payment', 'verifying'].includes(paymentStatus) && 'Processing Payment...'}
                            </span>
                          </>
                        ) : (
                          <>
                            <span>
                              {isZeroEmbassyFee
                                ? 'Confirm & Submit Application (₹0 Govt. Fee)'
                                : (paymentStatus === 'failed' || paymentStatus === 'cancelled')
                                ? `Retry Government Fee Payment (₹${totalEmbassyFee.toLocaleString('en-IN')})`
                                : `Pay Government Fee (₹${totalEmbassyFee.toLocaleString('en-IN')}) with Razorpay`}
                            </span>
                            <ArrowRight size={15} strokeWidth={2.5} />
                          </>
                        )}
                      </button>
                    </div>

                  </div>
                )}

          </main>
        )}
      </div>

      {/* ========================================================
          3. FIXED / STICKY BOTTOM ACTION BAR
          ======================================================== */}
      {!isSubmitted && !['name', 'passport_upload', 'passport_processing', 'passport_back_upload', 'passport_back_processing', 'passport_review', 'passport_photo'].includes(currentStep) && (
        <div className="sticky bottom-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_rgba(0,0,0,0.04)] py-3 sm:py-3.5">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-4">
            
            {/* Left: ← Back Button */}
            <div>
              {currentStep === 'travellers' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep(destination?.passportPhotoRequired !== false ? 'passport_photo' : 'passport_review')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'documents' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('travellers')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : currentStep === 'review' ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep('documents')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCurrentStep('review')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Back</span>
                </button>
              )}
            </div>

            {/* Right: Small Error Notice + Primary Action Button */}
            <div className="flex items-center gap-3">
              
              {/* Small notice on travellers step if validation failed */}
              {submittedAttempted && currentStep === 'travellers' && totalStepErrors > 0 && (
                <div className="flex items-center gap-1.5 text-xs font-bold text-red-600 bg-red-50 px-3 py-1.5 rounded-full border border-red-200">
                  <AlertCircle size={14} className="text-red-500" />
                  <span>Please check highlighted fields</span>
                </div>
              )}

              {/* Step 1: Continue */}
              {currentStep === 'travellers' && (
                <button
                  type="button"
                  onClick={handleContinueClick}
                  className="inline-flex items-center gap-2 px-6 sm:px-7 py-2.5 sm:py-3 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight size={15} strokeWidth={2.5} />
                </button>
              )}

              {/* Step 2: Continue */}
              {currentStep === 'documents' && (
                <button
                  type="button"
                  onClick={handleContinueClick}
                  className="inline-flex items-center gap-2 px-6 sm:px-7 py-2.5 sm:py-3 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight size={15} strokeWidth={2.5} />
                </button>
              )}

              {/* Step 3: Review -> Continue to Payment */}
              {currentStep === 'review' && (
                <button
                  type="button"
                  onClick={handleContinueToPaymentFromReview}
                  className="inline-flex items-center gap-2 px-6 sm:px-7 py-2.5 sm:py-3 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 active:scale-98 transition-all cursor-pointer"
                >
                  <span>Continue to Payment</span>
                  <ArrowRight size={15} strokeWidth={2.5} />
                </button>
              )}

              {/* Step 4: Proceed to Payment */}
              {currentStep === 'payment' && (
                <button
                  type="button"
                  onClick={() => handleProceedToPayment()}
                  disabled={isSubmitting}
                  className={`inline-flex items-center gap-2 px-7 sm:px-8 py-2.5 sm:py-3 rounded-full text-xs sm:text-sm font-extrabold transition-all shadow-md ${
                    isSubmitting
                      ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                      : 'bg-[#2563EB] hover:bg-[#123B7A] text-white shadow-[#2563EB]/30 active:scale-98 cursor-pointer'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Clock size={16} className="animate-spin" />
                      <span>
                        {paymentStatus === 'order_creating' && 'Initializing Gateway...'}
                        {paymentStatus === 'awaiting_payment' && 'Awaiting Payment...'}
                        {paymentStatus === 'verifying' && 'Verifying Payment...'}
                        {!['order_creating', 'awaiting_payment', 'verifying'].includes(paymentStatus) && 'Processing Payment...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        {isZeroEmbassyFee
                          ? 'Confirm & Submit Application (₹0 Govt. Fee)'
                          : (paymentStatus === 'failed' || paymentStatus === 'cancelled')
                          ? `Retry Government Fee Payment (₹${totalEmbassyFee.toLocaleString('en-IN')})`
                          : `Pay Government Fee (₹${totalEmbassyFee.toLocaleString('en-IN')}) with Razorpay`}
                      </span>
                      <ArrowRight size={15} strokeWidth={2.5} />
                    </>
                  )}
                </button>
              )}

            </div>

          </div>
        </div>
      )}

      {/* ========================================================
          VIEW APPLICATION MODAL (Compact Summary)
          ======================================================== */}
      {showReviewModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-3xl p-6 sm:p-7 shadow-2xl border border-slate-100 space-y-4 max-h-[85vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150 relative">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileText size={18} className="text-[#2563EB]" />
                <h3 className="text-sm sm:text-base font-black text-[#082B61]">
                  Application Overview
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Reference ID</span>
                  <span className="font-mono font-black text-[#082B61] text-sm">{createdApplicationRef || applicationId}</span>
                </div>
                <span className="text-xs font-bold text-[#2563EB] bg-blue-50 px-2.5 py-1 rounded-full border border-blue-200/60">
                  {displayName} • {visaType}
                </span>
              </div>

              <div className="space-y-2">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                  Travellers ({travellers.length})
                </span>
                {travellers.map((t, idx) => (
                  <div key={t.id} className="p-3 rounded-xl border border-slate-200/70 bg-white space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-[#082B61]">
                        {idx + 1}. {t.firstName || 'Traveller'} {t.lastName || ''}
                      </span>
                      <span className="font-mono text-slate-500 font-bold text-[11px]">
                        {t.passportNumber || 'No Passport'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between">
                      <span>DOB: {t.dob || '—'}</span>
                      <span>Nationality: {t.nationality || 'Indian'}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F5F9FF] border border-[#2563EB]/20 flex items-center justify-between">
                <span className="font-black text-[#082B61]">Total Amount Payable</span>
                <span className="font-black text-base text-[#2563EB]">₹{totalFee.toLocaleString('en-IN')}</span>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
                className="w-full py-2.5 rounded-full bg-[#082B61] hover:bg-[#123B7A] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          STAGE C & D: FINAL CONFIRMATION MOBILE OTP MODAL
          ======================================================== */}
      {/* Additional Traveller Removal Confirmation Dialog */}
      {travellerToRemove && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-traveller-title"
            className="bg-white w-full max-w-sm rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-100 space-y-4"
          >
            <div className="space-y-1.5">
              <h3 id="remove-traveller-title" className="text-base font-black text-[#082B61]">
                Remove traveller?
              </h3>
              <p className="text-xs text-slate-500 font-medium leading-relaxed">
                Are you sure you want to remove <strong className="text-[#082B61]">{travellerToRemove.label}</strong>? Entered details and uploaded documents for this traveller will be removed.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTravellerToRemove(null)}
                className="px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = travellerToRemove.id;
                  setTravellerToRemove(null);
                  performRemoveTraveller(id);
                }}
                className="px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {showOtpModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="otp-modal-heading"
            className="bg-white w-full max-w-sm sm:max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-100 space-y-4 animate-in fade-in zoom-in-95 duration-150 relative"
          >
            {/* 1. Heading + 2. Short Description */}
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 id="otp-modal-heading" className="text-base sm:text-lg font-black text-[#082B61] leading-snug">
                  Verify mobile number
                </h3>
                <p className="text-xs text-slate-500 font-medium leading-relaxed">
                  {otpDeliverySimulated
                    ? (otpSuccessMsg || 'Verification code ready in simulation mode (no SMS dispatched).')
                    : 'Enter the 6-digit code sent to your mobile number.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowOtpModal(false);
                  setOtpError('');
                }}
                className="text-slate-400 hover:text-slate-600 p-1 -mr-1 rounded-lg cursor-pointer transition-colors"
                aria-label="Close OTP modal"
              >
                <X size={18} />
              </button>
            </div>

            {/* 3. Formatted mobile number and Change action on single row */}
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2">
              <span className="font-mono font-bold text-xs sm:text-sm text-[#082B61]">
                +91 {travellers[0]?.phone}
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowOtpModal(false);
                  setOtpError('');
                  setCurrentStep('travellers');
                }}
                className="text-xs font-bold text-[#2563EB] hover:underline cursor-pointer"
              >
                Change
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleVerifyOtpCode} className="space-y-3.5">
              {/* 4. Compact 6-digit OTP input boxes backed by accessible numeric input */}
              <div className="space-y-1.5">
                <div className="relative">
                  <div className="grid grid-cols-6 gap-2" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, idx) => {
                      const digit = otpValue[idx] || '';
                      const isCurrent = otpValue.length === idx || (otpValue.length === 6 && idx === 5);
                      return (
                        <div
                          key={idx}
                          className={`h-11 sm:h-12 rounded-xl border flex items-center justify-center text-base sm:text-lg font-mono font-black transition-all ${
                            otpError
                              ? 'border-red-400 bg-red-50/15 text-[#082B61]'
                              : digit
                              ? 'border-[#2563EB] bg-blue-50/20 text-[#082B61]'
                              : isCurrent
                              ? 'border-[#2563EB]/70 bg-white text-slate-300 ring-2 ring-[#2563EB]/10'
                              : 'border-slate-200 bg-white text-slate-300'
                          }`}
                        >
                          {digit || ''}
                        </div>
                      );
                    })}
                  </div>
                  <input
                    id="checkout-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    aria-label="Enter 6-digit verification code"
                    value={otpValue}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                      setOtpValue(val);
                      if (otpError) setOtpError('');
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-text"
                  />
                </div>

                {/* Error directly below OTP input */}
                {otpError && (
                  <p role="alert" className="text-xs font-medium text-red-600">
                    {otpError}
                  </p>
                )}
              </div>

              {/* 5. Resend OTP action and countdown on one subtle row */}
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  {otpCooldown > 0 ? `Resend available in ${otpCooldown}s` : 'Did not receive the code?'}
                </span>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={otpCooldown > 0 || isSendingOtp}
                  className={`font-bold transition-colors ${
                    otpCooldown > 0 || isSendingOtp
                      ? 'text-slate-300 cursor-not-allowed'
                      : 'text-[#2563EB] hover:text-[#123B7A] hover:underline cursor-pointer'
                  }`}
                >
                  {isSendingOtp ? 'Sending...' : 'Resend OTP'}
                </button>
              </div>

              {/* Subtle unboxed 1-sentence account notice */}
              <p className="text-[11px] text-slate-400 text-center leading-snug pt-0.5">
                Your verified number will be used to access your NimuFly account and applications. An account will be created if needed.
              </p>

              {/* 6. Primary CTA + 7. Secondary Action */}
              <div className="space-y-1.5 pt-0.5">
                <button
                  type="submit"
                  disabled={isVerifyingOtp || otpValue.length !== 6}
                  className={`w-full py-2.5 sm:py-3 rounded-full text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all shadow-md ${
                    isVerifyingOtp || otpValue.length !== 6
                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                      : 'bg-[#2563EB] hover:bg-[#123B7A] text-white shadow-[#2563EB]/25 active:scale-98 cursor-pointer'
                  }`}
                >
                  {isVerifyingOtp ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>Verify & Continue</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowOtpModal(false);
                    setOtpError('');
                  }}
                  className="w-full py-2 rounded-full text-xs font-semibold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  Back to application
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
