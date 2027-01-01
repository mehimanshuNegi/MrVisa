import crypto from 'crypto';
import mongoose from 'mongoose';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { DocumentationService } from '../models/DocumentationService.js';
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
  DOCUMENT_STATUS,
  DOCUMENTATION_STATUS,
  PAYMENT_STATUS,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE,
  DOCUMENT_CATEGORY,
  canTransitionDocumentationStatus
} from '../constants/statuses.js';
import { assertPaymentSatisfiedWithRecord } from '../constants/paymentPolicy.js';
import { ROLES } from '../constants/roles.js';
import { escapeRegex } from '../utils/sanitize.js';
import {
  normalizeDocumentationField,
  stripHiddenConditionalDetails,
  validateDynamicDetailsAndDocs
} from '../utils/documentationEngine.js';
import { hydrateServiceWithPhase7Template } from '../constants/documentationTemplates.js';
import {
  protectSensitiveDocumentationDetails,
  decryptSensitivePayload
} from '../utils/fieldEncryption.js';

class DocumentationRequestService {
  async _resolveActiveService(serviceIdentifier) {
    let service = null;
    if (serviceIdentifier) {
      if (mongoose.Types.ObjectId.isValid(serviceIdentifier)) {
        service = await DocumentationService.findOne({ _id: serviceIdentifier, isDeleted: false });
      }
      if (!service) {
        service = await DocumentationService.findOne({ slug: String(serviceIdentifier).trim().toLowerCase(), isDeleted: false });
      }
    }
    if (!service || service.isDeleted) {
      throw ApiError.notFound('Documentation service not found.');
    }
    if (!service.isActive || service.isComingSoon || String(service.slug || '').toLowerCase() === 'gst') {
      throw ApiError.badRequest(`'${service.title}' is currently unavailable for ordering.`);
    }
    return service;
  }

  async quoteRequest({ serviceId, serviceSlug, slug, quantity = 1 }) {
    const service = await this._resolveActiveService(serviceId || serviceSlug || slug);
    const hydrated = hydrateServiceWithPhase7Template(service);
    const quote = pricingService.calculateServiceQuote({
      serviceType: 'DOCUMENTATION_SERVICE',
      serviceRecord: service,
      quantity
    });
    return {
      serviceId: service._id,
      serviceSlug: service.slug,
      serviceTitle: service.title,
      processingTime: service.processingTime,
      configVersion: Number(hydrated.configVersion || service.configVersion || 1),
      quote
    };
  }

  _normalizeDetailValue(val) {
    if (Array.isArray(val)) {
      return val.map((v) => String(v || '').trim()).filter(Boolean).join(', ');
    }
    if (typeof val === 'boolean') return val ? 'Yes' : '';
    if (val === undefined || val === null) return '';
    return String(val).trim();
  }

  _buildEmbeddedDocumentRecord(doc, { correctionRequestId = '', requirementKey = '' } = {}) {
    return {
      documentId: doc._id || doc.documentId || null,
      requirementKey: requirementKey || doc.requirementKey || '',
      correctionRequestId: correctionRequestId || doc.correctionRequestId || '',
      documentType: doc.documentType,
      name: doc.name,
      originalFilename: doc.originalFilename,
      storageKey: doc.storageKey,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      status: doc.status || DOCUMENT_STATUS.PENDING,
      isSuperseded: false,
      supersededBy: null,
      uploadedAt: doc.createdAt || new Date()
    };
  }

  async _getAdminRequestPayload(id) {
    const adminPayload = await this.getRequestById(id, { includeSensitiveForAdmin: true });
    if (!adminPayload) return null;
    return typeof adminPayload.toJSON === 'function' ? adminPayload.toJSON({ isAdmin: true }) : adminPayload;
  }

  _evaluateRequirementsAndDocs({ service, details = {}, documents = [] }) {
    const rawActive =
      Array.isArray(service?.requirements) && service.requirements.length > 0
        ? service.requirements.filter((r) => r && r.isActive !== false)
        : [];
    const activeRequirements = rawActive.map((r, i) => normalizeDocumentationField(r, i));

    const stripped = stripHiddenConditionalDetails(activeRequirements, details, documents);
    const validation = validateDynamicDetailsAndDocs({
      fields: activeRequirements,
      details: stripped.details,
      documents: stripped.documents,
      validateEmailFn: validateEmail,
      validatePhoneFn: validatePhone
    });

    if (!validation.isValid) {
      const errorParts = [];
      if (validation.missingFields.length > 0) {
        errorParts.push(`Required fields missing: ${validation.missingFields.join(', ')}`);
      }
      if (validation.missingDocs.length > 0) {
        errorParts.push(`Required documents missing: ${validation.missingDocs.join(', ')}`);
      }
      const otherErrors = Object.entries(validation.fieldErrors)
        .filter(([, msg]) => !/is required|Please upload/i.test(msg))
        .map(([, msg]) => msg);
      if (otherErrors.length > 0) {
        errorParts.push(...otherErrors);
      }
      throw ApiError.badRequest(
        `Cannot submit documentation order: ${errorParts.join('; ')}`,
        Object.entries(validation.fieldErrors).map(([field, message]) => ({ field, message }))
      );
    }

    return {
      activeRequirements,
      cleanedDetails: stripped.details,
      cleanedDocuments: stripped.documents
    };
  }

