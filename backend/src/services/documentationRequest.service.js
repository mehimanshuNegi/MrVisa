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
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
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

    // Legal publication readiness gate: blocks unrestricted commercial production when mandatory policies are drafts,
    // while keeping restricted owner testing (HOSTED_TEST_MODE=true) and development functional.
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

    // 5. Verify & lock CHECKOUT_OTP bound to DOCUMENTATION service & checkoutSessionId
    let verificationToken = String(data.verificationToken || '').trim();
    const otpCode = String(data.otpCode || '').trim();

    if (otpCode) {
      const verifyRes = await verificationService.verifyOtp({
        target: canonicalPhone,
        type: 'PHONE',
        code: otpCode,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        serviceType: 'DOCUMENTATION',
        applicantName: nameCheck.normalized,
        contactName: nameCheck.normalized,
        applicantEmail: normalizedEmail,
        currentUser: user,
        req
      });
      if (!verifyRes?.isVerified || !verifyRes?.verificationToken) {
        throw ApiError.badRequest('Invalid or expired mobile verification code.');
      }
      verificationToken = verifyRes.verificationToken;
    }

    const otpLockRecord = await verificationService.acquireVerificationTokenLock({
      target: canonicalPhone,
      type: 'PHONE',
      verificationToken,
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId,
      serviceType: 'DOCUMENTATION'
    });
    if (!otpLockRecord) {
      throw ApiError.badRequest('Mobile verification is invalid, expired, or bound to a different service/checkout session.');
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

        createdRequest.documents = claimedDocs.map((doc) => ({
          documentId: doc._id,
          documentType: doc.documentType,
          name: doc.name,
          originalFilename: doc.originalFilename,
          storageKey: doc.storageKey,
          mimeType: doc.mimeType,
          fileSize: doc.fileSize,
          status: doc.status
        }));
        await createdRequest.save();
      }

      await verificationService.assertLockOwnership(otpLockRecord);
      const committed = await verificationService.commitVerificationTokenLock({ lockRecord: otpLockRecord });
      if (!committed) {
        throw ApiError.conflict('Verification lock could not be finalized; please retry cleanly.');
      }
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
   * Update request status & admin notes (Admin only with transition & completion gates)
   */
  async updateRequestStatus(id, { status, adminNotes, adminMessage }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);

    const previousStatus = request.status;
    if (status && status !== previousStatus) {
      if (!canTransitionDocumentationStatus(previousStatus, status)) {
        throw ApiError.badRequest(`Invalid documentation order transition from '${previousStatus}' to '${status}'.`);
      }

      if (status === DOCUMENTATION_STATUS.COMPLETED || status === 'Ready') {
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

      request.status = status;
      request.timeline = request.timeline || [];
      request.timeline.push({
        status,
        note: adminMessage || adminNotes || `Status updated to ${status}`,
        updatedAt: new Date(),
        updatedBy: adminUser?.email || 'Admin'
      });
    }

    if (adminNotes !== undefined) request.adminNotes = adminNotes;
    if (adminMessage !== undefined) request.adminMessage = adminMessage;
    await request.save();

    await auditService.log({
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.DOCUMENTATION_REQUEST,
      entityId: request._id,
      previousValues: { status: previousStatus },
      newValues: { status: request.status, adminMessage: request.adminMessage },
      req
    });

    return request;
  }

  async requestCorrections(id, { title, documentType, reason, adminMessage }, adminUser = null, req = null) {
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

    const correctionId = `cor_${crypto.randomBytes(4).toString('hex')}`;
    request.correctionRequests = request.correctionRequests || [];
    request.correctionRequests.push({
      correctionId,
      title: title || documentType || 'Additional / Replacement Document',
      documentType: documentType || title || 'Supporting Document',
      reason,
      status: 'OPEN',
      requestedAt: new Date(),
      requestedBy: adminUser?.email || 'Admin'
    });
    request.requiredAction = 'UPLOAD_DOCUMENTS';
    request.status = DOCUMENTATION_STATUS.ACTION_REQUIRED;
    request.adminMessage = adminMessage || reason;
    request.timeline = request.timeline || [];
    request.timeline.push({
      status: DOCUMENTATION_STATUS.ACTION_REQUIRED,
      note: `Correction requested: ${reason}`,
      updatedAt: new Date(),
      updatedBy: adminUser?.email || 'Admin'
    });
    await request.save();

    await auditService.log({
      action: AUDIT_ACTIONS.ACTION_REQUESTED,
      entity: AUDIT_ENTITIES.DOCUMENTATION_REQUEST,
      entityId: request._id,
      newValues: { correctionId, reason },
      req
    });

    return request;
  }

  async submitCustomerCorrection(id, payload, customerUser, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);
    this._assertCustomerOwnership(request, customerUser);

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Payment must be satisfied before submitting documentation corrections.'
    });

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
          documentType: payload.documentType || 'Correction Upload',
          name: payload.name || payload.originalFilename || 'Corrected Document'
        }
      ]
    });

    const newDoc = claimed[0];
    request.documents = request.documents || [];
    request.documents.push({
      documentId: newDoc._id,
      documentType: newDoc.documentType,
      name: newDoc.name,
      originalFilename: newDoc.originalFilename,
      storageKey: newDoc.storageKey,
      mimeType: newDoc.mimeType,
      fileSize: newDoc.fileSize,
      status: 'PENDING'
    });

    let resolved = false;
    for (const corr of request.correctionRequests || []) {
      if (corr.status === 'OPEN' && (!payload.correctionId || corr.correctionId === payload.correctionId)) {
        corr.status = 'SUBMITTED';
        corr.resolvedAt = new Date();
        corr.customerNote = payload.customerNote || '';
        corr.replacementDocumentId = newDoc._id;
        resolved = true;
      }
    }

    const stillOpen = (request.correctionRequests || []).some((c) => c.status === 'OPEN');
    if (!stillOpen) {
      request.requiredAction = 'NONE';
      if (request.status === DOCUMENTATION_STATUS.ACTION_REQUIRED) {
        request.status = DOCUMENTATION_STATUS.IN_REVIEW;
      }
    }

    request.timeline = request.timeline || [];
    request.timeline.push({
      status: request.status,
      note: resolved ? 'Customer submitted requested correction document' : 'Customer uploaded supporting document',
      updatedAt: new Date(),
      updatedBy: customerUser.name || customerUser.phone || 'Customer'
    });

    await request.save();
    return request;
  }

  async uploadDeliverablePdf(id, file, { documentName = '', markCompleted = true }, adminUser = null, req = null) {
    const request = await this.getRequestById(id);
    if (!request) throw ApiError.notFound(`Documentation order '${id}' not found`);

    const doc = await documentService.uploadServiceDeliverable({
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      resourceDoc: request,
      file,
      documentName: documentName || `${request.serviceTitle} - Deliverable`,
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

    if (markCompleted && request.status !== DOCUMENTATION_STATUS.COMPLETED) {
      request.status = DOCUMENTATION_STATUS.COMPLETED;
      request.requiredAction = 'VIEW_DELIVERABLE';
      request.adminMessage = 'Your completed document is ready for download.';
      request.timeline = request.timeline || [];
      request.timeline.push({
        status: DOCUMENTATION_STATUS.COMPLETED,
        note: `Deliverable PDF uploaded (${doc.name})`,
        updatedAt: new Date(),
        updatedBy: adminUser?.email || 'Admin'
      });
    }

    await request.save();
    return { request, deliverable: doc };
  }
}

export const documentationRequestService = new DocumentationRequestService();
export default documentationRequestService;
