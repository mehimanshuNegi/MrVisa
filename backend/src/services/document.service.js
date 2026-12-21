import crypto from 'crypto';
import mongoose from 'mongoose';
import { Document } from '../models/Document.js';
import { Application } from '../models/Application.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { DummyTicketRequest } from '../models/DummyTicketRequest.js';
import { HotelRequest } from '../models/HotelRequest.js';
import { Payment } from '../models/Payment.js';
import { storageService } from './storage.service.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  APPLICATION_STATUS,
  DOCUMENTATION_STATUS,
  DUMMY_TICKET_STATUS,
  HOTEL_REQUEST_STATUS,
  PAYMENT_STATUS,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE,
  DOCUMENT_STATUS,
  DOCUMENT_CATEGORY
} from '../constants/statuses.js';
import {
  evaluatePaymentSatisfaction,
  verifyPaymentSatisfactionWithRecord,
  assertPaymentSatisfiedWithRecord
} from '../constants/paymentPolicy.js';
import { ROLES } from '../constants/roles.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/environment.js';
import { validateBufferMagicBytes } from '../middleware/upload.middleware.js';
import { notificationService } from './notification.service.js';
import { NOTIFICATION_EVENTS } from '../constants/notifications.js';

export const STAGED_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function isAdminUser(user) {
  return Boolean(user && (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN));
}

export function generateUploadSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function hashUploadSessionToken(token) {
  const clean = String(token || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex');
}

export function resolveUploadSessionToken(req) {
  return String(
    req?.headers?.['x-upload-session-token'] ||
    req?.body?.uploadSessionToken ||
    ''
  ).trim();
}

export function resolveCheckoutSessionId(req) {
  return String(
    req?.headers?.['x-checkout-session-id'] ||
    req?.body?.checkoutSessionId ||
    ''
  ).trim();
}

export function isVisaDocumentType(documentType) {
  const docTypeLower = String(documentType || '').trim().toLowerCase();
  if (!docTypeLower) return false;
  return (
    ['visa', 'issued_visa', 'e_visa', 'e-visa', 'evisa', 'visa_document'].includes(docTypeLower) ||
    docTypeLower.includes('issued_visa')
  );
}

/**
 * Evaluates authoritative visa delivery eligibility without fabricating payment or issuance states.
 */
export function evaluateVisaDeliveryPolicy(application, { documentExists = true } = {}) {
  if (!application) {
    return {
      isActuallyIssued: false,
      isPaid: false,
      isZeroServiceFee: false,
      paymentEligibility: 'PAYMENT_REQUIRED',
      canDeliver: false,
      denialReason: 'Application not found.'
    };
  }

  const hasTravellerIssuance = Array.isArray(application.visaDetails?.issuances) &&
    application.visaDetails.issuances.some((i) => i && i.outcome === 'ISSUED');
  const hasIssuanceEvidence = Boolean(
    application.visaDetails?.issuedAt ||
    application.visaDetails?.docNumber ||
    application.visaDetails?.downloadUrl ||
    hasTravellerIssuance ||
    documentExists
  );
  const isActuallyIssued =
    (application.status === APPLICATION_STATUS.VISA_ISSUED ||
      application.status === APPLICATION_STATUS.COMPLETED) &&
    hasIssuanceEvidence;

  const paymentPolicy = evaluatePaymentSatisfaction({
    resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
    resourceDoc: application,
    stage: PAYMENT_STAGE.SERVICE_FEE
  });

  const isPaid = paymentPolicy.satisfied && paymentPolicy.mode === 'PAID';
  const isZeroServiceFee = paymentPolicy.satisfied && paymentPolicy.mode === 'NO_PAYMENT_REQUIRED';
  const paymentEligibility = isPaid
    ? 'PAID'
    : (isZeroServiceFee ? 'NO_PAYMENT_REQUIRED' : 'PAYMENT_REQUIRED');

  if (!isActuallyIssued) {
    return {
      isActuallyIssued: false,
      isPaid,
      isZeroServiceFee,
      paymentEligibility,
      canDeliver: false,
      denialReason: 'Your visa has not been officially issued yet.'
    };
  }

  if (!documentExists) {
    return {
      isActuallyIssued: true,
      isPaid,
      isZeroServiceFee,
      paymentEligibility,
      canDeliver: false,
      denialReason: 'Issued visa document record is unavailable.'
    };
  }

  if (!paymentPolicy.satisfied) {
    return {
      isActuallyIssued: true,
      isPaid: false,
      isZeroServiceFee: false,
      paymentEligibility: 'PAYMENT_REQUIRED',
      canDeliver: false,
      denialReason:
        paymentPolicy.mode === 'INVALID_SNAPSHOT' || paymentPolicy.mode === 'ZERO_FEE_MISMATCH'
          ? paymentPolicy.reason
          : 'Payment of the NimuFly service fee is required before downloading the issued visa.'
    };
  }

  return {
    isActuallyIssued: true,
    isPaid,
    isZeroServiceFee,
    paymentEligibility,
    canDeliver: true,
    denialReason: ''
  };
}

/**
 * Authoritative service deliverable delivery eligibility check
 */
export function evaluateServiceDeliverableAccess(resourceType, resourceDoc) {
  if (!resourceDoc) {
    return {
      isPaid: false,
      isCompleted: false,
      canDeliver: false,
      denialReason: 'Order record not found.'
    };
  }

  const paymentPolicy = evaluatePaymentSatisfaction({
    resourceType,
    resourceDoc,
    stage: PAYMENT_STAGE.FULL_ORDER
  });
  const isPaid = paymentPolicy.satisfied;

  let isCompleted = false;
  if (resourceType === PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST) {
    isCompleted = [DOCUMENTATION_STATUS.COMPLETED, 'Ready', 'COMPLETED'].includes(resourceDoc.status);
  } else if (resourceType === PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST) {
    isCompleted = [DUMMY_TICKET_STATUS.COMPLETED, 'Ready', 'COMPLETED'].includes(resourceDoc.status);
  } else if (resourceType === PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST) {
    isCompleted = [HOTEL_REQUEST_STATUS.COMPLETED, 'Ready', 'COMPLETED'].includes(resourceDoc.status);
  }

  if (!isPaid) {
    return {
      isPaid: false,
      isCompleted,
      canDeliver: false,
      denialReason:
        paymentPolicy.mode === 'INVALID_SNAPSHOT' || paymentPolicy.mode === 'ZERO_FEE_MISMATCH'
          ? paymentPolicy.reason
          : 'Payment must be confirmed before downloading this service deliverable.'
    };
  }

  if (!isCompleted) {
    return {
      isPaid: true,
      isCompleted: false,
      canDeliver: false,
      denialReason: 'This service deliverable is not ready for customer download yet.'
    };
  }

  return {
    isPaid: true,
    isCompleted: true,
    canDeliver: true,
    denialReason: ''
  };
}

/**
 * Centralized document, issued-visa, and service-deliverable authorization check
 */
export function assertDocumentAccessAllowed(document, resourceOrApp, currentUser, resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION) {
  if (!currentUser) {
    throw ApiError.unauthorized('Authentication required to access this document');
  }
  if (!resourceOrApp) {
    throw ApiError.notFound('Order associated with document not found');
  }

  if (isAdminUser(currentUser)) {
    return { authorized: true, isAdmin: true };
  }

  const ownerRef = resourceOrApp.customer || resourceOrApp.user;
  const ownerId = ownerRef?._id
    ? ownerRef._id.toString()
    : ownerRef?.toString();

  if (!ownerId || ownerId !== currentUser._id.toString()) {
    throw ApiError.forbidden('You do not have permission to view documents for this order');
  }

  if (!resourceType || resourceType === PAYMENT_RESOURCE_TYPE.APPLICATION) {
    if (document?.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(document?.documentType)) {
      const policy = evaluateVisaDeliveryPolicy(resourceOrApp, { documentExists: Boolean(document) });
      if (!policy.canDeliver) {
        throw ApiError.forbidden(policy.denialReason);
      }
    }
  } else if (document?.documentCategory === DOCUMENT_CATEGORY.DELIVERABLE) {
    const policy = evaluateServiceDeliverableAccess(resourceType, resourceOrApp);
    if (!policy.canDeliver) {
      throw ApiError.forbidden(policy.denialReason);
    }
  }

  return { authorized: true, isAdmin: false };
}

export function inferDocumentMetadataFromKey(storageKey, defaultBase = 'document') {
  const match = String(storageKey || '').match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
  const rawExt = match ? match[1].toLowerCase() : '';
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;

  let mimeType = 'image/jpeg';
  if (ext === 'pdf') mimeType = 'application/pdf';
  else if (ext === 'png') mimeType = 'image/png';
  else if (ext === 'webp') mimeType = 'image/webp';
  else if (ext === 'jpg') mimeType = 'image/jpeg';
  else if (ext === 'docx') mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  else if (ext === 'doc') mimeType = 'application/msword';
  else mimeType = 'image/jpeg';

  const cleanExt = ext || 'jpg';
  return {
    format: cleanExt.toUpperCase(),
    mimeType,
    originalFilename: `${defaultBase}.${cleanExt}`
  };
}

export function getSensibleFilename(document, _application = null) {
  if (!document) return 'document';
  const name = String(document.name || document.originalFilename || document.documentType || 'document').toLowerCase();
  const docType = String(document.documentType || '').toLowerCase();
  const orig = document.originalFilename || document.name || '';
  const storageKey = document.storageKey || '';

  // Detect extension dynamically from storageKey, originalFilename, or mimeType
  let ext = '';
  const keyMatch = storageKey.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
  const nameMatch = orig.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);

  if (keyMatch) {
    const raw = keyMatch[1].toLowerCase();
    ext = raw === 'jpeg' ? '.jpg' : `.${raw}`;
  } else if (nameMatch) {
    const raw = nameMatch[1].toLowerCase();
    ext = raw === 'jpeg' ? '.jpg' : `.${raw}`;
  } else if (document.mimeType) {
    const m = String(document.mimeType).toLowerCase();
    if (m.includes('pdf')) ext = '.pdf';
    else if (m.includes('png')) ext = '.png';
    else if (m.includes('webp')) ext = '.webp';
    else if (m.includes('jpeg') || m.includes('jpg')) ext = '.jpg';
    else if (m.includes('docx')) ext = '.docx';
    else if (m.includes('doc')) ext = '.doc';
  } else if (document.fileFormat || document.format) {
    const f = String(document.fileFormat || document.format).toLowerCase();
    ext = f === 'jpeg' ? '.jpg' : `.${f}`;
  }

  // Sensible fallback if unknown
  if (!ext) {
    ext = (name.includes('photo') || docType.includes('photo')) ? '.jpg' : '.jpg';
  }

  let base = 'document';
  if (name.includes('photo') || docType.includes('photo') || name.includes('portrait')) {
    base = 'passport-photo';
  } else if ((name.includes('front') && name.includes('back')) || (docType.includes('front') && docType.includes('back'))) {
    base = 'passport-front-back';
  } else if (name.includes('back') || docType.includes('back')) {
    base = 'passport-back-page';
  } else if (name.includes('front') || docType.includes('front') || name.includes('passport')) {
    base = 'passport-front-back';
  } else {
    base = name.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'document';
  }

  return `${base}${ext}`;
}

