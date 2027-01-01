import crypto from 'crypto';
import mongoose from 'mongoose';
import { DummyTicketRequest } from '../models/DummyTicketRequest.js';
import { DummyTicketService } from '../models/DummyTicketService.js';
import { Document } from '../models/Document.js';
import { Payment } from '../models/Payment.js';
import { ApiError } from '../utils/apiError.js';
import { validateName } from '../utils/nameValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validatePhone, canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';
import { auditService } from './audit.service.js';
import { pricingService } from './pricing.service.js';
import { verificationService } from './verification.service.js';
import { documentService, resolveUploadSessionToken } from './document.service.js';
import { siteSettingsService } from './siteSettings.service.js';
import { applicationDraftService, DRAFT_COOKIE_NAME } from './applicationDraft.service.js';
import { notificationService } from './notification.service.js';
import { NOTIFICATION_EVENTS } from '../constants/notifications.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  DUMMY_TICKET_STATUS,
  PAYMENT_STATUS,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE,
  DOCUMENT_CATEGORY,
  canTransitionDummyTicketStatus
} from '../constants/statuses.js';
import { assertPaymentSatisfiedWithRecord } from '../constants/paymentPolicy.js';
import { ROLES } from '../constants/roles.js';
import { escapeRegex } from '../utils/sanitize.js';

function extractIataCode(airportLabel = '', explicitIata = '') {
  if (explicitIata && /^[A-Z]{3}$/i.test(String(explicitIata).trim())) {
    return String(explicitIata).trim().toUpperCase();
  }
  const match = String(airportLabel || '').match(/\b([A-Z]{3})\b/);
  return match ? match[1].toUpperCase() : '';
}

function validateAndNormalizeFlight({ tripType, flight = {}, service }) {
  const cleanTripType = ['One Way', 'Return', 'Multi-City'].includes(tripType) ? tripType : 'One Way';
  if (
    Array.isArray(service?.supportedItineraryTypes) &&
    service.supportedItineraryTypes.length > 0 &&
    !service.supportedItineraryTypes.includes(cleanTripType)
  ) {
    throw ApiError.badRequest(`'${service.title}' does not support '${cleanTripType}' itineraries.`);
  }

  let segments = [];
  if (cleanTripType === 'Multi-City') {
    if (!Array.isArray(flight.segments) || flight.segments.length < 2) {
      throw ApiError.badRequest('Multi-City itinerary requires at least 2 flight segments.');
    }
    const maxSegments = Number(service?.maxSegments) || 6;
    if (flight.segments.length > maxSegments) {
      throw ApiError.badRequest(`Multi-City itinerary supports up to ${maxSegments} flight segments for this package.`);
    }
    let prevDate = '';
    segments = flight.segments.map((seg, idx) => {
      const from = String(seg.from || '').trim();
      const to = String(seg.to || '').trim();
      const fromIata = extractIataCode(from, seg.fromIata);
      const toIata = extractIataCode(to, seg.toIata);
      const depDate = String(seg.departureDate || '').trim();
      if (!from || !to || !depDate) {
        throw ApiError.badRequest(`Segment ${idx + 1}: origin, destination, and departure date are required.`);
      }
      if (!fromIata || !toIata) {
        throw ApiError.badRequest(`Segment ${idx + 1}: valid 3-letter IATA airport codes (e.g. DEL, DXB) are required.`);
      }
      if (fromIata === toIata) {
        throw ApiError.badRequest(`Segment ${idx + 1}: departure and arrival airports cannot be the same (${fromIata}).`);
      }
      if (prevDate && depDate < prevDate) {
        throw ApiError.badRequest(`Segment ${idx + 1}: departure date cannot precede the previous segment date.`);
      }
      prevDate = depDate;
      return { from, to, fromIata, toIata, departureDate: depDate };
    });

    return {
      tripType: cleanTripType,
      segmentCount: segments.length,
      flight: {
        from: segments[0].from,
        to: segments[segments.length - 1].to,
        fromIata: segments[0].fromIata,
        toIata: segments[segments.length - 1].toIata,
        departureDate: segments[0].departureDate,
        returnDate: '',
        segments
      }
    };
  }

  const from = String(flight.from || '').trim();
  const to = String(flight.to || '').trim();
  const fromIata = extractIataCode(from, flight.fromIata);
  const toIata = extractIataCode(to, flight.toIata);
  const departureDate = String(flight.departureDate || '').trim();
  const returnDate = cleanTripType === 'Return' ? String(flight.returnDate || '').trim() : '';

  if (!from || !to || !departureDate) {
    throw ApiError.badRequest('Flight origin, destination, and departure date are required.');
  }
  if (!fromIata || !toIata) {
    throw ApiError.badRequest('Valid 3-letter IATA airport codes are required for origin and destination.');
  }
  if (fromIata === toIata) {
    throw ApiError.badRequest(`Origin and destination airports cannot be the same (${fromIata}).`);
  }
  if (cleanTripType === 'Return') {
    if (!returnDate) {
      throw ApiError.badRequest('Return date is required for round-trip reservations.');
    }
    if (returnDate < departureDate) {
      throw ApiError.badRequest('Return date cannot be earlier than departure date.');
    }
  }

  segments = [{ from, to, fromIata, toIata, departureDate }];
  return {
    tripType: cleanTripType,
    segmentCount: cleanTripType === 'Return' ? 2 : 1,
    flight: {
      from,
      to,
      fromIata,
      toIata,
      departureDate,
      returnDate,
      segments
    }
  };
}