  /**
   * Submit a new Documentation service order with OTP proof, authoritative pricing snapshot,
   * mid-checkout price verification, idempotent checkoutSessionId, and isolated R2 staging claim.
   */
  async createRequest(data, user = null, req = null) {
    if (!user) {
      throw ApiError.unauthorized('Customer verification via mobile OTP is required before submitting your order.');
    }
    if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Administrative accounts cannot submit customer service orders.');
    }

    const checkoutSessionId = String(data.checkoutSessionId || req?.headers?.['x-checkout-session-id'] || '').trim();
    if (!checkoutSessionId) {
      throw ApiError.badRequest('Checkout session context is required.');
    }

    // 1. Idempotent retry return if this checkoutSessionId already committed for this customer
    const existingCommitted = await DocumentationRequest.findOne({
      customer: user._id,
      checkoutSessionId,
      isDeleted: false
    });
    if (existingCommitted) {
      return existingCommitted;
    }

    // 2. Validate applicant details
    const applicant = data.applicant || {};
    const nameCheck = validateName(applicant.name);
    if (!nameCheck.isValid) {
      throw ApiError.badRequest(nameCheck.error || 'Please provide a valid applicant name');
    }

    let normalizedEmail = '';
    if (applicant.email && String(applicant.email).trim()) {
      const emailCheck = validateEmail(applicant.email);
      if (!emailCheck.isValid) {
        throw ApiError.badRequest(emailCheck.error || 'Please provide a valid applicant email');
      }
      normalizedEmail = emailCheck.normalized;
    }

    const phoneCheck = validatePhone(applicant.phone);
    if (!phoneCheck.isValid) {
      throw ApiError.badRequest(phoneCheck.error || 'Please provide a valid 10-digit mobile number');
    }
    const canonicalPhone = canonicalizeVerifiedPhone(phoneCheck.normalized || applicant.phone);

    // 3. Resolve active documentation service and calculate authoritative quote
    const service = await this._resolveActiveService(data.serviceId || data.serviceSlug || data.slug);
    const hydratedService = hydrateServiceWithPhase7Template(service);
    const currentConfigVersion = Number(hydratedService.configVersion || service.configVersion || 1);
    const quote = pricingService.calculateServiceQuote({
      serviceType: 'DOCUMENTATION_SERVICE',
      serviceRecord: service,
      quantity: 1
    });

    pricingService.assertQuoteMatchesClientReview({
      quote,
      expectedTotalAmount: data.expectedTotalAmount,
      expectedPricingUpdatedAt: data.expectedPricingUpdatedAt
    });

    if (
      data.expectedConfigVersion !== undefined &&
      data.expectedConfigVersion !== null &&
      Number(data.expectedConfigVersion) !== currentConfigVersion
    ) {
      throw ApiError.conflict(
        'This documentation service configuration was updated while you were completing the form. Please review the updated fields before checkout.',
        [
          {
            code: 'CONFIG_CHANGED',
            latestConfigVersion: currentConfigVersion,
            latestService: hydratedService,
            latestQuote: quote
          }
        ]
      );
    }

    if (data.legalConsent && data.legalConsent.accepted === false) {
      throw ApiError.badRequest('Explicit acceptance of Terms & Conditions, Privacy Policy, and Refund Policy is required.');
    }

    // Legal publication readiness gate: blocks public commercial production checkout when mandatory policies are drafts.
    const legalPolicyState = await siteSettingsService.assertCommercialLegalReadiness();
    if (legalPolicyState.isUnrestrictedProduction && !data.legalConsent?.accepted) {
      throw ApiError.badRequest(
        'Explicit acceptance of published Terms & Conditions, Privacy Policy, and Refund Policy is required.'
      );
    }

    // 4. Evaluate dynamic fields & required documents (stripping hidden/inactive conditional items)
    const rawDetails = data.details || {};
    const incomingDocuments = Array.isArray(data.documents)
      ? data.documents.map((d) => ({
          documentId: d.documentId || d._id || d.id || '',
          requirementKey: d.requirementKey || '',
          documentType: d.documentType || d.title || 'Supporting Document',
          name: d.name || d.originalFilename || 'Document',
          originalFilename: d.originalFilename || d.name || 'document.pdf',
          storageKey: d.storageKey || '',
          mimeType: d.mimeType || 'application/pdf',
          fileSize: Number(d.fileSize) || 0,
          status: 'PENDING'
        }))
      : [];

    const { activeRequirements, cleanedDetails, cleanedDocuments } = this._evaluateRequirementsAndDocs({
      service: hydratedService,
      details: rawDetails,
      documents: incomingDocuments
    });

    const {
      sanitizedDetails,
      detailsMasked,
      sensitiveDetailsEncrypted
    } = protectSensitiveDocumentationDetails({
      fields: activeRequirements,
      details: cleanedDetails,
      aadContext: `documentation:${checkoutSessionId}`
    });

    // 5. Verify & lock EMAIL CHECKOUT_OTP bound to DOCUMENTATION service & checkoutSessionId
    const checkoutEmail = String(normalizedEmail || user?.email || '').trim().toLowerCase();
    if (!checkoutEmail) {
      throw ApiError.badRequest('A verified email address is required to place your documentation order.');
    }
    if (user?.email && String(user.email).trim().toLowerCase() !== checkoutEmail) {
      throw ApiError.badRequest('Checkout verification email must match your signed-in account email address.');
    }
    let verificationToken = String(data.verificationToken || '').trim();
    const otpCode = String(data.otpCode || '').trim();

