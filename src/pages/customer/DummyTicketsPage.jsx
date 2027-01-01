import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plane,
  Calendar,
  User,
  Plus,
  Trash2,
  Mail,
  Phone,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  FileCheck
} from 'lucide-react';
import { dummyTicketService, authService, paymentService, applicationService } from '../../services';
import { useAuth } from '../../context/AuthContext';
import AirportAutocomplete from '../../components/common/AirportAutocomplete';
import VerifiedFieldBadge from '../../components/common/VerifiedFieldBadge';
import { validateName } from '../../utils/nameValidator';
import { validateEmail } from '../../utils/emailValidator';
import { validatePhone } from '../../utils/phoneValidator';

const DIAL_CODES = [
  { code: '+91', country: 'India' },
  { code: '+971', country: 'UAE' },
  { code: '+1', country: 'USA/Canada' },
  { code: '+44', country: 'UK' },
  { code: '+65', country: 'Singapore' },
  { code: '+66', country: 'Thailand' },
  { code: '+60', country: 'Malaysia' },
  { code: '+61', country: 'Australia' },
  { code: '+49', country: 'Germany' },
  { code: '+33', country: 'France' }
];

const PURPOSE_OPTIONS = [
  'Visa Application',
  'Proof of Return / Onward Journey',
  'Immigration & Border Control',
  'Visa Extension',
  'Company / Travel Authorization',
  'Other'
];