class DummyTicketRequestService {
  async _resolveActiveService(identifier) {
    let service = null;
    if (identifier) {
      if (mongoose.Types.ObjectId.isValid(identifier)) {
        service = await DummyTicketService.findOne({ _id: identifier, isDeleted: false });
      }
      if (!service) {
        service = await DummyTicketService.findOne({ slug: String(identifier).trim().toLowerCase(), isDeleted: false });
      }
    } else {
      service = await DummyTicketService.findOne({ isActive: true, isDeleted: false }).sort({ displayOrder: 1, createdAt: 1 });
    }

    if (!service || service.isDeleted) {
      throw ApiError.notFound('Flight reservation package not found.');
    }
    if (!service.isActive) {
      throw ApiError.badRequest(`'${service.title}' is currently unavailable for ordering.`);
    }
    return service;
  }

  async quoteRequest({ serviceId, serviceSlug, slug, passengers = 1, segments = 1 }) {
    const service = await this._resolveActiveService(serviceId || serviceSlug || slug);
    const quote = pricingService.calculateServiceQuote({
      serviceType: 'DUMMY_TICKET_SERVICE',
      serviceRecord: service,
      passengers,
      segments
    });
    return {
      serviceId: service._id,
      serviceSlug: service.slug,
      serviceTitle: service.title,
      deliveryTime: service.deliveryTime,
      pricingUnit: service.pricingUnit,
      maxPassengers: service.maxPassengers,
      maxSegments: service.maxSegments,
      quote
    };
  }

  /**
   * Create a new flight reservation order with OTP ownership proof, IATA validation,
   * authoritative pricing snapshot, idempotent checkoutSessionId, and zero/paid payment handling.
   */
  async createRequest(data, user = null, req = null) {
    if (!user) {
      throw ApiError.unauthorized('Customer verification via mobile OTP is required before submitting your flight reservation.');
    }
    if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Administrative accounts cannot submit customer service orders.');
    }

    const checkoutSessionId = String(data.checkoutSessionId || req?.headers?.['x-checkout-session-id'] || '').trim();
    if (!checkoutSessionId) {
      throw ApiError.badRequest('Checkout session context is required.');
    }