class DocumentService {
  /**
   * Generates an isolated temporary upload session token for pre-OTP application preparation
   */
  createUploadSession() {
    const uploadSessionToken = generateUploadSessionToken();
    const expiresAt = new Date(Date.now() + STAGED_SESSION_TTL_MS);
    return { uploadSessionToken, expiresAt };
  }

  /**
   * Authorizes a previous document replacement/deletion target exclusively via server-side records
   */
  async authorizeReplacementTarget({
    previousStorageKey = '',
    previousDocumentId = '',
    application = null,
    travellerId = '',
    currentUser = null,
    uploadSessionToken = '',
    checkoutSessionId = ''
  }) {
    const cleanKey = String(previousStorageKey || '').trim();
    const cleanDocId = String(previousDocumentId || '').trim();
    if (!cleanKey && !cleanDocId) return null;

    let oldDoc = null;
    if (cleanDocId && mongoose.Types.ObjectId.isValid(cleanDocId)) {
      oldDoc = await Document.findOne({ _id: cleanDocId, isDeleted: false });
    }
    if (!oldDoc && cleanKey) {
      oldDoc = await Document.findOne({ storageKey: cleanKey, isDeleted: false });
    }

    // Never fall back to trusting raw client storage keys
    if (!oldDoc) {
      throw ApiError.forbidden('You are not authorized to replace or delete this document.');
    }

    if (isAdminUser(currentUser)) {
      return oldDoc;
    }

    if (oldDoc.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(oldDoc.documentType)) {
      throw ApiError.forbidden('Issued visa documents cannot be replaced or modified by customers.');
    }

    if (oldDoc.application) {
      if (!currentUser) {
        throw ApiError.unauthorized('Authentication required to replace application documents.');
      }
      const docApp = application && application._id.toString() === oldDoc.application.toString()
        ? application
        : await Application.findById(oldDoc.application);

      if (!docApp || docApp.isDeleted) {
        throw ApiError.forbidden('Cannot replace document on this application.');
      }
      if (application && docApp._id.toString() !== application._id.toString()) {
        throw ApiError.forbidden('Cross-application document replacement is not allowed.');
      }

      const ownerId = docApp.customer?._id ? docApp.customer._id.toString() : docApp.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You are not authorized to replace another customer\'s document.');
      }

      if (travellerId && oldDoc.travellerId && oldDoc.travellerId !== travellerId && oldDoc.documentCategory !== DOCUMENT_CATEGORY.SHARED_APPLICATION) {
        throw ApiError.forbidden('Cross-traveller document replacement is not allowed.');
      }

      if (oldDoc.status === DOCUMENT_STATUS.VERIFIED) {
        throw ApiError.forbidden('Accepted documents cannot be replaced unless an administrator requests a re-upload.');
      }