export default function DummyTicketsPage() {
  const navigate = useNavigate();
  const { user, refreshProfile } = useAuth();

  // Catalogue packages & dynamic backend quote
  const [packages, setPackages] = useState([]);
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [liveQuote, setLiveQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [checkoutSessionId, setCheckoutSessionId] = useState(
    () => `chk_flt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );
  const draftRevisionRef = React.useRef(null);
  const draftInitializedRef = React.useRef(false);
  const draftSaveInFlightRef = React.useRef(false);
  const draftDirtyWhileSavingRef = React.useRef(false);
  const draftEpochRef = React.useRef(0);
  const draftSaveSeqRef = React.useRef(0);
  const lastSavedDigestRef = React.useRef('');
  const [draftStatus, setDraftStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [recoverableDraft, setRecoverableDraft] = useState(null);
  const [draftRecoveredBanner, setDraftRecoveredBanner] = useState('');

  // Trip Type: One Way | Return | Multi-City
  const [tripType, setTripType] = useState('Return');

  // Travellers List (Person 1, Person 2, ...)
  const [travellers, setTravellers] = useState([
    {
      id: 1,
      title: 'Mr',
      firstName: '',
      lastName: '',
      dateOfBirth: '',
      nationality: 'Indian'
    }
  ]);

  // Contact Details
  const [contact, setContact] = useState({
    dialCode: '+91',
    phone: '',
    email: ''
  });
  const [isPhoneVerified, setIsPhoneVerified] = useState(false);
  const [emailValid, setEmailValid] = useState(false);

  // Ticket / Flight Details with IATA codes + multi-city segments
  const [flight, setFlight] = useState({
    from: '',
    fromIata: '',
    to: '',
    toIata: '',
    departureDate: '',
    returnDate: '',
    segments: [
      { from: '', fromIata: '', to: '', toIata: '', departureDate: '' },
      { from: '', fromIata: '', to: '', toIata: '', departureDate: '' }
    ]
  });

  // Other Details
  const [purpose, setPurpose] = useState('Visa Application');
  const [message, setMessage] = useState('');

  // Receiving Details
  const [requiredDate, setRequiredDate] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState('WhatsApp');

  // OTP + Checkout + Submission States
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [verifiedTokenState, setVerifiedTokenState] = useState({ phone: '', token: '' });
  const [createdOrder, setCreatedOrder] = useState(null);
  const [priceChangedNotice, setPriceChangedNotice] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [submittedRequest, setSubmittedRequest] = useState(null);

  useEffect(() => {
    if (otpCooldown <= 0) return undefined;
    const timer = setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [otpCooldown]);

  // Load active flight reservation packages from backend catalogue
  useEffect(() => {
    let mounted = true;
    async function loadPackages() {
      setPackagesLoading(true);
      try {
        const list = await dummyTicketService.getAllServices({ status: 'ACTIVE' });
        if (mounted && Array.isArray(list) && list.length > 0) {
          setPackages(list);
          setSelectedPackage(list[0]);
        }
      } catch (err) {
        if (mounted) setQuoteError(err?.message || 'Unable to load flight reservation packages.');
      } finally {
        if (mounted) setPackagesLoading(false);
      }
    }
    loadPackages();
    return () => { mounted = false; };
  }, []);

  // Load any saved flight reservation draft cleanly (server-side; zero sensitive browser storage)
  useEffect(() => {
    let mounted = true;
    const epoch = draftEpochRef.current;
    const pkgSlug = selectedPackage?.slug || 'default';
    async function loadFlightDraft() {
      try {
        const res = await applicationService.getApplicationDraft({
          serviceType: 'DUMMY_TICKET',
          serviceSlug: pkgSlug,
          checkoutSessionId
        });
        if (!mounted || epoch !== draftEpochRef.current) return;
        if (res?.draft && (res.draft.formData || res.draft.pendingOrderRef)) {
          setRecoverableDraft(res.draft);
        } else {
          draftInitializedRef.current = true;
        }
      } catch {
        if (mounted && epoch === draftEpochRef.current) draftInitializedRef.current = true;
      }
    }
    if (!packagesLoading) loadFlightDraft();
    return () => { mounted = false; };
  }, [packagesLoading, selectedPackage?.slug]);

  const flushFlightDraftSave = async ({ keepalive = false } = {}) => {
    if (!draftInitializedRef.current || submittedRequest || recoverableDraft) return;
    const hasContent =
      Boolean(flight.from || flight.to || contact.phone || contact.email) ||
      travellers.some((t) => t.firstName || t.lastName) ||
      Boolean(createdOrder);
    if (!hasContent) return;

    const epoch = draftEpochRef.current;
    const payload = {
      serviceType: 'DUMMY_TICKET',
      serviceSlug: selectedPackage?.slug || 'default',
      packageId: selectedPackage?._id || '',
      checkoutSessionId,
      currentStep: 'details',
      expectedRevision: draftRevisionRef.current,
      pendingOrderRef: createdOrder?.requestId || createdOrder?.referenceNumber || '',
      formData: {
        tripType,
        travellers,
        contact,
        flight,
        purpose,
        message,
        requiredDate,
        deliveryMethod
      }
    };
    const digest = JSON.stringify({ formData: payload.formData, pendingOrderRef: payload.pendingOrderRef });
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
      if (epoch === draftEpochRef.current && seq === draftSaveSeqRef.current) {
        if (res?.draft?.revision) draftRevisionRef.current = res.draft.revision;
        lastSavedDigestRef.current = digest;
        setDraftStatus('saved');
      }
    } catch (err) {
      if (epoch === draftEpochRef.current && seq === draftSaveSeqRef.current) {
        if (err?.status === 409 && err?.data?.data?.latestRevision) {
          draftRevisionRef.current = err.data.data.latestRevision;
        }
        setDraftStatus('error');
      }
    } finally {
      if (epoch === draftEpochRef.current) {
        draftSaveInFlightRef.current = false;
        if (draftDirtyWhileSavingRef.current) {
          draftDirtyWhileSavingRef.current = false;
          setTimeout(() => { flushFlightDraftSave(); }, 500);
        }
      }
    }
  };

  const handleSelectPackage = async (pkg) => {
    const currentKey = selectedPackage?._id || selectedPackage?.slug;
    const nextKey = pkg?._id || pkg?.slug;
    if (!pkg || currentKey === nextKey) return;

    // Best-effort flush of current package draft before isolating the next package
    await flushFlightDraftSave();
    draftEpochRef.current += 1;
    draftSaveSeqRef.current += 1;
    draftRevisionRef.current = null;
    draftInitializedRef.current = false;
    draftSaveInFlightRef.current = false;
    draftDirtyWhileSavingRef.current = false;
    lastSavedDigestRef.current = '';
    setRecoverableDraft(null);
    setDraftRecoveredBanner('');
    setDraftStatus('idle');
    setCreatedOrder(null);
    setVerifiedTokenState({ phone: '', token: '' });
    setCheckoutSessionId(`chk_flt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
    setSelectedPackage(pkg);
    if (Array.isArray(pkg.supportedItineraryTypes) && pkg.supportedItineraryTypes.length > 0 && !pkg.supportedItineraryTypes.includes(tripType)) {
      setTripType(pkg.supportedItineraryTypes[0]);
    }
  };

  useEffect(() => {
    if (!draftInitializedRef.current || submittedRequest || recoverableDraft) return undefined;
    const t = setTimeout(() => { flushFlightDraftSave(); }, 2500);
    return () => clearTimeout(t);
  }, [tripType, travellers, contact, flight, purpose, message, requiredDate, deliveryMethod, createdOrder, selectedPackage?.slug, submittedRequest, recoverableDraft]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushFlightDraftSave({ keepalive: true });
    };
    const onPageHide = () => {
      flushFlightDraftSave({ keepalive: true });
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  });

  const handleResumeFlightDraft = async () => {
    const d = recoverableDraft;
    if (!d) return;
    draftRevisionRef.current = d.revision || 1;
    if (d.checkoutSessionId) setCheckoutSessionId(d.checkoutSessionId);
    const fd = d.formData || {};
    if (fd.tripType) setTripType(fd.tripType);
    if (Array.isArray(fd.travellers) && fd.travellers.length > 0) setTravellers(fd.travellers);
    if (fd.contact) setContact((p) => ({ ...p, ...fd.contact }));
    if (fd.flight) setFlight((p) => ({ ...p, ...fd.flight }));
    if (fd.purpose) setPurpose(fd.purpose);
    if (typeof fd.message === 'string') setMessage(fd.message);
    if (typeof fd.requiredDate === 'string') setRequiredDate(fd.requiredDate);
    if (fd.deliveryMethod) setDeliveryMethod(fd.deliveryMethod);

    if (d.pendingOrderRef) {
      try {
        const existing = await dummyTicketService.getRequestById(d.pendingOrderRef);
        if (existing && !['CANCELLED', 'Cancelled'].includes(existing.status)) {
          setCreatedOrder(existing);
          if (existing.paymentStatus === 'SUCCESS' || existing.paymentStatus === 'NO_PAYMENT_REQUIRED') {
            setSubmittedRequest(existing);
            setRecoverableDraft(null);
            return;
          }
        }
      } catch {
        // Fall through to form recovery when unauthenticated or order inaccessible
      }
    }

    setRecoverableDraft(null);
    setDraftRecoveredBanner('Your saved flight reservation details have been restored.');
    setDraftStatus('saved');
    draftInitializedRef.current = true;
  };

  const handleDiscardFlightDraft = async () => {
    if (!window.confirm('Discard your saved flight reservation draft and start fresh?')) return;
    await applicationService.deleteApplicationDraft({
      serviceType: 'DUMMY_TICKET',
      serviceSlug: selectedPackage?.slug || 'default'
    }).catch(() => {});
    draftRevisionRef.current = null;
    lastSavedDigestRef.current = '';
    setRecoverableDraft(null);
    setDraftStatus('idle');
    draftInitializedRef.current = true;
  };

  // Re-fetch authoritative quote whenever package, traveller count, or itinerary segment count changes
  const segmentCount = tripType === 'Multi-City'
    ? (flight.segments?.length || 2)
    : (tripType === 'Return' ? 2 : 1);

  useEffect(() => {
    let mounted = true;
    async function refreshQuote() {
      if (!selectedPackage?._id && !selectedPackage?.slug) return;
      setQuoteError('');
      try {
        const qRes = await dummyTicketService.quoteRequest({
          serviceId: selectedPackage._id,
          serviceSlug: selectedPackage.slug,
          passengers: travellers.length,
          segments: segmentCount,
          tripType
        });
        if (mounted && qRes?.quote) {
          setLiveQuote(qRes.quote);
        }
      } catch (err) {
        if (mounted) {
          setLiveQuote(null);
          setQuoteError(err?.message || 'Pricing unavailable for this selection.');
        }
      }
    }
    refreshQuote();
    return () => { mounted = false; };
  }, [selectedPackage?._id, selectedPackage?.slug, travellers.length, segmentCount, tripType]);

  // Autofill user details if logged in
  useEffect(() => {
    if (!user) return;
    setContact((prev) => ({
      ...prev,
      email: prev.email || user.email || '',
      phone: prev.phone || user.phone || ''
    }));
    if (travellers.length === 1 && !travellers[0].firstName && (user.firstName || user.name)) {
      const parts = (user.name || '').split(' ');
      setTravellers([
        {
          id: 1,
          title: 'Mr',
          firstName: user.firstName || parts[0] || '',
          lastName: user.lastName || parts.slice(1).join(' ') || '',
          dateOfBirth: '',
          nationality: user.nationality || 'Indian'
        }
      ]);
    }
  }, [user]);

  // Add traveller (enforcing configured maxPassengers)
  const handleAddPerson = () => {
    const maxPax = Number(selectedPackage?.maxPassengers) || 9;
    if (travellers.length >= maxPax) return;
    setTravellers((prev) => [
      ...prev,
      {
        id: Date.now(),
        title: 'Mr',
        firstName: '',
        lastName: '',
        dateOfBirth: '',
        nationality: 'Indian'
      }
    ]);
  };

  // Remove traveller (only if > 1)
  const handleRemovePerson = (id) => {
    if (travellers.length <= 1) return;
    setTravellers((prev) => prev.filter((t) => t.id !== id));
  };

  // Update traveller field
  const handleUpdateTraveller = (id, field, value) => {
    setTravellers((prev) =>
      prev.map((t) => (t.id === id ? { ...t, [field]: value } : t))
    );

    if (field === 'firstName' || field === 'lastName') {
      if (value.trim()) {
        const check = validateName(value);
        if (!check.isValid) {
          setFormErrors((prev) => ({
            ...prev,
            [`traveller_${id}_${field}`]: check.error
          }));
        } else {
          setFormErrors((prev) => {
            const next = { ...prev };
            delete next[`traveller_${id}_${field}`];
            return next;
          });
        }
      } else {
        setFormErrors((prev) => {
          const next = { ...prev };
          delete next[`traveller_${id}_${field}`];
          return next;
        });
      }
    } else if (formErrors[`traveller_${id}_${field}`]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[`traveller_${id}_${field}`];
        return next;
      });
    }
  };

  // Validate form before submission
  const validateForm = () => {
    const errors = {};

    // 1. Travellers validation
    travellers.forEach((t, idx) => {
      const firstCheck = validateName(t.firstName);
      if (!firstCheck.isValid) {
        errors[`traveller_${t.id}_firstName`] = `${firstCheck.error} (Person ${idx + 1})`;
      }
      const lastCheck = validateName(t.lastName);
      if (!lastCheck.isValid) {
        errors[`traveller_${t.id}_lastName`] = `${lastCheck.error} (Person ${idx + 1})`;
      }
    });

    // 2. Contact validation
    const fullPhone = contact.phone?.trim().startsWith('+')
      ? contact.phone.trim()
      : `${contact.dialCode || '+91'}${contact.phone?.trim() || ''}`;
    const phoneCheck = validatePhone(fullPhone);
    if (!contact.phone?.trim()) {
      errors.phone = 'Contact number is required';
    } else if (!phoneCheck.isValid) {
      errors.phone = phoneCheck.error || 'Please enter a valid mobile number';
    }

    if (!contact.email?.trim()) {
      errors.email = 'Email address is required for verification and itinerary updates';
      setEmailValid(false);
    } else {
      const emailCheck = validateEmail(contact.email);
      if (!emailCheck.isValid) {
        errors.email = emailCheck.error;
        setEmailValid(false);
      } else {
        setEmailValid(true);
      }
    }

    // 3. Flight validation with strict airport selection & conflict prevention
    if (tripType === 'Multi-City') {
      const segs = flight.segments || [];
      if (segs.length < 2) {
        errors.submit = 'Multi-City requires at least 2 flight segments.';
      }
      segs.forEach((seg, sIdx) => {
        if (!seg.from?.trim() || !seg.fromIata) errors[`seg_${sIdx}_from`] = 'Select origin airport';
        if (!seg.to?.trim() || !seg.toIata) errors[`seg_${sIdx}_to`] = 'Select destination airport';
        else if (seg.fromIata && seg.toIata && seg.fromIata.toUpperCase() === seg.toIata.toUpperCase()) {
          errors[`seg_${sIdx}_to`] = 'Origin & destination cannot match';
        }
        if (!seg.departureDate) errors[`seg_${sIdx}_date`] = 'Departure date required';
        else if (sIdx > 0 && segs[sIdx - 1].departureDate && seg.departureDate < segs[sIdx - 1].departureDate) {
          errors[`seg_${sIdx}_date`] = 'Must not precede previous segment';
        }
      });
    } else {
      if (!flight.from?.trim() || !flight.fromIata) {
        errors.from = 'Please select a recognized origin airport from the suggestions';
      }
      if (!flight.to?.trim() || !flight.toIata) {
        errors.to = 'Please select a recognized destination airport from the suggestions';
      } else if (
        flight.fromIata &&
        flight.toIata &&
        flight.fromIata.toUpperCase() === flight.toIata.toUpperCase()
      ) {
        errors.to = 'Origin and destination airports cannot be the same';
      }

      if (!flight.departureDate) {
        errors.departureDate = 'Departure date is required';
      }
      if (tripType === 'Return') {
        if (!flight.returnDate) {
          errors.returnDate = 'Return date is required for Return trip';
        } else if (flight.departureDate && flight.returnDate < flight.departureDate) {
          errors.returnDate = 'Return date cannot be earlier than departure date';
        }
      }
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const openPaymentCheckout = async (order) => {
    const orderIdRef = order._id || order.id || order.requestId;
    const totalDue = order.pricingSnapshot?.totalAmount ?? order.totalAmount ?? totalPrice;
    if (order.paymentStatus === 'NO_PAYMENT_REQUIRED' || order.paymentStatus === 'SUCCESS' || totalDue === 0) {
      setSubmittedRequest(order);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const paymentInit = await paymentService.createPaymentOrder({
      resourceType: 'DUMMY_TICKET_REQUEST',
      resourceId: orderIdRef,
      paymentMethod: 'UPI',
      paymentStage: 'FULL_ORDER'
    });

    if (paymentInit?.noPaymentRequired) {
      setSubmittedRequest(order);
      return;
    }

    if (paymentInit?.provider === 'MOCK' || String(paymentInit?.orderId || '').startsWith('order_mock_')) {
      const verifyRes = await paymentService.verifyPayment({
        orderId: paymentInit.orderId,
        paymentId: `pay_mock_${Date.now()}`,
        signature: `sig_mock_${Date.now()}`,
        resourceType: 'DUMMY_TICKET_REQUEST',
        resourceId: orderIdRef
      });
      setSubmittedRequest(verifyRes?.order ? { ...order, ...verifyRes.order } : order);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const loaded = await paymentService.loadRazorpayScript();
    if (!loaded || !window.Razorpay) {
      throw new Error('Unable to load Razorpay Checkout. Click Submit / Retry Payment to retry.');
    }

    await new Promise((resolve, reject) => {
      const rzp = new window.Razorpay({
        key: paymentInit.keyId,
        amount: paymentInit.amountPaise,
        currency: paymentInit.currency || 'INR',
        name: 'NimuFly',
        description: `${selectedPackage?.title || 'Flight Reservation'} (${order.requestId})`,
        order_id: paymentInit.orderId,
        prefill: {
          name: `${travellers[0]?.firstName || ''} ${travellers[0]?.lastName || ''}`.trim(),
          email: contact.email.trim(),
          contact: contact.phone.trim()
        },
        handler: async (response) => {
          try {
            const verifyRes = await paymentService.verifyPayment({
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              resourceType: 'DUMMY_TICKET_REQUEST',
              resourceId: orderIdRef
            });
            setSubmittedRequest(verifyRes?.order ? { ...order, ...verifyRes.order } : { ...order, paymentStatus: 'SUCCESS' });
            window.scrollTo({ top: 0, behavior: 'smooth' });
            resolve();
          } catch (vErr) {
            reject(vErr);
          }
        },
        modal: {
          ondismiss: () => reject(new Error('Payment cancelled before completion. Click Retry Payment to continue safely.'))
        }
      });
      rzp.on('payment.failed', (resp) => {
        reject(new Error(resp?.error?.description || 'Payment failed at gateway. Please retry.'));
      });
      rzp.open();
    });
  };

  const finalizeBookingAndPay = async (verificationTokenOverride = '') => {
    setIsSubmitting(true);
    setPriceChangedNotice(null);
    setFormErrors((prev) => {
      const next = { ...prev };
      delete next.submit;
      return next;
    });

    try {
      if (createdOrder) {
        await openPaymentCheckout(createdOrder);
        return;
      }

      const payload = {
        serviceId: selectedPackage?._id,
        serviceSlug: selectedPackage?.slug,
        checkoutSessionId,
        verificationToken: verificationTokenOverride || verifiedTokenState.token,
        expectedTotalAmount: liveQuote ? liveQuote.totalAmount : totalPrice,
        expectedPricingUpdatedAt: liveQuote?.pricingUpdatedAt || selectedPackage?.updatedAt || undefined,
        tripType,
        travellers,
        contact,
        flight: tripType === 'Multi-City'
          ? { segments: flight.segments }
          : {
              from: flight.from,
              fromIata: flight.fromIata,
              to: flight.to,
              toIata: flight.toIata,
              departureDate: flight.departureDate,
              returnDate: tripType === 'Return' ? flight.returnDate : ''
            },
        purpose,
        message,
        requiredDate,
        deliveryMethod
      };

      const order = await dummyTicketService.submitRequest(payload);
      setCreatedOrder(order);
      await openPaymentCheckout(order);
    } catch (err) {
      const apiErrors = err?.errors || err?.response?.data?.errors;
      if (err?.status === 409 && Array.isArray(apiErrors) && apiErrors[0]?.code === 'PRICE_CHANGED' && apiErrors[0]?.quote) {
        setLiveQuote(apiErrors[0].quote);
        setPriceChangedNotice(apiErrors[0].quote);
        setFormErrors((prev) => ({ ...prev, submit: 'Package price was updated. Please review the new total and click Continue to Payment to confirm.' }));
      } else {
        const msg = err?.response?.data?.message || err?.message || 'Failed to complete flight reservation order.';
        setFormErrors((prev) => ({ ...prev, submit: msg }));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const fullPhoneTarget = contact.phone?.trim().startsWith('+')
    ? contact.phone.trim()
    : `${contact.dialCode || '+91'}${contact.phone?.trim() || ''}`;

  const handleSendOtp = async () => {
    setOtpError('');
    const targetEmail = contact.email.trim().toLowerCase();
    const emailCheck = validateEmail(targetEmail);
    if (!emailCheck.isValid) {
      setOtpError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }
    setOtpLoading(true);
    try {
      await authService.sendVerificationOtp({
        target: targetEmail,
        type: 'EMAIL',
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DUMMY_TICKET'
      });
      setOtpSent(true);
      setOtpCooldown(60);
    } catch (err) {
      setOtpError(err?.message || 'Failed to send verification code.');
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e?.preventDefault();
    setOtpError('');
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpError('Please enter the 6-digit verification code.');
      return;
    }
    setOtpLoading(true);
    const targetEmail = contact.email.trim().toLowerCase();
    try {
      const leadName = `${travellers[0]?.firstName || ''} ${travellers[0]?.lastName || ''}`.trim();
      const verifyRes = await authService.verifyOtp({
        target: targetEmail,
        type: 'EMAIL',
        code: otpCode.trim(),
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DUMMY_TICKET',
        applicantName: leadName,
        contactName: leadName,
        applicantPhone: fullPhoneTarget,
        applicantEmail: targetEmail
      });
      const token = verifyRes?.verificationToken;
      if (!token) throw new Error('Verification proof was not returned.');
      setVerifiedTokenState({ email: targetEmail, token });
      setOtpModalOpen(false);
      await refreshProfile?.();
      await applicationService.claimApplicationDraft({
        serviceType: 'DUMMY_TICKET',
        serviceSlug: selectedPackage?.slug || 'default',
        checkoutSessionId
      }).catch(() => {});
      await finalizeBookingAndPay(token);
    } catch (err) {
      setOtpError(err?.message || 'Invalid or expired verification code.');
    } finally {
      setOtpLoading(false);
    }
  };

  // Handle form submission
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (quoteError || !liveQuote) {
      setFormErrors((prev) => ({ ...prev, submit: quoteError || 'Package pricing is not configured yet.' }));
      return;
    }
    if (!validateForm()) {
      const firstErrorEl = document.querySelector('.border-red-500');
      if (firstErrorEl) {
        firstErrorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    if (createdOrder || (verifiedTokenState.token && verifiedTokenState.email === contact.email.trim().toLowerCase())) {
      await finalizeBookingAndPay(verifiedTokenState.token);
      return;
    }

    setOtpModalOpen(true);
    setOtpCode('');
    setOtpError('');
    if (!otpSent && otpCooldown === 0) {
      handleSendOtp();
    }
  };

  const totalPrice = liveQuote ? Number(liveQuote.totalAmount || 0) : null;

  // ----------------------------------------------------
  // SUCCESS CONFIRMATION VIEW
  // ----------------------------------------------------
  if (submittedRequest) {
    const reqId = submittedRequest.requestId || submittedRequest._id || 'DT-PROCESSED';
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-12 px-4 sm:px-6">
        <div className="max-w-xl mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-10 text-center">
          <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-5 border border-emerald-100">
            <CheckCircle2 size={36} />
          </div>

          <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
            Reservation Request Submitted
          </h1>
          <p className="text-sm text-slate-600 mt-2 font-medium">
            Your flight reservation is being prepared and will be delivered via {deliveryMethod}.
          </p>

          <div className="my-6 p-4 rounded-xl bg-slate-50 border border-slate-200 text-left space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between border-b border-slate-200 pb-2">
              <span className="text-slate-500 font-medium">Request ID</span>
              <span className="font-bold text-[#082B61] font-mono">{reqId}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-2">
              <span className="text-slate-500 font-medium">Trip Type</span>
              <span className="font-bold text-slate-800">{tripType}</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-2">
              <span className="text-slate-500 font-medium">Route</span>
              <span className="font-bold text-slate-800">
                {flight.from} → {flight.to}
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-2">
              <span className="text-slate-500 font-medium">Traveller(s)</span>
              <span className="font-bold text-slate-800">{travellers.length} Person(s)</span>
            </div>
            <div className="flex justify-between border-b border-slate-200 pb-2">
              <span className="text-slate-500 font-medium">Delivery Method</span>
              <span className="font-bold text-[#2563EB]">{deliveryMethod}</span>
            </div>
            <div className="flex justify-between pt-1">
              <span className="text-slate-500 font-medium">Total Paid</span>
              <span className="font-bold text-[#082B61]">
                ₹{Number(submittedRequest.pricingSnapshot?.totalAmount ?? submittedRequest.totalAmount ?? totalPrice ?? 0).toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              to="/account"
              className="px-6 py-3 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-bold text-xs sm:text-sm transition shadow-sm"
            >
              Track Order in My Account
            </Link>
            <button
              onClick={() => {
                setSubmittedRequest(null);
                setCreatedOrder(null);
                setVerifiedTokenState({ phone: '', token: '' });
                setCheckoutSessionId(`chk_flt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
                setFlight({
                  from: '',
                  fromIata: '',
                  to: '',
                  toIata: '',
                  departureDate: '',
                  returnDate: '',
                  segments: [
                    { from: '', fromIata: '', to: '', toIata: '', departureDate: '' },
                    { from: '', fromIata: '', to: '', toIata: '', departureDate: '' }
                  ]
                });
                setMessage('');
                setRequiredDate('');
              }}
              className="px-6 py-3 rounded-xl bg-[#082B61] hover:bg-[#061e44] text-white font-bold text-xs sm:text-sm transition shadow-sm cursor-pointer"
            >
              Book Another Ticket
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // MAIN FORM VIEW
  // ----------------------------------------------------
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] pt-8 pb-24 sm:py-12 sm:pb-24 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-8 sm:space-y-10">

        {/* Page Intro Header & Live Package Pricing Card */}
        <div className="text-center space-y-3">
          <span className="inline-block text-[11px] font-black uppercase tracking-[0.2em] text-[#2563EB]">
            Travel Itinerary Service
          </span>
          <h1 className="text-3xl sm:text-4xl font-black text-[#082B61] tracking-tight">
            Flight Reservation &amp; Dummy Tickets
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 font-medium max-w-xl mx-auto leading-relaxed">
            Book a verifiable flight reservation itinerary for visa submissions, onward travel proof, or immigration verification.
          </p>

          {!packagesLoading && packages.length > 0 && (
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              {packages.map((pkg) => {
                const isSelected = (selectedPackage?._id || selectedPackage?.slug) === (pkg._id || pkg.slug);
                return (
                  <button
                    key={pkg._id || pkg.slug}
                    type="button"
                    onClick={() => handleSelectPackage(pkg)}
                    className={`px-4 py-2 rounded-2xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-2 ${
                      isSelected
                        ? 'bg-[#082B61] text-white border-[#082B61] shadow-sm'
                        : 'bg-white text-[#082B61] border-slate-200 hover:border-[#2563EB]/50'
                    }`}
                  >
                    <span>{pkg.title}</span>
                    {pkg.price !== undefined && (
                      <span className={isSelected ? 'text-blue-200' : 'text-[#2563EB]'}>
                        ₹{Number(pkg.price || 0).toLocaleString('en-IN')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {selectedPackage && (
            <div className="inline-flex flex-wrap items-center justify-center gap-3 px-4 py-2 rounded-2xl bg-white border border-slate-200/80 text-xs text-slate-600 shadow-2xs">
              <span className="font-bold text-[#082B61]">{selectedPackage.title}</span>
              <span>•</span>
              <span>Estimated delivery: <strong className="text-[#082B61]">{selectedPackage.deliveryTime || '10–30 Minutes'}</strong></span>
              {liveQuote && (
                <>
                  <span>•</span>
                  <span>Current quote: <strong className="text-[#2563EB]">₹{Number(liveQuote.totalAmount || 0).toLocaleString('en-IN')}</strong></span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Global Error Banner */}
        {formErrors.submit && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-center gap-3">
            <AlertCircle size={18} className="flex-shrink-0 text-red-600" />
            <span>{formErrors.submit}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-10 sm:space-y-12">
          {recoverableDraft && (
            <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-[#082B61]">
                <p className="font-extrabold">Unfinished flight reservation draft found</p>
                <p className="text-slate-600 mt-0.5">Resume where you left off or discard to start fresh.</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button type="button" onClick={handleDiscardFlightDraft} className="px-3.5 py-2 rounded-full border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer">
                  Start Fresh
                </button>
                <button type="button" onClick={handleResumeFlightDraft} className="px-4 py-2 rounded-full bg-[#2563EB] text-xs font-bold text-white cursor-pointer">
                  Resume Application
                </button>
              </div>
            </div>
          )}

          {draftRecoveredBanner && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between">
              <span>{draftRecoveredBanner}</span>
              <button type="button" onClick={() => setDraftRecoveredBanner('')} className="font-bold hover:underline cursor-pointer">Dismiss</button>
            </div>
          )}

          {draftStatus !== 'idle' && (
            <div className="flex justify-end -mt-6">
              {draftStatus === 'saving' && <span className="text-[11px] font-semibold text-slate-500">Saving progress...</span>}
              {draftStatus === 'saved' && <span className="text-[11px] font-semibold text-emerald-700">Progress saved</span>}
              {draftStatus === 'error' && <span className="text-[11px] font-semibold text-amber-800">Unable to save — retrying</span>}
            </div>
          )}

          {/* ==================================================== */}
          {/* SECTION 1: PERSONAL DETAILS */}
          {/* ==================================================== */}
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] text-center tracking-tight mb-8">
              Personal Details
            </h2>

            <div className="space-y-8">
              {travellers.map((traveller, index) => (
                <div key={traveller.id} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base sm:text-lg font-bold text-[#082B61]">
                      Person {index + 1}
                    </h3>
                    {travellers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemovePerson(traveller.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700 transition"
                      >
                        <Trash2 size={14} />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>

                  {/* Row 1: Title, First Name, Last Name */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-4">
                    {/* Title */}
                    <div className="sm:col-span-3">
                      <label htmlFor={`trav-${traveller.id}-title`} className="block text-xs font-bold text-[#082B61] mb-1.5">
                        Title
                      </label>
                      <select
                        id={`trav-${traveller.id}-title`}
                        name={`traveller_${index}_title`}
                        value={traveller.title}
                        onChange={(e) => handleUpdateTraveller(traveller.id, 'title', e.target.value)}
                        className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                      >
                        <option value="Mr">Mr</option>
                        <option value="Ms">Ms</option>
                        <option value="Mrs">Mrs</option>
                      </select>
                    </div>

                    {/* First Name */}
                    <div className="sm:col-span-5">
                      <label htmlFor={`trav-${traveller.id}-firstName`} className="block text-xs font-bold text-[#082B61] mb-1.5">
                        First Name
                      </label>
                      <input
                        id={`trav-${traveller.id}-firstName`}
                        name={`traveller_${index}_firstName`}
                        type="text"
                        value={traveller.firstName}
                        onChange={(e) => handleUpdateTraveller(traveller.id, 'firstName', e.target.value)}
                        placeholder="Enter first name"
                        className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                          formErrors[`traveller_${traveller.id}_firstName`]
                            ? 'border-red-500 focus:border-red-500'
                            : 'border-slate-300 focus:border-[#082B61]'
                        } rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-100 transition`}
                      />
                      {formErrors[`traveller_${traveller.id}_firstName`] && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">
                          {formErrors[`traveller_${traveller.id}_firstName`]}
                        </p>
                      )}
                    </div>

                    {/* Last Name */}
                    <div className="sm:col-span-4">
                      <label htmlFor={`trav-${traveller.id}-lastName`} className="block text-xs font-bold text-[#082B61] mb-1.5">
                        Last Name
                      </label>
                      <input
                        id={`trav-${traveller.id}-lastName`}
                        name={`traveller_${index}_lastName`}
                        type="text"
                        value={traveller.lastName}
                        onChange={(e) => handleUpdateTraveller(traveller.id, 'lastName', e.target.value)}
                        placeholder="Enter last name"
                        className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                          formErrors[`traveller_${traveller.id}_lastName`]
                            ? 'border-red-500 focus:border-red-500'
                            : 'border-slate-300 focus:border-[#082B61]'
                        } rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-100 transition`}
                      />
                      {formErrors[`traveller_${traveller.id}_lastName`] && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">
                          {formErrors[`traveller_${traveller.id}_lastName`]}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Row 2: D.O.B, Nationality */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                    {/* Date of Birth */}
                    <div>
                      <label htmlFor={`trav-${traveller.id}-dob`} className="block text-xs font-bold text-[#082B61] mb-1.5">
                        D.O.B
                      </label>
                      <input
                        id={`trav-${traveller.id}-dob`}
                        name={`traveller_${index}_dob`}
                        type="date"
                        max={new Date().toISOString().split('T')[0]}
                        value={traveller.dateOfBirth}
                        onChange={(e) => handleUpdateTraveller(traveller.id, 'dateOfBirth', e.target.value)}
                        className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                      />
                    </div>

                    {/* Nationality */}
                    <div>
                      <label htmlFor={`trav-${traveller.id}-nationality`} className="block text-xs font-bold text-[#082B61] mb-1.5">
                        Nationality
                      </label>
                      <input
                        id={`trav-${traveller.id}-nationality`}
                        name={`traveller_${index}_nationality`}
                        type="text"
                        value={traveller.nationality}
                        onChange={(e) => handleUpdateTraveller(traveller.id, 'nationality', e.target.value)}
                        placeholder="Indian"
                        className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                      />
                    </div>
                  </div>
                </div>
              ))}

              {/* Add A Person Button */}
              <button
                type="button"
                onClick={handleAddPerson}
                className="w-full py-3.5 px-4 rounded-xl bg-[#082B61] hover:bg-[#061e44] text-white font-bold text-sm tracking-wide transition shadow-sm flex items-center justify-center gap-2 mt-4"
              >
                <Plus size={16} />
                <span>Add A Person</span>
              </button>
            </div>
          </div>

          {/* ==================================================== */}
          {/* SECTION 2: CONTACT DETAILS */}
          {/* ==================================================== */}
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] text-center tracking-tight mb-8">
              Contact Details
            </h2>

            <div className="space-y-4">
              {/* Row 1: Dial Code, Contact Number */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-4">
                <div className="sm:col-span-4">
                  <label htmlFor="dt-dial-code" className="block text-xs font-bold text-[#082B61] mb-1.5">
                    Dial Code
                  </label>
                  <select
                    id="dt-dial-code"
                    name="dialCode"
                    value={contact.dialCode}
                    onChange={(e) => setContact((prev) => ({ ...prev, dialCode: e.target.value }))}
                    className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                  >
                    {DIAL_CODES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} ({item.country})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-8">
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="dt-contact-phone" className="block text-xs font-bold text-[#082B61]">
                      Contact Number
                    </label>
                    <VerifiedFieldBadge
                      target={`${contact.dialCode}${contact.phone}`}
                      type="PHONE"
                      isVerified={isPhoneVerified}
                      onVerified={() => setIsPhoneVerified(true)}
                      onInvalidate={() => setIsPhoneVerified(false)}
                    />
                  </div>
                  <input
                    id="dt-contact-phone"
                    name="contactPhone"
                    type="tel"
                    value={contact.phone}
                    onChange={(e) => {
                      setContact((prev) => ({ ...prev, phone: e.target.value }));
                      setIsPhoneVerified(false); // Invalidate upon editing
                      if (formErrors.phone) {
                        setFormErrors((prev) => {
                          const next = { ...prev };
                          delete next.phone;
                          return next;
                        });
                      }
                    }}
                    placeholder="Enter phone number"
                    className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                      formErrors.phone
                        ? 'border-red-500 focus:border-red-500'
                        : isPhoneVerified
                        ? 'border-emerald-400 focus:border-emerald-600'
                        : 'border-slate-300 focus:border-[#082B61]'
                    } rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-100 transition`}
                  />
                  {formErrors.phone && (
                    <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.phone}</p>
                  )}
                </div>
              </div>

              {/* Row 2: E-Mail */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="dt-contact-email" className="block text-xs font-bold text-[#082B61]">
                    E-Mail
                  </label>
                </div>
                <div className="relative">
                  <input
                    id="dt-contact-email"
                    name="contactEmail"
                    type="email"
                    value={contact.email}
                    onChange={(e) => {
                      setContact((prev) => ({ ...prev, email: e.target.value }));
                      setEmailValid(false);
                      if (formErrors.email) {
                        setFormErrors((prev) => {
                          const next = { ...prev };
                          delete next.email;
                          return next;
                        });
                      }
                    }}
                    onBlur={() => {
                      if (!contact.email?.trim()) {
                        setEmailValid(false);
                        setFormErrors((prev) => ({ ...prev, email: 'Email address is required' }));
                        return;
                      }
                      const check = validateEmail(contact.email);
                      if (!check.isValid) {
                        setEmailValid(false);
                        setFormErrors((prev) => ({ ...prev, email: check.error }));
                      } else {
                        setEmailValid(true);
                        setFormErrors((prev) => {
                          const next = { ...prev };
                          delete next.email;
                          return next;
                        });
                      }
                    }}
                    placeholder="Enter email address"
                    className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                      formErrors.email
                        ? 'border-red-500 focus:border-red-500'
                        : emailValid
                        ? 'border-emerald-400 focus:border-emerald-600'
                        : 'border-slate-300 focus:border-[#082B61]'
                    } rounded-xl px-3.5 pr-9 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-100 transition`}
                  />
                  {emailValid && !formErrors.email ? (
                    <CheckCircle2 size={16} className="text-emerald-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  ) : formErrors.email ? (
                    <AlertCircle size={16} className="text-red-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  ) : null}
                </div>
                {formErrors.email && (
                  <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.email}</p>
                )}
              </div>
            </div>
          </div>

          {/* ==================================================== */}
          {/* SECTION 3: TICKET DETAILS */}
          {/* ==================================================== */}
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] text-center tracking-tight mb-6">
              Ticket Details
            </h2>

            {/* Package Selection Banner (Database Driven) */}
            {!packagesLoading && packages.length > 0 && (
              <div className="mb-8 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {packages.map((pkg) => {
                    const isSelected = selectedPackage?._id === pkg._id;
                    return (
                      <button
                        key={pkg._id || pkg.slug}
                        type="button"
                        onClick={() => handleSelectPackage(pkg)}
                        className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer ${
                          isSelected
                            ? 'border-[#082B61] bg-blue-50/40'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-extrabold text-[#082B61]">{pkg.title}</span>
                          <span className="text-sm font-black text-[#2563EB] shrink-0">
                            ₹{Number(pkg.price || 0).toLocaleString('en-IN')}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          {pkg.pricingUnit === 'PER_PASSENGER'
                            ? 'Per passenger'
                            : pkg.pricingUnit === 'PER_BOOKING'
                            ? 'Per booking'
                            : 'Pricing being finalized'} • {pkg.deliveryTime || 'Standard Delivery'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Trip Type Selector */}
            <div className="flex items-center justify-center gap-3 mb-8 flex-wrap">
              {['One Way', 'Return', 'Multi-City'].map((tType) => {
                const supported = !selectedPackage?.supportedItineraryTypes?.length || selectedPackage.supportedItineraryTypes.includes(tType);
                if (!supported) return null;
                return (
                  <button
                    key={tType}
                    type="button"
                    onClick={() => setTripType(tType)}
                    className={`px-6 py-2.5 rounded-lg text-sm font-bold transition cursor-pointer ${
                      tripType === tType
                        ? 'bg-[#082B61] text-white shadow-sm'
                        : 'bg-[#E2E8F0]/70 text-slate-700 hover:bg-[#E2E8F0]'
                    }`}
                  >
                    {tType}
                  </button>
                );
              })}
            </div>

            {tripType === 'Multi-City' ? (
              <div className="space-y-5">
                {flight.segments.map((seg, sIdx) => (
                  <div key={sIdx} className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-[#082B61]">Flight Segment {sIdx + 1}</h4>
                      {flight.segments.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setFlight((prev) => ({ ...prev, segments: prev.segments.filter((_, idx) => idx !== sIdx) }))}
                          className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <AirportAutocomplete
                        id={`seg-${sIdx}-from`}
                        label="Origin Airport"
                        value={seg.from}
                        selectedIata={seg.fromIata}
                        disabledIata={seg.toIata}
                        error={formErrors[`seg_${sIdx}_from`]}
                        placeholder="Origin airport..."
                        onChange={(selected) => {
                          setFlight((prev) => ({
                            ...prev,
                            segments: prev.segments.map((s, idx) => idx === sIdx ? { ...s, from: selected.label, fromIata: selected.iata } : s)
                          }));
                        }}
                        onClear={() => {
                          setFlight((prev) => ({
                            ...prev,
                            segments: prev.segments.map((s, idx) => idx === sIdx ? { ...s, from: '', fromIata: '' } : s)
                          }));
                        }}
                      />
                      <AirportAutocomplete
                        id={`seg-${sIdx}-to`}
                        label="Destination Airport"
                        value={seg.to}
                        selectedIata={seg.toIata}
                        disabledIata={seg.fromIata}
                        error={formErrors[`seg_${sIdx}_to`]}
                        placeholder="Destination airport..."
                        onChange={(selected) => {
                          setFlight((prev) => ({
                            ...prev,
                            segments: prev.segments.map((s, idx) => idx === sIdx ? { ...s, to: selected.label, toIata: selected.iata } : s)
                          }));
                        }}
                        onClear={() => {
                          setFlight((prev) => ({
                            ...prev,
                            segments: prev.segments.map((s, idx) => idx === sIdx ? { ...s, to: '', toIata: '' } : s)
                          }));
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor={`seg-${sIdx}-date`} className="block text-xs font-bold text-[#082B61] mb-1">Departure Date</label>
                      <input
                        id={`seg-${sIdx}-date`}
                        name={`segment_${sIdx}_departureDate`}
                        type="date"
                        min={new Date().toISOString().split('T')[0]}
                        value={seg.departureDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFlight((prev) => ({
                            ...prev,
                            segments: prev.segments.map((s, idx) => idx === sIdx ? { ...s, departureDate: val } : s)
                          }));
                        }}
                        className="w-full bg-[#E2E8F0]/50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[#082B61]"
                      />
                      {formErrors[`seg_${sIdx}_date`] && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors[`seg_${sIdx}_date`]}</p>
                      )}
                    </div>
                  </div>
                ))}
                {flight.segments.length < (Number(selectedPackage?.maxSegments) || 6) && (
                  <button
                    type="button"
                    onClick={() => setFlight((prev) => ({
                      ...prev,
                      segments: [...prev.segments, { from: '', fromIata: '', to: '', toIata: '', departureDate: '' }]
                    }))}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    <Plus size={14} /> Add Another Flight Segment
                  </button>
                )}
              </div>
            ) : (
            <div className="space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-[#082B61]">
                Flight 1
              </h3>

              {/* Row 1: Origin, Destination Airport Autocomplete */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <AirportAutocomplete
                  id="flight-origin"
                  label="Origin Airport"
                  value={flight.from}
                  selectedIata={flight.fromIata}
                  disabledIata={flight.toIata}
                  error={formErrors.from}
                  placeholder="e.g. New Delhi (DEL), Mumbai..."
                  onChange={(selected) => {
                    setFlight((prev) => ({
                      ...prev,
                      from: selected.label,
                      fromIata: selected.iata
                    }));
                    if (formErrors.from) {
                      setFormErrors((prev) => {
                        const next = { ...prev };
                        delete next.from;
                        return next;
                      });
                    }
                  }}
                  onClear={() => {
                    setFlight((prev) => ({ ...prev, from: '', fromIata: '' }));
                  }}
                />

                <AirportAutocomplete
                  id="flight-destination"
                  label="Destination Airport"
                  value={flight.to}
                  selectedIata={flight.toIata}
                  disabledIata={flight.fromIata}
                  error={formErrors.to}
                  placeholder="e.g. Paris (CDG), Dubai..."
                  onChange={(selected) => {
                    setFlight((prev) => ({
                      ...prev,
                      to: selected.label,
                      toIata: selected.iata
                    }));
                    if (formErrors.to) {
                      setFormErrors((prev) => {
                        const next = { ...prev };
                        delete next.to;
                        return next;
                      });
                    }
                  }}
                  onClear={() => {
                    setFlight((prev) => ({ ...prev, to: '', toIata: '' }));
                  }}
                />
              </div>

              {/* Row 2: Departure Date and Return Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label htmlFor="dt-departure-date" className="block text-xs font-bold text-[#082B61] mb-1.5">
                    Departure
                  </label>
                  <input
                    id="dt-departure-date"
                    name="departureDate"
                    type="date"
                    min={new Date().toISOString().split('T')[0]}
                    value={flight.departureDate}
                    onChange={(e) => {
                      setFlight((prev) => ({ ...prev, departureDate: e.target.value }));
                      if (formErrors.departureDate) {
                        setFormErrors((prev) => {
                          const next = { ...prev };
                          delete next.departureDate;
                          return next;
                        });
                      }
                    }}
                    className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                      formErrors.departureDate
                        ? 'border-red-500 focus:border-red-500'
                        : 'border-slate-300 focus:border-[#082B61]'
                    } rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:ring-2 focus:ring-blue-100 transition`}
                  />
                  {formErrors.departureDate && (
                    <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.departureDate}</p>
                  )}
                </div>

                {tripType === 'Return' && (
                  <div>
                    <label htmlFor="dt-return-date" className="block text-xs font-bold text-[#082B61] mb-1.5">
                      Return Date
                    </label>
                    <input
                      id="dt-return-date"
                      name="returnDate"
                      type="date"
                      min={flight.departureDate || new Date().toISOString().split('T')[0]}
                      value={flight.returnDate}
                      onChange={(e) => {
                        setFlight((prev) => ({ ...prev, returnDate: e.target.value }));
                        if (formErrors.returnDate) {
                          setFormErrors((prev) => {
                            const next = { ...prev };
                            delete next.returnDate;
                            return next;
                          });
                        }
                      }}
                      className={`w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border ${
                        formErrors.returnDate
                          ? 'border-red-500 focus:border-red-500'
                          : 'border-slate-300 focus:border-[#082B61]'
                      } rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:ring-2 focus:ring-blue-100 transition`}
                    />
                    {formErrors.returnDate && (
                      <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.returnDate}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
            )}
          </div>

          {/* ==================================================== */}
          {/* SECTION 4: OTHER DETAILS */}
          {/* ==================================================== */}
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] text-center tracking-tight mb-8">
              Other Details
            </h2>

            <div className="space-y-4">
              {/* Purpose */}
              <div>
                <label htmlFor="dt-purpose" className="block text-xs font-bold text-[#082B61] mb-1.5">
                  Purpose to buy dummy ticket
                </label>
                <select
                  id="dt-purpose"
                  name="purpose"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                >
                  {PURPOSE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Any Message */}
              <div>
                <label htmlFor="dt-message" className="block text-xs font-bold text-[#082B61] mb-1.5">
                  Any Message
                </label>
                <textarea
                  id="dt-message"
                  name="message"
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Optional remarks, airline preference, or special requests..."
                  className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] placeholder:text-slate-400 outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition resize-none"
                />
              </div>
            </div>
          </div>

          {/* ==================================================== */}
          {/* SECTION 5: RECEIVING DETAILS */}
          {/* ==================================================== */}
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] text-center tracking-tight mb-8">
              Receiving Details
            </h2>

            <div className="space-y-6">
              {/* Subheading: When Do You Want to Receive? */}
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#082B61] mb-2">
                  When Do You Want to Receive?
                </h3>
                <label htmlFor="dt-required-date" className="block text-xs font-bold text-[#082B61] mb-1.5">
                  Receiving Date
                </label>
                <input
                  id="dt-required-date"
                  name="requiredDate"
                  type="date"
                  min={new Date().toISOString().split('T')[0]}
                  value={requiredDate}
                  onChange={(e) => setRequiredDate(e.target.value)}
                  className="w-full bg-[#E2E8F0]/50 hover:bg-[#E2E8F0]/70 focus:bg-white border border-slate-300 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#082B61] outline-none focus:border-[#082B61] focus:ring-2 focus:ring-blue-100 transition"
                />
                <p className="text-xs text-slate-500 mt-2 font-medium">
                  In order to get a good validity of your flight reservation, either receive it one day before using it or book it one day before only.
                </p>
              </div>

              {/* Subheading: How Do You Want to Receive? */}
              <div className="pt-2">
                <h3 className="text-sm sm:text-base font-bold text-[#082B61] text-center mb-4">
                  How Do You Want to Receive?
                </h3>
                <div className="flex items-center justify-center gap-6">
                  {/* WhatsApp button */}
                  <button
                    type="button"
                    onClick={() => setDeliveryMethod('WhatsApp')}
                    className={`flex flex-col items-center justify-center w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 transition ${
                      deliveryMethod === 'WhatsApp'
                        ? 'border-[#082B61] bg-[#082B61] text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="30"
                      height="30"
                      stroke="currentColor"
                      strokeWidth="2"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                    </svg>
                    <span className="text-xs font-bold mt-1.5">WhatsApp</span>
                  </button>

                  {/* Email button */}
                  <button
                    type="button"
                    onClick={() => setDeliveryMethod('Email')}
                    className={`flex flex-col items-center justify-center w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 transition ${
                      deliveryMethod === 'Email'
                        ? 'border-[#082B61] bg-[#082B61] text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    <Mail size={30} />
                    <span className="text-xs font-bold mt-1.5">Email</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* ==================================================== */}
          {/* SUBMIT BUTTON & DYNAMIC QUOTE PRICE */}
          {/* ==================================================== */}
          {(() => {
            const hasFlightReady = tripType === 'Multi-City'
              ? flight.segments.every((s) => s.from?.trim() && s.fromIata && s.to?.trim() && s.toIata && s.departureDate)
              : Boolean(flight.from?.trim() && flight.fromIata && flight.to?.trim() && flight.toIata && flight.departureDate);
            const isFormComplete =
              Boolean(liveQuote) &&
              !quoteError &&
              travellers.length > 0 &&
              travellers.every((t) => t.firstName?.trim() && t.lastName?.trim()) &&
              contact.phone?.trim() &&
              hasFlightReady;

            return (
              <div className="pt-6 border-t border-slate-200">
                {quoteError && (
                  <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span>
                      {/pricing unit/i.test(quoteError)
                        ? 'Online flight reservation checkout is temporarily unavailable while package pricing is being finalized. Please contact support to request assistance.'
                        : quoteError}
                    </span>
                    <Link to="/contact?ask=true" className="font-bold text-[#082B61] underline shrink-0">
                      Contact Support
                    </Link>
                  </div>
                )}
                {priceChangedNotice && (
                  <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
                    Updated price: ₹{Number(priceChangedNotice.totalAmount || 0).toLocaleString('en-IN')}. Confirm below to continue payment.
                  </div>
                )}
                <div className="flex items-center justify-between text-sm sm:text-base font-bold text-[#082B61] mb-4 px-1">
                  <span>
                    Total Price ({travellers.length} Traveller{travellers.length > 1 ? 's' : ''}
                    {liveQuote?.pricingUnit === 'PER_BOOKING' ? ' • Flat Booking Rate' : liveQuote?.pricingUnit === 'PER_PASSENGER' ? ' • Per Passenger' : ''})
                  </span>
                  <span className="text-xl font-black text-[#2563EB]">
                    {totalPrice !== null ? `₹${totalPrice.toLocaleString('en-IN')}` : 'Pending'}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || !isFormComplete}
                  className="w-full py-4 px-6 rounded-xl bg-[#082B61] hover:bg-[#061e44] text-white font-extrabold text-base tracking-wide transition shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      <span>Processing Checkout...</span>
                    </>
                  ) : (
                    <>
                      <span>
                        {totalPrice === null
                          ? 'Pricing Unavailable — Contact Support'
                          : createdOrder
                          ? `Retry Payment (₹${totalPrice.toLocaleString('en-IN')})`
                          : totalPrice === 0
                          ? 'Verify & Submit Order'
                          : `Continue to Payment (₹${totalPrice.toLocaleString('en-IN')})`}
                      </span>
                      {totalPrice !== null && <ArrowRight size={18} />}
                    </>
                  )}
                </button>
              </div>
            );
          })()}

        </form>
      </div>

      {/* Email OTP Verification Modal */}
      {otpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs px-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#082B61]">Verify Your Email Address</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enter the 6-digit verification code sent to <strong className="text-[#082B61]">{contact.email}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOtpModalOpen(false)}
                className="text-xs font-bold text-slate-400 hover:text-slate-700 px-2 py-1"
              >
                Close
              </button>
            </div>

            {otpError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {otpError}
              </div>
            )}

            <form onSubmit={handleVerifyOtp} className="space-y-4">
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
                Your verified email address will be used to securely access your NimuFly account and receive booking updates. If you don't have an account, we'll create one automatically.
              </p>

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  disabled={otpLoading || otpCooldown > 0}
                  onClick={handleSendOtp}
                  className="font-bold text-[#2563EB] hover:underline disabled:text-slate-400 cursor-pointer"
                >
                  {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : (otpSent ? 'Resend Code' : 'Send Code')}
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