    const existingCommitted = await DummyTicketRequest.findOne({
      customer: user._id,
      checkoutSessionId,
      isDeleted: false
    });
    if (existingCommitted) {
      return existingCommitted;
    }

    if (!data.contact || !data.contact.phone) {
      throw ApiError.badRequest('Contact mobile number is required');
    }

    const fullContactPhone = data.contact.dialCode && !String(data.contact.phone).trim().startsWith('+')
      ? `${String(data.contact.dialCode).trim()}${String(data.contact.phone).trim()}`
      : String(data.contact.phone).trim();
    const phoneCheck = validatePhone(fullContactPhone);
    if (!phoneCheck.isValid) {
      throw ApiError.badRequest(phoneCheck.error || 'Please provide a valid mobile number');
    }
    const canonicalPhone = canonicalizeVerifiedPhone(phoneCheck.normalized || fullContactPhone);

    let normalizedEmail = '';
    if (data.contact.email && String(data.contact.email).trim()) {
      const emailCheck = validateEmail(data.contact.email);
      if (!emailCheck.isValid) {
        throw ApiError.badRequest(emailCheck.error || 'Please provide a valid contact email');
      }
      normalizedEmail = emailCheck.normalized;
    }

    if (!Array.isArray(data.travellers) || data.travellers.length === 0) {
      throw ApiError.badRequest('At least one passenger is required');
    }

    const normalizedTravellers = data.travellers.map((t, idx) => {
      const first = String(t.firstName || '').trim();
      const last = String(t.lastName || '').trim();
      const nameCheck = validateName(`${first} ${last}`.trim());
      if (!first || !last || !nameCheck.isValid) {
        throw ApiError.badRequest(`Passenger ${idx + 1}: ${nameCheck.error || 'Valid first and last name are required.'}`);
      }
      return {
        title: t.title || 'Mr',
        firstName: first,
        lastName: last,
        dateOfBirth: String(t.dateOfBirth || '').trim(),
        nationality: String(t.nationality || 'Indian').trim()
      };
    });

    const service = await this._resolveActiveService(data.serviceId || data.serviceSlug || data.slug);
    const { tripType, segmentCount, flight } = validateAndNormalizeFlight({
      tripType: data.tripType,
      flight: data.flight,
      service
    });

    const quote = pricingService.calculateServiceQuote({
      serviceType: 'DUMMY_TICKET_SERVICE',
      serviceRecord: service,
      passengers: normalizedTravellers.length,
      segments: segmentCount
    });

    pricingService.assertQuoteMatchesClientReview({
      quote,
      expectedTotalAmount: data.expectedTotalAmount,
      expectedPricingUpdatedAt: data.expectedPricingUpdatedAt
    });

    await siteSettingsService.assertCommercialLegalReadiness();

    // Verify & lock EMAIL CHECKOUT_OTP scoped to DUMMY_TICKET service & checkoutSessionId
    const checkoutEmail = String(normalizedEmail || user?.email || '').trim().toLowerCase();
    if (!checkoutEmail) {
      throw ApiError.badRequest('A verified email address is required to place your flight reservation order.');
    }
    if (user?.email && String(user.email).trim().toLowerCase() !== checkoutEmail) {
      throw ApiError.badRequest('Checkout verification email must match your signed-in account email address.');
    }
    let verificationToken = String(data.verificationToken || '').trim();
    const otpCode = String(data.otpCode || '').trim();
    const leadPassengerName = `${normalizedTravellers[0].firstName} ${normalizedTravellers[0].lastName}`.trim();

    if (otpCode) {
      const verifyRes = await verificationService.verifyOtp({
        target: checkoutEmail,
        type: 'EMAIL',
        code: otpCode,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DUMMY_TICKET',
        applicantName: leadPassengerName,
        contactName: leadPassengerName,
        applicantPhone: canonicalPhone,
        currentUser: user,
        req
      });
      if (!verifyRes?.isVerified || !verifyRes?.verificationToken) {
        throw ApiError.badRequest('Invalid or expired email verification code.');
      }
      verificationToken = verifyRes.verificationToken;
    }

