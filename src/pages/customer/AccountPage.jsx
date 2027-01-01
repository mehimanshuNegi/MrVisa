import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileText,
  Download,
  X,
  ShieldCheck,
  Compass,
  Loader2,
  RefreshCw,
  User,
  LogOut,
  Link2,
  Plane,
  LayoutDashboard,
  MailCheck,
  ShieldAlert,
  CreditCard,
  Eye
} from 'lucide-react';
import { applicationService, userService, authService, dummyTicketService, documentationService, paymentService, documentService } from '../../services';
import { APPLICATION_STATUS, REQUIRED_ACTION, getStatusConfig } from '../../constants/status';
import { useAuth } from '../../context/AuthContext';

export default function AccountPage({ defaultTab = 'overview' }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user: authUser, isAuthenticated, isLoading: isAuthLoading, logout: authLogout, refreshProfile: authRefreshProfile } = useAuth();
  const activeRequestIdRef = useRef(0);
  const authUserId = authUser?._id || authUser?.id || authUser?.email || null;

  // Data Loading and Error States
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Profile state with Service persistence
  const [profile, setProfile] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    nationality: 'Indian',
    countryOfResidence: 'India',
    passportNumber: '',
    isEmailVerified: false
  });

  // Editing state for Profile section
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState(profile);
  const [formErrors, setFormErrors] = useState({});
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Email verification resend state
  const [resendStatus, setResendStatus] = useState('');
  const [isResending, setIsResending] = useState(false);

  // Applications, Documentation Orders, and Dummy Tickets list
  const [applications, setApplications] = useState([]);
  const [myDocRequests, setMyDocRequests] = useState([]);
  const [myDummyTickets, setMyDummyTickets] = useState([]);
  const [serviceActionMsg, setServiceActionMsg] = useState('');
  const [serviceActionErr, setServiceActionErr] = useState('');
  const [payingOrderId, setPayingOrderId] = useState(null);
  const [orderDocsMap, setOrderDocsMap] = useState({});
  const [loadingDeliverablesOrderId, setLoadingDeliverablesOrderId] = useState(null);
  const [downloadingDeliverableKey, setDownloadingDeliverableKey] = useState(null);
  const [docCorrectionFeedback, setDocCorrectionFeedback] = useState({});
  const inFlightDocCorrRef = useRef({});

  // Modal / details states
  const [selectedApp, setSelectedApp] = useState(null);
  const [viewVisaModalApp, setViewVisaModalApp] = useState(null);
  const [issuedVisaDocs, setIssuedVisaDocs] = useState([]);
  const [isLoadingVisaDocs, setIsLoadingVisaDocs] = useState(false);
  const [visaDocError, setVisaDocError] = useState('');
  const [downloadingDocId, setDownloadingDocId] = useState(null);
  const [updateInfoModalApp, setUpdateInfoModalApp] = useState(null);
  const [correctionFiles, setCorrectionFiles] = useState({});
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionSubmitError, setCorrectionSubmitError] = useState('');
  const [isSubmittingDoc, setIsSubmittingDoc] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState('');

  // Link/Claim Guest Application State
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [claimRef, setClaimRef] = useState('');
  const [claimKey, setClaimKey] = useState('');
  const [claimError, setClaimError] = useState('');
  const [claimSuccess, setClaimSuccess] = useState('');
  const [isClaiming, setIsClaiming] = useState(false);

  // Verified Email Change State
  const [showChangeEmailModal, setShowChangeEmailModal] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailChangeCurrentOtp, setEmailChangeCurrentOtp] = useState('');
  const [emailChangeCurrentOtpSent, setEmailChangeCurrentOtpSent] = useState(false);
  const [emailChangeCurrentCooldown, setEmailChangeCurrentCooldown] = useState(0);
  const [emailChangeOtp, setEmailChangeOtp] = useState('');
  const [emailChangeOtpSent, setEmailChangeOtpSent] = useState(false);
  const [emailChangeCooldown, setEmailChangeCooldown] = useState(0);
  const [emailChangeBusy, setEmailChangeBusy] = useState(false);
  const [emailChangeError, setEmailChangeError] = useState('');
  const [emailChangeSuccess, setEmailChangeSuccess] = useState('');

  useEffect(() => {
    if (emailChangeCooldown <= 0 && emailChangeCurrentCooldown <= 0) return undefined;
    const t = setInterval(() => {
      setEmailChangeCooldown((c) => (c > 0 ? c - 1 : 0));
      setEmailChangeCurrentCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [emailChangeCooldown, emailChangeCurrentCooldown]);

  // Two-Stage Payment State (Service Fee)
  const [serviceFeePayingId, setServiceFeePayingId] = useState(null);
  const [serviceFeePaymentError, setServiceFeePaymentError] = useState(null);
  const [serviceFeePaymentSuccess, setServiceFeePaymentSuccess] = useState(null);

  const getServiceFeeAmount = (app) => {
    if (!app) return 0;
    if (app.pricingSnapshot?.totalServiceFee !== undefined && app.pricingSnapshot?.totalServiceFee !== null) {
      return Number(app.pricingSnapshot.totalServiceFee);
    }
    const perPerson = Number(app.pricingSnapshot?.serviceFee || 0);
    const count = Number(app.pricingSnapshot?.travellerCount || app.travellerCount || app.travellers?.length || 1);
    return perPerson * count;
  };

  const handlePayServiceFee = async (app) => {
    if (!app) return;
    const isZeroServiceFee =
      app.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ||
      getServiceFeeAmount(app) === 0;
    if (isZeroServiceFee) {
      setServiceFeePaymentSuccess('No service fee is required for this application. Your visa download is unlocked.');
      await loadAccountData();
      return;
    }
    try {
      setServiceFeePayingId(app.id);
      setServiceFeePaymentError(null);
      setServiceFeePaymentSuccess(null);

      const orderData = await paymentService.createPaymentOrder({
        applicationId: app.id || app.referenceNumber,
        paymentMethod: 'UPI',
        paymentStage: 'SERVICE_FEE'
      });

      if (orderData?.noPaymentRequired || orderData?.servicePaymentStatus === 'NO_PAYMENT_REQUIRED') {
        setServiceFeePaymentSuccess('No service fee is required for this application. Your visa download is unlocked.');
        await loadAccountData();
        setServiceFeePayingId(null);
        return;
      }

      if (orderData.provider === 'RAZORPAY') {
        const isLoaded = await paymentService.loadRazorpayScript();
        if (!isLoaded || typeof window === 'undefined' || !window.Razorpay) {
          throw new Error('Razorpay Checkout SDK failed to load. Please check your internet connection.');
        }

        const razorpayOptions = {
          key: orderData.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
          amount: Math.round(orderData.amount * 100),
          currency: orderData.currency || 'INR',
          name: 'NimuFly',
          description: `NimuFly Service Fee - ${app.destination || app.countryName || 'Visa'}`,
          order_id: orderData.orderId,
          prefill: {
            name: app.travellers?.[0]?.name || profile.name || '',
            email: app.travellers?.[0]?.email || profile.email || '',
            contact: app.travellers?.[0]?.phone || profile.phone || ''
          },
          theme: {
            color: '#082B61'
          },
          modal: {
            ondismiss: () => {
              setServiceFeePayingId(null);
            }
          },
          handler: async (response) => {
            try {
              const verifyResult = await paymentService.verifyPayment({
                orderId: response.razorpay_order_id || orderData.orderId,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
                applicationId: app.id || app.referenceNumber
              });

              if (verifyResult?.success || verifyResult?.payment?.status === 'SUCCESS') {
                setServiceFeePaymentSuccess('NimuFly service fee verified! Your visa download is now available.');
                await loadAccountData();
                setServiceFeePayingId(null);
                setTimeout(() => setServiceFeePaymentSuccess(null), 5000);
              } else {
                throw new Error(verifyResult?.message || 'Service fee verification failed');
              }
            } catch (vErr) {
              setServiceFeePaymentError(vErr?.message || 'Verification failed');
              setServiceFeePayingId(null);
            }
          }
        };

        const rzp = new window.Razorpay(razorpayOptions);
        rzp.on('payment.failed', (errRes) => {
          setServiceFeePaymentError(errRes?.error?.description || 'Payment failed at gateway');
          setServiceFeePayingId(null);
        });
        rzp.open();
      } else {
        await paymentService.verifyPayment({
          orderId: orderData.orderId,
          paymentId: `pay_mock_${Date.now()}`,
          signature: `mock_sig_${Date.now()}`,
          applicationId: app.id || app.referenceNumber
        });
        setServiceFeePaymentSuccess('NimuFly service fee verified! Your visa download is now available.');
        await loadAccountData();
        setServiceFeePayingId(null);
        setTimeout(() => setServiceFeePaymentSuccess(null), 5000);
      }
    } catch (err) {
      setServiceFeePaymentError(err?.response?.data?.message || err?.message || 'Could not initiate service fee payment');
      setServiceFeePayingId(null);
    }
  };

  // Active view tab resolution
  const activeTab = (() => {
    if (location.pathname === '/account/profile') return 'profile';
    if (location.pathname === '/account/applications') return 'visas';
    const queryTab = new URLSearchParams(location.search).get('tab');
    if (queryTab === 'documentation') return 'documentation';
    if (queryTab === 'tickets') return 'tickets';
    if (queryTab === 'profile') return 'profile';
    if (queryTab === 'visas' || queryTab === 'applications') return 'visas';
    if (defaultTab === 'profile') return 'profile';
    if (defaultTab === 'applications') return 'visas';
    return 'overview';
  })();

  // Resend verification link
  const handleResendVerification = async () => {
    if (!profile.email) return;
    setIsResending(true);
    setResendStatus('');
    try {
      const res = await authService.resendVerification({ email: profile.email });
      setResendStatus(res.message || 'Verification link sent to your email.');
      setTimeout(() => setResendStatus(''), 5000);
    } catch (err) {
      setResendStatus(err.message || 'Failed to send verification email.');
    } finally {
      setIsResending(false);
    }
  };

  // Load account data from service layer
  const loadAccountData = useCallback(async () => {
    const requestId = ++activeRequestIdRef.current;

    if (isAuthLoading) {
      return;
    }

    if (!isAuthenticated || !authService.isAuthenticated()) {
      setApplications([]);
      setMyDocRequests([]);
      setMyDummyTickets([]);
      setLoadError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const [loadedApps, userProfile, loadedTickets, loadedDocs] = await Promise.all([
        applicationService.getApplications(),
        userService.getProfile(),
        dummyTicketService.getMyRequests().catch(() => []),
        documentationService.getMyRequests().catch(() => [])
      ]);
      if (requestId !== activeRequestIdRef.current) {
        return;
      }
      setApplications(loadedApps);
      setProfile(userProfile);
      setFormData(userProfile);
      setMyDummyTickets(Array.isArray(loadedTickets) ? loadedTickets : []);
      setMyDocRequests(Array.isArray(loadedDocs) ? loadedDocs : []);
    } catch (err) {
      if (requestId !== activeRequestIdRef.current) {
        return;
      }
      console.error('Failed to load account data:', err);
      if (err.status === 401) {
        await authLogout();
      } else {
        setLoadError('Unable to load applications. Please try again.');
      }
    } finally {
      if (requestId === activeRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [isAuthLoading, isAuthenticated, authLogout]);

  const DOC_CORRECTION_ALLOWED_EXTS = ['PDF', 'JPG', 'JPEG', 'PNG', 'WEBP'];
  const DOC_CORRECTION_MAX_MB = 25;

  const handleLoadOrderDeliverables = async (oId) => {
    setLoadingDeliverablesOrderId(oId);
    setServiceActionErr('');
    try {
      const docs = await documentationService.getRequestDocuments(oId);
      const list = Array.isArray(docs) ? docs : [];
      setOrderDocsMap((prev) => ({ ...prev, [oId]: list }));
      return list;
    } catch (err) {
      setServiceActionErr(err?.message || 'Unable to load deliverables right now.');
      return [];
    } finally {
      setLoadingDeliverablesOrderId(null);
    }
  };

  const handleDownloadOrderDeliverable = async (oId, deliverableItem) => {
    const delivId = String(deliverableItem?.documentId || deliverableItem?.id || deliverableItem?._id || '').trim();
    const downloadKey = `${oId}:${delivId || deliverableItem?.name || 'file'}`;
    if (downloadingDeliverableKey === downloadKey) return;

    setDownloadingDeliverableKey(downloadKey);
    setServiceActionErr('');
    try {
      let docs = orderDocsMap[oId];
      if (!Array.isArray(docs) || docs.length === 0) {
        docs = await handleLoadOrderDeliverables(oId);
      }
      const delivs = (docs || []).filter((d) => d.documentCategory === 'DELIVERABLE');
      const matched = delivId
        ? delivs.find((d) => String(d.documentId || d.id || d._id || '') === delivId)
        : delivs[0];
      if (!matched) {
        setServiceActionErr('This deliverable file is no longer available. Please refresh your orders.');
        return;
      }
      if (matched.downloadLocked || matched.locked) {
        setServiceActionErr(matched.lockReason || 'Download is locked until payment and order completion are verified.');
        return;
      }
      await documentService.downloadDocument(matched, '', { authContext: 'customer' });
    } catch (err) {
      setServiceActionErr(err?.message || 'Download blocked or unavailable.');
    } finally {
      setDownloadingDeliverableKey(null);
    }
  };

  const handleDocCorrectionUpload = async (oId, corr, file) => {
    const corrId = String(corr?.correctionId || '').trim();
    const fbKey = `${oId}:${corrId}`;
    if (!corrId || !file || inFlightDocCorrRef.current[fbKey]) return;

    if (file.size === 0) {
      setDocCorrectionFeedback((prev) => ({
        ...prev,
        [fbKey]: { status: 'error', message: 'The selected file is empty. Please choose a valid document.' }
      }));
      return;
    }
    if (file.size > DOC_CORRECTION_MAX_MB * 1024 * 1024) {
      setDocCorrectionFeedback((prev) => ({
        ...prev,
        [fbKey]: { status: 'error', message: `File exceeds the ${DOC_CORRECTION_MAX_MB} MB maximum size limit.` }
      }));
      return;
    }
    const ext = String(file.name || '').split('.').pop()?.toUpperCase() || '';
    const mimeOk = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(String(file.type || '').toLowerCase());
    if (!DOC_CORRECTION_ALLOWED_EXTS.includes(ext) && !mimeOk) {
      setDocCorrectionFeedback((prev) => ({
        ...prev,
        [fbKey]: { status: 'error', message: 'Unsupported format. Please upload PDF, JPG, PNG, or WEBP.' }
      }));
      return;
    }

    inFlightDocCorrRef.current[fbKey] = true;
    setDocCorrectionFeedback((prev) => ({
      ...prev,
      [fbKey]: { status: 'uploading', message: 'Uploading correction document...' }
    }));
    setServiceActionErr('');

    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('documentType', corr.documentType || corr.title || 'Correction Document');
      if (corr.requirementKey) fd.append('requirementKey', corr.requirementKey);
      fd.append('correctionRequestId', corrId);
      fd.append('documentCategory', 'SUPPORTING');
      fd.append('serviceType', 'DOCUMENTATION');

      const up = await documentService.uploadDocumentDirect(fd);
      await documentationService.submitCorrection(oId, {
        correctionId: corrId,
        ...(corr.requirementKey ? { requirementKey: corr.requirementKey } : {}),
        documentId: up.documentId || up.id,
        storageKey: up.storageKey,
        documentType: corr.documentType || up.documentType,
        name: up.name || up.originalFilename || corr.title || 'Corrected Document'
      });

      setDocCorrectionFeedback((prev) => ({
        ...prev,
        [fbKey]: { status: 'success', message: 'Submitted for specialist review.' }
      }));
      setServiceActionMsg(`Correction submitted for "${corr.title || corr.documentType || 'requested document'}".`);
      await loadAccountData();
    } catch (err) {
      const msg = err?.data?.message || err?.message || 'Failed to upload correction document. Please retry.';
      setDocCorrectionFeedback((prev) => ({
        ...prev,
        [fbKey]: { status: 'error', message: msg }
      }));
    } finally {
      inFlightDocCorrRef.current[fbKey] = false;
    }
  };

  const handleLogout = async () => {
    activeRequestIdRef.current += 1;
    await authLogout();
    setApplications([]);
    setMyDocRequests([]);
    setMyDummyTickets([]);
    setLoadError(null);
    setProfile({
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      nationality: 'Indian',
      countryOfResidence: 'India',
      passportNumber: '',
      isEmailVerified: false
    });
    navigate('/login');
  };

  const handleClaimSubmit = async (e) => {
    e.preventDefault();
    setClaimError('');
    setClaimSuccess('');
    if (!claimRef.trim() || !claimKey.trim()) {
      setClaimError('Please provide both Reference Number and Traveller Passport Number.');
      return;
    }
    setIsClaiming(true);
    try {
      const linked = await applicationService.claimGuestApplication({
        referenceNumber: claimRef.trim().toUpperCase(),
        passportNumber: claimKey.trim().toUpperCase()
      });
      setClaimSuccess(`Application ${linked.referenceNumber || claimRef} successfully linked to your account!`);
      setClaimRef('');
      setClaimKey('');
      const freshApps = await applicationService.getApplications();
      setApplications(freshApps);
      setTimeout(() => {
        setShowClaimModal(false);
        setClaimSuccess('');
      }, 1800);
    } catch (err) {
      setClaimError(err.message || 'Failed to verify and link application.');
    } finally {
      setIsClaiming(false);
    }
  };

  useEffect(() => {
    if (isAuthLoading) {
      setIsLoading(true);
      return;
    }
    loadAccountData();
  }, [isAuthLoading, isAuthenticated, authUserId, loadAccountData]);

  // Query parameter auto-open (e.g. ?appId=MV-XXXXXX)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const appId = params.get('appId');
    if (appId && applications.length > 0) {
      const target = applications.find((a) => a.id.toLowerCase() === appId.toLowerCase());
      if (target) {
        setSelectedApp(target);
      }
    }
  }, [location.search, applications]);

  // Handle Field Change in Profile
  const handleProfileFieldChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  // Validation function for Profile Fields
  const validateProfileForm = () => {
    const errors = {};
    if (!formData.firstName.trim()) {
      errors.firstName = 'Enter your first name';
    }
    if (!formData.lastName.trim()) {
      errors.lastName = 'Enter your last name';
    }
    if (!formData.email.trim() || !formData.email.includes('@')) {
      errors.email = 'Enter a valid email address';
    }
    const cleanPhone = formData.phone.replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 10) {
      errors.phone = 'Enter a valid 10-digit phone number';
    }
    if (!formData.nationality.trim()) {
      errors.nationality = 'Select your nationality';
    }
    return errors;
  };

  // Handle Profile Save via Service Layer
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const errors = validateProfileForm();
    if (Object.keys(errors).length > 0) {
      // Validate ALL incorrect fields together at once
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setProfileSaveError('');
    setIsSavingProfile(true);
    try {
      const updated = await userService.updateProfile(formData);
      setProfile(updated);
      setIsEditing(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      console.error('Failed to save profile:', err);
      setProfileSaveError(err?.response?.data?.message || err?.message || 'Unable to save profile changes.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Cancel profile editing
  const handleCancelEdit = () => {
    setFormData(profile);
    setFormErrors({});
    setProfileSaveError('');
    setIsEditing(false);
  };

  // Load actual issued visa PDFs from backend when opening Visa Viewer
  useEffect(() => {
    let active = true;
    async function loadIssuedDocs() {
      if (!viewVisaModalApp?.id) {
        if (active) {
          setIssuedVisaDocs([]);
          setVisaDocError('');
        }
        return;
      }
      setIsLoadingVisaDocs(true);
      setVisaDocError('');
      try {
        const docs = await documentService.getDocumentsByApplication(viewVisaModalApp.id, { authContext: 'customer' });
        if (!active) return;
        const visaOnly = (Array.isArray(docs) ? docs : []).filter(
          (d) =>
            String(d.documentCategory || '').toUpperCase() === 'ISSUED_VISA' ||
            d.isVisaDoc === true ||
            /issued\s*visa/i.test(d.documentType || '')
        );
        setIssuedVisaDocs(visaOnly);
      } catch (err) {
        if (!active) return;
        setVisaDocError(err?.response?.data?.message || err?.message || 'Unable to load issued visa documents.');
      } finally {
        if (active) setIsLoadingVisaDocs(false);
      }
    }
    loadIssuedDocs();
    return () => {
      active = false;
    };
  }, [viewVisaModalApp]);

  const handleOpenUpdateInfoModal = (app) => {
    setCorrectionFiles({});
    setCorrectionNote('');
    setCorrectionSubmitError('');
    setUpdateInfoModalApp(app);
  };

  const handleCorrectionFileUpload = async (requestKey, reqObj, file) => {
    if (!file || !updateInfoModalApp) return;
    if (file.size === 0) {
      setCorrectionFiles((prev) => ({
        ...prev,
        [requestKey]: { error: 'Selected file is empty (0 bytes).' }
      }));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setCorrectionFiles((prev) => ({
        ...prev,
        [requestKey]: { error: 'File exceeds the 15 MB upload limit.' }
      }));
      return;
    }

    setCorrectionFiles((prev) => ({
      ...prev,
      [requestKey]: { fileName: file.name, uploading: true, error: null, docEntry: null }
    }));
    setCorrectionSubmitError('');

    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('documentType', reqObj?.documentType || 'Replacement Document');
      if (reqObj?.travellerId) fd.append('travellerId', reqObj.travellerId);
      if (reqObj?.requirementKey) fd.append('requirementKey', reqObj.requirementKey);
      fd.append('documentCategory', reqObj?.travellerId === 'SHARED' ? 'SHARED_APPLICATION' : 'TRAVELLER');
      if (reqObj?.requestId) fd.append('correctionRequestId', reqObj.requestId);
      if (reqObj?.documentId) fd.append('supersedesDocumentId', reqObj.documentId);

      const uploaded = await documentService.uploadDocument(updateInfoModalApp.id, fd, { authContext: 'customer' });
      const uploadedId = uploaded?.id || uploaded?.documentId || uploaded?._id;
      if (!uploadedId) {
        throw new Error('Server did not return an uploaded document identifier.');
      }
      setCorrectionFiles((prev) => ({
        ...prev,
        [requestKey]: {
          fileName: file.name,
          uploading: false,
          error: null,
          docEntry: { ...uploaded, id: uploadedId }
        }
      }));
    } catch (err) {
      setCorrectionFiles((prev) => ({
        ...prev,
        [requestKey]: {
          fileName: file.name,
          uploading: false,
          error: err?.response?.data?.message || err?.message || 'Upload failed. Please retry.',
          docEntry: null
        }
      }));
    }
  };

  // Handle Real Document Re-upload via Application Service
  const handleConfirmDocUpload = async () => {
    if (!updateInfoModalApp) return;
    const openReqs = (updateInfoModalApp.correctionRequests || []).filter((r) => r.status === 'OPEN');
    const submittedEntries = Object.entries(correctionFiles)
      .filter(([, entry]) => entry?.docEntry?.id && !entry?.uploading && !entry?.error);

    if (submittedEntries.length === 0) {
      setCorrectionSubmitError('Please upload at least one replacement document before submitting.');
      return;
    }

    setIsSubmittingDoc(true);
    setCorrectionSubmitError('');
    try {
      const correctionResponses = submittedEntries
        .map(([key, entry]) => {
          const matchedReq = openReqs.find((r) => (r.requestId || r.documentType) === key);
          if (!matchedReq?.requestId || matchedReq.requestId === 'default_correction') return null;
          return {
            requestId: matchedReq.requestId,
            replacementDocumentId: entry.docEntry.id,
            note: correctionNote.trim()
          };
        })
        .filter(Boolean);

      const updated = await applicationService.updateApplicationAction(updateInfoModalApp.id, {
        actionType: updateInfoModalApp.requiredAction || REQUIRED_ACTION.UPLOAD_DOCUMENT,
        replacementDocumentId: submittedEntries[0]?.[1]?.docEntry?.id,
        ...(correctionResponses.length > 0 ? { correctionResponses } : {}),
        message: correctionNote.trim() || 'Updated document submitted by customer for review.'
      });

      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      if (selectedApp?.id === updated.id) {
        setSelectedApp(updated);
      }

      const remainingOpen = (updated.correctionRequests || []).filter((r) => r.status === 'OPEN');
      if (remainingOpen.length > 0 && openReqs.length > remainingOpen.length) {
        setUpdateInfoModalApp(updated);
        setCorrectionFiles({});
        setCorrectionNote('');
        setCorrectionSubmitError(`Submitted ${correctionResponses.length || submittedEntries.length} document(s). ${remainingOpen.length} correction request(s) still open.`);
      } else {
        setUpdateInfoModalApp(null);
        setCorrectionFiles({});
        setCorrectionNote('');
      }
    } catch (err) {
      console.error('Failed to submit updated document:', err);
      setCorrectionSubmitError(err?.response?.data?.message || err?.message || 'Failed to submit correction.');
    } finally {
      setIsSubmittingDoc(false);
    }
  };

  const handleDownloadCustomerDoc = async (doc, appId) => {
    const docId = doc?.id || doc?._id || doc?.documentId;
    if (!docId) return;
    setDownloadingDocId(docId);
    setVisaDocError('');
    try {
      await documentService.downloadDocument(doc, appId);
    } catch (err) {
      setVisaDocError(err?.response?.data?.message || err?.message || 'Download failed.');
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handlePreviewCustomerDoc = async (doc, appId) => {
    const docId = doc?.id || doc?._id || doc?.documentId;
    if (!docId) return;
    try {
      const url = await documentService.getDocumentPreviewUrl(doc, appId);
      if (url && typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://localhost'))) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else if (url && url.startsWith('http://') && window.location.protocol === 'http:') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setServiceFeePaymentError(err?.response?.data?.message || err?.message || 'Preview failed.');
    }
  };

  // Helper for input field styling
  const getInputClass = (fieldName, hasValue) => {
    if (formErrors[fieldName]) {
      return 'border-red-400 bg-red-50/15 focus:border-red-500 focus:ring-2 focus:ring-red-100';
    }
    if (isEditing && hasValue && !formErrors[fieldName]) {
      return 'border-emerald-300 bg-emerald-50/10 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15';
    }
    return 'border-slate-200 bg-white hover:border-slate-300 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15';
  };

  return (
    <div className="bg-[#F8FAFC]/70 min-h-screen pb-28 pt-4 sm:pt-6 text-[#082B61]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8 sm:space-y-10">

        {/* ========================================================
        {/* ========================================================
            TOP HEADER (Minimal & Spacious)
            ======================================================== */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
              My Account
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
              {isAuthenticated && (profile.name || profile.firstName)
                ? `Welcome back, ${profile.firstName || profile.name}!`
                : 'View your profile and track visa application status.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            {isAuthenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowClaimModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:border-[#1479F5] text-[#082B61] hover:text-[#1479F5] text-xs font-bold transition-all shadow-xs cursor-pointer"
                  title="Link an application submitted as guest"
                >
                  <Link2 size={13} />
                  <span>Link Application</span>
                </button>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 text-xs font-bold transition-all cursor-pointer"
                  title="Sign out of your account"
                >
                  <LogOut size={13} />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  to="/login"
                  className="px-4 py-2 rounded-full border border-slate-200 hover:border-[#1479F5] text-xs font-bold text-[#082B61] hover:text-[#1479F5] transition-all"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="px-4 py-2 rounded-full bg-[#1479F5] hover:bg-[#0E65D2] text-white text-xs font-bold transition-all shadow-xs"
                >
                  Register
                </Link>
              </div>
            )}

            <Link
              to="/visa"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-bold transition-all shadow-xs"
            >
              <Compass size={14} />
              <span>Explore Visas</span>
            </Link>
          </div>
        </div>

        {isAuthLoading || (isAuthenticated && isLoading && !profile.email && applications.length === 0) ? (
          <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200/80 shadow-xs text-center space-y-4 max-w-lg mx-auto my-6">
            <div className="w-10 h-10 border-4 border-primary/20 border-t-primary rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-600">Restoring your account session...</p>
          </div>
        ) : loadError && isAuthenticated && applications.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 sm:p-12 border border-rose-200 shadow-xs text-center space-y-4 max-w-lg mx-auto my-6">
            <p className="text-sm font-semibold text-rose-700">{loadError}</p>
            <button
              type="button"
              onClick={loadAccountData}
              className="inline-flex items-center px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : !isAuthenticated ? (
          <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200/80 shadow-xs text-center space-y-6 max-w-lg mx-auto my-6 animate-in fade-in duration-300">
            <div className="w-16 h-16 rounded-full bg-blue-50 text-[#1479F5] flex items-center justify-center mx-auto shadow-inner">
              <User size={30} strokeWidth={2.2} />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl sm:text-2xl font-black text-[#082B61]">Welcome to NimuFly Account</h2>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Sign in to view your live visa applications, track government processing status, submit requested documents, and download approved e-visas.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link
                to="/login"
                className="w-full sm:w-auto px-7 py-3 rounded-full bg-[#1479F5] hover:bg-[#0E65D2] text-white text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5"
              >
                <span>Sign In</span>
                <ArrowRight size={14} />
              </Link>
              <Link
                to="/register"
                className="w-full sm:w-auto px-7 py-3 rounded-full bg-slate-100 hover:bg-slate-200 text-[#082B61] text-xs font-bold transition-all"
              >
                Create Account
              </Link>
            </div>
            <div className="pt-4 border-t border-slate-100 text-xs text-slate-400">
              Submitted an application as a guest? <Link to="/register" className="text-[#1479F5] font-bold hover:underline">Create an account</Link> or <Link to="/login" className="text-[#1479F5] font-bold hover:underline">sign in</Link> to link it with your passport or phone number.
            </div>
          </div>
        ) : (
          <>
            {/* ========================================================
                TOP NAVIGATION TABS
                ======================================================== */}
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl w-full sm:w-auto overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => navigate('/account')}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === 'overview'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard size={14} />
                <span>Overview</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/account/applications')}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === 'visas'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText size={14} />
                <span>Visa Applications ({applications.length})</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/account/profile')}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === 'profile'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <User size={14} />
                <span>Profile Details</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/account?tab=documentation')}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === 'documentation'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText size={14} />
                <span>Documentation ({myDocRequests.length})</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/account?tab=tickets')}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === 'tickets'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plane size={14} />
                <span>Flight Reservations ({myDummyTickets.length})</span>
              </button>
            </div>

            {/* ========================================================
                OVERVIEW DASHBOARD VIEW
                ======================================================== */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* Email Verification Banner if unverified */}
                {!profile.isEmailVerified && (
                  <div className="p-4 rounded-3xl bg-amber-50 border border-amber-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
                    <div className="flex items-start sm:items-center gap-2.5">
                      <ShieldAlert size={20} className="text-amber-600 flex-shrink-0 mt-0.5 sm:mt-0" />
                      <div>
                        <span className="font-extrabold text-amber-900 block text-xs sm:text-sm">
                          Email verification pending
                        </span>
                        <span className="text-amber-700 font-medium">
                          Verify your email address (<strong className="font-bold">{profile.email || 'your email'}</strong>) to receive embassy updates and e-visas.
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isResending}
                      onClick={handleResendVerification}
                      className="px-4 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shadow-xs disabled:opacity-50"
                    >
                      {isResending ? 'Sending...' : 'Resend Verification Email'}
                    </button>
                  </div>
                )}

                {/* Summary Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-xs flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Total Bookings</span>
                      <span className="text-2xl font-black text-[#082B61] mt-1 block">
                        {applications.length + myDocRequests.length + myDummyTickets.length}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium mt-0.5 block">
                        {applications.length} Visas • {myDocRequests.length} Docs • {myDummyTickets.length} Flights
                      </span>
                    </div>
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center">
                      <FileText size={22} />
                    </div>
                  </div>

                  <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-xs flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Visas Issued</span>
                      <span className="text-2xl font-black text-emerald-600 mt-1 block">
                        {applications.filter((a) => a.status === APPLICATION_STATUS.VISA_ISSUED).length}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium mt-0.5 block">Ready for travel</span>
                    </div>
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <CheckCircle2 size={22} />
                    </div>
                  </div>

                  <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-xs flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Action Needed</span>
                      <span className="text-2xl font-black text-rose-600 mt-1 block">
                        {applications.filter((a) => {
                          const hasDocOrStatusAction =
                            a.requiredAction === REQUIRED_ACTION.UPDATE_PHOTO ||
                            a.requiredAction === REQUIRED_ACTION.UPLOAD_DOCUMENT ||
                            a.requiredAction === REQUIRED_ACTION.PAY_SERVICE_FEE ||
                            getStatusConfig(a.status).isActionRequired;
                          const serviceFeeAmt = Number(a.pricingSnapshot?.totalServiceFee ?? a.serviceFeeTotal ?? 0);
                          const svcPaidOrWaived =
                            a.servicePaymentStatus === 'SUCCESS' ||
                            a.servicePaymentStatus === 'PAID' ||
                            a.servicePaymentStatus === 'NO_PAYMENT_REQUIRED';
                          const needsPostIssuanceServiceFee =
                            (a.status === APPLICATION_STATUS.VISA_ISSUED || a.status === APPLICATION_STATUS.COMPLETED) &&
                            serviceFeeAmt > 0 &&
                            !svcPaidOrWaived;
                          return hasDocOrStatusAction || needsPostIssuanceServiceFee;
                        }).length +
                          myDocRequests.filter((d) => d.status === 'ACTION_REQUIRED' || d.paymentStatus === 'PENDING').length +
                          myDummyTickets.filter((t) => t.status === 'ACTION_REQUIRED' || t.paymentStatus === 'PENDING').length}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium mt-0.5 block">Pending payment or response</span>
                    </div>
                    <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
                      <AlertCircle size={22} />
                    </div>
                  </div>
                </div>

                {/* Profile Glance & Quick Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <div className="sm:col-span-2 bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-extrabold text-[#082B61]">Profile Summary</h3>
                        <span className="text-[11px] text-slate-400 font-medium">Personal passport and travel credentials</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/account/profile')}
                        className="text-xs font-bold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        Manage Profile →
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold block">Name</span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">{profile.name || `${profile.firstName} ${profile.lastName}`.trim() || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold block">Email</span>
                        <span className="font-bold text-[#082B61] mt-0.5 block truncate">{profile.email || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold block">Phone</span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">{profile.phone || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold block">Nationality</span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">{profile.nationality || 'Indian'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-3">
                    <h3 className="text-sm font-extrabold text-[#082B61] pb-2 border-b border-slate-100">Quick Actions</h3>
                    <button
                      type="button"
                      onClick={() => setShowClaimModal(true)}
                      className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/70 text-left transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-2">
                        <Link2 size={15} className="text-[#2563EB]" />
                        <span className="text-xs font-bold text-[#082B61]">Link Guest Application</span>
                      </div>
                      <span className="text-xs text-slate-400 group-hover:text-[#2563EB]">→</span>
                    </button>

                    <Link
                      to="/visa"
                      className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/70 text-left transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-2">
                        <Compass size={15} className="text-[#2563EB]" />
                        <span className="text-xs font-bold text-[#082B61]">Apply for New Visa</span>
                      </div>
                      <span className="text-xs text-slate-400 group-hover:text-[#2563EB]">→</span>
                    </Link>

                    <Link
                      to="/dummy-tickets"
                      className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/70 text-left transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-2">
                        <Plane size={15} className="text-[#2563EB]" />
                        <span className="text-xs font-bold text-[#082B61]">Dummy Flight Itinerary</span>
                      </div>
                      <span className="text-xs text-slate-400 group-hover:text-[#2563EB]">→</span>
                    </Link>
                  </div>
                </div>

                {/* Recent Applications Preview */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-black text-[#082B61]">Recent Applications</h3>
                    {applications.length > 0 && (
                      <button
                        type="button"
                        onClick={() => navigate('/account/applications')}
                        className="text-xs font-bold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        View All ({applications.length}) →
                      </button>
                    )}
                  </div>

                  {applications.length === 0 ? (
                    <div className="bg-white rounded-3xl p-8 text-center border border-slate-200/80 shadow-xs space-y-3">
                      <FileText size={24} className="text-slate-400 mx-auto" />
                      <p className="text-xs font-bold text-[#082B61]">No visa applications yet</p>
                      <Link
                        to="/visa"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#2563EB] text-white text-xs font-bold shadow-xs"
                      >
                        <span>Explore Visas</span>
                        <span>→</span>
                      </Link>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {applications.slice(0, 2).map((app) => {
                        const statusCfg = getStatusConfig(app.status);
                        return (
                          <div
                            key={app.id}
                            className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs hover:border-blue-200 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3">
                              <span className="text-2xl select-none">{app.flagEmoji}</span>
                              <div>
                                <h4 className="text-sm font-extrabold text-[#082B61]">{app.destination || app.countryName} {app.visaType}</h4>
                                <span className="text-xs text-slate-400 font-mono font-bold block">{app.id}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-3">
                              <span className={`text-xs font-bold ${statusCfg.badgeText} px-2.5 py-1 rounded-full bg-slate-50 border border-slate-100`}>
                                {statusCfg.label}
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedApp(app)}
                                className="px-3.5 py-1.5 rounded-full bg-slate-100 hover:bg-[#2563EB] hover:text-white text-[#082B61] text-xs font-bold transition-all cursor-pointer"
                              >
                                View Details
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ========================================================
                PROFILE SECTION
                ======================================================== */}
            {activeTab === 'profile' && (
              <section aria-labelledby="profile-heading" className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-xs space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h2 id="profile-heading" className="text-base sm:text-lg font-black text-[#082B61]">
                Profile
              </h2>
              <span className="text-xs text-slate-400 font-medium">
                Personal details used across your visa applications
              </span>
            </div>

            {!isEditing ? (
              <button
                type="button"
                onClick={() => {
                  setFormData(profile);
                  setFormErrors({});
                  setIsEditing(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
              >
                <span>Edit Profile</span>
                <span className="text-sm">→</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSavingProfile}
                  className="px-3.5 py-1.5 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  disabled={isSavingProfile}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isSavingProfile && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Profile</span>
                </button>
              </div>
            )}
          </div>

          {saveSuccess && (
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-600" />
              <span>Profile details updated successfully!</span>
            </div>
          )}
          {profileSaveError && (
            <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-center gap-2">
              <AlertCircle size={15} className="text-red-600" />
              <span>{profileSaveError}</span>
            </div>
          )}

          {/* Profile Form Fields (Strict Label -> Short Instruction -> Input structure) */}
          <form onSubmit={handleSaveProfile} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 sm:gap-6">
              
              {/* Field 1: First Name */}
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  First Name
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Enter your first name
                </span>
                <div className="relative">
                  <input
                    type="text"
                    disabled={!isEditing}
                    placeholder=""
                    value={isEditing ? formData.firstName : profile.firstName}
                    onChange={(e) => handleProfileFieldChange('firstName', e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                      !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('firstName', formData.firstName)
                    }`}
                  />
                  {isEditing && formData.firstName.trim() && !formErrors.firstName && (
                    <Check size={14} className="text-emerald-600 stroke-[3] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                </div>
                {formErrors.firstName && (
                  <span className="text-[11px] font-bold text-red-600 mt-1 block">
                    {formErrors.firstName}
                  </span>
                )}
              </div>

              {/* Field 2: Last Name */}
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Last Name
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Enter your last name
                </span>
                <div className="relative">
                  <input
                    type="text"
                    disabled={!isEditing}
                    placeholder=""
                    value={isEditing ? formData.lastName : profile.lastName}
                    onChange={(e) => handleProfileFieldChange('lastName', e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                      !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('lastName', formData.lastName)
                    }`}
                  />
                  {isEditing && formData.lastName.trim() && !formErrors.lastName && (
                    <Check size={14} className="text-emerald-600 stroke-[3] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                </div>
                {formErrors.lastName && (
                  <span className="text-[11px] font-bold text-red-600 mt-1 block">
                    {formErrors.lastName}
                  </span>
                )}
              </div>

              {/* Field 3: Email Address */}
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#082B61] block leading-none">
                    Email Address
                  </label>
                  <div className="flex items-center gap-1.5">
                    {profile.isEmailVerified ? (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-extrabold border border-emerald-200">
                          <Check size={10} strokeWidth={3} />
                          <span>Verified</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setShowChangeEmailModal(true);
                            setNewEmailInput('');
                            setEmailChangePassword('');
                            setEmailChangeCurrentOtp('');
                            setEmailChangeCurrentOtpSent(false);
                            setEmailChangeOtp('');
                            setEmailChangeOtpSent(false);
                            setEmailChangeError('');
                            setEmailChangeSuccess('');
                          }}
                          className="text-[10px] font-bold text-[#2563EB] hover:underline cursor-pointer"
                        >
                          Change Email
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-extrabold border border-amber-200">
                          <AlertCircle size={10} />
                          <span>Unverified</span>
                        </span>
                        <button
                          type="button"
                          disabled={isResending}
                          onClick={handleResendVerification}
                          className="text-[10px] font-bold text-[#2563EB] hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {isResending ? 'Sending...' : 'Resend Link'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {resendStatus && (
                  <span className="text-[10px] font-semibold text-emerald-700 mt-1 block">
                    {resendStatus}
                  </span>
                )}
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Enter your email address
                </span>
                <div className="relative">
                  <input
                    type="email"
                    disabled={!isEditing}
                    placeholder=""
                    value={isEditing ? formData.email : profile.email}
                    onChange={(e) => handleProfileFieldChange('email', e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                      !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('email', formData.email)
                    }`}
                  />
                  {isEditing && formData.email.trim() && !formErrors.email && (
                    <Check size={14} className="text-emerald-600 stroke-[3] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                </div>
                {formErrors.email && (
                  <span className="text-[11px] font-bold text-red-600 mt-1 block">
                    {formErrors.email}
                  </span>
                )}
              </div>

              {/* Field 4: Phone Number */}
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Phone Number
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Enter your phone number
                </span>
                <div className="relative">
                  <input
                    type="tel"
                    disabled={!isEditing}
                    placeholder=""
                    value={isEditing ? formData.phone : profile.phone}
                    onChange={(e) => handleProfileFieldChange('phone', e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                      !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('phone', formData.phone)
                    }`}
                  />
                  {isEditing && formData.phone.trim() && !formErrors.phone && (
                    <Check size={14} className="text-emerald-600 stroke-[3] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                </div>
                {formErrors.phone && (
                  <span className="text-[11px] font-bold text-red-600 mt-1 block">
                    {formErrors.phone}
                  </span>
                )}
              </div>

              {/* Field 5: Nationality */}
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Nationality
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Select your nationality
                </span>
                <select
                  disabled={!isEditing}
                  value={isEditing ? formData.nationality : profile.nationality}
                  onChange={(e) => handleProfileFieldChange('nationality', e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                    !isEditing
                      ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default'
                      : getInputClass('nationality', formData.nationality)
                  }`}
                >
                  <option value="Indian">Indian (🇮🇳)</option>
                  <option value="Emirati">Emirati (🇦🇪)</option>
                  <option value="British">British (🇬🇧)</option>
                  <option value="American">American (🇺🇸)</option>
                  <option value="Canadian">Canadian (🇨🇦)</option>
                  <option value="Australian">Australian (🇦🇺)</option>
                  <option value="Singaporean">Singaporean (🇸🇬)</option>
                  <option value="Other">Other Nationality</option>
                </select>
                {formErrors.nationality && (
                  <span className="text-[11px] font-bold text-red-600 mt-1 block">
                    {formErrors.nationality}
                  </span>
                )}
              </div>

              {/* Field 6: Country of Residence */}
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Country of Residence
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Your current country of residency
                </span>
                <input
                  type="text"
                  disabled={!isEditing}
                  placeholder="e.g. India"
                  value={isEditing ? (formData.countryOfResidence || '') : (profile.countryOfResidence || '')}
                  onChange={(e) => handleProfileFieldChange('countryOfResidence', e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium text-[#082B61] transition-all focus:outline-none ${
                    !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('countryOfResidence', formData.countryOfResidence)
                  }`}
                />
              </div>

              {/* Field 7: Passport Number */}
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Passport Number
                </label>
                <span className="text-[11px] text-slate-400 font-medium block mt-1 mb-1.5">
                  Primary applicant passport booklet number
                </span>
                <input
                  type="text"
                  disabled={!isEditing}
                  placeholder="e.g. Z1234567"
                  value={isEditing ? (formData.passportNumber || '') : (profile.passportNumber || '')}
                  onChange={(e) => handleProfileFieldChange('passportNumber', e.target.value.toUpperCase())}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold uppercase text-[#082B61] transition-all focus:outline-none ${
                    !isEditing ? 'bg-slate-50/70 border-slate-200 text-slate-700 cursor-default' : getInputClass('passportNumber', formData.passportNumber)
                  }`}
                />
              </div>

            </div>
          </form>
        </section>
      )}

      {/* ========================================================
          MY APPLICATIONS & REQUESTS SECTION
          ======================================================== */}
      {(activeTab === 'visas' || activeTab === 'tickets' || activeTab === 'documentation') && (
        <section aria-labelledby="applications-heading" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 gap-3">
            <div>
              <h2 id="applications-heading" className="text-base sm:text-lg font-black text-[#082B61]">
                My Bookings & Requests
              </h2>
              <span className="text-xs text-slate-400 font-medium">
                Live visa applications, documentation services, and flight itinerary reservations
              </span>
            </div>

            <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl self-start sm:self-auto flex-wrap">
              <button
                type="button"
                onClick={() => navigate('/account/applications')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'visas'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Visa Applications ({applications.length})
              </button>
              <button
                type="button"
                onClick={() => navigate('/account?tab=documentation')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'documentation'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Documentation ({myDocRequests.length})
              </button>
              <button
                type="button"
                onClick={() => navigate('/account?tab=tickets')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'tickets'
                    ? 'bg-white text-[#2563EB] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Flight Reservations ({myDummyTickets.length})
              </button>
            </div>
          </div>

          {serviceActionMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              {serviceActionMsg}
            </div>
          )}
          {serviceActionErr && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
              {serviceActionErr}
            </div>
          )}

          {/* DOCUMENTATION ORDERS TAB CONTENT */}
          {activeTab === 'documentation' && (
            <div>
              {isLoading ? (
                <div className="bg-white rounded-3xl p-12 border border-slate-200/80 text-center space-y-3">
                  <Loader2 size={28} className="animate-spin text-[#2563EB] mx-auto" />
                  <p className="text-xs sm:text-sm font-bold text-[#082B61]">Loading documentation orders...</p>
                </div>
              ) : myDocRequests.length === 0 ? (
                <div className="bg-white rounded-3xl p-10 sm:p-14 text-center border border-slate-200/80 shadow-xs space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50/70 border border-blue-100 flex items-center justify-center text-[#2563EB]">
                    <FileText size={26} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base sm:text-lg font-black text-[#082B61]">No documentation orders yet</h3>
                    <p className="text-xs sm:text-sm text-slate-400 font-medium">
                      Your Cover Letter, Travel Itinerary, ITR, IEC, and MSME orders will appear here.
                    </p>
                  </div>
                  <Link
                    to="/documentation"
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold transition-all shadow-xs"
                  >
                    <span>Browse Documentation Services</span>
                    <span>→</span>
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {myDocRequests.map((order) => {
                    const oId = order._id || order.id || order.requestId;
                    const amount = order.pricingSnapshot?.totalAmount ?? order.totalAmount ?? order.price ?? 0;
                    const needsPay = order.paymentStatus === 'PENDING' && amount > 0;
                    const isReady = ['COMPLETED', 'Ready'].includes(order.status) && (order.paymentStatus === 'SUCCESS' || order.paymentStatus === 'NO_PAYMENT_REQUIRED' || amount === 0);
                    const loadedDeliverables = Array.isArray(orderDocsMap[oId])
                      ? orderDocsMap[oId].filter((d) => d.documentCategory === 'DELIVERABLE')
                      : null;
                    const deliverableEntries = loadedDeliverables
                      ? loadedDeliverables
                      : (Array.isArray(order.deliverables) ? order.deliverables : []);
                    const allCorrections = Array.isArray(order.correctionRequests) ? order.correctionRequests : [];
                    const openCorrections = allCorrections.filter((c) => c && c.status === 'OPEN');
                    const pastCorrections = allCorrections.filter((c) => c && c.status !== 'OPEN');
                    const supersededDocs = (Array.isArray(order.documents) ? order.documents : []).filter((d) => d?.isSuperseded);

                    return (
                      <div key={oId} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-xs font-bold text-[#2563EB] block">{order.requestId || order.referenceNumber}</span>
                            <h4 className="text-sm font-bold text-[#082B61]">{order.serviceTitle}</h4>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              {order.status}
                            </span>
                            <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                              order.paymentStatus === 'SUCCESS' || order.paymentStatus === 'NO_PAYMENT_REQUIRED'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {order.paymentStatus || (amount > 0 ? 'PAYMENT' : 'FREE')} • ₹{Number(amount).toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>

                        {order.adminMessage && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                            <strong className="text-[#082B61]">Specialist Note:</strong> {order.adminMessage}
                          </div>
                        )}

                        {openCorrections.length > 0 && (
                          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                            <div>
                              <p className="text-xs font-bold text-amber-900">
                                Action Required ({openCorrections.length} {openCorrections.length === 1 ? 'item' : 'items'})
                              </p>
                              <p className="text-[11px] text-amber-800/90 mt-0.5">
                                Upload each requested document separately. Accepted formats: PDF, JPG, PNG, WEBP (max {DOC_CORRECTION_MAX_MB} MB).
                              </p>
                            </div>
                            <div className="space-y-2.5">
                              {openCorrections.map((corr) => {
                                const fbKey = `${oId}:${corr.correctionId}`;
                                const fb = docCorrectionFeedback[fbKey];
                                const isUploading = fb?.status === 'uploading';
                                return (
                                  <div key={corr.correctionId} className="p-3 rounded-lg bg-white border border-amber-200/80 space-y-2">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                      <div className="min-w-0 space-y-0.5">
                                        <p className="font-bold text-[#082B61]">
                                          {corr.title || corr.documentType || 'Requested Document'}
                                        </p>
                                        <p className="text-slate-600">{corr.reason}</p>
                                        {corr.requirementKey && (
                                          <p className="text-[10.5px] text-slate-400">Field: {corr.requirementKey}</p>
                                        )}
                                      </div>
                                      <label
                                        className={`px-3 py-1.5 rounded-lg text-white font-bold inline-flex items-center gap-1.5 self-start shrink-0 ${
                                          isUploading ? 'bg-slate-400 cursor-not-allowed' : 'bg-[#082B61] hover:bg-[#123B7A] cursor-pointer'
                                        }`}
                                      >
                                        {isUploading && <Loader2 size={12} className="animate-spin" />}
                                        <span>{isUploading ? 'Uploading...' : 'Upload Document'}</span>
                                        <input
                                          type="file"
                                          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                                          className="hidden"
                                          disabled={isUploading}
                                          onChange={async (e) => {
                                            const f = e.target.files?.[0];
                                            e.target.value = '';
                                            if (f) await handleDocCorrectionUpload(oId, corr, f);
                                          }}
                                        />
                                      </label>
                                    </div>
                                    {fb?.message && (
                                      <p
                                        className={`text-[11px] font-semibold ${
                                          fb.status === 'error'
                                            ? 'text-rose-600'
                                            : fb.status === 'success'
                                              ? 'text-emerald-700'
                                              : 'text-[#2563EB]'
                                        }`}
                                      >
                                        {fb.message}
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {(pastCorrections.length > 0 || supersededDocs.length > 0) && (
                          <details className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-600">
                            <summary className="cursor-pointer font-semibold text-[#082B61]">
                              Correction &amp; Upload History ({pastCorrections.length + supersededDocs.length})
                            </summary>
                            <div className="mt-2 space-y-1.5 pt-2 border-t border-slate-200/80">
                              {pastCorrections.map((corr, idx) => (
                                <div key={corr.correctionId || idx} className="flex flex-wrap items-center justify-between gap-2">
                                  <span>
                                    <strong className="text-slate-700">{corr.title || corr.documentType || 'Correction'}:</strong>{' '}
                                    {corr.reason}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/80 text-slate-700">
                                    {corr.status}
                                  </span>
                                </div>
                              ))}
                              {supersededDocs.map((docItem, idx) => (
                                <div key={docItem.documentId || idx} className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                                  <span>Previous upload: {docItem.originalFilename || docItem.name || docItem.documentType}</span>
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80">
                                    Superseded
                                  </span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}

                        {isReady && (
                          <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/80 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-emerald-900">
                                Completed Deliverables ({deliverableEntries.length})
                              </span>
                              <button
                                type="button"
                                disabled={loadingDeliverablesOrderId === oId}
                                onClick={() => handleLoadOrderDeliverables(oId)}
                                className="text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {loadingDeliverablesOrderId === oId ? 'Refreshing...' : loadedDeliverables ? 'Refresh List' : 'Verify & Load Files'}
                              </button>
                            </div>
                            {deliverableEntries.length === 0 ? (
                              <p className="text-[11.5px] text-emerald-800/80">
                                No unlocked deliverable files available yet. Click Verify &amp; Load Files to check.
                              </p>
                            ) : (
                              <div className="space-y-1.5">
                                {deliverableEntries.map((deliv, idx) => {
                                  const dId = String(deliv?.documentId || deliv?.id || deliv?._id || '').trim();
                                  const dKey = `${oId}:${dId || deliv?.name || idx}`;
                                  const isLocked = Boolean(deliv?.downloadLocked || deliv?.locked);
                                  const label = deliv?.name || deliv?.originalFilename || `Deliverable ${idx + 1}`;
                                  return (
                                    <div key={dKey} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-emerald-200/70 rounded-lg px-3 py-2">
                                      <div className="min-w-0">
                                        <p className="text-xs font-bold text-[#082B61] truncate">{label}</p>
                                        {deliv?.originalFilename && deliv.originalFilename !== label && (
                                          <p className="text-[10.5px] text-slate-400 truncate">{deliv.originalFilename}</p>
                                        )}
                                        {isLocked && (
                                          <p className="text-[10.5px] text-amber-700">{deliv.lockReason || 'Locked pending verification'}</p>
                                        )}
                                      </div>
                                      <button
                                        type="button"
                                        disabled={isLocked || downloadingDeliverableKey === dKey}
                                        onClick={() => handleDownloadOrderDeliverable(oId, deliv)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer self-start sm:self-center shrink-0"
                                      >
                                        {downloadingDeliverableKey === dKey ? (
                                          <Loader2 size={12} className="animate-spin" />
                                        ) : (
                                          <Download size={12} />
                                        )}
                                        <span>{downloadingDeliverableKey === dKey ? 'Preparing...' : 'Download'}</span>
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {needsPay && (
                          <div className="flex items-center gap-2 flex-wrap pt-1">
                            <button
                              type="button"
                              disabled={payingOrderId === oId}
                              onClick={async () => {
                                setPayingOrderId(oId);
                                setServiceActionErr('');
                                setServiceActionMsg('');
                                try {
                                  const init = await paymentService.createPaymentOrder({
                                    resourceType: 'DOCUMENTATION_REQUEST',
                                    resourceId: oId,
                                    paymentStage: 'FULL_ORDER'
                                  });
                                  if (init?.noPaymentRequired) {
                                    await loadAccountData();
                                    return;
                                  }
                                  if (init?.provider === 'MOCK' || String(init?.orderId || '').startsWith('order_mock_')) {
                                    await paymentService.verifyPayment({
                                      orderId: init.orderId,
                                      paymentId: `pay_mock_${Date.now()}`,
                                      signature: `sig_mock_${Date.now()}`,
                                      resourceType: 'DOCUMENTATION_REQUEST',
                                      resourceId: oId
                                    });
                                    setServiceActionMsg('Payment confirmed! Your documentation order is now in review.');
                                    await loadAccountData();
                                    return;
                                  }
                                  await paymentService.openRazorpayCheckout({
                                    orderData: init,
                                    description: `${order.serviceTitle} (${order.requestId})`,
                                    prefill: {
                                      name: profile?.name || '',
                                      email: profile?.email || '',
                                      contact: profile?.phone || ''
                                    },
                                    onVerified: async (resp) => {
                                      await paymentService.verifyPayment({
                                        orderId: resp.razorpay_order_id || init.orderId,
                                        paymentId: resp.razorpay_payment_id,
                                        signature: resp.razorpay_signature,
                                        resourceType: 'DOCUMENTATION_REQUEST',
                                        resourceId: oId
                                      });
                                      setServiceActionMsg('Payment confirmed! Your documentation order is now in review.');
                                      await loadAccountData();
                                    },
                                    onDismiss: () => {
                                      setServiceActionErr('Payment cancelled before completion. You can retry safely.');
                                    },
                                    onError: (msg) => {
                                      setServiceActionErr(msg || 'Payment failed at gateway.');
                                    }
                                  });
                                } catch (err) {
                                  setServiceActionErr(err?.message || 'Unable to process payment.');
                                } finally {
                                  setPayingOrderId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                            >
                              <CreditCard size={13} />
                              <span>{payingOrderId === oId ? 'Opening Payment...' : `Complete Payment (₹${Number(amount).toLocaleString('en-IN')})`}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* DUMMY TICKETS TAB CONTENT */}
          {activeTab === 'tickets' && (
            <div>
              {isLoading ? (
                <div className="bg-white rounded-3xl p-12 border border-slate-200/80 text-center space-y-3">
                  <Loader2 size={28} className="animate-spin text-[#2563EB] mx-auto" />
                  <p className="text-xs sm:text-sm font-bold text-[#082B61]">Loading your flight reservations...</p>
                </div>
              ) : myDummyTickets.length === 0 ? (
                <div className="bg-white rounded-3xl p-10 sm:p-14 text-center border border-slate-200/80 shadow-xs space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50/70 border border-blue-100 flex items-center justify-center text-[#2563EB]">
                    <Plane size={26} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base sm:text-lg font-black text-[#082B61]">
                      No flight reservations yet
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-400 font-medium">
                      Your flight reservation itineraries will appear here.
                    </p>
                  </div>
                  <Link
                    to="/dummy-tickets"
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold transition-all shadow-xs"
                  >
                    <span>Request Flight Reservation</span>
                    <span>→</span>
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {myDummyTickets.map((ticket) => {
                    const tId = ticket._id || ticket.id || ticket.requestId;
                    const tAmount = ticket.pricingSnapshot?.totalAmount ?? ticket.totalAmount ?? ticket.price ?? 0;
                    const tNeedsPay = ticket.paymentStatus === 'PENDING' && tAmount > 0;
                    const tReady = ['Completed', 'COMPLETED', 'Ready'].includes(ticket.status) && (ticket.paymentStatus === 'SUCCESS' || ticket.paymentStatus === 'NO_PAYMENT_REQUIRED' || tAmount === 0);

                    return (
                      <div
                        key={tId}
                        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs hover:border-blue-200 transition-all space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center shrink-0">
                              <Plane size={18} />
                            </div>
                            <div>
                              <span className="font-mono text-xs font-bold text-[#2563EB] block">
                                {ticket.requestId}
                              </span>
                              <h4 className="text-sm font-bold text-[#082B61]">
                                {ticket.flight?.from} → {ticket.flight?.to} ({ticket.tripType})
                              </h4>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              {ticket.status}
                            </span>
                            {tAmount > 0 && (
                              <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                                ticket.paymentStatus === 'SUCCESS' || ticket.paymentStatus === 'NO_PAYMENT_REQUIRED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}>
                                {ticket.paymentStatus || 'PAYMENT'} • ₹{Number(tAmount).toLocaleString('en-IN')}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-xs">
                          <div>
                            <span className="text-[10px] text-slate-400 font-semibold block">Departure</span>
                            <span className="font-bold text-[#082B61]">{ticket.flight?.departureDate}</span>
                          </div>
                          {ticket.tripType === 'Return' && ticket.flight?.returnDate && (
                            <div>
                              <span className="text-[10px] text-slate-400 font-semibold block">Return</span>
                              <span className="font-bold text-[#082B61]">{ticket.flight?.returnDate}</span>
                            </div>
                          )}
                          <div>
                            <span className="text-[10px] text-slate-400 font-semibold block">Passengers</span>
                            <span className="font-bold text-[#082B61]">
                              {ticket.travellers?.length || 1} {ticket.travellers?.length === 1 ? 'Passenger' : 'Passengers'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-400 font-semibold block">Delivery Channel</span>
                            <span className="font-bold text-[#2563EB]">{ticket.deliveryMethod || 'WhatsApp'}</span>
                          </div>
                        </div>

                        {ticket.adminMessage && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                            <span className="font-bold text-[#082B61]">Booking Note:</span> {ticket.adminMessage}
                          </div>
                        )}

                        <div className="flex items-center gap-2 flex-wrap">
                          {tNeedsPay && (
                            <button
                              type="button"
                              disabled={payingOrderId === tId}
                              onClick={async () => {
                                setPayingOrderId(tId);
                                setServiceActionErr('');
                                try {
                                  const init = await paymentService.createPaymentOrder({
                                    resourceType: 'DUMMY_TICKET_REQUEST',
                                    resourceId: tId,
                                    paymentStage: 'FULL_ORDER'
                                  });
                                  if (init?.noPaymentRequired) {
                                    await loadAccountData();
                                    return;
                                  }
                                  if (init?.provider === 'MOCK' || String(init?.orderId || '').startsWith('order_mock_')) {
                                    await paymentService.verifyPayment({
                                      orderId: init.orderId,
                                      paymentId: `pay_mock_${Date.now()}`,
                                      signature: `sig_mock_${Date.now()}`,
                                      resourceType: 'DUMMY_TICKET_REQUEST',
                                      resourceId: tId
                                    });
                                    setServiceActionMsg('Payment confirmed! Flight itinerary queued for preparation.');
                                    await loadAccountData();
                                    return;
                                  }
                                  await paymentService.openRazorpayCheckout({
                                    orderData: init,
                                    description: `Flight Reservation (${ticket.requestId})`,
                                    prefill: {
                                      name: profile?.name || '',
                                      email: profile?.email || '',
                                      contact: profile?.phone || ''
                                    },
                                    onVerified: async (resp) => {
                                      await paymentService.verifyPayment({
                                        orderId: resp.razorpay_order_id || init.orderId,
                                        paymentId: resp.razorpay_payment_id,
                                        signature: resp.razorpay_signature,
                                        resourceType: 'DUMMY_TICKET_REQUEST',
                                        resourceId: tId
                                      });
                                      setServiceActionMsg('Payment confirmed! Flight itinerary queued for preparation.');
                                      await loadAccountData();
                                    },
                                    onDismiss: () => {
                                      setServiceActionErr('Payment cancelled before completion. You can retry safely.');
                                    },
                                    onError: (msg) => {
                                      setServiceActionErr(msg || 'Payment failed at gateway.');
                                    }
                                  });
                                } catch (err) {
                                  setServiceActionErr(err?.message || 'Unable to process payment.');
                                } finally {
                                  setPayingOrderId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                            >
                              <CreditCard size={13} />
                              <span>{payingOrderId === tId ? 'Opening Payment...' : `Complete Payment (₹${Number(tAmount).toLocaleString('en-IN')})`}</span>
                            </button>
                          )}

                          {tReady && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const docs = orderDocsMap[tId] || await dummyTicketService.getRequestDocuments(tId);
                                  setOrderDocsMap((prev) => ({ ...prev, [tId]: docs }));
                                  const delivs = (docs || []).filter((d) => d.documentCategory === 'DELIVERABLE' && !d.downloadLocked && !d.locked);
                                  if (delivs.length === 0) {
                                    setServiceActionErr('No unlocked itinerary PDF available yet.');
                                    return;
                                  }
                                  await documentService.downloadDocument(delivs[0], '', { authContext: 'customer' });
                                } catch (err) {
                                  setServiceActionErr(err?.message || 'Itinerary download unavailable.');
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                            >
                              <Download size={13} />
                              <span>Download Itinerary PDF</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* VISA APPLICATIONS TAB CONTENT */}
          {activeTab === 'visas' && (
            <div>
              {/* Loading State */}
              {isLoading ? (
                <div className="bg-white rounded-3xl p-12 border border-slate-200/80 text-center space-y-3">
                  <Loader2 size={28} className="animate-spin text-[#2563EB] mx-auto" />
                  <p className="text-xs sm:text-sm font-bold text-[#082B61]">Loading your visa applications...</p>
                </div>
              ) : loadError ? (
                /* Error State */
                <div className="bg-white rounded-3xl p-8 border border-red-200 text-center space-y-3">
                  <AlertCircle size={28} className="text-red-500 mx-auto" />
                  <p className="text-sm font-bold text-red-700">{loadError}</p>
                  <button
                    type="button"
                    onClick={loadAccountData}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#2563EB] text-white text-xs font-bold"
                  >
                    <RefreshCw size={13} />
                    <span>Retry</span>
                  </button>
                </div>
              ) : applications.length === 0 ? (
                /* ========================================================
                   EMPTY STATE
                   ======================================================== */
                <div className="bg-white rounded-3xl p-10 sm:p-14 text-center border border-slate-200/80 shadow-xs space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50/70 border border-blue-100 flex items-center justify-center text-[#2563EB]">
                    <FileText size={26} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base sm:text-lg font-black text-[#082B61]">
                      No applications yet
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-400 font-medium">
                      Your visa applications will appear here.
                    </p>
                  </div>
                  <Link
                    to="/visa"
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold transition-all shadow-xs"
                  >
                    <span>Explore Visas</span>
                    <span>→</span>
                  </Link>
                </div>
              ) : (
                /* ========================================================
                   APPLICATIONS LIST
                   ======================================================== */
                <div className="space-y-4">
                  {serviceFeePaymentSuccess && (
                    <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-semibold flex items-center gap-2.5 shadow-2xs">
                      <CheckCircle2 size={18} className="text-emerald-600 flex-shrink-0" />
                      <span>{serviceFeePaymentSuccess}</span>
                    </div>
                  )}
                  {serviceFeePaymentError && (
                    <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs sm:text-sm font-semibold flex items-center justify-between gap-2.5 shadow-2xs">
                      <div className="flex items-center gap-2.5">
                        <AlertCircle size={18} className="text-red-600 flex-shrink-0" />
                        <span>{serviceFeePaymentError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setServiceFeePaymentError(null)}
                        className="text-xs text-red-600 hover:text-red-800 font-bold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
              {applications.map((app) => {
                const statusCfg = getStatusConfig(app.status);
                const isVisaReady = app.status === APPLICATION_STATUS.VISA_ISSUED || app.status === APPLICATION_STATUS.COMPLETED;
                const hasOpenCorrection = Array.isArray(app.correctionRequests) && app.correctionRequests.some((r) => r.status === 'OPEN');
                const isActionReq =
                  statusCfg.isActionRequired ||
                  app.requiredAction === REQUIRED_ACTION.UPDATE_PHOTO ||
                  app.requiredAction === REQUIRED_ACTION.UPLOAD_DOCUMENT ||
                  hasOpenCorrection;
                const isRejected = app.status === APPLICATION_STATUS.REJECTED || app.status === 'REJECTED' || statusCfg.isRejected;
                const isGovPaid =
                  app.governmentPaymentStatus === 'SUCCESS' ||
                  app.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' ||
                  app.paymentStatus === 'SUCCESS' ||
                  app.paymentStatus === 'NO_PAYMENT_REQUIRED';
                const isServicePaid =
                  app.servicePaymentStatus === 'SUCCESS' ||
                  app.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ||
                  getServiceFeeAmount(app) === 0;
                const canDownloadVisa = isVisaReady && isServicePaid;

                return (
                  <div
                    key={app.id}
                    className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs hover:border-slate-300 transition-all space-y-4"
                  >
                    {/* Top: Destination Visa Title + ID */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2.5">
                        <span className="text-2xl select-none" role="img" aria-label={app.destination || app.countryName}>
                          {app.flagEmoji}
                        </span>
                        <div>
                          <h3 className="text-sm sm:text-base font-black text-[#082B61]">
                            {app.destination || app.countryName} {app.visaType}
                          </h3>
                          <div className="text-xs text-slate-400 font-medium flex items-center gap-2 mt-0.5">
                            <span>Application ID</span>
                            <span className="font-mono font-bold text-[#082B61]">{app.id}</span>
                          </div>
                        </div>
                      </div>

                      {/* Status Display */}
                      <div className="self-start sm:self-auto flex items-center gap-2">
                        <div className="flex flex-col sm:items-end">
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                            Status
                          </span>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className={`w-2 h-2 rounded-full ${statusCfg.dotColor}`} />
                            <span className={`text-xs font-bold ${statusCfg.badgeText}`}>
                              {statusCfg.label}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Compact Info Row */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                          Travellers
                        </span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">
                          {app.travellerCount} {app.travellerCount === 1 ? 'Traveller' : 'Travellers'}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                          Submitted
                        </span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">
                          {app.submittedDate}
                        </span>
                      </div>

                      <div className="col-span-2 sm:col-span-1">
                        <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                          Fee Status
                        </span>
                        <span className="font-bold text-[#082B61] mt-0.5 block">
                          {app.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED'
                            ? 'Govt. Fee ₹0'
                            : isGovPaid
                            ? `Govt. Fee Paid`
                            : 'Govt. Fee Due'}
                          {isVisaReady ? ` • ${isServicePaid ? 'Service Unlocked' : 'Service Fee Due'}` : ''}
                        </span>
                      </div>
                    </div>

                    {/* Visa Issued — Service Fee Payable Callout (Stage 2) */}
                    {isVisaReady && !isServicePaid && (
                      <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-amber-500 text-white flex items-center justify-center shadow-xs flex-shrink-0 mt-0.5">
                            <Clock size={16} strokeWidth={2.5} />
                          </div>
                          <div>
                            <span className="text-xs font-black text-amber-900 block">
                              Visa Issued — Pay NimuFly Service Fee
                            </span>
                            <span className="text-[11px] text-amber-800 font-medium">
                              Your visa has been issued! Pay the NimuFly service fee (₹{getServiceFeeAmount(app).toLocaleString('en-IN')}) to unlock visa download and delivery.
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handlePayServiceFee(app)}
                          disabled={serviceFeePayingId === app.id}
                          className="px-5 py-2 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold shadow-sm transition-all cursor-pointer whitespace-nowrap self-end sm:self-auto"
                        >
                          {serviceFeePayingId === app.id ? 'Opening Gateway...' : `Pay Service Fee (₹${getServiceFeeAmount(app).toLocaleString('en-IN')}) →`}
                        </button>
                      </div>
                    )}

                    {/* Visa Issued & Service Fee Satisfied Callout */}
                    {canDownloadVisa && (
                      <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200/80 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs flex-shrink-0">
                            <Check size={16} strokeWidth={3} />
                          </div>
                          <div>
                            <span className="text-xs font-black text-emerald-900 block">
                              Your visa is ready for download
                            </span>
                            <span className="text-[11px] text-emerald-700 font-medium">
                              {app.servicePaymentStatus === 'NO_PAYMENT_REQUIRED'
                                ? 'Issued visa ready (₹0 service fee)'
                                : 'Official issued visa unlocked (all fees paid)'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setViewVisaModalApp(app)}
                          className="px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm transition-all cursor-pointer whitespace-nowrap"
                        >
                          View & Download Visa →
                        </button>
                      </div>
                    )}

                    {/* Unpaid / Pending Government Payment Recovery Callout */}
                    {!isGovPaid && (app.paymentStatus === 'PENDING' || app.paymentStatus === 'FAILED' || app.governmentPaymentStatus === 'PENDING' || app.governmentPaymentStatus === 'FAILED') && (
                      <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-amber-500 text-white flex items-center justify-center shadow-xs flex-shrink-0 mt-0.5">
                            <AlertCircle size={16} strokeWidth={2.5} />
                          </div>
                          <div>
                            <span className="text-xs font-black text-amber-900 block">
                              Payment Required
                            </span>
                            <span className="text-xs font-medium block mt-0.5 text-amber-800">
                              Complete payment to submit your visa application for consular processing.
                            </span>
                          </div>
                        </div>

                        {(() => {
                          const countrySlug = app.countryId || (typeof app.country === 'object' ? app.country?.slug : null);
                          const visaSlug = (app.visaId && app.visaId !== countrySlug)
                            ? app.visaId
                            : (typeof app.visa === 'object' && app.visa?.slug && app.visa.slug !== countrySlug ? app.visa.slug : null);
                          const ref = encodeURIComponent(app.referenceNumber || app.id || '');

                          let targetPath;
                          if (countrySlug && countrySlug !== 'apply' && visaSlug) {
                            targetPath = `/visa/${encodeURIComponent(countrySlug)}/${encodeURIComponent(visaSlug)}/apply?resumeRef=${ref}`;
                          } else if (countrySlug && countrySlug !== 'apply') {
                            targetPath = `/visa/${encodeURIComponent(countrySlug)}/apply?resumeRef=${ref}`;
                          } else {
                            targetPath = `/visa/apply?resumeRef=${ref}`;
                          }

                          return (
                            <Link
                              to={targetPath}
                              className="px-4 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-extrabold shadow-sm transition-all cursor-pointer whitespace-nowrap self-start sm:self-auto inline-flex items-center gap-1.5"
                            >
                              <span>Complete Payment</span>
                              <span>→</span>
                            </Link>
                          );
                        })()}
                      </div>
                    )}

                    {/* Application Rejected Professional Callout */}
                    {isRejected && (
                      <div className="p-4 rounded-2xl bg-rose-50/80 border border-rose-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xs flex-shrink-0 mt-0.5">
                            <X size={15} strokeWidth={2.8} />
                          </div>
                          <div>
                            <span className="text-xs font-black text-rose-900 block">
                              Application Rejected
                            </span>
                            <span className="text-xs text-rose-700 font-medium block mt-0.5">
                              {app.adminMessage || 'The visa application was declined upon consular review.'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedApp(app)}
                          className="px-4 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-sm transition-all cursor-pointer whitespace-nowrap self-start sm:self-auto"
                        >
                          View Application →
                        </button>
                      </div>
                    )}

                    {/* Additional Info Notice with Dynamic Admin Message */}
                    {isActionReq && (
                      <div className="p-3.5 rounded-2xl bg-red-50/70 border border-red-200 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <AlertCircle size={16} className="text-red-600 flex-shrink-0" />
                          <span className="text-xs font-bold text-red-700">
                            {app.adminMessage || 'Consulate requested additional information.'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenUpdateInfoModal(app)}
                          className="px-3.5 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer transition-colors shadow-2xs whitespace-nowrap"
                        >
                          {statusCfg.actionLabel || 'Update Information →'}
                        </button>
                      </div>
                    )}

                    {/* Card Footer Actions */}
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                      <span className="text-slate-400 font-medium">
                        Expected: <strong className="text-slate-600">{app.expectedDate || 'Within processing window'}</strong>
                      </span>

                      <div className="flex items-center gap-2">
                        {isActionReq ? (
                          <button
                            type="button"
                            onClick={() => handleOpenUpdateInfoModal(app)}
                            className="inline-flex items-center gap-1 font-bold text-red-600 hover:text-red-800 transition-colors cursor-pointer"
                          >
                            <span>{statusCfg.actionLabel || 'Update Information →'}</span>
                          </button>
                        ) : canDownloadVisa ? (
                          <button
                            type="button"
                            onClick={() => setViewVisaModalApp(app)}
                            className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 transition-colors cursor-pointer"
                          >
                            <span>View Visa →</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedApp(app)}
                            className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:text-[#123B7A] transition-colors cursor-pointer"
                          >
                            <span>View Application</span>
                            <span className="text-sm">→</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
            </div>
          )}
        </section>
      )}
          </>
        )}

      </div>

      {/* ========================================================
          APPLICATION DETAILS & STATUS MODAL
          ======================================================== */}
      {selectedApp && (() => {
        const selectedStatusCfg = getStatusConfig(selectedApp.status);
        const isVisaReady = selectedApp.status === APPLICATION_STATUS.VISA_ISSUED || selectedApp.status === APPLICATION_STATUS.COMPLETED;
        const isServicePaid =
          selectedApp.servicePaymentStatus === 'SUCCESS' ||
          selectedApp.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ||
          getServiceFeeAmount(selectedApp) === 0;
        const canDownloadVisa = isVisaReady && isServicePaid;
        const isRejected = selectedApp.status === APPLICATION_STATUS.REJECTED || selectedApp.status === 'REJECTED' || selectedStatusCfg.isRejected;

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 shadow-2xl border border-slate-200/90 space-y-6">
              
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="text-xl select-none">{selectedApp.flagEmoji}</span>
                  <div>
                    <h3 className="text-base font-black text-[#082B61]">Application Details</h3>
                    <span className="text-xs text-slate-400 font-mono font-bold">{selectedApp.id}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedApp(null)}
                  className="w-8 h-8 rounded-full border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-400 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Key Application Meta */}
              <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50/70 border border-slate-100 text-xs">
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Destination</span>
                  <span className="font-bold text-[#082B61] mt-0.5 block">{selectedApp.destination || selectedApp.countryName}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Visa Type</span>
                  <span className="font-bold text-[#082B61] mt-0.5 block">{selectedApp.visaType}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Travellers</span>
                  <span className="font-bold text-[#082B61] mt-0.5 block">{selectedApp.travellerCount}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Submission Date</span>
                  <span className="font-bold text-[#082B61] mt-0.5 block">{selectedApp.submittedDate}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Fee Summary</span>
                  <span className="font-bold text-[#082B61] mt-0.5 block">
                    {selectedApp.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED'
                      ? 'Govt: ₹0'
                      : `Govt: ${selectedApp.governmentPaymentStatus || selectedApp.paymentStatus || 'PENDING'}`}
                    {` • Service: ${selectedApp.servicePaymentStatus || 'PENDING'}`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold block text-[10px] uppercase">Current Status</span>
                  <span className={`font-bold mt-0.5 block ${selectedStatusCfg.badgeText}`}>
                    {selectedStatusCfg.label}
                  </span>
                </div>
              </div>

              {/* Rejection Notice in Modal */}
              {isRejected && (
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs">
                  <div className="flex items-center gap-2 font-black text-rose-900 mb-1">
                    <X size={14} strokeWidth={2.8} className="text-rose-600" />
                    <span>Application Rejected</span>
                  </div>
                  <p className="text-rose-700 font-medium leading-relaxed">
                    {selectedApp.adminMessage || 'The visa application was declined upon consular review.'}
                  </p>
                </div>
              )}

              {/* ====================================================
                  APPLICATION STATUS TIMELINE
                  - Application Submitted (✓)
                  - Documents Verified (✓)
                  - Application Processing (● in NimuFly blue)
                  - Visa Issued (○)
                  ==================================================== */}
              <div className="space-y-3">
                <h4 className="text-xs font-black text-[#082B61] uppercase tracking-wider">
                  Application Status
                </h4>

                <div className="bg-white rounded-2xl p-4 border border-slate-200/80 space-y-3">
                  
                  {/* Stage 1: Application Submitted */}
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-300 flex items-center justify-center">
                        <Check size={12} strokeWidth={3} />
                      </span>
                      <span className="font-bold text-[#082B61]">Application Submitted</span>
                    </div>
                    <span className="text-emerald-700 font-extrabold text-xs">✓</span>
                  </div>

                  {/* Stage 2: Documents Verified */}
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      {selectedStatusCfg.timelineStep < 2 ? (
                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-400 border border-slate-200 flex items-center justify-center text-[10px] font-bold">
                          ○
                        </span>
                      ) : selectedStatusCfg.isActionRequired ? (
                        <span className="w-5 h-5 rounded-full bg-red-50 text-red-600 border border-red-300 flex items-center justify-center text-[10px] font-bold">
                          !
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-300 flex items-center justify-center">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                      <span className={`font-bold ${
                        selectedStatusCfg.isActionRequired ? 'text-red-700' : 'text-[#082B61]'
                      }`}>
                        Documents Verified
                      </span>
                    </div>

                    {selectedStatusCfg.timelineStep < 2 ? (
                      <span className="text-slate-300 font-bold text-xs">○</span>
                    ) : selectedStatusCfg.isActionRequired ? (
                      <span className="text-red-600 font-bold text-xs">Action Required</span>
                    ) : (
                      <span className="text-emerald-700 font-extrabold text-xs">✓</span>
                    )}
                  </div>

                  {/* Stage 3: Application Processing */}
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      {selectedStatusCfg.timelineStep === 3 ? (
                        <span className="w-5 h-5 rounded-full bg-[#2563EB] text-white flex items-center justify-center text-[10px] font-bold shadow-xs">
                          ●
                        </span>
                      ) : selectedStatusCfg.timelineStep > 3 ? (
                        <span className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-300 flex items-center justify-center">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-400 border border-slate-200 flex items-center justify-center text-[10px] font-bold">
                          ○
                        </span>
                      )}
                      <span className={`font-bold ${
                        selectedStatusCfg.timelineStep === 3 ? 'text-[#2563EB] font-black' : 'text-[#082B61]'
                      }`}>
                        Application Processing
                      </span>
                    </div>

                    {selectedStatusCfg.timelineStep === 3 ? (
                      <span className="text-[#2563EB] font-black text-xs">●</span>
                    ) : selectedStatusCfg.timelineStep > 3 ? (
                      <span className="text-emerald-700 font-extrabold text-xs">✓</span>
                    ) : (
                      <span className="text-slate-300 font-bold text-xs">○</span>
                    )}
                  </div>

                  {/* Stage 4: Visa Issued or Rejected */}
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      {isRejected ? (
                        <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center">
                          <X size={12} strokeWidth={3} />
                        </span>
                      ) : isVisaReady ? (
                        <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-400 border border-slate-200 flex items-center justify-center text-[10px] font-bold">
                          ○
                        </span>
                      )}
                      <span className={`font-bold ${
                        isRejected ? 'text-rose-700 font-black' : isVisaReady ? 'text-emerald-800 font-black' : 'text-slate-400'
                      }`}>
                        {isRejected ? 'Application Rejected' : 'Visa Issued'}
                      </span>
                    </div>

                    {isRejected ? (
                      <span className="text-rose-700 font-extrabold text-xs">✗</span>
                    ) : isVisaReady ? (
                      <span className="text-emerald-700 font-extrabold text-xs">✓</span>
                    ) : (
                      <span className="text-slate-300 font-bold text-xs">○</span>
                    )}
                  </div>

                </div>
              </div>

              {/* Travellers Info */}
              <div className="space-y-2">
                <h4 className="text-xs font-black text-[#082B61] uppercase tracking-wider">
                  Travellers ({selectedApp.travellers?.length || selectedApp.travellerCount})
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden text-xs">
                  {(selectedApp.travellers || []).map((t, idx) => (
                    <div key={t.id || idx} className="p-3 bg-white flex items-center justify-between">
                      <div>
                        <span className="font-bold text-[#082B61] block">{t.name}</span>
                        <span className="text-slate-400 text-[11px]">Passport: {t.passportNumber} • {t.nationality}</span>
                      </div>
                      <span className="text-[11px] font-bold text-slate-500 bg-slate-50 px-2.5 py-1 rounded-md">
                        {t.dob || t.gender || 'Traveller'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Documents Status */}
              <div className="space-y-2">
                <h4 className="text-xs font-black text-[#082B61] uppercase tracking-wider">
                  Uploaded Documents
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden text-xs">
                  {(selectedApp.documents || []).map((d, idx) => {
                    const upperStatus = String(d.status || d.verificationStatus || 'PENDING').toUpperCase();
                    const isIssuedDoc = String(d.documentCategory || '').toUpperCase() === 'ISSUED_VISA' || d.isVisaDoc;
                    const docTraveller = (selectedApp.travellers || []).find((t) => (t.travellerId || t.id) === d.travellerId);
                    return (
                      <div key={d.id || idx} className="p-3 bg-white flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText size={14} className="text-slate-400 flex-shrink-0" />
                          <div className="min-w-0">
                            <span className="font-medium text-[#082B61] truncate block">{d.name || d.documentType}</span>
                            <span className="text-[10px] text-slate-400 block">
                              {isIssuedDoc
                                ? 'Official Issued Visa'
                                : d.travellerId === 'SHARED'
                                ? 'Shared Document'
                                : docTraveller
                                ? `Traveller: ${docTraveller.name || docTraveller.firstName}`
                                : 'Application Document'}
                            </span>
                            {d.adminRemark && (
                              <span className="text-[10px] text-amber-700 font-medium block mt-0.5">
                                Note: {d.adminRemark}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            upperStatus === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : upperStatus === 'NEEDS_REUPLOAD' || upperStatus === 'REJECTED'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}>
                            {upperStatus === 'NEEDS_REUPLOAD' ? 'Replacement Needed' : upperStatus}
                          </span>
                          {(!isIssuedDoc || canDownloadVisa) && (d.documentId || d.id) && (
                            <button
                              type="button"
                              onClick={() => handlePreviewCustomerDoc(d, selectedApp.id)}
                              className="p-1 text-[#2563EB] hover:bg-blue-50 rounded cursor-pointer"
                              title="Preview document"
                            >
                              <Eye size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Service Fee Payment Required Banner inside Modal (Stage 2) */}
              {isVisaReady && !isServicePaid && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-900">
                    <Clock size={16} className="text-amber-600" />
                    <span>Visa Issued — NimuFly Service Fee Required</span>
                  </div>
                  <p className="font-medium text-amber-800">
                    Your visa has been issued! Pay the NimuFly service fee (₹{getServiceFeeAmount(selectedApp).toLocaleString('en-IN')}) to view and download your travel visa.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const appToPay = selectedApp;
                      setSelectedApp(null);
                      handlePayServiceFee(appToPay);
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white font-extrabold text-xs transition-colors shadow-2xs cursor-pointer"
                  >
                    <span>Pay NimuFly Service Fee (₹{getServiceFeeAmount(selectedApp).toLocaleString('en-IN')}) →</span>
                  </button>
                </div>
              )}

              {/* Action Banner inside Modal when Unlocked */}
              {canDownloadVisa && (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-emerald-900">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    <span>Your official visa is issued and ready for download</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setViewVisaModalApp(selectedApp);
                      setSelectedApp(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-colors shadow-2xs cursor-pointer"
                  >
                    <span>View & Download Visa →</span>
                  </button>
                </div>
              )}

              {/* Action Required Banner inside Modal with Dynamic Admin Message */}
              {(selectedStatusCfg.isActionRequired ||
                selectedApp.requiredAction === REQUIRED_ACTION.UPDATE_PHOTO ||
                selectedApp.requiredAction === REQUIRED_ACTION.UPLOAD_DOCUMENT ||
                (Array.isArray(selectedApp.correctionRequests) && selectedApp.correctionRequests.some((r) => r.status === 'OPEN'))) && (
                <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-red-900">
                    <AlertCircle size={16} className="text-red-600" />
                    <span>Consulate Action Required</span>
                  </div>
                  <p className="font-medium text-red-700">
                    {selectedApp.adminMessage || 'Consulate requested additional information.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedApp;
                      setSelectedApp(null);
                      handleOpenUpdateInfoModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white font-bold text-xs transition-colors shadow-2xs cursor-pointer"
                  >
                    <span>{selectedStatusCfg.actionLabel || 'Update Information →'}</span>
                  </button>
                </div>
              )}

              {/* Close Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedApp(null)}
                  className="w-full py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-600 transition-colors"
                >
                  Close Details
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* ========================================================
          VISA ISSUED DOCUMENT VIEWER MODAL
          ======================================================== */}
      {viewVisaModalApp && (() => {
        const viewerIsVisaReady =
          viewVisaModalApp.status === APPLICATION_STATUS.VISA_ISSUED ||
          viewVisaModalApp.status === APPLICATION_STATUS.COMPLETED;
        const viewerServiceSatisfied =
          viewVisaModalApp.servicePaymentStatus === 'SUCCESS' ||
          viewVisaModalApp.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' ||
          getServiceFeeAmount(viewVisaModalApp) === 0;
        const viewerCanDownload = viewerIsVisaReady && viewerServiceSatisfied;
        const vDetails = viewVisaModalApp.visaDetails || {};

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-xl w-full max-h-[92vh] overflow-y-auto p-6 sm:p-8 shadow-2xl border border-slate-200/90 space-y-6">

              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={20} className="text-emerald-600" />
                  <h3 className="text-base font-black text-[#082B61]">Issued Visa Documents</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setViewVisaModalApp(null)}
                  className="w-8 h-8 rounded-full border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-400 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Official Issuance Details */}
              <div className="p-5 rounded-2xl border border-emerald-200 bg-emerald-50/20 space-y-4">
                <div className="flex items-center justify-between border-b border-emerald-100 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="text-3xl">{viewVisaModalApp.flagEmoji}</span>
                    <div>
                      <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">
                        Application {viewVisaModalApp.id}
                      </span>
                      <h4 className="text-sm sm:text-base font-black text-[#082B61]">
                        {viewVisaModalApp.destination || viewVisaModalApp.countryName} — {viewVisaModalApp.visaType}
                      </h4>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-black tracking-wide uppercase">
                    {viewerIsVisaReady ? 'Issued' : viewVisaModalApp.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Visa Number</span>
                    <span className="font-mono font-bold text-[#082B61]">
                      {viewerCanDownload ? (vDetails.docNumber || viewVisaModalApp.visaDocNumber || 'See PDF') : 'Locked until Service Fee paid'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Entry Type</span>
                    <span className="font-bold text-[#082B61]">{vDetails.entryType || viewVisaModalApp.entryType || 'As per issued visa'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Primary Applicant</span>
                    <span className="font-bold text-[#082B61]">{viewVisaModalApp.travellers?.[0]?.name || profile.name || 'Applicant'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Passport Number</span>
                    <span className="font-mono font-bold text-[#082B61]">{viewVisaModalApp.travellers?.[0]?.passportNumber || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Validity / Expiry</span>
                    <span className="font-bold text-emerald-700">
                      {viewerCanDownload
                        ? (vDetails.expiryDate || vDetails.validUntil || vDetails.validity || viewVisaModalApp.validUntil || 'See PDF')
                        : 'Locked'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">Issue Date</span>
                    <span className="font-bold text-[#082B61]">{vDetails.issueDate || vDetails.issuedAt?.slice?.(0, 10) || 'Issued'}</span>
                  </div>
                </div>

                {vDetails.remarks && (
                  <div className="p-3 rounded-xl bg-white border border-emerald-100 text-xs text-slate-600">
                    <span className="font-bold text-[#082B61]">Issuance Notes: </span>
                    {vDetails.remarks}
                  </div>
                )}
              </div>

              {/* Real PDF Files List */}
              {viewerCanDownload && (
                <div className="space-y-2">
                  <span className="text-xs font-black text-[#082B61] uppercase tracking-wider block">
                    Official Issued Visa PDFs
                  </span>
                  {visaDocError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                      {visaDocError}
                    </div>
                  )}
                  {isLoadingVisaDocs ? (
                    <div className="p-4 rounded-xl border border-slate-200 text-xs text-slate-500 flex items-center gap-2">
                      <Loader2 size={14} className="animate-spin text-[#2563EB]" />
                      <span>Loading issued visa PDF documents...</span>
                    </div>
                  ) : issuedVisaDocs.length === 0 ? (
                    <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
                      No official PDF file is currently attached to this record. Please contact support if this issue persists.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                      {issuedVisaDocs.map((docItem, idx) => {
                        const docId = docItem.id || docItem._id || docItem.documentId;
                        const matchedTravellers = (docItem.applicableTravellerIds || (docItem.travellerId && docItem.travellerId !== 'SHARED' ? [docItem.travellerId] : []))
                          .map((tid) => (viewVisaModalApp.travellers || []).find((t) => (t.travellerId || t.id) === tid)?.name)
                          .filter(Boolean);
                        return (
                          <div key={docId || idx} className="p-3.5 bg-white flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-[#082B61] truncate block">
                                {docItem.originalFilename || docItem.documentType || `Issued_Visa_${idx + 1}.pdf`}
                              </span>
                              <span className="text-[11px] text-slate-500 block">
                                {matchedTravellers.length > 0 ? `Traveller(s): ${matchedTravellers.join(', ')}` : 'All Applicable Travellers'}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={downloadingDocId === docId}
                              onClick={() => handleDownloadCustomerDoc(docItem, viewVisaModalApp.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 flex-shrink-0"
                            >
                              {downloadingDocId === docId ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                              <span>Download PDF</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setViewVisaModalApp(null)}
                  className="px-5 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-600 hover:text-[#082B61] cursor-pointer"
                >
                  Close
                </button>
                {!viewerServiceSatisfied && (
                  <button
                    type="button"
                    onClick={() => {
                      const appToPay = viewVisaModalApp;
                      setViewVisaModalApp(null);
                      handlePayServiceFee(appToPay);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#123B7A] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    <CreditCard size={14} />
                    <span>Pay Service Fee (₹{getServiceFeeAmount(viewVisaModalApp).toLocaleString('en-IN')}) to Download</span>
                  </button>
                )}
              </div>

            </div>
          </div>
        );
      })()}

      {/* ========================================================
          UPDATE INFORMATION MODAL (Real Correction Re-Upload)
          ======================================================== */}
      {updateInfoModalApp && (() => {
        const openReqs = (updateInfoModalApp.correctionRequests || []).filter((r) => r.status === 'OPEN');
        const effectiveReqs = openReqs.length > 0
          ? openReqs
          : [{
              requestId: 'default_correction',
              documentType: updateInfoModalApp.requiredAction === REQUIRED_ACTION.UPDATE_PHOTO ? 'Passport Photograph' : 'Supporting Document',
              reason: updateInfoModalApp.adminMessage || 'Please upload a clearer replacement document.',
              targetType: 'DOCUMENT'
            }];
        const hasAnyUploading = Object.values(correctionFiles).some((c) => c?.uploading);
        const hasAnyReady = Object.values(correctionFiles).some((c) => c?.docEntry?.id && !c?.error);

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 shadow-2xl border border-slate-200/90 space-y-5">

              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-red-600 font-black text-sm">
                  <AlertCircle size={18} />
                  <span>Action Required — Upload Requested Document(s)</span>
                </div>
                <button
                  type="button"
                  disabled={isSubmittingDoc}
                  onClick={() => setUpdateInfoModalApp(null)}
                  className="w-8 h-8 rounded-full border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-400 hover:text-[#082B61] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {updateInfoModalApp.adminMessage && (
                <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
                  <strong className="block font-bold">Specialist Message:</strong>
                  <p className="font-medium">{updateInfoModalApp.adminMessage}</p>
                </div>
              )}

              <div className="space-y-3">
                {effectiveReqs.map((reqItem, rIdx) => {
                  const reqKey = reqItem.requestId || reqItem.documentType || `req_${rIdx}`;
                  const uploadState = correctionFiles[reqKey];
                  const trav = (updateInfoModalApp.travellers || []).find((t) => (t.travellerId || t.id) === reqItem.travellerId);

                  return (
                    <div key={reqKey} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-xs font-black text-[#082B61] block">
                            {reqItem.documentType || 'Requested Document'}
                          </span>
                          {trav && (
                            <span className="text-[11px] font-bold text-[#2563EB] block">
                              Traveller: {trav.name || `${trav.firstName || ''} ${trav.lastName || ''}`.trim()}
                            </span>
                          )}
                          <p className="text-[11px] text-slate-600 font-medium mt-0.5">{reqItem.reason}</p>
                        </div>
                      </div>

                      <label className="block">
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp"
                          disabled={uploadState?.uploading || isSubmittingDoc}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleCorrectionFileUpload(reqKey, reqItem, f);
                            e.target.value = '';
                          }}
                          className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-bold file:bg-white file:text-[#082B61] hover:file:border-[#2563EB] cursor-pointer"
                        />
                      </label>

                      {uploadState?.uploading && (
                        <div className="flex items-center gap-2 text-xs text-[#2563EB] font-semibold">
                          <Loader2 size={13} className="animate-spin" />
                          <span>Uploading {uploadState.fileName}...</span>
                        </div>
                      )}
                      {uploadState?.error && (
                        <div className="text-[11px] text-red-600 font-semibold">{uploadState.error}</div>
                      )}
                      {uploadState?.docEntry && !uploadState?.error && (
                        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-bold">
                          <CheckCircle2 size={13} className="text-emerald-600" />
                          <span>Uploaded {uploadState.fileName} — Ready for submission</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="text-xs font-bold text-[#082B61] block mb-1">Optional Note for Review Team</label>
                <textarea
                  rows={2}
                  value={correctionNote}
                  onChange={(e) => setCorrectionNote(e.target.value)}
                  placeholder="Optional details about your replacement document..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              {correctionSubmitError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                  {correctionSubmitError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={isSubmittingDoc}
                  onClick={() => setUpdateInfoModalApp(null)}
                  className="px-4 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={isSubmittingDoc || hasAnyUploading || !hasAnyReady}
                  onClick={handleConfirmDocUpload}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingDoc && <Loader2 size={13} className="animate-spin" />}
                  <span>Submit Replacement for Review</span>
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* ========================================================
          LINK / CLAIM GUEST APPLICATION MODAL
          ======================================================== */}
      {showClaimModal && (
        <div className="fixed inset-0 z-50 bg-[#082B61]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-100 space-y-5 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-[#082B61]">
                <div className="w-8 h-8 rounded-full bg-blue-50 text-[#1479F5] flex items-center justify-center shadow-inner">
                  <Link2 size={16} />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold">Link Guest Application</h3>
                  <p className="text-[11px] text-slate-400">Connect a previous visa application to your account</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowClaimModal(false);
                  setClaimError('');
                  setClaimSuccess('');
                }}
                className="p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleClaimSubmit} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Application Reference Number
                </label>
                <span className="text-[11px] text-slate-400 block mt-1 mb-1.5">
                  e.g. MV-240915-A1B2
                </span>
                <input
                  type="text"
                  required
                  placeholder="MV-XXXXXX"
                  value={claimRef}
                  onChange={(e) => setClaimRef(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-semibold text-[#082B61] uppercase focus:border-[#1479F5] focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[#082B61] block leading-none">
                  Traveller Passport Number
                </label>
                <span className="text-[11px] text-slate-400 block mt-1 mb-1.5">
                  Requires matching passport number and a verified phone or email on your signed-in account
                </span>
                <input
                  type="text"
                  required
                  placeholder="Enter passport number (e.g. Z1234567)"
                  value={claimKey}
                  onChange={(e) => setClaimKey(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-semibold text-[#082B61] uppercase focus:border-[#1479F5] focus:outline-none"
                />
              </div>

              {claimError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-center gap-2">
                  <AlertCircle size={15} className="flex-shrink-0 text-red-500" />
                  <span>{claimError}</span>
                </div>
              )}

              {claimSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
                  <CheckCircle2 size={15} className="flex-shrink-0 text-emerald-600" />
                  <span>{claimSuccess}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowClaimModal(false)}
                  className="px-4 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-500 hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isClaiming}
                  className="inline-flex items-center gap-2 px-6 py-2 rounded-full bg-[#1479F5] hover:bg-[#0E65D2] text-white text-xs font-bold transition-all disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  {isClaiming && <Loader2 size={13} className="animate-spin" />}
                  <span>Verify & Link</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Verified Email Change Modal */}
      {showChangeEmailModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-[#082B61]">Change Email Address</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  We will send a 6-digit verification code to confirm your new email address.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowChangeEmailModal(false)}
                className="text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>

            {emailChangeError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {emailChangeError}
              </div>
            )}
            {emailChangeSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                {emailChangeSuccess}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#082B61] mb-1">New Email Address</label>
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={newEmailInput}
                    onChange={(e) => {
                      setNewEmailInput(e.target.value);
                      setEmailChangeOtpSent(false);
                      setEmailChangeError('');
                    }}
                    placeholder="new-email@example.com"
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={emailChangeBusy || emailChangeCooldown > 0 || !newEmailInput.trim()}
                    onClick={async () => {
                      setEmailChangeError('');
                      setEmailChangeSuccess('');
                      setEmailChangeBusy(true);
                      try {
                        await authService.sendVerificationOtp({
                          target: newEmailInput.trim().toLowerCase(),
                          type: 'EMAIL',
                          purpose: 'EMAIL_CHANGE_OTP'
                        });
                        setEmailChangeOtpSent(true);
                        setEmailChangeCooldown(60);
                        setEmailChangeSuccess('Verification code sent to your new email address.');
                      } catch (err) {
                        setEmailChangeError(err?.message || 'Unable to send verification code.');
                      } finally {
                        setEmailChangeBusy(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-blue-50 text-[#2563EB] border border-blue-200 text-xs font-bold hover:bg-blue-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {emailChangeCooldown > 0 ? `${emailChangeCooldown}s` : emailChangeOtpSent ? 'Resend' : 'Send Code'}
                  </button>
                </div>
              </div>

              {emailChangeOtpSent && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-[#082B61] mb-1">6-Digit Verification Code</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={emailChangeOtp}
                      onChange={(e) => setEmailChangeOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-center font-mono font-bold tracking-[0.4em] text-sm outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#082B61] mb-1">
                      Confirm Current Account Identity
                    </label>
                    <p className="text-[11px] text-slate-500 mb-1.5">
                      Enter your current password, OR verify a 6-digit code sent to <strong className="text-[#082B61]">{profile.email}</strong> (for Google / passwordless accounts).
                    </p>
                    <input
                      type="password"
                      value={emailChangePassword}
                      onChange={(e) => setEmailChangePassword(e.target.value)}
                      placeholder="Current password (if you have one)"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm outline-none focus:border-[#2563EB] mb-2"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={emailChangeCurrentOtp}
                        onChange={(e) => setEmailChangeCurrentOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Current email 6-digit code"
                        className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-center font-mono font-bold tracking-[0.25em] text-xs outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        disabled={emailChangeBusy || emailChangeCurrentCooldown > 0 || !profile.email}
                        onClick={async () => {
                          setEmailChangeError('');
                          setEmailChangeSuccess('');
                          setEmailChangeBusy(true);
                          try {
                            await authService.sendVerificationOtp({
                              target: String(profile.email).trim().toLowerCase(),
                              type: 'EMAIL',
                              purpose: 'EMAIL_CHANGE_CURRENT_OTP'
                            });
                            setEmailChangeCurrentOtpSent(true);
                            setEmailChangeCurrentCooldown(60);
                            setEmailChangeSuccess('Verification code sent to your current email address.');
                          } catch (err) {
                            setEmailChangeError(err?.message || 'Unable to send code to current email.');
                          } finally {
                            setEmailChangeBusy(false);
                          }
                        }}
                        className="px-3 py-2 rounded-xl bg-slate-100 text-[#082B61] border border-slate-200 text-[11px] font-bold hover:bg-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {emailChangeCurrentCooldown > 0 ? `${emailChangeCurrentCooldown}s` : emailChangeCurrentOtpSent ? 'Resend' : 'Verify Current'}
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowChangeEmailModal(false)}
                      className="px-4 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={
                        emailChangeBusy ||
                        emailChangeOtp.length !== 6 ||
                        (!emailChangePassword && emailChangeCurrentOtp.length !== 6)
                      }
                      onClick={async () => {
                        setEmailChangeError('');
                        setEmailChangeBusy(true);
                        const targetEmail = newEmailInput.trim().toLowerCase();
                        try {
                          let currentEmailVerificationToken = '';
                          if (!emailChangePassword && emailChangeCurrentOtp.length === 6) {
                            const currRes = await authService.verifyOtp({
                              target: String(profile.email).trim().toLowerCase(),
                              type: 'EMAIL',
                              code: emailChangeCurrentOtp,
                              purpose: 'EMAIL_CHANGE_CURRENT_OTP'
                            });
                            currentEmailVerificationToken = currRes?.verificationToken || '';
                            if (!currentEmailVerificationToken) {
                              throw new Error('Current email verification failed.');
                            }
                          }
                          const vRes = await authService.verifyOtp({
                            target: targetEmail,
                            type: 'EMAIL',
                            code: emailChangeOtp,
                            purpose: 'EMAIL_CHANGE_OTP'
                          });
                          const vToken = vRes?.verificationToken;
                          if (!vToken) throw new Error('Verification token was not received.');
                          await authService.changeEmail({
                            newEmail: targetEmail,
                            verificationToken: vToken,
                            password: emailChangePassword,
                            currentEmailVerificationToken
                          });
                          setProfile((prev) => ({ ...prev, email: targetEmail, isEmailVerified: true }));
                          setFormData((prev) => ({ ...prev, email: targetEmail }));
                          setShowChangeEmailModal(false);
                        } catch (err) {
                          setEmailChangeError(err?.message || 'Unable to update email address.');
                        } finally {
                          setEmailChangeBusy(false);
                        }
                      }}
                      className="px-5 py-2 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      {emailChangeBusy ? 'Updating...' : 'Confirm Email Change'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