      const lockedStatuses = [
        APPLICATION_STATUS.PROCESSING,
        APPLICATION_STATUS.APPROVED,
        APPLICATION_STATUS.VISA_ISSUED,
        APPLICATION_STATUS.COMPLETED
      ];
      if (lockedStatuses.includes(docApp.status)) {
        throw ApiError.badRequest('Cannot replace documents while application is undergoing consulate processing.');
      }
      return oldDoc;
    }

    // Staged document (application === null)
    const sessionHash = hashUploadSessionToken(uploadSessionToken);
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    if (oldDoc.checkoutSessionId && oldDoc.checkoutSessionId !== cleanCheckoutSessionId) {
      throw ApiError.forbidden('Temporary upload session is scoped to a different checkout context for replacement.');
    }

    if (oldDoc.customer) {
      if (!currentUser || oldDoc.customer.toString() !== currentUser._id.toString()) {
        throw ApiError.forbidden('You are not authorized to replace another session\'s staged document.');
      }
      return oldDoc;
    }

    if (
      !sessionHash ||
      !oldDoc.stagingSessionHash ||
      oldDoc.stagingSessionHash !== sessionHash ||
      !oldDoc.stagingExpiresAt ||
      new Date() > new Date(oldDoc.stagingExpiresAt)
    ) {
      throw ApiError.forbidden('Temporary upload session is invalid or expired for document replacement.');
    }

    return oldDoc;
  }

  /**
   * Authorizes read access to a staged/owned front passport storageKey (e.g. face consistency check)
   */
  async assertCanAccessStorageKey(storageKey, { currentUser = null, uploadSessionToken = '', checkoutSessionId = '' } = {}) {
    const cleanKey = String(storageKey || '').trim();
    if (!cleanKey) throw ApiError.badRequest('Storage key is required.');

    const doc = await Document.findOne({ storageKey: cleanKey, isDeleted: false });
    if (!doc) {
      throw ApiError.forbidden('Unauthorized or unknown document storage reference.');
    }

    if (isAdminUser(currentUser)) {
      return doc;
    }

    if (doc.application) {
      if (!currentUser) {
        throw ApiError.unauthorized('Authentication required to access submitted application documents.');
      }
      const app = await Application.findById(doc.application);
      const ownerId = app?.customer?._id ? app.customer._id.toString() : app?.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have access to this document.');
      }
      return doc;
    }

    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    if (doc.checkoutSessionId && doc.checkoutSessionId !== cleanCheckoutSessionId) {
      throw ApiError.forbidden('This temporary document belongs to a different checkout context.');
    }

    if (doc.customer) {
      if (!currentUser || doc.customer.toString() !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have access to this staged document.');
      }
      return doc;
    }

    const sessionHash = hashUploadSessionToken(uploadSessionToken);
    if (
      !sessionHash ||
      !doc.stagingSessionHash ||
      doc.stagingSessionHash !== sessionHash ||
      !doc.stagingExpiresAt ||
      new Date() > new Date(doc.stagingExpiresAt)
    ) {
      throw ApiError.forbidden('Temporary upload session is invalid or expired for this document.');
    }

    return doc;
  }

  /**
   * Records a staged upload (passport OCR / photo / supporting doc) safely in MongoDB before submission
   */
  async createStagedDocumentRecord({
    storageKey,
    originalFilename,
    mimeType,
    fileSize = 0,
    documentType = 'Supporting Document',
    documentCategory = DOCUMENT_CATEGORY.TRAVELLER,
    serviceType = 'VISA',
    requirementKey = '',
    name = '',
    travellerId = 'trav_1',
    uploadSessionToken = '',
    checkoutSessionId = '',
    currentUser = null
  }) {
    const cleanCategory = String(documentCategory || DOCUMENT_CATEGORY.TRAVELLER).toUpperCase();
    const cleanServiceType = ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'].includes(String(serviceType || '').toUpperCase())
      ? String(serviceType).toUpperCase()
      : 'VISA';
    if (!isAdminUser(currentUser) && (cleanCategory === DOCUMENT_CATEGORY.ISSUED_VISA || cleanCategory === DOCUMENT_CATEGORY.DELIVERABLE || isVisaDocumentType(documentType))) {
      throw ApiError.forbidden('Customers cannot stage deliverable or issued visa documents.');
    }

    const effectiveToken = String(uploadSessionToken || '').trim() || generateUploadSessionToken();
    const sessionHash = hashUploadSessionToken(effectiveToken);
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const expiresAt = new Date(Date.now() + STAGED_SESSION_TTL_MS);

    const doc = await Document.create({
      application: null,
      serviceType: cleanServiceType,
      customer: currentUser ? currentUser._id : null,
      travellerId: cleanCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION ? 'SHARED' : (travellerId || 'trav_1'),
      documentCategory: Object.values(DOCUMENT_CATEGORY).includes(cleanCategory) ? cleanCategory : DOCUMENT_CATEGORY.TRAVELLER,
      requirementKey: requirementKey || '',
      documentType: documentType || 'Supporting Document',
      name: name || originalFilename || documentType || 'Supporting Document',
      originalFilename,
      storageKey,
      mimeType,
      fileSize,
      status: 'PENDING',
      stagingSessionHash: sessionHash,
      checkoutSessionId: cleanCheckoutSessionId,
      stagingExpiresAt: expiresAt
    });

    return { document: doc, uploadSessionToken: effectiveToken };
  }

  /**
   * Safely soft-deletes and removes an already-authorized replaced Document ONLY after replacement commits
   */
  async finalizeAuthorizedReplacement(oldDoc, { supersededById = null } = {}) {
    if (!oldDoc) return;
    try {
      oldDoc.isDeleted = true;
      if (supersededById) {
        oldDoc.supersededBy = supersededById;
      }
      await oldDoc.save();
      await storageService.deleteFile(oldDoc.storageKey);
    } catch (cleanupErr) {
      logger.warn('Authorized document cleanup notice:', cleanupErr?.message);
    }
  }

  /**
   * Atomically claims and binds staged documents to a newly finalized Application for its authenticated owner
   */
  async claimAndLinkStagedDocuments({
    application,
    customerUser,
    uploadSessionToken = '',
    checkoutSessionId = '',
    items = []
  }) {
    if (!application || !customerUser) {
      throw ApiError.unauthorized('Authenticated application ownership is required to attach documents.');
    }

    const cleanItems = items.filter((item) => item && item.storageKey);
    if (cleanItems.length === 0) return [];

    const sessionHash = hashUploadSessionToken(uploadSessionToken);
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const now = new Date();
    const linkedDocs = [];
    const seenKeys = new Set();

    for (const item of cleanItems) {
      const key = String(item.storageKey).trim();
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);

      // Enforce checkoutSessionId and serviceType isolation on staged uploads
      const existingStaged = await Document.findOne({ storageKey: key, isDeleted: false });
      if (existingStaged) {
        if (existingStaged.documentationRequest || existingStaged.dummyTicketRequest || existingStaged.hotelRequest || (existingStaged.serviceType && existingStaged.serviceType !== 'VISA')) {
          throw ApiError.forbidden(`Document '${item.documentType || key}' belongs to a non-visa service session.`);
        }
        if (
          !existingStaged.application &&
          existingStaged.checkoutSessionId &&
          existingStaged.checkoutSessionId !== cleanCheckoutSessionId
        ) {
          throw ApiError.forbidden(`Document '${item.documentType || key}' is scoped to a different checkout session.`);
        }
      }

      // First try atomic claim of an unclaimed staged document owned by this session or customer
      const sessionConditions = [];
      if (sessionHash) {
        sessionConditions.push({
          customer: null,
          stagingSessionHash: sessionHash,
          stagingExpiresAt: { $gt: now }
        });
      }
      sessionConditions.push({
        customer: customerUser._id
      });

      if (
        !isAdminUser(customerUser) &&
        (item.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(item.documentType))
      ) {
        throw ApiError.forbidden('Customers cannot attach issued visa document classifications.');
      }

      const category = item.documentCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION
        ? DOCUMENT_CATEGORY.SHARED_APPLICATION
        : DOCUMENT_CATEGORY.TRAVELLER;
      const resolvedTravellerId = category === DOCUMENT_CATEGORY.SHARED_APPLICATION
        ? 'SHARED'
        : (item.travellerId || existingStaged?.travellerId || 'trav_1');

      const claimed = await Document.findOneAndUpdate(
        {
          storageKey: key,
          application: null,
          isDeleted: false,
          $and: [
            { $or: sessionConditions },
            { $or: [{ cleanupReservedAt: null }, { cleanupReservedAt: { $exists: false } }] }
          ]
        },
        {
          $set: {
            application: application._id,
            customer: customerUser._id,
            travellerId: resolvedTravellerId,
            documentCategory: category,
            ...(item.requirementKey ? { requirementKey: item.requirementKey } : {}),
            documentType: item.documentType || 'Supporting Document',
            name: item.name || item.originalFilename || 'Supporting Document',
            ...(item.originalFilename ? { originalFilename: item.originalFilename } : {}),
            ...(item.mimeType ? { mimeType: item.mimeType } : {}),
            status: 'PENDING',
            stagingSessionHash: '',
            checkoutSessionId: '',
            stagingExpiresAt: null
          }
        },
        { new: true }
      );

      if (claimed) {
        linkedDocs.push(claimed);
        continue;
      }

      // Check if this storageKey is ALREADY validly linked to THIS application & THIS customer (idempotent retry)
      const existingOwned = await Document.findOne({
        storageKey: key,
        application: application._id,
        isDeleted: false
      });

      const appOwnerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();

      if (existingOwned && appOwnerId === customerUser._id.toString()) {
        linkedDocs.push(existingOwned);
        continue;
      }

      throw ApiError.forbidden(`Document reference '${item.documentType || key}' is unauthorized, expired, or already claimed.`);
    }

    return linkedDocs;
  }

  /**
   * Atomically claims staged documents for a non-visa service request (DOCUMENTATION_REQUEST, DUMMY_TICKET_REQUEST, HOTEL_REQUEST)
   * with strict checkoutSessionId, serviceType, and stagingSessionHash isolation.
   */
  async claimStagedDocumentsForResource({
    resourceType,
    resourceDoc,
    customerUser,
    uploadSessionToken = '',
    checkoutSessionId = '',
    items = []
  }) {
    if (!resourceDoc || !customerUser) {
      throw ApiError.unauthorized('Authenticated order ownership is required to attach documents.');
    }

    const linkFieldMap = {
      [PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST]: { field: 'documentationRequest', serviceType: 'DOCUMENTATION' },
      [PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST]: { field: 'dummyTicketRequest', serviceType: 'DUMMY_TICKET' },
      [PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST]: { field: 'hotelRequest', serviceType: 'HOTEL' }
    };
    const cfg = linkFieldMap[resourceType];
    if (!cfg) {
      throw ApiError.badRequest('Unsupported resource type for staged document claim.');
    }

    const cleanItems = items.filter((item) => item && (item.storageKey || item.documentId));
    if (cleanItems.length === 0) return [];

    const sessionHash = hashUploadSessionToken(uploadSessionToken);
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const now = new Date();
    const linkedDocs = [];
    const seenKeys = new Set();

    for (const item of cleanItems) {
      let existingStaged = null;
      const rawKey = String(item.storageKey || '').trim();
      const rawDocId = String(item.documentId || '').trim();

      if (rawKey) {
        if (seenKeys.has(rawKey)) continue;
        existingStaged = await Document.findOne({ storageKey: rawKey, isDeleted: false });
      } else if (rawDocId && mongoose.Types.ObjectId.isValid(rawDocId)) {
        existingStaged = await Document.findOne({ _id: rawDocId, isDeleted: false });
      }

      if (!existingStaged) {
        throw ApiError.forbidden(`Document reference '${item.documentType || item.name || 'file'}' is missing or unauthorized.`);
      }

      const key = existingStaged.storageKey;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      if (!isAdminUser(customerUser) && (
        item.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA ||
        item.documentCategory === DOCUMENT_CATEGORY.DELIVERABLE ||
        isVisaDocumentType(item.documentType)
      )) {
        throw ApiError.forbidden('Customers cannot attach deliverable or issued visa classifications.');
      }

      const isAlreadyLinkedElsewhere = Boolean(
        existingStaged.application ||
        (existingStaged.documentationRequest && (cfg.field !== 'documentationRequest' || existingStaged.documentationRequest.toString() !== resourceDoc._id.toString())) ||
        (existingStaged.dummyTicketRequest && (cfg.field !== 'dummyTicketRequest' || existingStaged.dummyTicketRequest.toString() !== resourceDoc._id.toString())) ||
        (existingStaged.hotelRequest && (cfg.field !== 'hotelRequest' || existingStaged.hotelRequest.toString() !== resourceDoc._id.toString()))
      );
      if (isAlreadyLinkedElsewhere) {
        throw ApiError.forbidden(`Document '${item.documentType || existingStaged.name || key}' is already linked to another order.`);
      }

      if (existingStaged.serviceType && existingStaged.serviceType !== cfg.serviceType) {
        throw ApiError.forbidden(`Document '${item.documentType || existingStaged.name || key}' is scoped to a different service type.`);
      }

      const isUnclaimed = !existingStaged[cfg.field];
      if (isUnclaimed && existingStaged.checkoutSessionId && existingStaged.checkoutSessionId !== cleanCheckoutSessionId) {
        throw ApiError.forbidden(`Document '${item.documentType || existingStaged.name || key}' belongs to a different checkout context.`);
      }

      const sessionConditions = [];
      if (sessionHash) {
        sessionConditions.push({
          customer: null,
          stagingSessionHash: sessionHash,
          stagingExpiresAt: { $gt: now }
        });
      }
      sessionConditions.push({
        customer: customerUser._id
      });

      const claimed = await Document.findOneAndUpdate(
        {
          _id: existingStaged._id,
          application: null,
          documentationRequest: null,
          dummyTicketRequest: null,
          hotelRequest: null,
          isDeleted: false,
          $and: [
            { $or: sessionConditions },
            { $or: [{ cleanupReservedAt: null }, { cleanupReservedAt: { $exists: false } }] }
          ]
        },
        {
          $set: {
            [cfg.field]: resourceDoc._id,
            customer: customerUser._id,
            serviceType: cfg.serviceType,
            documentCategory: DOCUMENT_CATEGORY.SUPPORTING,
            ...(item.requirementKey ? { requirementKey: item.requirementKey } : {}),
            ...(item.documentType ? { documentType: item.documentType } : {}),
            ...(item.name ? { name: item.name } : {}),
            status: DOCUMENT_STATUS.PENDING,
            stagingSessionHash: '',
            checkoutSessionId: '',
            stagingExpiresAt: null
          }
        },
        { new: true }
      );

      if (claimed) {
        linkedDocs.push(claimed);
        continue;
      }

      const existingOwned = await Document.findOne({
        _id: existingStaged._id,
        [cfg.field]: resourceDoc._id,
        isDeleted: false
      });
      const ownerRef = resourceDoc.customer || resourceDoc.user;
      const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
      if (existingOwned && ownerId === customerUser._id.toString()) {
        linkedDocs.push(existingOwned);
        continue;
      }

      throw ApiError.forbidden(`Document reference '${item.documentType || existingStaged.name || key}' is unauthorized, expired, or already claimed.`);
    }

    return linkedDocs;
  }

  /**
   * Lists authorized documents for a Documentation, Dummy Ticket, or Hotel order
   */
  async getDocumentsForServiceResource(resourceType, resourceDoc, currentUser = null) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to view order documents');
    if (!resourceDoc) throw ApiError.notFound('Order not found');

    const adminCaller = isAdminUser(currentUser);
    if (!adminCaller) {
      const ownerRef = resourceDoc.customer || resourceDoc.user;
      const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to view documents for this order');
      }
    }

    const fieldMap = {
      [PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST]: 'documentationRequest',
      [PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST]: 'dummyTicketRequest',
      [PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST]: 'hotelRequest'
    };
    const field = fieldMap[resourceType];
    if (!field) throw ApiError.badRequest('Unsupported resource type.');

    const docs = await Document.find({ [field]: resourceDoc._id, isDeleted: false }).sort({ createdAt: 1 });
    const policy = evaluateServiceDeliverableAccess(resourceType, resourceDoc);
    const result = [];

    for (const doc of docs) {
      const docJson = doc.toJSON();
      docJson.id = doc._id.toString();
      docJson.documentId = doc._id.toString();
      docJson.downloadFilename = getSensibleFilename(doc, resourceDoc);
      docJson.isSuperseded = Boolean(doc.supersededBy);
      docJson.uploadedAt = doc.createdAt || docJson.createdAt || null;
      const isDeliverable = doc.documentCategory === DOCUMENT_CATEGORY.DELIVERABLE;

      if (!adminCaller && isDeliverable && !policy.canDeliver) {
        docJson.locked = true;
        docJson.lockReason = policy.denialReason;
        docJson.signedUrl = '';
        docJson.fileUrl = '';
      } else {
        docJson.locked = false;
        try {
          docJson.signedUrl = await storageService.getSignedUrl(doc.storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
            responseContentDisposition: 'inline',
            responseContentType: doc.mimeType || 'application/pdf'
          });
          docJson.fileUrl = docJson.signedUrl;
        } catch {
          docJson.signedUrl = '';
          docJson.fileUrl = '';
        }
      }
      if (!adminCaller) delete docJson.storageKey;
      result.push(docJson);
    }

    return result;
  }

  /**
   * Resolves the parent resource of any Document (Application, DocumentationRequest, DummyTicketRequest, HotelRequest)
   */
  async _resolveResourceForDocument(document) {
    if (!document) return { resourceType: '', resource: null };
    if (document.application) {
      return { resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION, resource: await Application.findById(document.application) };
    }
    if (document.documentationRequest) {
      return { resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST, resource: await DocumentationRequest.findById(document.documentationRequest) };
    }
    if (document.dummyTicketRequest) {
      return { resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST, resource: await DummyTicketRequest.findById(document.dummyTicketRequest) };
    }
    if (document.hotelRequest) {
      return { resourceType: PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST, resource: await HotelRequest.findById(document.hotelRequest) };
    }
    return { resourceType: '', resource: null };
  }

  /**
   * Administrator-only upload of final deliverable PDF (e.g. cover letter, ITR PDF, dummy ticket PNR PDF)
   */
  async uploadServiceDeliverable({
    resourceType,
    resourceDoc,
    file,
    documentName = '',
    currentUser = null,
    req = null
  }) {
    if (!currentUser || !isAdminUser(currentUser)) {
      throw ApiError.forbidden('Only authorized administrators can upload service deliverable PDFs.');
    }
    if (!file || !file.buffer) {
      throw ApiError.badRequest('Deliverable PDF file is required.');
    }
    const magicCheck = validateBufferMagicBytes(file.buffer, file.mimetype, file.originalname);
    if (!magicCheck.isValid || magicCheck.detectedType !== 'application/pdf') {
      throw ApiError.badRequest('Deliverables must be valid PDF files (%PDF signature verified).');
    }
    if (!resourceDoc || resourceDoc.isDeleted) {
      throw ApiError.notFound('Order not found');
    }

    if (['CANCELLED', 'REJECTED'].includes(String(resourceDoc.status || '').toUpperCase())) {
      throw ApiError.badRequest(`Cannot upload deliverable PDF when order is '${resourceDoc.status}'.`);
    }

    const fieldMap = {
      [PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST]: { field: 'documentationRequest', folder: 'documentation-deliverables', serviceType: 'DOCUMENTATION' },
      [PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST]: { field: 'dummyTicketRequest', folder: 'flight-deliverables', serviceType: 'DUMMY_TICKET' },
      [PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST]: { field: 'hotelRequest', folder: 'hotel-deliverables', serviceType: 'HOTEL' }
    };
    const cfg = fieldMap[resourceType];
    if (!cfg) throw ApiError.badRequest('Unsupported deliverable resource type.');

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType,
      resourceDoc,
      stage: PAYMENT_STAGE.FULL_ORDER,
      message: 'Confirmed payment or valid authoritative zero-fee status is required before uploading completed service deliverables.'
    });

    const { storageKey, originalFilename, mimeType, fileSize } = await storageService.uploadFile({
      buffer: file.buffer,
      originalFilename: file.originalname,
      mimeType: 'application/pdf',
      folder: `${cfg.folder}/${resourceDoc._id}`
    });

    let doc;
    try {
      doc = await Document.create({
        application: null,
        [cfg.field]: resourceDoc._id,
        serviceType: cfg.serviceType,
        customer: resourceDoc.customer || resourceDoc.user || null,
        travellerId: 'SHARED',
        documentCategory: DOCUMENT_CATEGORY.DELIVERABLE,
        documentType: 'SERVICE_DELIVERABLE',
        name: documentName || originalFilename || 'Completed Deliverable PDF',
        originalFilename,
        storageKey,
        mimeType,
        fileSize,
        status: DOCUMENT_STATUS.VERIFIED,
        verifiedAt: new Date(),
        verifiedBy: currentUser._id
      });
    } catch (dbErr) {
      await storageService.deleteFile(storageKey).catch(() => {});
      throw dbErr;
    }

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.DOCUMENT,
      entityId: doc._id,
      newValues: {
        resourceType,
        resourceId: resourceDoc._id,
        documentCategory: DOCUMENT_CATEGORY.DELIVERABLE,
        fileSize
      },
      req
    });

    const signedUrl = await storageService.getSignedUrl(storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
      responseContentDisposition: 'inline',
      responseContentType: 'application/pdf'
    });
    const docJson = doc.toJSON();
    docJson.documentId = doc._id.toString();
    docJson.signedUrl = signedUrl;
    docJson.fileUrl = signedUrl;
    docJson.storageKey = storageKey;
    return docJson;
  }

  /**
   * Uploads and links a document to an application or temporary staging session
   */
  async uploadDocument({
    applicationId,
    travellerId = '',
    documentType,
    documentCategory = DOCUMENT_CATEGORY.TRAVELLER,
    serviceType = 'VISA',
    requirementKey = '',
    correctionRequestId = '',
    file,
    previousStorageKey = '',
    previousDocumentId = '',
    visaId: _visaId = '',
    verificationKey: _verificationKey = '',
    uploadSessionToken = '',
    checkoutSessionId = '',
    currentUser = null,
    req = null
  }) {
    if (!file || !file.buffer) throw ApiError.badRequest('File payload is missing or empty');

    const requestedCategory = String(documentCategory || DOCUMENT_CATEGORY.TRAVELLER).toUpperCase();
    if (!isAdminUser(currentUser) && (requestedCategory === DOCUMENT_CATEGORY.ISSUED_VISA || requestedCategory === DOCUMENT_CATEGORY.DELIVERABLE || isVisaDocumentType(documentType))) {
      throw ApiError.forbidden('Only authorized administrators can upload deliverable or issued visa documents.');
    }
    const cleanServiceType = ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'].includes(String(serviceType || '').toUpperCase())
      ? String(serviceType).toUpperCase()
      : 'VISA';

    // 1. Validate magic bytes strictly (never fallback to raw filename extension)
    const magicCheck = validateBufferMagicBytes(file.buffer, file.mimetype, file.originalname);
    if (!magicCheck.isValid) {
      throw ApiError.badRequest(magicCheck.error || 'Corrupted or unsupported file format. Please upload a valid PDF, JPG, PNG, DOC, or WEBP document.');
    }

    const effectiveSessionToken = String(uploadSessionToken || resolveUploadSessionToken(req) || '').trim();
    const effectiveCheckoutSessionId = String(checkoutSessionId || resolveCheckoutSessionId(req) || '').trim();

    let application = null;
    if (applicationId) {
      if (mongoose.Types.ObjectId.isValid(applicationId)) {
        application = await Application.findById(applicationId);
      }
      if (!application) {
        application = await Application.findOne({ referenceNumber: String(applicationId).toUpperCase() });
      }
      if (!application) {
        throw ApiError.notFound('Application not found');
      }
    }

    // 2. Application-level authorization MUST happen before any upload or replacement
    if (application) {
      if (application.isDeleted) {
        throw ApiError.badRequest('Cannot upload documents to a deleted application');
      }

      if (!currentUser) {
        throw ApiError.unauthorized('Authentication required to upload documents to an existing application');
      }

      if (!isAdminUser(currentUser)) {
        const ownerId = application.customer?._id
          ? application.customer._id.toString()
          : application.customer?.toString();

        if (!ownerId || ownerId !== currentUser._id.toString()) {
          throw ApiError.forbidden("You cannot upload documents to another customer's application");
        }

        const lockedStatuses = [
          APPLICATION_STATUS.PROCESSING,
          APPLICATION_STATUS.APPROVED,
          APPLICATION_STATUS.VISA_ISSUED,
          APPLICATION_STATUS.COMPLETED
        ];
        if (lockedStatuses.includes(application.status)) {
          throw ApiError.badRequest('Cannot upload additional documents while application is undergoing consulate processing.');
        }
      }
    }

    // 3. Authorize any previous document replacement BEFORE uploading new file or deleting old file
    const replacementTarget = await this.authorizeReplacementTarget({
      previousStorageKey,
      previousDocumentId,
      application,
      travellerId,
      currentUser,
      uploadSessionToken: effectiveSessionToken,
      checkoutSessionId: effectiveCheckoutSessionId
    });

    if (application) {
      const targetCategory = requestedCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION
        ? DOCUMENT_CATEGORY.SHARED_APPLICATION
        : (replacementTarget?.documentCategory || DOCUMENT_CATEGORY.TRAVELLER);
      const effectiveTravId = targetCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION
        ? 'SHARED'
        : (travellerId || replacementTarget?.travellerId || application.travellers?.[0]?.travellerId || 'trav_1');

      const { storageKey, originalFilename, mimeType, fileSize } = await storageService.uploadFile({
        buffer: file.buffer,
        originalFilename: file.originalname,
        mimeType: magicCheck.detectedType || file.mimetype,
        folder: `applications/${application._id}`
      });

      let document;
      try {
        document = await Document.create({
          application: application._id,
          customer: application.customer || currentUser?._id,
          travellerId: effectiveTravId,
          documentCategory: targetCategory,
          requirementKey: requirementKey || replacementTarget?.requirementKey || '',
          correctionRequestId: correctionRequestId || replacementTarget?.correctionRequestId || '',
          documentType: documentType || replacementTarget?.documentType || 'Supporting Document',
          name: originalFilename || 'Document',
          originalFilename,
          storageKey,
          mimeType,
          fileSize,
          status: DOCUMENT_STATUS.PENDING,
          supersedesDocumentId: replacementTarget?._id || null,
          reviewHistory: replacementTarget
            ? [
                ...(Array.isArray(replacementTarget.reviewHistory) ? replacementTarget.reviewHistory : []),
                {
                  status: DOCUMENT_STATUS.PENDING,
                  note: 'Customer uploaded replacement document for review',
                  reviewedBy: currentUser?._id || null,
                  reviewedAt: new Date()
                }
              ]
            : []
        });
      } catch (dbErr) {
        // Preserve existing document and remove only the newly orphaned upload if DB save fails
        await storageService.deleteFile(storageKey).catch(() => {});
        throw dbErr;
      }

      // Only clean up replaced document AFTER new Document record is safely saved
      if (replacementTarget) {
        await this.finalizeAuthorizedReplacement(replacementTarget, { supersededById: document._id });
      }

      await auditService.log({
        actor: currentUser?._id || null,
        actorEmail: currentUser?.email || currentUser?.phone || 'customer',
        actorRole: currentUser?.role || 'CUSTOMER',
        action: AUDIT_ACTIONS.CREATE,
        entity: AUDIT_ENTITIES.DOCUMENT,
        entityId: document._id,
        newValues: {
          applicationId: application._id,
          travellerId: effectiveTravId,
          documentCategory: targetCategory,
          documentType,
          storageKey,
          fileSize
        },
        req
      });

      const signedUrl = await storageService.getSignedUrl(storageKey);
      const docJson = document.toJSON();
      docJson.signedUrl = signedUrl;
      docJson.fileUrl = signedUrl;
      if (isAdminUser(currentUser)) {
        docJson.storageKey = storageKey;
      } else {
        delete docJson.storageKey;
      }
      return docJson;
    }

    // 4. Pre-submission / staged upload bound to a cryptographic upload session token
    const issuedToken = effectiveSessionToken || generateUploadSessionToken();
    const { storageKey, originalFilename, mimeType, fileSize } = await storageService.uploadFile({
      buffer: file.buffer,
      originalFilename: file.originalname,
      mimeType: magicCheck.detectedType || file.mimetype,
      folder: 'documents'
    });

    let staged;
    try {
      staged = await this.createStagedDocumentRecord({
        storageKey,
        originalFilename,
        mimeType,
        fileSize,
        documentType: documentType || 'Supporting Document',
        documentCategory: requestedCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION
          ? DOCUMENT_CATEGORY.SHARED_APPLICATION
          : (requestedCategory === DOCUMENT_CATEGORY.SUPPORTING ? DOCUMENT_CATEGORY.SUPPORTING : DOCUMENT_CATEGORY.TRAVELLER),
        serviceType: cleanServiceType,
        requirementKey,
        name: originalFilename || 'Document',
        travellerId: travellerId || 'trav_1',
        uploadSessionToken: issuedToken,
        checkoutSessionId: effectiveCheckoutSessionId,
        currentUser
      });
    } catch (dbErr) {
      await storageService.deleteFile(storageKey).catch(() => {});
      throw dbErr;
    }

    // Only delete replaced staged object AFTER new staged record persists
    if (replacementTarget) {
      await this.finalizeAuthorizedReplacement(replacementTarget, { supersededById: staged.document._id });
    }

    const signedUrl = await storageService.getSignedUrl(storageKey);
    const docJson = staged.document.toJSON();
    docJson.signedUrl = signedUrl;
    docJson.fileUrl = signedUrl;
    docJson.storageKey = storageKey;
    docJson.uploadSessionToken = staged.uploadSessionToken;
    return docJson;
  }

  /**
   * Administrator-only upload of official issued visa PDF(s) to private Cloudflare R2 storage
   */
  async uploadIssuedVisaPdf({
    applicationId,
    file,
    travellerId = '',
    applicableTravellerIds = [],
    documentName = '',
    currentUser = null,
    req = null
  }) {
    if (!currentUser || !isAdminUser(currentUser)) {
      throw ApiError.forbidden('Only authorized administrators can upload issued visa PDFs.');
    }
    if (!file || !file.buffer) {
      throw ApiError.badRequest('Issued visa PDF file is required.');
    }

    const magicCheck = validateBufferMagicBytes(file.buffer, file.mimetype, file.originalname);
    if (!magicCheck.isValid || magicCheck.detectedType !== 'application/pdf') {
      throw ApiError.badRequest('Issued visa documents must be valid PDF files (%PDF signature verified).');
    }

    let application = null;
    if (mongoose.Types.ObjectId.isValid(applicationId)) {
      application = await Application.findById(applicationId);
    }
    if (!application) {
      application = await Application.findOne({ referenceNumber: String(applicationId).toUpperCase() });
    }
    if (!application || application.isDeleted) {
      throw ApiError.notFound('Application not found');
    }

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.GOVERNMENT_FEE,
      message: 'Government fee must be verified before uploading issued visa documents.'
    });

    const validTravIds = new Set((application.travellers || []).map((t) => t.travellerId));
    const parsedList = Array.isArray(applicableTravellerIds)
      ? applicableTravellerIds.map((id) => String(id).trim()).filter(Boolean)
      : [];

    for (const id of parsedList) {
      if (!validTravIds.has(id)) {
        throw ApiError.badRequest(`Invalid traveller ID '${id}' for this application.`);
      }
    }

    const cleanTravId = String(travellerId || '').trim();
    if (cleanTravId && cleanTravId !== 'SHARED' && !validTravIds.has(cleanTravId)) {
      throw ApiError.badRequest(`Traveller '${cleanTravId}' does not belong to this application.`);
    }

    const targetApplicable = parsedList.length > 0
      ? parsedList
      : (cleanTravId && cleanTravId !== 'SHARED'
          ? [cleanTravId]
          : Array.from(validTravIds));

    const effectiveTravId = targetApplicable.length === 1 ? targetApplicable[0] : (cleanTravId || 'SHARED');

    const { storageKey, originalFilename, mimeType, fileSize } = await storageService.uploadFile({
      buffer: file.buffer,
      originalFilename: file.originalname || 'issued-visa.pdf',
      mimeType: 'application/pdf',
      folder: `applications/${application._id}/issued-visas`
    });

    let document;
    try {
      document = await Document.create({
        application: application._id,
        customer: application.customer || null,
        travellerId: effectiveTravId,
        applicableTravellerIds: targetApplicable,
        documentCategory: DOCUMENT_CATEGORY.ISSUED_VISA,
        documentType: 'ISSUED_VISA',
        name: documentName || originalFilename || 'Issued E-Visa PDF',
        originalFilename,
        storageKey,
        mimeType: mimeType || 'application/pdf',
        fileSize,
        status: DOCUMENT_STATUS.VERIFIED,
        verifiedBy: currentUser._id,
        verifiedAt: new Date(),
        reviewHistory: [{
          status: DOCUMENT_STATUS.VERIFIED,
          note: 'Official issued visa PDF uploaded by administrator',
          reviewedBy: currentUser._id,
          reviewedAt: new Date()
        }]
      });
    } catch (dbErr) {
      await storageService.deleteFile(storageKey).catch(() => {});
      throw dbErr;
    }

    await auditService.log({
      actor: currentUser._id,
      actorEmail: currentUser.email || currentUser.phone || 'admin',
      actorRole: currentUser.role,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.DOCUMENT,
      entityId: document._id,
      newValues: {
        applicationId: application._id,
        documentCategory: DOCUMENT_CATEGORY.ISSUED_VISA,
        applicableTravellerIds: targetApplicable,
        storageKey
      },
      req
    });

    const signedUrl = await storageService.getSignedUrl(storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
      responseContentDisposition: 'inline',
      responseContentType: 'application/pdf'
    });
    const docJson = document.toJSON();
    docJson.signedUrl = signedUrl;
    docJson.fileUrl = signedUrl;
    docJson.storageKey = storageKey;
    return docJson;
  }

  /**
   * List all active documents belonging to an application with verified storage mapping
   */
  async getDocumentsByApplication(applicationId, currentUser = null) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to view application documents');
    if (!applicationId) throw ApiError.badRequest('Application ID is required');

    let application = null;
    if (mongoose.Types.ObjectId.isValid(applicationId)) {
      application = await Application.findById(applicationId);
    }
    if (!application) {
      application = await Application.findOne({ referenceNumber: String(applicationId).toUpperCase() });
    }
    if (!application) throw ApiError.notFound('Application not found');

    const adminCaller = isAdminUser(currentUser);
    if (!adminCaller) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();

      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to view documents for this application');
      }
    }

    // Auto-sync any unlinked passportOcr / passportPhoto references (always defaulting unreviewed docs to PENDING)
    const primaryTraveller = application.travellers?.[0];
    const travDocs = primaryTraveller?.docs || {};
    const frontKey = application.passportOcr?.frontStorageKey || travDocs?.passport?.frontStorageKey || (travDocs?.passport?.storageKey && !travDocs?.passport?.backStorageKey ? travDocs.passport.storageKey : null);
    const backKey = application.passportOcr?.backStorageKey || travDocs?.passport?.backStorageKey;
    const photoKey = application.passportPhoto?.storageKey || application.passportOcr?.photoStorageKey || travDocs?.passport_photo?.storageKey || travDocs?.photograph?.storageKey || travDocs?.photo?.storageKey;

    if (frontKey) {
      const exists = await Document.findOne({ application: application._id, storageKey: frontKey, isDeleted: false });
      if (!exists) {
        const meta = inferDocumentMetadataFromKey(frontKey, 'passport_front');
        await Document.create({
          application: application._id,
          customer: application.customer || null,
          travellerId: primaryTraveller?.travellerId || 'trav_1',
          documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
          documentType: 'PASSPORT_FRONT',
          name: 'Passport Front & Back Scan',
          originalFilename: meta.originalFilename,
          storageKey: frontKey,
          mimeType: meta.mimeType,
          status: DOCUMENT_STATUS.PENDING
        }).catch(() => {});
      }
    }

    if (backKey && backKey !== frontKey) {
      const exists = await Document.findOne({ application: application._id, storageKey: backKey, isDeleted: false });
      if (!exists) {
        const meta = inferDocumentMetadataFromKey(backKey, 'passport_back');
        await Document.create({
          application: application._id,
          customer: application.customer || null,
          travellerId: primaryTraveller?.travellerId || 'trav_1',
          documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
          documentType: 'PASSPORT_BACK',
          name: 'Passport Back Page',
          originalFilename: meta.originalFilename,
          storageKey: backKey,
          mimeType: meta.mimeType,
          status: DOCUMENT_STATUS.PENDING
        }).catch(() => {});
      }
    }

    if (photoKey && photoKey !== frontKey && photoKey !== backKey) {
      const exists = await Document.findOne({ application: application._id, storageKey: photoKey, isDeleted: false });
      if (!exists) {
        const meta = inferDocumentMetadataFromKey(photoKey, 'passport_photo');
        await Document.create({
          application: application._id,
          customer: application.customer || null,
          travellerId: primaryTraveller?.travellerId || 'trav_1',
          documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
          documentType: 'PASSPORT_PHOTO',
          name: 'Passport Size Photo',
          originalFilename: application.passportPhoto?.originalFilename || meta.originalFilename,
          storageKey: photoKey,
          mimeType: application.passportPhoto?.mimeType || meta.mimeType,
          status: DOCUMENT_STATUS.PENDING
        }).catch(() => {});
      }
    }

    const documents = await Document.find({
      application: application._id,
      isDeleted: false
    }).sort({ createdAt: 1 });

    const result = [];
    for (const doc of documents) {
      const docJson = doc.toJSON ? doc.toJSON() : { ...doc };
      docJson.id = doc._id.toString();
      docJson.documentId = doc._id.toString();
      docJson.applicationId = application.referenceNumber || application._id.toString();
      docJson.downloadFilename = getSensibleFilename(doc, application);

      const storageKey = doc.storageKey || '';
      const orig = doc.originalFilename || doc.name || '';
      const keyMatch = storageKey.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
      const nameMatch = orig.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
      const detectedExt = (keyMatch ? keyMatch[1] : (nameMatch ? nameMatch[1] : '')).toUpperCase();

      let detectedFormat = '';
      if (detectedExt === 'JPG' || detectedExt === 'JPEG') detectedFormat = 'JPG';
      else if (detectedExt === 'PNG') detectedFormat = 'PNG';
      else if (detectedExt === 'WEBP') detectedFormat = 'WEBP';
      else if (detectedExt === 'PDF') detectedFormat = 'PDF';
      else if (detectedExt === 'DOC' || detectedExt === 'DOCX') detectedFormat = detectedExt;
      else if (doc.mimeType?.includes('png')) detectedFormat = 'PNG';
      else if (doc.mimeType?.includes('webp')) detectedFormat = 'WEBP';
      else if (doc.mimeType?.includes('jpeg') || doc.mimeType?.includes('jpg')) detectedFormat = 'JPG';
      else if (doc.mimeType?.includes('pdf')) detectedFormat = 'PDF';
      else detectedFormat = detectedExt || docJson.format || '';

      docJson.format = detectedFormat;
      docJson.fileFormat = detectedFormat;

      let effectiveMime = doc.mimeType;
      if (!effectiveMime || effectiveMime === 'application/octet-stream') {
        if (detectedFormat === 'JPG') effectiveMime = 'image/jpeg';
        else if (detectedFormat === 'PNG') effectiveMime = 'image/png';
        else if (detectedFormat === 'WEBP') effectiveMime = 'image/webp';
        else if (detectedFormat === 'PDF') effectiveMime = 'application/pdf';
      }
      docJson.mimeType = effectiveMime;

      const isVisaDoc = doc.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(doc.documentType);
      const visaPolicy = isVisaDoc && !adminCaller
        ? evaluateVisaDeliveryPolicy(application, { documentExists: true })
        : { canDeliver: true };

      if (!visaPolicy.canDeliver) {
        docJson.signedUrl = '';
        docJson.fileUrl = '';
        docJson.downloadLocked = true;
        docJson.lockReason = visaPolicy.denialReason;
      } else {
        try {
          docJson.signedUrl = await storageService.getSignedUrl(doc.storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
            responseContentDisposition: 'inline',
            responseContentType: effectiveMime
          });
          docJson.fileUrl = docJson.signedUrl;
        } catch (err) {
          logger.warn(`Could not generate signed URL for document ${doc._id}:`, { error: err.message });
          docJson.signedUrl = '';
          docJson.fileUrl = '';
        }
      }
      if (!adminCaller) {
        delete docJson.storageKey;
      }
      result.push(docJson);
    }

    return result;
  }

  /**
   * Find a specific document belonging to an application (enforcing centralized delivery gate)
   */
  async getDocumentForApplication(applicationId, docId, currentUser = null) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to access document');
    if (!applicationId) throw ApiError.badRequest('Application ID is required');
    if (!docId) throw ApiError.badRequest('Document ID is required');

    let application = null;
    if (mongoose.Types.ObjectId.isValid(applicationId)) {
      application = await Application.findById(applicationId);
    }
    if (!application) {
      application = await Application.findOne({ referenceNumber: String(applicationId).toUpperCase() });
    }
    if (!application) throw ApiError.notFound('Application not found');

    if (!isAdminUser(currentUser)) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to view documents for this application');
      }
    }

    let document = null;
    if (mongoose.Types.ObjectId.isValid(docId)) {
      document = await Document.findOne({ _id: docId, application: application._id, isDeleted: false });
    }
    if (!document) {
      document = await Document.findOne({ storageKey: docId, application: application._id, isDeleted: false });
    }

    const cleanDocId = String(docId).toLowerCase();
    if (!document) {
      if (cleanDocId.includes('front') || cleanDocId === 'passport_scan' || cleanDocId === 'doc_1') {
        document = await Document.findOne({ application: application._id, documentType: 'PASSPORT_FRONT', isDeleted: false });
      } else if (cleanDocId.includes('back')) {
        document = await Document.findOne({ application: application._id, documentType: 'PASSPORT_BACK', isDeleted: false });
      } else if (cleanDocId.includes('photo')) {
        document = await Document.findOne({ application: application._id, documentType: 'PASSPORT_PHOTO', isDeleted: false });
      }
    }

    // Direct fallback from application data if Document model was missing
    if (!document) {
      const travDocs = application.travellers?.[0]?.docs || {};
      if (cleanDocId.includes('front') || cleanDocId === 'passport_scan' || cleanDocId === 'doc_1' || cleanDocId === 'passport') {
        const key = application.passportOcr?.frontStorageKey || travDocs?.passport?.frontStorageKey || travDocs?.passport?.storageKey;
        if (key) {
          const meta = inferDocumentMetadataFromKey(key, 'passport_front');
          document = {
            _id: 'passport_front',
            name: 'Passport Front & Back Scan',
            documentType: 'PASSPORT_FRONT',
            originalFilename: meta.originalFilename,
            storageKey: key,
            mimeType: meta.mimeType,
            format: meta.format,
            fileFormat: meta.format,
            application: application._id
          };
        }
      } else if (cleanDocId.includes('back')) {
        const key = application.passportOcr?.backStorageKey || travDocs?.passport?.backStorageKey;
        if (key) {
          const meta = inferDocumentMetadataFromKey(key, 'passport_back');
          document = {
            _id: 'passport_back',
            name: 'Passport Back Page',
            documentType: 'PASSPORT_BACK',
            originalFilename: meta.originalFilename,
            storageKey: key,
            mimeType: meta.mimeType,
            format: meta.format,
            fileFormat: meta.format,
            application: application._id
          };
        }
      } else if (cleanDocId.includes('photo')) {
        const key = application.passportPhoto?.storageKey || application.passportOcr?.photoStorageKey || travDocs?.passport_photo?.storageKey || travDocs?.photo?.storageKey;
        if (key) {
          const meta = inferDocumentMetadataFromKey(key, 'passport_photo');
          document = {
            _id: 'passport_photo',
            name: 'Passport Size Photo',
            documentType: 'PASSPORT_PHOTO',
            originalFilename: application.passportPhoto?.originalFilename || meta.originalFilename,
            storageKey: key,
            mimeType: application.passportPhoto?.mimeType || meta.mimeType,
            format: meta.format,
            fileFormat: meta.format,
            application: application._id
          };
        }
      }
    }

    if (!document || !document.storageKey) {
      throw ApiError.notFound('Document not found in this application');
    }

    assertDocumentAccessAllowed(document, application, currentUser);
    if (!isAdminUser(currentUser) && (document?.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(document?.documentType))) {
      const verifiedRecord = await verifyPaymentSatisfactionWithRecord({
        PaymentModel: Payment,
        resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
        resourceDoc: application,
        stage: PAYMENT_STAGE.SERVICE_FEE
      });
      if (!verifiedRecord.satisfied) {
        throw ApiError.forbidden(verifiedRecord.reason || 'Confirmed service fee payment is required.');
      }
    }

    return { document, application };
  }

  /**
   * Resolves authorized document + storageKey for direct streaming
   */
  async getAuthorizedDocumentForStream(documentId, currentUser = null, options = {}) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to access documents');
    if (!documentId) throw ApiError.badRequest('Document ID is required');

    let document = null;
    if (mongoose.Types.ObjectId.isValid(documentId)) {
      document = await Document.findOne({ _id: documentId, isDeleted: false });
    }
    if (!document) {
      document = await Document.findOne({ storageKey: documentId, isDeleted: false });
    }
    if (!document) throw ApiError.notFound('Document not found');

    const { resourceType, resource } = await this._resolveResourceForDocument(document);
    assertDocumentAccessAllowed(document, resource, currentUser, resourceType);
    if (!isAdminUser(currentUser)) {
      if ((!resourceType || resourceType === PAYMENT_RESOURCE_TYPE.APPLICATION) && (document?.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(document?.documentType))) {
        const verifiedRecord = await verifyPaymentSatisfactionWithRecord({
          PaymentModel: Payment,
          resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
          resourceDoc: resource,
          stage: PAYMENT_STAGE.SERVICE_FEE
        });
        if (!verifiedRecord.satisfied) throw ApiError.forbidden(verifiedRecord.reason);
      } else if (document?.documentCategory === DOCUMENT_CATEGORY.DELIVERABLE) {
        const verifiedRecord = await verifyPaymentSatisfactionWithRecord({
          PaymentModel: Payment,
          resourceType,
          resourceDoc: resource,
          stage: PAYMENT_STAGE.FULL_ORDER
        });
        if (!verifiedRecord.satisfied) throw ApiError.forbidden(verifiedRecord.reason);
      }
    }
    const mode = options.mode === 'download' ? 'download' : 'preview';
    const sensibleFilename = getSensibleFilename(document, resource);
    const disposition = mode === 'download'
      ? `attachment; filename="${sensibleFilename}"`
      : 'inline';
    const signedUrl = await storageService.getSignedUrl(document.storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
      responseContentDisposition: disposition,
      responseContentType: document.mimeType || 'image/jpeg'
    });

    return {
      document,
      application: resource,
      storageKey: document.storageKey,
      downloadFilename: sensibleFilename,
      mimeType: document.mimeType || 'image/jpeg',
      signedUrl
    };
  }

  /**
   * Get single document metadata (enforces centralized delivery & ownership gate)
   */
  async getDocumentById(documentId, currentUser = null) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to access document');
    if (!documentId) throw ApiError.badRequest('Document ID is required');

    let document = null;
    if (mongoose.Types.ObjectId.isValid(documentId)) {
      document = await Document.findOne({ _id: documentId, isDeleted: false });
    }
    if (!document) {
      document = await Document.findOne({ storageKey: documentId, isDeleted: false });
    }
    if (!document) throw ApiError.notFound('Document not found');

    const { resourceType, resource } = await this._resolveResourceForDocument(document);
    assertDocumentAccessAllowed(document, resource, currentUser, resourceType);

    const docJson = document.toJSON();
    docJson.id = document._id.toString();
    docJson.documentId = document._id.toString();
    docJson.downloadFilename = getSensibleFilename(document, resource);

    const orig = document.originalFilename || document.name || '';
    const extMatch = orig.match(/\.([a-zA-Z0-9]+)$/);
    const isPdf = document.mimeType?.includes('pdf') || extMatch?.[1]?.toLowerCase() === 'pdf';
    docJson.format = isPdf ? 'PDF' : (extMatch ? extMatch[1].toUpperCase() : 'JPG');
    docJson.fileFormat = docJson.format;

    docJson.signedUrl = await storageService.getSignedUrl(document.storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
      responseContentDisposition: 'inline',
      responseContentType: document.mimeType || 'image/jpeg'
    });
    docJson.fileUrl = docJson.signedUrl;
    if (!isAdminUser(currentUser)) {
      delete docJson.storageKey;
    }

    return docJson;
  }

  /**
   * Generates a temporary signed download/view URL for an authorized document
   */
  async getDocumentSignedUrl(documentId, currentUser = null, options = {}) {
    if (!currentUser) {
      throw ApiError.unauthorized('Authentication required to access documents');
    }

    let document = null;
    if (mongoose.Types.ObjectId.isValid(documentId)) {
      document = await Document.findOne({ _id: documentId, isDeleted: false });
    }
    if (!document) {
      document = await Document.findOne({ storageKey: documentId, isDeleted: false });
    }
    if (!document) {
      throw ApiError.notFound('Document not found');
    }

    const { resourceType, resource } = await this._resolveResourceForDocument(document);
    assertDocumentAccessAllowed(document, resource, currentUser, resourceType);
    if (!isAdminUser(currentUser)) {
      if ((!resourceType || resourceType === PAYMENT_RESOURCE_TYPE.APPLICATION) && (document?.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA || isVisaDocumentType(document?.documentType))) {
        const verifiedRecord = await verifyPaymentSatisfactionWithRecord({
          PaymentModel: Payment,
          resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
          resourceDoc: resource,
          stage: PAYMENT_STAGE.SERVICE_FEE
        });
        if (!verifiedRecord.satisfied) throw ApiError.forbidden(verifiedRecord.reason);
      } else if (document?.documentCategory === DOCUMENT_CATEGORY.DELIVERABLE) {
        const verifiedRecord = await verifyPaymentSatisfactionWithRecord({
          PaymentModel: Payment,
          resourceType,
          resourceDoc: resource,
          stage: PAYMENT_STAGE.FULL_ORDER
        });
        if (!verifiedRecord.satisfied) throw ApiError.forbidden(verifiedRecord.reason);
      }
    }

    const mode = options.mode || (options.download ? 'download' : 'preview');
    const sensibleFilename = getSensibleFilename(document, resource);
    const disposition = mode === 'download'
      ? `attachment; filename="${sensibleFilename}"`
      : 'inline';

    const signedUrl = await storageService.getSignedUrl(document.storageKey, env.SIGNED_URL_EXPIRY_SECONDS, {
      responseContentDisposition: disposition,
      responseContentType: document.mimeType || 'image/jpeg'
    });

    return {
      documentId: document._id ? document._id.toString() : documentId,
      id: document._id ? document._id.toString() : documentId,
      name: document.name,
      documentType: document.documentType,
      originalFilename: document.originalFilename,
      downloadFilename: sensibleFilename,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
      signedUrl,
      fileUrl: signedUrl
    };
  }

  /**
   * Delete a document from Cloudflare R2 and MongoDB
   */
  async deleteDocument(documentId, currentUser = null, req = null) {
    if (!currentUser) throw ApiError.unauthorized('Authentication required to delete documents');
    if (!documentId) throw ApiError.badRequest('Document ID is required');

    const document = await Document.findOne({ _id: documentId, isDeleted: false });
    if (!document) throw ApiError.notFound('Document not found');

    const adminCaller = isAdminUser(currentUser);
    const hasLinkedResource = Boolean(document.application || document.documentationRequest || document.dummyTicketRequest || document.hotelRequest);
    if (!hasLinkedResource) {
      // Staged document deletion check
      if (!adminCaller) {
        const sessionHash = hashUploadSessionToken(resolveUploadSessionToken(req));
        const customerMatch = document.customer && document.customer.toString() === currentUser._id.toString();
        const sessionMatch = !document.customer && sessionHash && document.stagingSessionHash === sessionHash;
        if (!customerMatch && !sessionMatch) {
          throw ApiError.forbidden('You do not have permission to delete this staged document');
        }
      }
    } else if (document.application) {
      const application = await Application.findById(document.application);
      if (!application) throw ApiError.notFound('Application associated with document not found');

      if (!adminCaller) {
        const ownerId = application.customer?._id
          ? application.customer._id.toString()
          : application.customer?.toString();

        if (!ownerId || ownerId !== currentUser._id.toString()) {
          throw ApiError.forbidden('You do not have permission to delete this document');
        }

        const lockedStatuses = [
          APPLICATION_STATUS.PROCESSING,
          APPLICATION_STATUS.APPROVED,
          APPLICATION_STATUS.VISA_ISSUED,
          APPLICATION_STATUS.COMPLETED
        ];
        if (lockedStatuses.includes(application.status)) {
          throw ApiError.badRequest('Documents cannot be deleted after application has entered consulate processing.');
        }
      }
    } else {
      const { resource } = await this._resolveResourceForDocument(document);
      if (!resource) throw ApiError.notFound('Order associated with document not found');
      if (!adminCaller) {
        const ownerRef = resource.customer || resource.user;
        const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
        if (!ownerId || ownerId !== currentUser._id.toString()) {
          throw ApiError.forbidden('You do not have permission to delete this document');
        }
        if (['COMPLETED', 'Ready', 'CANCELLED'].includes(resource.status)) {
          throw ApiError.badRequest('Documents cannot be deleted once the order is finalized.');
        }
      }
    }

    // Delete file from Cloudflare R2 / S3
    try {
      await storageService.deleteFile(document.storageKey);
    } catch (err) {
      logger.warn(`Failed to delete object from storage: ${document.storageKey}`, { error: err.message });
    }

    // Mark soft-deleted in MongoDB
    document.isDeleted = true;
    await document.save();

    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.DOCUMENT,
      entityId: document._id,
      newValues: { applicationId: document.application || null, storageKey: document.storageKey },
      req
    });

    return { deleted: true, documentId: document._id };
  }

  /**
   * Update document verification status (Admin only)
   */
  async updateDocumentStatus(documentId, { status, rejectionReason = '', note = '' }, req = null) {
    const document = await Document.findById(documentId);
    if (!document || document.isDeleted) throw ApiError.notFound('Document not found');

    const previous = document.toJSON();

    document.status = status;
    document.rejectionReason = rejectionReason;
    document.note = note;
    document.verifiedAt = new Date();
    document.verifiedBy = req?.user?._id;
    document.reviewHistory = [
      ...(Array.isArray(document.reviewHistory) ? document.reviewHistory : []),
      {
        status,
        reason: rejectionReason || '',
        note: note || '',
        reviewedBy: req?.user?._id || null,
        reviewedAt: new Date()
      }
    ];
    await document.save();

    // Keep embedded DocumentationRequest.documents status aligned with canonical Document status.
    // Canonical Document remains authoritative if embedded sync fails; log warning for reconciliation.
    if (document.documentationRequest) {
      try {
        const syncById = await DocumentationRequest.updateOne(
          {
            _id: document.documentationRequest,
            isDeleted: false,
            'documents.documentId': document._id
          },
          {
            $set: { 'documents.$.status': status }
          }
        );
        if (!syncById?.matchedCount && document.storageKey) {
          await DocumentationRequest.updateOne(
            {
              _id: document.documentationRequest,
              isDeleted: false,
              'documents.storageKey': document.storageKey
            },
            {
              $set: { 'documents.$.status': status }
            }
          );
        }
      } catch (syncErr) {
        logger.warn(`Canonical Document ${document._id} status saved, but embedded DocumentationRequest summary sync failed:`, {
          documentationRequestId: document.documentationRequest,
          error: syncErr?.message
        });
      }
    }

    await auditService.log({
      action: status === DOCUMENT_STATUS.VERIFIED ? AUDIT_ACTIONS.DOCUMENT_VERIFY : AUDIT_ACTIONS.DOCUMENT_REJECT,
      entity: AUDIT_ENTITIES.DOCUMENT,
      entityId: document._id,
      previousValues: previous,
      newValues: document.toJSON(),
      req
    });

    if (status === DOCUMENT_STATUS.NEEDS_REUPLOAD) {
      Promise.resolve().then(async () => {
        let resourceType = '';
        let resourceId = '';
        let serviceType = 'VISA';
        let applicationRef = '';
        let recipientEmail = '';
        let recipientPhone = '';
        let customerName = 'Traveller';

        if (document.application) {
          const app = await Application.findById(document.application).select('referenceNumber applicantName applicantEmail applicantPhone').lean();
          if (app) {
            resourceType = 'APPLICATION';
            resourceId = String(app._id);
            applicationRef = app.referenceNumber;
            customerName = app.applicantName || customerName;
            recipientEmail = app.applicantEmail || '';
            recipientPhone = app.applicantPhone || '';
          }
        } else if (document.documentationRequest) {
          const dReq = await DocumentationRequest.findById(document.documentationRequest).select('requestId serviceTitle applicant').lean();
          if (dReq) {
            resourceType = 'DOCUMENTATION_REQUEST';
            resourceId = String(dReq._id);
            serviceType = 'DOCUMENTATION';
            applicationRef = dReq.requestId;
            customerName = dReq.applicant?.name || customerName;
            recipientEmail = dReq.applicant?.email || '';
            recipientPhone = dReq.applicant?.phone || '';
          }
        } else if (document.dummyTicketRequest) {
          const dt = await DummyTicketRequest.findById(document.dummyTicketRequest).select('requestId contact').lean();
          if (dt) {
            resourceType = 'DUMMY_TICKET_REQUEST';
            resourceId = String(dt._id);
            serviceType = 'DUMMY_TICKET';
            applicationRef = dt.requestId;
            recipientEmail = dt.contact?.email || '';
            recipientPhone = dt.contact?.phone || '';
          }
        }

        if (resourceId) {
          await notificationService.dispatchEvent({
            event: NOTIFICATION_EVENTS.DOCUMENT_REUPLOAD_REQUIRED,
            serviceType,
            resourceType,
            resourceId,
            applicationRef,
            recipientEmail,
            recipientPhone,
            variables: { customerName, applicationId: applicationRef, serviceName: serviceType === 'DOCUMENTATION' ? 'Documentation Service' : serviceType === 'DUMMY_TICKET' ? 'Flight Reservation' : 'Visa Application', applicationStatus: 'NEEDS_REUPLOAD' },
            contextKey: `reupload:${document._id}`
          });
        }
      }).catch(() => {});
    }

    return document;
  }
}

export const documentService = new DocumentService();
export default documentService;