    const otpLockRecord = await verificationService.acquireVerificationTokenLock({
      target: checkoutEmail,
      type: 'EMAIL',
      verificationToken,
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId,
      serviceType: 'DUMMY_TICKET'
    });
    if (!otpLockRecord) {
      throw ApiError.badRequest('Email verification is invalid, expired, or bound to a different email or checkout session.');
    }

    const isZeroFee = quote.totalAmount === 0;
    const initialPaymentStatus = isZeroFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING;
    const initialStatus = isZeroFee ? DUMMY_TICKET_STATUS.IN_PROGRESS : DUMMY_TICKET_STATUS.PENDING_PAYMENT;

    let request = null;
    try {
      await verificationService.assertLockOwnership(otpLockRecord);

      const year = new Date().getFullYear();
      let requestId = `DT-${year}-${crypto.randomInt(10000, 99999)}`;
      while (await DummyTicketRequest.findOne({ requestId })) {
        requestId = `DT-${year}-${crypto.randomInt(10000, 99999)}`;
      }

      request = await DummyTicketRequest.create({
        requestId,
        referenceNumber: requestId,
        customer: user._id,
        user: user._id,
        checkoutSessionId,
        service: service._id,
        serviceTitle: service.title,
        serviceSlug: service.slug,
        tripType,
        travellers: normalizedTravellers,
        contact: {
          dialCode: String(data.contact.dialCode || '+91').trim(),
          phone: canonicalPhone,
          email: normalizedEmail
        },
        flight,
        purpose: String(data.purpose || 'Visa Application').trim(),
        message: String(data.message || '').trim(),
        requiredDate: String(data.requiredDate || '').trim(),
        deliveryMethod: ['WhatsApp', 'Email', 'Both'].includes(data.deliveryMethod) ? data.deliveryMethod : 'WhatsApp',
        price: quote.totalAmount,
        totalAmount: quote.totalAmount,
        pricingSnapshot: quote,
        currency: quote.currency,
        paymentStatus: initialPaymentStatus,
        status: initialStatus,
        adminNotes: '',
        adminMessage: isZeroFee
          ? 'Flight reservation queued for preparation.'
          : 'Order created. Complete payment to begin itinerary generation.',
        timeline: [
          {
            status: initialStatus,
            note: isZeroFee ? 'Submitted (no fee due)' : 'Order created, awaiting payment',
            source: 'CUSTOMER_VISIBLE',
            updatedAt: new Date(),
            updatedBy: leadPassengerName
          }
        ],
        isDeleted: false
      });

      await verificationService.assertLockOwnership(otpLockRecord);
      const committed = await verificationService.commitVerificationTokenLock({ lockRecord: otpLockRecord });
      if (!committed) {
        throw ApiError.conflict('Verification lock could not be finalized; please retry cleanly.');
      }
      await applicationDraftService.markFinalizedByCheckout({
        customerId: user._id,
        checkoutSessionId,
        referenceNumber: request.requestId,
        guestToken: req?.cookies?.[DRAFT_COOKIE_NAME] || ''
      }).catch(() => {});
    } catch (err) {
      if (request?._id) {
        await DummyTicketRequest.findByIdAndUpdate(request._id, { $set: { isDeleted: true } }).catch(() => {});
      }
      await verificationService.releaseVerificationTokenLock(otpLockRecord).catch(() => {});
      if (err?.code === 11000) {
        await verificationService.assertLockOwnership(
          otpLockRecord,
          'Checkout verification lock ownership was superseded by another submission.'
        );
        const raced = await DummyTicketRequest.findOne({
          customer: user._id,
          checkoutSessionId,
          isDeleted: false
        });
        if (raced) return raced;
      }
      throw err;
    }