    if (otpCode) {
      const verifyRes = await verificationService.verifyOtp({
        target: checkoutEmail,
        type: 'EMAIL',
        code: otpCode,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DOCUMENTATION',
        applicantName: nameCheck.normalized,
        contactName: nameCheck.normalized,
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
      serviceType: 'DOCUMENTATION'
    });
    if (!otpLockRecord) {
      throw ApiError.badRequest('Email verification is invalid, expired, or bound to a different email or checkout session.');
    }

    const uploadSessionToken = String(data.uploadSessionToken || resolveUploadSessionToken(req) || '').trim();
    const isZeroFee = quote.totalAmount === 0;
    const initialPaymentStatus = isZeroFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING;
    const initialStatus = isZeroFee ? DOCUMENTATION_STATUS.IN_REVIEW : DOCUMENTATION_STATUS.PENDING_PAYMENT;

    let createdRequest = null;
    try {
      await verificationService.assertLockOwnership(otpLockRecord);

      const year = new Date().getFullYear();
      let requestId = `DOC-${year}-${crypto.randomInt(10000, 99999)}`;
      while (await DocumentationRequest.findOne({ requestId })) {
        requestId = `DOC-${year}-${crypto.randomInt(10000, 99999)}`;
      }

      const requirementsSnapshot = activeRequirements.map((r) =>
        typeof r.toObject === 'function' ? r.toObject() : { ...r }
      );
      const sectionsSnapshot = Array.isArray(hydratedService.sections) ? hydratedService.sections : [];
      // Record authoritative server-side policy versions & statuses rather than client-spoofed strings
      const legalConsentSnapshot = data.legalConsent
        ? {
            accepted: Boolean(data.legalConsent.accepted),
            termsAccepted: Boolean(data.legalConsent.termsAccepted ?? data.legalConsent.accepted),
            privacyAccepted: Boolean(data.legalConsent.privacyAccepted ?? data.legalConsent.accepted),
            refundAccepted: Boolean(data.legalConsent.refundAccepted ?? data.legalConsent.accepted),
            dataProcessingAccepted: Boolean(data.legalConsent.dataProcessingAccepted ?? data.legalConsent.accepted),
            termsVersion: legalPolicyState.termsVersion,
            termsStatus: legalPolicyState.termsStatus,
            privacyVersion: legalPolicyState.privacyVersion,
            privacyStatus: legalPolicyState.privacyStatus,
            refundVersion: legalPolicyState.refundVersion,
            refundStatus: legalPolicyState.refundStatus,
            disclaimerVersion: legalPolicyState.disclaimerVersion,
            acceptedAt: new Date(),
            acceptedIp: req?.ip || ''
          }
        : null;

      createdRequest = await DocumentationRequest.create({
        requestId,
        referenceNumber: requestId,
        customer: user._id,
        user: user._id,
        checkoutSessionId,
        service: service._id,
        serviceTitle: service.title,
        serviceSlug: service.slug,
        applicant: {
          name: nameCheck.normalized,
          email: normalizedEmail,
          phone: canonicalPhone
        },
        details: sanitizedDetails,
        detailsMasked,
        sensitiveDetailsEncrypted,
        documents: cleanedDocuments,
        requirementsSnapshot,
        configVersionSnapshot: currentConfigVersion,
        sectionsSnapshot,
        legalConsent: legalConsentSnapshot,
        governmentFee: quote.governmentFee,
        serviceFee: quote.serviceFee,
        totalAmount: quote.totalAmount,
        price: quote.totalAmount,
        pricingSnapshot: quote,
        currency: quote.currency,
        paymentStatus: initialPaymentStatus,
        status: initialStatus,
        adminMessage: isZeroFee
          ? 'Order submitted with zero fee due. Queued for review.'
          : 'Order received. Complete payment to begin documentation preparation.',
        timeline: [
          {
            status: initialStatus,
            note: isZeroFee ? 'Submitted (no fee due)' : 'Order created, awaiting payment',
            source: 'CUSTOMER_VISIBLE',
            updatedAt: new Date(),
            updatedBy: nameCheck.normalized
          }
        ]
      });

      if (cleanedDocuments.length > 0) {
        await verificationService.assertLockOwnership(otpLockRecord);
        const claimedDocs = await documentService.claimStagedDocumentsForResource({
          resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
          resourceDoc: createdRequest,
          customerUser: user,
          uploadSessionToken,
          checkoutSessionId,
          items: cleanedDocuments
        });

        const seenClaimIds = new Set();
        const embeddedDocs = [];
        for (const doc of claimedDocs) {
          const idKey = String(doc._id || doc.storageKey || '');
          if (!idKey || seenClaimIds.has(idKey)) continue;
          seenClaimIds.add(idKey);
          const matchedInput = cleanedDocuments.find(
            (item) => (item.storageKey && item.storageKey === doc.storageKey) ||
              (item.documentId && String(item.documentId) === String(doc._id))
          );
          embeddedDocs.push(
            this._buildEmbeddedDocumentRecord(doc, {
              requirementKey: matchedInput?.requirementKey || doc.requirementKey || ''
            })
          );
        }
        createdRequest.documents = embeddedDocs;
        await createdRequest.save();
      }

      await verificationService.assertLockOwnership(otpLockRecord);
      const committed = await verificationService.commitVerificationTokenLock({ lockRecord: otpLockRecord });
      if (!committed) {
        throw ApiError.conflict('Verification lock could not be finalized; please retry cleanly.');
      }
      await applicationDraftService.markFinalizedByCheckout({
        customerId: user._id,
        checkoutSessionId,
        referenceNumber: createdRequest.requestId,
        guestToken: req?.cookies?.[DRAFT_COOKIE_NAME] || ''
      }).catch(() => {});
    } catch (err) {
      if (createdRequest?._id) {
        await Document.updateMany(
          { documentationRequest: createdRequest._id, isDeleted: false },
          { $set: { documentationRequest: null, customer: null } }
        ).catch(() => {});
        await DocumentationRequest.findByIdAndUpdate(createdRequest._id, { $set: { isDeleted: true } }).catch(() => {});
      }
      await verificationService.releaseVerificationTokenLock(otpLockRecord).catch(() => {});
      if (err?.code === 11000) {
        await verificationService.assertLockOwnership(
          otpLockRecord,
          'Checkout verification lock ownership was superseded by another submission.'
        );
        const raced = await DocumentationRequest.findOne({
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
        entity: AUDIT_ENTITIES.DOCUMENTATION_REQUEST || 'DOCUMENTATION_REQUEST',
        entityId: createdRequest._id,
        newValues: {
          requestId: createdRequest.requestId,
          serviceSlug: service.slug,
          configVersionSnapshot: currentConfigVersion,
          totalAmount: quote.totalAmount,
          docCount: cleanedDocuments.length
        },
        req
      });
    } catch {
      // non-blocking
    }

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.APPLICATION_RECEIVED,
      serviceType: 'DOCUMENTATION',
      resourceType: 'DOCUMENTATION_REQUEST',
      resourceId: String(createdRequest._id),
      applicationRef: createdRequest.requestId,
      recipientEmail: createdRequest.applicant?.email || '',
      recipientPhone: createdRequest.applicant?.phone || '',
      variables: {
        customerName: createdRequest.applicant?.name || 'Customer',
        applicationId: createdRequest.requestId,
        serviceName: service.title || 'Documentation Service',
        destination: service.title || 'Documentation Service',
        applicationStatus: createdRequest.status
      },
      contextKey: 'created'
    });