    try {
      await auditService.log({
        action: AUDIT_ACTIONS.CREATE,
        entity: AUDIT_ENTITIES.DUMMY_TICKET_REQUEST || 'DUMMY_TICKET_REQUEST',
        entityId: request._id,
        newValues: {
          requestId: request.requestId,
          tripType,
          route: `${flight.fromIata} -> ${flight.toIata}`,
          totalAmount: quote.totalAmount
        },
        req
      });
    } catch {
      // non-blocking
    }

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.APPLICATION_RECEIVED,
      serviceType: 'DUMMY_TICKET',
      resourceType: 'DUMMY_TICKET_REQUEST',
      resourceId: String(request._id),
      applicationRef: request.requestId,
      recipientEmail: request.contact?.email || '',
      recipientPhone: request.contact?.phone || '',
      variables: {
        customerName: request.travellers?.[0]?.firstName || 'Traveller',
        applicationId: request.requestId,
        serviceName: request.serviceTitle || 'Flight Reservation',
        destination: request.flight?.to || 'Destination',
        applicationStatus: request.status
      },
      contextKey: 'created'
    });

    return request;
  }

  async getAllRequests({
    status = 'ALL',
    query = '',
    page = 1,
    limit = 50,
    includeDeleted = false
  } = {}) {
    const filter = {};
    if (!includeDeleted) filter.isDeleted = false;

    if (status && status !== 'ALL' && status !== 'All') {
      filter.status = status;
    }

    if (query) {
      const q = escapeRegex(query.trim());
      filter.$or = [
        { requestId: { $regex: q, $options: 'i' } },
        { referenceNumber: { $regex: q, $options: 'i' } },
        { 'contact.email': { $regex: q, $options: 'i' } },
        { 'contact.phone': { $regex: q, $options: 'i' } },
        { 'flight.from': { $regex: q, $options: 'i' } },
        { 'flight.to': { $regex: q, $options: 'i' } },
        { 'travellers.firstName': { $regex: q, $options: 'i' } },
        { 'travellers.lastName': { $regex: q, $options: 'i' } }
      ];
    }

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const skip = (cleanPage - 1) * cleanLimit;
    const [requests, total] = await Promise.all([
      DummyTicketRequest.find(filter)
        .populate('user', 'name email phone')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(cleanLimit),
      DummyTicketRequest.countDocuments(filter)
    ]);

    return {
      items: requests,
      pagination: {
        page: cleanPage,
        limit: cleanLimit,
        total,
        totalPages: Math.ceil(total / cleanLimit) || 1
      }
    };
  }

  /**
   * Fetch authenticated customer's own flight reservation requests (never accepts query email)
   */
  async getMyRequests(userId, { status = '', page = 1, limit = 25 } = {}) {
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      throw ApiError.unauthorized('Authentication required');
    }
    const filter = {
      $or: [{ customer: userId }, { user: userId }],
      isDeleted: false
    };
    if (status) filter.status = status;

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    const skip = (cleanPage - 1) * cleanLimit;

    const [items, total] = await Promise.all([
      DummyTicketRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(cleanLimit),
      DummyTicketRequest.countDocuments(filter)
    ]);

    return {
      items,
      pagination: {
        page: cleanPage,
        limit: cleanLimit,
        total,
        totalPages: Math.ceil(total / cleanLimit) || 1
      }
    };
  }

  async getRequestById(idOrRequestId) {
    if (!idOrRequestId) return null;
    const clean = String(idOrRequestId).trim();

    let query;
    if (mongoose.Types.ObjectId.isValid(clean)) {
      query = { _id: clean, isDeleted: false };
    } else {
      const upper = clean.toUpperCase();
      query = { $or: [{ requestId: upper }, { referenceNumber: upper }], isDeleted: false };
    }

    return DummyTicketRequest.findOne(query).populate('user', 'name email phone');
  }

  async getDocuments(idOrRef, currentUser) {
    const request = await this.getRequestById(idOrRef);
    if (!request) throw ApiError.notFound(`Flight reservation '${idOrRef}' not found`);
    return documentService.getDocumentsForServiceResource(
      PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
      request,
      currentUser
    );
  }

  async updateRequestStatus(id, { status, adminNotes, adminMessage }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Dummy Ticket Request '${id}' not found`);

    const prevStatus = request.status;
    if (status && status !== prevStatus) {
      if (!canTransitionDummyTicketStatus(prevStatus, status)) {
        throw ApiError.badRequest(`Invalid flight reservation status transition from '${prevStatus}' to '${status}'.`);
      }

      const processingStatuses = [
        DUMMY_TICKET_STATUS.IN_PROGRESS,
        DUMMY_TICKET_STATUS.UNDER_REVIEW,
        DUMMY_TICKET_STATUS.ACTION_REQUIRED,
        DUMMY_TICKET_STATUS.ADDITIONAL_INFORMATION_REQUIRED,
        DUMMY_TICKET_STATUS.PROCESSING,
        DUMMY_TICKET_STATUS.READY,
        DUMMY_TICKET_STATUS.COMPLETED,
        'COMPLETED'
      ];
      if (processingStatuses.includes(status)) {
        await assertPaymentSatisfiedWithRecord({
          PaymentModel: Payment,
          resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
          resourceDoc: request,
          stage: PAYMENT_STAGE.FULL_ORDER,
          message: 'Payment or authoritative zero-fee status must be verified before advancing or completing flight reservation.'
        });
      }

      if (['Ready', 'Completed', 'COMPLETED'].includes(status)) {
        const deliverableCount = await Document.countDocuments({
          dummyTicketRequest: request._id,
          documentCategory: DOCUMENT_CATEGORY.DELIVERABLE,
          isDeleted: false
        });
        if (deliverableCount === 0 && (!Array.isArray(request.deliverables) || request.deliverables.length === 0)) {
          throw ApiError.badRequest('Upload the itinerary PDF before marking flight reservation ready/completed.');
        }
      }

      request.status = status;
      request.timeline = request.timeline || [];
      const safeCustomerNote = String(adminMessage || '').trim() || `Status updated to ${status}`;
      request.timeline.push({
        status,
        note: safeCustomerNote,
        source: 'CUSTOMER_VISIBLE',
        updatedAt: new Date(),
        updatedBy: adminUser?.email || 'Admin'
      });
    }

    if (adminNotes !== undefined) request.adminNotes = String(adminNotes).trim();
    if (adminMessage !== undefined) request.adminMessage = String(adminMessage).trim();

    await request.save();

    await auditService.log({
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_REQUEST,
      entityId: request._id,
      previousValues: { status: prevStatus },
      newValues: { status: request.status, adminNotes: request.adminNotes },
      req
    });

    if (status && status !== prevStatus) {
      const dtEventMap = {
        [DUMMY_TICKET_STATUS.IN_PROGRESS]: NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED,
        [DUMMY_TICKET_STATUS.UNDER_REVIEW]: NOTIFICATION_EVENTS.DOCUMENTS_UNDER_REVIEW,
        [DUMMY_TICKET_STATUS.ACTION_REQUIRED]: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
        [DUMMY_TICKET_STATUS.ADDITIONAL_INFORMATION_REQUIRED]: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
        [DUMMY_TICKET_STATUS.PROCESSING]: NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED,
        [DUMMY_TICKET_STATUS.COMPLETED]: NOTIFICATION_EVENTS.APPLICATION_COMPLETED,
        COMPLETED: NOTIFICATION_EVENTS.APPLICATION_COMPLETED
      };
      const mappedEvent = dtEventMap[request.status];
      if (mappedEvent) {
        notificationService.dispatchEventSafely({
          event: mappedEvent,
          serviceType: 'DUMMY_TICKET',
          resourceType: 'DUMMY_TICKET_REQUEST',
          resourceId: String(request._id),
          applicationRef: request.requestId,
          recipientEmail: request.contact?.email || '',
          recipientPhone: request.contact?.phone || '',
          variables: {
            customerName: request.travellers?.[0]?.firstName || 'Traveller',
            applicationId: request.requestId,
            serviceName: request.serviceTitle || 'Flight Reservation',
            destination: request.flight?.to || 'Destination',
            applicationStatus: request.status
          },
          contextKey: `${request.status}:${Array.isArray(request.timeline) ? request.timeline.length : 0}`
        });
      }
    }

    return request;
  }

  async requestCorrections(id, { title, documentType, reason, adminMessage }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Flight reservation '${id}' not found`);

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Cannot request corrections before flight reservation payment is satisfied.'
    });

    if ([DUMMY_TICKET_STATUS.COMPLETED, 'COMPLETED', DUMMY_TICKET_STATUS.CANCELLED].includes(request.status)) {
      throw ApiError.badRequest(`Cannot request corrections when flight reservation is '${request.status}'.`);
    }

    const correctionId = `cor_${crypto.randomBytes(4).toString('hex')}`;
    request.correctionRequests = request.correctionRequests || [];
    request.correctionRequests.push({
      correctionId,
      title: title || documentType || 'Additional Details / Supporting Document',
      documentType: documentType || title || 'Supporting Document',
      reason,
      status: 'OPEN',
      requestedAt: new Date(),
      requestedBy: adminUser?.email || 'Admin'
    });
    request.requiredAction = 'UPLOAD_DOCUMENTS';
    request.status = DUMMY_TICKET_STATUS.ACTION_REQUIRED;
    request.adminMessage = adminMessage || reason;
    request.timeline = request.timeline || [];
    request.timeline.push({
      status: DUMMY_TICKET_STATUS.ACTION_REQUIRED,
      note: `Correction requested: ${reason}`,
      source: 'CUSTOMER_VISIBLE',
      updatedAt: new Date(),
      updatedBy: adminUser?.email || 'Admin'
    });
    await request.save();

    await auditService.log({
      action: AUDIT_ACTIONS.ACTION_REQUESTED,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_REQUEST,
      entityId: request._id,
      newValues: { correctionId, reason },
      req
    });

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
      serviceType: 'DUMMY_TICKET',
      resourceType: 'DUMMY_TICKET_REQUEST',
      resourceId: String(request._id),
      applicationRef: request.requestId,
      recipientEmail: request.contact?.email || '',
      recipientPhone: request.contact?.phone || '',
      variables: {
        customerName: request.travellers?.[0]?.firstName || 'Traveller',
        applicationId: request.requestId,
        serviceName: request.serviceTitle || 'Flight Reservation',
        destination: request.flight?.to || 'Destination',
        applicationStatus: request.status
      },
      contextKey: `corr:${correctionId}`
    });

    return request;
  }

  async submitCustomerCorrection(id, payload, customerUser, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Flight reservation '${id}' not found`);
    if (!customerUser) throw ApiError.unauthorized('Authentication required');

    const isAdmin = customerUser.role === ROLES.ADMIN || customerUser.role === ROLES.SUPER_ADMIN;
    if (!isAdmin) {
      const ownerRef = request.customer || request.user;
      const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
      if (!ownerId || ownerId !== customerUser._id.toString()) {
        throw ApiError.forbidden('Access denied to this order');
      }
    }

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Payment must be satisfied before submitting flight reservation corrections.'
    });

    const claimed = await documentService.claimStagedDocumentsForResource({
      resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
      resourceDoc: request,
      customerUser,
      uploadSessionToken: resolveUploadSessionToken(req),
      checkoutSessionId: payload.checkoutSessionId || '',
      items: [
        {
          documentId: payload.documentId,
          storageKey: payload.storageKey,
          documentType: payload.documentType || 'Correction Upload',
          name: payload.name || payload.originalFilename || 'Supporting Document'
        }
      ]
    });

    const newDoc = claimed[0];
    for (const corr of request.correctionRequests || []) {
      if (corr.status === 'OPEN' && (!payload.correctionId || corr.correctionId === payload.correctionId)) {
        corr.status = 'SUBMITTED';
        corr.resolvedAt = new Date();
        corr.customerNote = payload.customerNote || '';
        corr.replacementDocumentId = newDoc._id;
      }
    }

    const stillOpen = (request.correctionRequests || []).some((c) => c.status === 'OPEN');
    if (!stillOpen) {
      request.requiredAction = 'NONE';
      if (request.status === DUMMY_TICKET_STATUS.ACTION_REQUIRED) {
        request.status = DUMMY_TICKET_STATUS.IN_PROGRESS;
      }
    }

    request.timeline = request.timeline || [];
    request.timeline.push({
      status: request.status,
      note: 'Customer submitted supporting correction document',
      source: 'CUSTOMER_VISIBLE',
      updatedAt: new Date(),
      updatedBy: customerUser.name || customerUser.phone || 'Customer'
    });
    await request.save();
    return request;
  }

  async uploadDeliverablePdf(id, file, { documentName = '', markCompleted = true }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Flight reservation '${id}' not found`);

    const doc = await documentService.uploadServiceDeliverable({
      resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
      resourceDoc: request,
      file,
      documentName: documentName || `${request.flight?.fromIata || ''}-${request.flight?.toIata || ''} Itinerary PDF`,
      currentUser: adminUser,
      req
    });

    request.deliverables = request.deliverables || [];
    request.deliverables.push({
      documentId: doc._id || doc.documentId,
      name: doc.name,
      originalFilename: doc.originalFilename,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      uploadedAt: new Date()
    });

    if (markCompleted && ![DUMMY_TICKET_STATUS.COMPLETED, 'Ready'].includes(request.status)) {
      request.status = DUMMY_TICKET_STATUS.COMPLETED;
      request.requiredAction = 'VIEW_DELIVERABLE';
      request.adminMessage = 'Your flight reservation itinerary PDF is ready for download.';
      request.timeline = request.timeline || [];
      request.timeline.push({
        status: DUMMY_TICKET_STATUS.COMPLETED,
        note: `Deliverable itinerary uploaded (${doc.name})`,
        source: 'CUSTOMER_VISIBLE',
        updatedAt: new Date(),
        updatedBy: adminUser?.email || 'Admin'
      });
    }

    await request.save();
    if (markCompleted) {
      notificationService.dispatchEventSafely({
        event: NOTIFICATION_EVENTS.SERVICE_DELIVERABLE_AVAILABLE,
        serviceType: 'DUMMY_TICKET',
        resourceType: 'DUMMY_TICKET_REQUEST',
        resourceId: String(request._id),
        applicationRef: request.requestId,
        recipientEmail: request.contact?.email || '',
        recipientPhone: request.contact?.phone || '',
        variables: {
          customerName: request.travellers?.[0]?.firstName || 'Traveller',
          applicationId: request.requestId,
          serviceName: request.serviceTitle || 'Flight Reservation',
          destination: request.flight?.to || 'Destination',
          applicationStatus: request.status
        },
        contextKey: `deliv:${String(doc?._id || doc?.documentId || 'ready')}`
      });
    }
    return { request, deliverable: doc };
  }

  async deleteRequest(id, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Dummy Ticket Request '${id}' not found`);

    request.isDeleted = true;
    await request.save();

    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_REQUEST,
      entityId: request._id,
      req
    });

    return true;
  }
}

export const dummyTicketRequestService = new DummyTicketRequestService();
export default dummyTicketRequestService;