    return createdRequest;
  }

  /**
   * Fetch authenticated customer's own documentation requests (strictly owner-scoped, never trusts query email)
   */
  async getMyRequests(userId, { status = '', page = 1, limit = 25 } = {}) {
    if (!userId) {
      throw ApiError.unauthorized('Authentication required');
    }
    const filter = {
      $or: [{ customer: userId }, { user: userId }],
      isDeleted: false
    };
    if (status) {
      filter.status = status;
    }

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    const skip = (cleanPage - 1) * cleanLimit;

    const [items, total] = await Promise.all([
      DocumentationRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(cleanLimit),
      DocumentationRequest.countDocuments(filter)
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

  /**
   * Fetch single request by ID, requestId, or referenceNumber
   */
  async getRequestById(idOrRef, { includeSensitiveForAdmin = false } = {}) {
    if (!idOrRef) return null;
    let request = null;
    const selectClause = includeSensitiveForAdmin ? '+sensitiveDetailsEncrypted' : '';
    if (mongoose.Types.ObjectId.isValid(idOrRef)) {
      const q = DocumentationRequest.findOne({ _id: idOrRef, isDeleted: false }).populate('service');
      request = selectClause && typeof q.select === 'function' ? await q.select(selectClause) : await q;
    }
    if (!request) {
      const refUpper = String(idOrRef).trim().toUpperCase();
      const q = DocumentationRequest.findOne({
        $or: [{ requestId: refUpper }, { referenceNumber: refUpper }],
        isDeleted: false
      }).populate('service');
      request = selectClause && typeof q.select === 'function' ? await q.select(selectClause) : await q;
    }

    if (request && includeSensitiveForAdmin) {
      const plain = typeof request.toJSON === 'function' ? request.toJSON({ isAdmin: true }) : { ...request };
      if (request.sensitiveDetailsEncrypted) {
        const decrypted = decryptSensitivePayload(
          request.sensitiveDetailsEncrypted,
          `documentation:${request.checkoutSessionId || ''}`
        );
        if (decrypted) {
          plain.detailsForStaff = { ...(plain.details || {}), ...decrypted };
        }
      }
      return plain;
    }

    return request;
  }

  _assertCustomerOwnership(request, currentUser) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required');
    const isAdmin = currentUser.role === ROLES.ADMIN || currentUser.role === ROLES.SUPER_ADMIN;
    if (isAdmin) return true;
    const ownerRef = request.customer || request.user;
    const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
    if (!ownerId || ownerId !== currentUser._id.toString()) {
      throw ApiError.forbidden('Access denied to this documentation order');
    }
    return true;
  }

  async getDocuments(idOrRef, currentUser) {
    const request = await this.getRequestById(idOrRef);
    if (!request) throw ApiError.notFound(`Documentation order '${idOrRef}' not found`);
    return documentService.getDocumentsForServiceResource(
      PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      request,
      currentUser
    );
  }

  /**
   * Fetch all requests for Admin portal (with search, status filter, and pagination)
   */
  async getAllRequests({ status, query, page = 1, limit = 50 } = {}) {
    const filter = { isDeleted: false };
    if (status && status !== 'ALL') filter.status = status;
    if (query) {
      const q = escapeRegex(String(query).trim());
      filter.$or = [
        { requestId: { $regex: q, $options: 'i' } },
        { referenceNumber: { $regex: q, $options: 'i' } },
        { serviceTitle: { $regex: q, $options: 'i' } },
        { 'applicant.name': { $regex: q, $options: 'i' } },
        { 'applicant.email': { $regex: q, $options: 'i' } },
        { 'applicant.phone': { $regex: q, $options: 'i' } }
      ];
    }

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const skip = (cleanPage - 1) * cleanLimit;
    const [items, total] = await Promise.all([
      DocumentationRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(cleanLimit),
      DocumentationRequest.countDocuments(filter)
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

  /**
   * Update request status & admin notes (Admin only with transition, concurrency & completion gates)
   */
  async updateRequestStatus(id, { status, adminNotes, adminMessage }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);

    const previousStatus = request.status;
    const setFields = {};
    let timelineEntry = null;

    if (status && status !== previousStatus) {
      if (!canTransitionDocumentationStatus(previousStatus, status)) {
        throw ApiError.badRequest(`Invalid documentation order transition from '${previousStatus}' to '${status}'.`);
      }

      if (status === DOCUMENTATION_STATUS.COMPLETED || status === 'Ready') {
        const openCorrectionCount = (Array.isArray(request.correctionRequests) ? request.correctionRequests : [])
          .filter((c) => c && c.status === 'OPEN').length;
        if (openCorrectionCount > 0) {
          throw ApiError.badRequest(
            `Resolve or review all ${openCorrectionCount} open correction request(s) before marking documentation order completed.`
          );
        }
        await assertPaymentSatisfiedWithRecord({
          PaymentModel: Payment,
          resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
          resourceDoc: request,
          stage: PAYMENT_STAGE.FULL_ORDER,
          message: 'Payment or authoritative zero-fee status must be confirmed before marking documentation order complete.'
        });
        const deliverableCount = await Document.countDocuments({
          documentationRequest: request._id,
          documentCategory: DOCUMENT_CATEGORY.DELIVERABLE,
          isDeleted: false
        });
        if (deliverableCount === 0 && (!Array.isArray(request.deliverables) || request.deliverables.length === 0)) {
          throw ApiError.badRequest('Upload at least one deliverable PDF before marking documentation order completed.');
        }
      }

      setFields.status = status;
      const safeCustomerNote = String(adminMessage || '').trim() || `Status updated to ${status}`;
      timelineEntry = {
        status,
        note: safeCustomerNote,
        source: 'CUSTOMER_VISIBLE',
        updatedAt: new Date(),
        updatedBy: adminUser?.email || 'Admin'
      };
    }

    if (adminNotes !== undefined) setFields.adminNotes = adminNotes;
    if (adminMessage !== undefined) setFields.adminMessage = adminMessage;

    const updateFilter = { _id: request._id, isDeleted: false };
    if (timelineEntry) {
      updateFilter.status = previousStatus;
    }

    const updateOps = {};
    if (Object.keys(setFields).length > 0) updateOps.$set = setFields;
    if (timelineEntry) updateOps.$push = { timeline: timelineEntry };

    let updated = request;
    if (Object.keys(updateOps).length > 0) {
      updated = await DocumentationRequest.findOneAndUpdate(updateFilter, updateOps, { new: true });
      if (!updated) {
        throw ApiError.conflict('Order status was modified concurrently. Please refresh and try again.');
      }
    }

    await auditService.log({
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.DOCUMENTATION_REQUEST,
      entityId: updated._id,
      previousValues: { status: previousStatus },
      newValues: { status: updated.status, adminMessage: updated.adminMessage },
      req
    });

    if (status && status !== previousStatus) {
      const docEventMap = {
        [DOCUMENTATION_STATUS.IN_REVIEW]: NOTIFICATION_EVENTS.DOCUMENTS_UNDER_REVIEW,
        [DOCUMENTATION_STATUS.ACTION_REQUIRED]: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
        [DOCUMENTATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED]: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
        [DOCUMENTATION_STATUS.PROCESSING]: NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED,
        [DOCUMENTATION_STATUS.COMPLETED]: NOTIFICATION_EVENTS.APPLICATION_COMPLETED
      };
      const mappedEvent = docEventMap[updated.status];
      if (mappedEvent) {
        notificationService.dispatchEventSafely({
          event: mappedEvent,
          serviceType: 'DOCUMENTATION',
          resourceType: 'DOCUMENTATION_REQUEST',
          resourceId: String(updated._id),
          applicationRef: updated.requestId,
          recipientEmail: updated.applicant?.email || '',
          recipientPhone: updated.applicant?.phone || '',
          variables: {
            customerName: updated.applicant?.name || 'Customer',
            applicationId: updated.requestId,
            serviceName: updated.serviceTitle || 'Documentation Service',
            destination: updated.serviceTitle || 'Documentation Service',
            applicationStatus: updated.status
          },
          contextKey: `${updated.status}:${Array.isArray(updated.timeline) ? updated.timeline.length : 0}`
        });
      }
    }

    return this._getAdminRequestPayload(updated._id);
  }

  async requestCorrections(
    id,
    { title, documentType, requirementKey = '', targetDocumentId = '', allowDuplicate = false, reason, adminMessage },
    adminUser = null,
    req = null
  ) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Cannot request corrections before documentation order payment is satisfied.'
    });

    if ([DOCUMENTATION_STATUS.COMPLETED, DOCUMENTATION_STATUS.CANCELLED, DOCUMENTATION_STATUS.REJECTED].includes(request.status)) {
      throw ApiError.badRequest(`Cannot request corrections when order is '${request.status}'.`);
    }

    const cleanReqKey = String(requirementKey || '').trim();
    const cleanTargetDocId = String(targetDocumentId || '').trim();

    if (!allowDuplicate && (cleanReqKey || cleanTargetDocId)) {
      const existingOpen = (Array.isArray(request.correctionRequests) ? request.correctionRequests : []).find((c) => {
        if (!c || c.status !== 'OPEN') return false;
        if (cleanTargetDocId && c.targetDocumentId && String(c.targetDocumentId) === cleanTargetDocId) return true;
        if (cleanReqKey && c.requirementKey && c.requirementKey.toLowerCase() === cleanReqKey.toLowerCase()) return true;
        return false;
      });
      if (existingOpen) {
        throw ApiError.conflict(
          `An open correction request (${existingOpen.correctionId}) already exists for this requirement or document.`
        );
      }
    }

    const previousStatus = request.status;
    if (!canTransitionDocumentationStatus(previousStatus, DOCUMENTATION_STATUS.ACTION_REQUIRED)) {
      throw ApiError.badRequest(
        `Invalid documentation order transition from '${previousStatus}' to '${DOCUMENTATION_STATUS.ACTION_REQUIRED}'.`
      );
    }

    const correctionId = `cor_${crypto.randomBytes(4).toString('hex')}`;
    const correctionEntry = {
      correctionId,
      title: title || documentType || 'Additional / Replacement Document',
      documentType: documentType || title || 'Supporting Document',
      requirementKey: cleanReqKey,
      targetDocumentId: cleanTargetDocId,
      reason,
      status: 'OPEN',
      requestedAt: new Date(),
      requestedBy: adminUser?.email || 'Admin'
    };

    const timelineEntry = {
      status: DOCUMENTATION_STATUS.ACTION_REQUIRED,
      note: `Correction requested: ${reason}`,
      source: 'CUSTOMER_VISIBLE',
      updatedAt: new Date(),
      updatedBy: adminUser?.email || 'Admin'
    };

    const updated = await DocumentationRequest.findOneAndUpdate(
      { _id: request._id, status: previousStatus, isDeleted: false },
      {
        $set: {
          requiredAction: 'UPLOAD_DOCUMENTS',
          status: DOCUMENTATION_STATUS.ACTION_REQUIRED,
          adminMessage: adminMessage || reason
        },
        $push: {
          correctionRequests: correctionEntry,
          timeline: timelineEntry
        }
      },
      { new: true }
    );
    if (!updated) {
      throw ApiError.conflict('Order status was modified concurrently. Please refresh and try again.');
    }

    await auditService.log({
      action: AUDIT_ACTIONS.ACTION_REQUESTED,
      entity: AUDIT_ENTITIES.DOCUMENTATION_REQUEST,
      entityId: updated._id,
      newValues: { correctionId, reason, requirementKey: correctionEntry.requirementKey },
      req
    });

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
      serviceType: 'DOCUMENTATION',
      resourceType: 'DOCUMENTATION_REQUEST',
      resourceId: String(updated._id),
      applicationRef: updated.requestId,
      recipientEmail: updated.applicant?.email || '',
      recipientPhone: updated.applicant?.phone || '',
      variables: {
        customerName: updated.applicant?.name || 'Customer',
        applicationId: updated.requestId,
        serviceName: updated.serviceTitle || 'Documentation Service',
        destination: updated.serviceTitle || 'Documentation Service',
        applicationStatus: updated.status
      },
      contextKey: `corr:${correctionId}`
    });

    return this._getAdminRequestPayload(updated._id);
  }

  async submitCustomerCorrection(id, payload, customerUser, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);
    this._assertCustomerOwnership(request, customerUser);

    if ([DOCUMENTATION_STATUS.COMPLETED, DOCUMENTATION_STATUS.CANCELLED, DOCUMENTATION_STATUS.REJECTED].includes(request.status)) {
      throw ApiError.badRequest(`Cannot submit corrections when order is '${request.status}'.`);
    }

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Payment must be satisfied before submitting documentation corrections.'
    });

    const previousStatus = request.status;
    const previousUpdatedAt = request.updatedAt || null;
    const allCorrections = Array.isArray(request.correctionRequests)
      ? request.correctionRequests.map((c) => (typeof c?.toObject === 'function' ? c.toObject() : { ...c }))
      : [];
    const openCorrections = allCorrections.filter((c) => c && c.status === 'OPEN');

    const requestedCorrectionId = String(payload.correctionId || '').trim();
    const requestedReqKey = String(payload.requirementKey || '').trim();
    const requestedDocType = String(payload.documentType || '').trim();

    let matchedCorrection = null;
    if (requestedCorrectionId) {
      matchedCorrection = openCorrections.find((c) => c.correctionId === requestedCorrectionId) || null;
      if (!matchedCorrection) {
        throw ApiError.badRequest('Requested correction is not open or does not belong to this order.');
      }
    } else if (openCorrections.length === 1) {
      matchedCorrection = openCorrections[0];
    } else if (openCorrections.length > 1) {
      const keyMatches = requestedReqKey
        ? openCorrections.filter((c) => c.requirementKey && c.requirementKey.toLowerCase() === requestedReqKey.toLowerCase())
        : [];
      const typeMatches = requestedDocType
        ? openCorrections.filter((c) => c.documentType && c.documentType.toLowerCase() === requestedDocType.toLowerCase())
        : [];
      if (keyMatches.length === 1) {
        matchedCorrection = keyMatches[0];
      } else if (typeMatches.length === 1) {
        matchedCorrection = typeMatches[0];
      } else {
        throw ApiError.badRequest('Multiple correction requests are open. Please specify which correctionId you are fulfilling.');
      }
    }

    const effectiveRequirementKey = requestedReqKey || matchedCorrection?.requirementKey || '';

    const claimed = await documentService.claimStagedDocumentsForResource({
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      customerUser,
      uploadSessionToken: resolveUploadSessionToken(req),
      checkoutSessionId: payload.checkoutSessionId || '',
      items: [
        {
          documentId: payload.documentId,
          storageKey: payload.storageKey,
          requirementKey: effectiveRequirementKey,
          documentType: requestedDocType || matchedCorrection?.documentType || 'Correction Upload',
          name: payload.name || payload.originalFilename || 'Corrected Document'
        }
      ]
    });

    const newDoc = claimed[0];
    const newDocIdStr = String(newDoc._id || '');
    const targetDocIdStr = matchedCorrection?.targetDocumentId ? String(matchedCorrection.targetDocumentId) : '';
    const wasAlreadyEmbedded = (Array.isArray(request.documents) ? request.documents : []).some(
      (d) => (d?.documentId && String(d.documentId) === newDocIdStr) || (d?.storageKey && d.storageKey === newDoc.storageKey)
    );

    const updatedDocs = (Array.isArray(request.documents) ? request.documents : []).map((entry) => {
      const plain = typeof entry?.toObject === 'function' ? entry.toObject() : { ...entry };
      if (plain.isSuperseded) return plain;
      const entryDocIdStr = plain.documentId ? String(plain.documentId) : '';
      const entryKeyLower = String(plain.requirementKey || '').trim().toLowerCase();
      const isSameDoc = entryDocIdStr && entryDocIdStr === newDocIdStr;
      if (isSameDoc) return plain;

      const replacesTarget = targetDocIdStr && entryDocIdStr && entryDocIdStr === targetDocIdStr;
      const replacesSameRequirement =
        Boolean(effectiveRequirementKey) &&
        entryKeyLower === effectiveRequirementKey.toLowerCase() &&
        Boolean(matchedCorrection);

      if (replacesTarget || replacesSameRequirement) {
        return {
          ...plain,
          isSuperseded: true,
          supersededBy: newDoc._id
        };
      }
      return plain;
    });

    const alreadyRecorded = updatedDocs.some(
      (d) => (d.documentId && String(d.documentId) === newDocIdStr) || (d.storageKey && d.storageKey === newDoc.storageKey)
    );
    if (!alreadyRecorded) {
      updatedDocs.push(
        this._buildEmbeddedDocumentRecord(newDoc, {
          correctionRequestId: matchedCorrection?.correctionId || '',
          requirementKey: effectiveRequirementKey
        })
      );
    }

    let resolved = false;
    if (matchedCorrection) {
      matchedCorrection.status = 'SUBMITTED';
      matchedCorrection.resolvedAt = new Date();
      matchedCorrection.customerNote = payload.customerNote || '';
      matchedCorrection.replacementDocumentId = newDoc._id;
      resolved = true;
    }

    const stillOpen = allCorrections.some((c) => c && c.status === 'OPEN');
    let nextStatus = previousStatus;
    let nextRequiredAction = request.requiredAction;
    if (!stillOpen && resolved) {
      nextRequiredAction = 'NONE';
      if (
        previousStatus === DOCUMENTATION_STATUS.ACTION_REQUIRED ||
        previousStatus === DOCUMENTATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED
      ) {
        if (canTransitionDocumentationStatus(previousStatus, DOCUMENTATION_STATUS.IN_REVIEW)) {
          nextStatus = DOCUMENTATION_STATUS.IN_REVIEW;
        }
      }
    }

    const timelineEntry = {
      status: nextStatus,
      note: resolved ? 'Customer submitted requested correction document' : 'Customer uploaded supporting document',
      source: 'CUSTOMER_VISIBLE',
      updatedAt: new Date(),
      updatedBy: customerUser.name || customerUser.phone || 'Customer'
    };

    const updateFilter = {
      _id: request._id,
      status: previousStatus,
      isDeleted: false,
      ...(previousUpdatedAt ? { updatedAt: previousUpdatedAt } : {})
    };

    const compensateClaim = async () => {
      if (wasAlreadyEmbedded || !newDoc?._id) return;
      try {
        await Document.findOneAndUpdate(
          { _id: newDoc._id, documentationRequest: request._id, isDeleted: false },
          {
            $set: {
              documentationRequest: null,
              correctionRequestId: '',
              stagingExpiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000)
            }
          }
        );
      } catch {
        // Best-effort compensation; customer still owns the document record for safe retry.
      }
    };

    let updated = null;
    try {
      updated = await DocumentationRequest.findOneAndUpdate(
        updateFilter,
        {
          $set: {
            documents: updatedDocs,
            correctionRequests: allCorrections,
            requiredAction: nextRequiredAction,
            status: nextStatus
          },
          $push: {
            timeline: timelineEntry
          }
        },
        { new: true }
      );
    } catch (err) {
      await compensateClaim();
      throw err;
    }

    if (!updated) {
      await compensateClaim();
      throw ApiError.conflict('Order was updated concurrently. Your file is safe; please refresh and retry submitting this correction.');
    }

    return updated;
  }

  async uploadDeliverablePdf(id, file, { documentName = '', markCompleted = true }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);

    const previousStatus = request.status;
    if ([DOCUMENTATION_STATUS.CANCELLED, DOCUMENTATION_STATUS.REJECTED].includes(previousStatus)) {
      throw ApiError.badRequest(`Cannot upload deliverable PDF when order is '${previousStatus}'.`);
    }

    // Validate payment & transition eligibility BEFORE creating any R2 object
    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Confirmed payment or valid authoritative zero-fee status is required before uploading completed service deliverables.'
    });

    const willComplete = Boolean(markCompleted && previousStatus !== DOCUMENTATION_STATUS.COMPLETED);
    if (willComplete) {
      const openCorrectionCount = (Array.isArray(request.correctionRequests) ? request.correctionRequests : [])
        .filter((c) => c && c.status === 'OPEN').length;
      if (openCorrectionCount > 0) {
        throw ApiError.badRequest(
          `Resolve or review all ${openCorrectionCount} open correction request(s) before completing the order with a deliverable.`
        );
      }
    }
    if (willComplete && !canTransitionDocumentationStatus(previousStatus, DOCUMENTATION_STATUS.COMPLETED)) {
      throw ApiError.badRequest(
        `Cannot mark order completed from current status '${previousStatus}'.`
      );
    }

    const doc = await documentService.uploadServiceDeliverable({
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      file,
      documentName: documentName || `${request.serviceTitle} - Deliverable`,
      currentUser: adminUser,
      req
    });

    const deliverableIdStr = String(doc._id || doc.documentId || '');
    const existingDeliverables = Array.isArray(request.deliverables) ? request.deliverables : [];
    const alreadyInList = deliverableIdStr && existingDeliverables.some((d) => String(d?.documentId || '') === deliverableIdStr);

    const deliverableEntry = {
      documentId: doc._id || doc.documentId,
      name: doc.name,
      originalFilename: doc.originalFilename,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      uploadedAt: new Date()
    };

    const updateOps = {};
    if (!alreadyInList) {
      updateOps.$push = { deliverables: deliverableEntry };
    }

    if (willComplete) {
      updateOps.$set = {
        status: DOCUMENTATION_STATUS.COMPLETED,
        requiredAction: 'VIEW_DELIVERABLE',
        adminMessage: 'Your completed document is ready for download.'
      };
      updateOps.$push = {
        ...(updateOps.$push || {}),
        timeline: {
          status: DOCUMENTATION_STATUS.COMPLETED,
          note: `Deliverable PDF uploaded (${doc.name})`,
          source: 'CUSTOMER_VISIBLE',
          updatedAt: new Date(),
          updatedBy: adminUser?.email || 'Admin'
        }
      };
    }

    const filter = {
      _id: request._id,
      isDeleted: false,
      status: willComplete
        ? previousStatus
        : { $nin: [DOCUMENTATION_STATUS.CANCELLED, DOCUMENTATION_STATUS.REJECTED] }
    };

    const updated = Object.keys(updateOps).length > 0
      ? await DocumentationRequest.findOneAndUpdate(filter, updateOps, { new: true })
      : request;

    if (!updated) {
      // Best-effort compensation when order transitioned to terminal CANCELLED/REJECTED concurrently.
      // MongoDB and R2 are separate systems; if R2 cleanup fails, log for operational reconciliation.
      const latest = await this.getRequestById(request._id);
      const latestStatus = String(latest?.status || '').toUpperCase();
      if (['CANCELLED', 'REJECTED'].includes(latestStatus) && doc?._id) {
        await Document.findByIdAndUpdate(doc._id, {
          $set: {
            isDeleted: true,
            note: `Compensated after concurrent order transition to ${latestStatus}`
          }
        }).catch(() => {});
        if (doc.storageKey) {
          try {
            const { storageService } = await import('./storage.service.js');
            await storageService.deleteFile(doc.storageKey);
          } catch {
            // Leave audit trail warning; do not mask the 409 conflict.
          }
        }
        throw ApiError.conflict(
          `Order transitioned to '${latestStatus}' concurrently while uploading deliverable. Upload was rolled back where possible; please verify storage reconciliation.`
        );
      }
      throw ApiError.conflict('Order status changed concurrently while uploading deliverable. Deliverable was saved; please review order status.');
    }

    const adminRequest = await this._getAdminRequestPayload(updated._id);
    if (willComplete || updated.status === DOCUMENTATION_STATUS.COMPLETED) {
      notificationService.dispatchEventSafely({
        event: NOTIFICATION_EVENTS.SERVICE_DELIVERABLE_AVAILABLE,
        serviceType: 'DOCUMENTATION',
        resourceType: 'DOCUMENTATION_REQUEST',
        resourceId: String(updated._id),
        applicationRef: updated.requestId,
        recipientEmail: updated.applicant?.email || '',
        recipientPhone: updated.applicant?.phone || '',
        variables: {
          customerName: updated.applicant?.name || 'Customer',
          applicationId: updated.requestId,
          serviceName: updated.serviceTitle || 'Documentation Service',
          destination: updated.serviceTitle || 'Documentation Service',
          applicationStatus: updated.status
        },
        contextKey: `deliv:${String(doc?._id || doc?.documentId || 'ready')}`
      });
    }
    return { request: adminRequest, deliverable: doc };
  }
}

export const documentationRequestService = new DocumentationRequestService();
export default documentationRequestService;
