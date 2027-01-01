import crypto from 'crypto';
import mongoose from 'mongoose';
import { Application } from '../models/Application.js';
import { Visa } from '../models/Visa.js';
import { Country } from '../models/Country.js';
import { Document } from '../models/Document.js';
import { Payment } from '../models/Payment.js';
import { Feedback } from '../models/Feedback.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/apiError.js';
import { siteSettingsService } from './siteSettings.service.js';
import { notificationService } from './notification.service.js';
import { NOTIFICATION_EVENTS } from '../constants/notifications.js';
import {
  APPLICATION_STATUS,
  REQUIRED_ACTION,
  PAYMENT_STATUS,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE,
  DOCUMENT_STATUS,
  DOCUMENT_CATEGORY,
  CORRECTION_REQUEST_STATUS,
  ISSUANCE_OUTCOME,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  canTransitionApplicationStatus
} from '../constants/statuses.js';
import {
  getAuthoritativeStageAmount,
  evaluatePaymentSatisfaction,
  verifyPaymentSatisfactionWithRecord,
  assertPaymentSatisfiedWithRecord
} from '../constants/paymentPolicy.js';
import { auditService } from './audit.service.js';
import { applicationDraftService } from './applicationDraft.service.js';
import { escapeRegex } from '../utils/sanitize.js';
import { ROLES } from '../constants/roles.js';
import {
  validatePassportDates,
  validatePassportIssueDate,
  validateDateOfBirth,
  validateMinimumPassportValidity,
  validateAgeEligibility
} from '../utils/dateValidator.js';
import { storageService } from './storage.service.js';
import {
  documentService,
  inferDocumentMetadataFromKey,
  resolveUploadSessionToken,
  resolveCheckoutSessionId,
  hashUploadSessionToken,
  isAdminUser
} from './document.service.js';
import { logger } from '../utils/logger.js';
import { verificationService } from './verification.service.js';
import { validatePhone, canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validateName, validateFirstName, validateLastName } from '../utils/nameValidator.js';

function _isConditionalRequirementActive(reqDoc, context = {}) {
  if (!reqDoc || typeof reqDoc !== 'object') return true;
  const cond = String(reqDoc.conditionalOn || reqDoc.condition || '').trim().toLowerCase();
  if (!cond) return true;
  if (cond === 'previousvisarefusal' || cond === 'previous_visa_refusal' || cond === 'refusal') {
    return Boolean(context.previousVisaRefusal);
  }
  return true;
}

function _isSharedRequirement(reqDoc) {
  if (!reqDoc || typeof reqDoc !== 'object') return false;
  const scope = String(reqDoc.scope || '').trim().toUpperCase();
  return Boolean(reqDoc.shared === true || scope === 'APPLICATION' || scope === 'SHARED' || scope === 'SHARED_APPLICATION');
}

function isDocumentFulfilled(reqDoc, uploadedDocs, context = {}) {
  if (!reqDoc) return true;
  if (typeof reqDoc === 'object' && reqDoc !== null) {
    if (reqDoc.required === false || reqDoc.isRequired === false) {
      return true;
    }
    if (!_isConditionalRequirementActive(reqDoc, context)) {
      return true;
    }
  }

  const reqKey = typeof reqDoc === 'object' && reqDoc !== null
    ? String(reqDoc.id || reqDoc.requirementKey || '').toLowerCase().trim()
    : '';
  const rawTitle = typeof reqDoc === 'object' && reqDoc !== null
    ? (reqDoc.title || reqDoc.name || '')
    : String(reqDoc || '');
  const reqLower = rawTitle.toLowerCase().trim();
  if (!reqLower && !reqKey) return true;

  return uploadedDocs.some((doc) => {
    const docReqKey = String(doc.requirementKey || '').toLowerCase().trim();
    const typeLower = String(doc.documentType || '').toLowerCase().trim();
    const nameLower = String(doc.name || '').toLowerCase().trim();
    const origLower = String(doc.originalFilename || '').toLowerCase().trim();

    const reqIsPhoto = reqKey.includes('photo') || reqLower.includes('photo') || reqLower.includes('photograph');
    const docIsPhoto = docReqKey.includes('photo') || typeLower.includes('photo') || typeLower.includes('photograph') || origLower.includes('photo');

    // Photographs / Photos (evaluate strictly before generic substring rules so 'passport' never matches 'passport size photo')
    if (reqIsPhoto) {
      return docIsPhoto;
    }

    if (reqKey && docReqKey && reqKey === docReqKey) return true;

    // 1. Exact or mutual containment match (require minimum descriptive token length >= 4)
    if (reqLower && (typeLower === reqLower || nameLower === reqLower)) return true;
    if (reqLower && typeLower.length >= 4 && reqLower.includes(typeLower) && !(reqLower.includes('passport') && docIsPhoto)) return true;
    if (reqLower.length >= 4 && typeLower && typeLower.includes(reqLower) && !(reqLower.includes('passport') && docIsPhoto)) return true;

    // 3. Passports / Scans (must never be satisfied by a photograph)
    if (
      reqLower.includes('passport') &&
      !docIsPhoto &&
      (typeLower.includes('passport') || origLower.includes('passport') || docReqKey === 'passport')
    ) {
      return true;
    }

    // 4. Financial proof / Bank statements / Income tax
    if (
      (reqLower.includes('fund') || reqLower.includes('bank') || reqLower.includes('tax') || reqLower.includes('statement') || reqLower.includes('investment')) &&
      (typeLower.includes('fund') || typeLower.includes('bank') || typeLower.includes('tax') || typeLower.includes('statement') || typeLower.includes('investment') || typeLower.includes('financial'))
    ) {
      return true;
    }

    // 5. Cover letter
    if (
      (reqLower.includes('cover') || reqLower.includes('letter')) &&
      (typeLower.includes('cover') || typeLower.includes('letter'))
    ) {
      return true;
    }

    // 6. Travel details / tickets / itinerary
    if (
      (reqLower.includes('travel') || reqLower.includes('ticket') || reqLower.includes('flight') || reqLower.includes('itinerary')) &&
      (typeLower.includes('travel') || typeLower.includes('ticket') || typeLower.includes('flight') || typeLower.includes('itinerary'))
    ) {
      return true;
    }

    return false;
  });
}

function findMissingRequiredDocuments(reqDocs = [], travellers = [], uploadedDocs = [], context = {}) {
  if (!Array.isArray(reqDocs) || reqDocs.length === 0) return [];
  const missing = [];
  const activeTravellers = Array.isArray(travellers) && travellers.length > 0
    ? travellers
    : [{ travellerId: 'trav_1', name: 'Primary Traveller' }];

  for (const r of reqDocs) {
    if (typeof r === 'object' && r !== null) {
      if (r.required === false || r.isRequired === false) continue;
      if (!_isConditionalRequirementActive(r, context)) continue;
    }
    const label = typeof r === 'object' && r !== null
      ? (r.title || r.name || 'Required Document')
      : String(r);

    if (_isSharedRequirement(r)) {
      if (!isDocumentFulfilled(r, uploadedDocs, context)) {
        missing.push(label);
      }
      continue;
    }

    for (const [idx, trav] of activeTravellers.entries()) {
      const travId = trav.travellerId || `trav_${idx + 1}`;
      const applicableDocs = uploadedDocs.filter((doc) => {
        if (doc.documentCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION || doc.travellerId === 'SHARED') {
          return true;
        }
        if (Array.isArray(doc.applicableTravellerIds) && doc.applicableTravellerIds.includes(travId)) {
          return true;
        }
        if (activeTravellers.length === 1 && !doc.travellerId) {
          return true;
        }
        return doc.travellerId === travId;
      });
      if (!isDocumentFulfilled(r, applicableDocs, context)) {
        missing.push(
          activeTravellers.length > 1
            ? `${label} (Traveller ${idx + 1}: ${trav.name || travId})`
            : label
        );
      }
    }
  }
  return missing;
}

class ApplicationService {
  /**
   * Generates a unique human-friendly application reference number (e.g. MV-482910)
   */
  async _generateUniqueReference() {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const randomSixDigits = crypto.randomInt(100000, 1000000);
      const reference = `MV-${randomSixDigits}`;
      const found = await Application.findOne({ referenceNumber: reference });
      if (!found) return reference;
    }
    throw ApiError.internal('Unable to allocate a unique application reference. Please try again.');
  }

  /**
   * Collects document items referenced in application submission payload for strict ownership verification
   */
  _collectSubmissionDocumentItems(data, primaryTraveller, travellers) {
    const items = [];
    const seen = new Set();
    const travDocs = primaryTraveller?.docs || {};
    const validTravIds = new Set(
      (Array.isArray(travellers) ? travellers : []).map((t, i) => t.travellerId || `trav_${i + 1}`)
    );

    const addItem = (key, metaObj) => {
      const cleanKey = key ? String(key).trim() : '';
      if (!cleanKey || seen.has(cleanKey)) return;
      seen.add(cleanKey);
      items.push({ storageKey: cleanKey, ...metaObj });
    };

    const frontKey =
      data.passportOcr?.frontStorageKey ||
      travDocs?.passport?.frontStorageKey ||
      (travDocs?.passport?.storageKey && !travDocs?.passport?.backStorageKey ? travDocs.passport.storageKey : null);
    if (frontKey) {
      const meta = inferDocumentMetadataFromKey(frontKey, 'passport_front');
      addItem(frontKey, {
        travellerId: primaryTraveller?.travellerId || 'trav_1',
        documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
        requirementKey: 'passport',
        documentType: 'PASSPORT_FRONT',
        name: 'Passport Front & Back Scan',
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        status: DOCUMENT_STATUS.PENDING
      });
    }

    const backKey = data.passportOcr?.backStorageKey || travDocs?.passport?.backStorageKey;
    if (backKey) {
      const meta = inferDocumentMetadataFromKey(backKey, 'passport_back');
      addItem(backKey, {
        travellerId: primaryTraveller?.travellerId || 'trav_1',
        documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
        requirementKey: 'passport_back',
        documentType: 'PASSPORT_BACK',
        name: 'Passport Back Page',
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        status: DOCUMENT_STATUS.PENDING
      });
    }

    const photoKey =
      data.passportPhoto?.storageKey ||
      data.passportOcr?.photoStorageKey ||
      travDocs?.passport_photo?.storageKey ||
      travDocs?.photograph?.storageKey ||
      travDocs?.photo?.storageKey;
    if (photoKey) {
      const meta = inferDocumentMetadataFromKey(photoKey, 'passport_photo');
      addItem(photoKey, {
        travellerId: primaryTraveller?.travellerId || 'trav_1',
        documentCategory: DOCUMENT_CATEGORY.TRAVELLER,
        requirementKey: 'passport_photo',
        documentType: 'PASSPORT_PHOTO',
        name: 'Passport Size Photo',
        originalFilename: data.passportPhoto?.originalFilename || meta.originalFilename,
        mimeType: data.passportPhoto?.mimeType || meta.mimeType,
        status: DOCUMENT_STATUS.PENDING
      });
    }

    if (Array.isArray(data.documents)) {
      data.documents.forEach((doc, idx) => {
        if (doc?.storageKey) {
          const isSharedDoc =
            doc.documentCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION ||
            String(doc.scope || '').toUpperCase() === 'APPLICATION' ||
            doc.shared === true ||
            doc.travellerId === 'SHARED';
          const docTravId = isSharedDoc
            ? 'SHARED'
            : (doc.travellerId || (travellers[0]?.travellerId || 'trav_1'));

          if (!isSharedDoc && validTravIds.size > 0 && !validTravIds.has(docTravId)) {
            throw ApiError.badRequest(`Document '${doc.name || doc.documentType || doc.storageKey}' references an unknown traveller.`);
          }

          const meta = inferDocumentMetadataFromKey(doc.storageKey, `document_${idx + 1}`);
          addItem(doc.storageKey, {
            travellerId: docTravId,
            documentCategory: isSharedDoc ? DOCUMENT_CATEGORY.SHARED_APPLICATION : DOCUMENT_CATEGORY.TRAVELLER,
            requirementKey: doc.requirementKey || '',
            documentType: doc.documentType || doc.name || `Document ${idx + 1}`,
            name: doc.name || doc.documentType || `Document ${idx + 1}`,
            originalFilename: doc.originalFilename || doc.name || meta.originalFilename,
            mimeType: doc.mimeType || meta.mimeType,
            status: DOCUMENT_STATUS.PENDING
          });
        }
      });
    }

    if (Array.isArray(travellers)) {
      travellers.forEach((trav, tIdx) => {
        const travId = trav.travellerId || `trav_${tIdx + 1}`;
        if (trav?.docs && typeof trav.docs === 'object') {
          Object.entries(trav.docs).forEach(([docKeyName, docVal]) => {
            if (!docVal || typeof docVal !== 'object') return;
            const isSharedDoc =
              docVal.documentCategory === DOCUMENT_CATEGORY.SHARED_APPLICATION ||
              String(docVal.scope || '').toUpperCase() === 'APPLICATION' ||
              docVal.shared === true;
            ['storageKey', 'frontStorageKey', 'backStorageKey'].forEach((field) => {
              if (docVal[field]) {
                const meta = inferDocumentMetadataFromKey(docVal[field], docKeyName);
                const inferredType = field === 'frontStorageKey'
                  ? 'PASSPORT_FRONT'
                  : (field === 'backStorageKey' ? 'PASSPORT_BACK' : (docVal.documentType || docKeyName));
                addItem(docVal[field], {
                  travellerId: isSharedDoc ? 'SHARED' : travId,
                  documentCategory: isSharedDoc ? DOCUMENT_CATEGORY.SHARED_APPLICATION : DOCUMENT_CATEGORY.TRAVELLER,
                  requirementKey: docVal.requirementKey || docKeyName,
                  documentType: inferredType,
                  name: docVal.name || docKeyName,
                  originalFilename: docVal.originalFilename || meta.originalFilename,
                  mimeType: docVal.mimeType || meta.mimeType,
                  status: DOCUMENT_STATUS.PENDING
                });
              }
            });
          });
        }
      });
    }

    return items;
  }

  /**
   * Verifies that all referenced storageKeys belong to caller's upload session, checkout context, or owned application before finalizing
   */
  async _assertSubmissionDocumentsAuthorized({
    items,
    customerUser,
    existingApplication = null,
    uploadSessionToken = '',
    checkoutSessionId = ''
  }) {
    if (!items || items.length === 0) return;

    const sessionHash = hashUploadSessionToken(uploadSessionToken);
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const now = new Date();

    for (const item of items) {
      const key = item.storageKey;
      const doc = await Document.findOne({ storageKey: key, isDeleted: false });
      if (!doc) {
        throw ApiError.forbidden(`Document '${item.documentType || key}' does not match any verified upload session.`);
      }

      if (doc.application) {
        const docAppId = doc.application.toString();
        const matchesExistingApp = existingApplication && existingApplication._id.toString() === docAppId;
        const ownerMatch = !doc.customer || doc.customer.toString() === customerUser._id.toString();
        if (!matchesExistingApp || !ownerMatch) {
          throw ApiError.forbidden(`Cross-application document reference rejected for '${item.documentType || key}'.`);
        }
        continue;
      }

      // Enforce checkout session context isolation if staged upload was bound to a checkout draft
      if (doc.checkoutSessionId && doc.checkoutSessionId !== cleanCheckoutSessionId) {
        throw ApiError.forbidden(`Document '${item.documentType || key}' is bound to a different application checkout session.`);
      }

      // Staged document
      if (doc.customer) {
        if (doc.customer.toString() !== customerUser._id.toString()) {
          throw ApiError.forbidden(`Document '${item.documentType || key}' belongs to another customer.`);
        }
        continue;
      }

      if (!sessionHash || !doc.stagingSessionHash || doc.stagingSessionHash !== sessionHash || !doc.stagingExpiresAt || now > new Date(doc.stagingExpiresAt)) {
        throw ApiError.forbidden(`Document upload session expired or unauthorized for '${item.documentType || key}'.`);
      }
    }
  }

  /**
   * Finalize visa application exclusively for an authenticated customer after OTP verification
   * Calculates payable amount and permanently freezes pricing snapshot from database
   */
  async createApplication(data, customerUser = null, req = null) {
    if (!customerUser) {
      throw ApiError.unauthorized('Customer authentication is required to submit a visa application.');
    }

    const isCustomer = customerUser.role === ROLES.CUSTOMER;
    const isAdmin = isAdminUser(customerUser);
    if (!isCustomer && !isAdmin) {
      throw ApiError.forbidden('Unauthorized account role for visa application submission.');
    }

    const checkoutSessionId = String(data.checkoutSessionId || resolveCheckoutSessionId(req) || '').trim();
    const uploadSessionToken = String(data.uploadSessionToken || resolveUploadSessionToken(req) || '').trim();

    // Reject client attempts to forge DRAFT / ADMIN statuses via submission endpoint
    if (data.status && data.status === APPLICATION_STATUS.DRAFT) {
      throw ApiError.badRequest('Draft bypass is disabled; complete OTP verification to finalize your application.');
    }

    // 0. Idempotent checkout finalization check: recover cleanly if customer already created this checkoutSessionId
    //    AND heal any staged documents that were interrupted before all documents finished linking.
    if (checkoutSessionId) {
      const existingByCheckout = await Application.findOne({
        customer: customerUser._id,
        checkoutSessionId,
        isDeleted: false
      });
      if (existingByCheckout) {
        const retryTravellers = Array.isArray(data.travellers) && data.travellers.length > 0
          ? data.travellers
          : (existingByCheckout.travellers || []);
        const retryPrimary = retryTravellers[0] || {};
        const retryItems = this._collectSubmissionDocumentItems(data, retryPrimary, retryTravellers);
        const retryEmail = String(
          retryPrimary?.email || data.applicantEmail || customerUser?.email || ''
        ).trim().toLowerCase();
        const retryToken = data.verificationToken ? String(data.verificationToken).trim() : '';

        let retryLockRecord = null;
        if (retryEmail && retryToken) {
          const alreadyConsumed = await verificationService.hasConsumedVerificationToken({
            target: retryEmail,
            type: 'EMAIL',
            verificationToken: retryToken,
            purpose: 'CHECKOUT_OTP',
            checkoutSessionId
          });
          if (!alreadyConsumed) {
            retryLockRecord = await verificationService.acquireVerificationTokenLock({
              target: retryEmail,
              type: 'EMAIL',
              verificationToken: retryToken,
              purpose: 'CHECKOUT_OTP',
              checkoutSessionId
            });
            if (!retryLockRecord) {
              throw ApiError.conflict('Your checkout verification is currently in progress. Please retry shortly.');
            }
          }
        }

        try {
          if (retryItems.length > 0) {
            await this._assertSubmissionDocumentsAuthorized({
              items: retryItems,
              customerUser,
              existingApplication: existingByCheckout,
              uploadSessionToken,
              checkoutSessionId
            });
            await documentService.claimAndLinkStagedDocuments({
              application: existingByCheckout,
              customerUser,
              uploadSessionToken,
              checkoutSessionId,
              items: retryItems
            });
          }
          if (retryLockRecord) {
            await verificationService.assertLockOwnership(
              retryLockRecord,
              'Checkout verification lock ownership was superseded during recovery. Please retry.'
            );
            const committed = await verificationService.commitVerificationTokenLock({ lockRecord: retryLockRecord });
            if (!committed) {
              throw ApiError.conflict('Verification lock could not be finalized during recovery.');
            }
          }
        } catch (retryErr) {
          if (retryLockRecord) {
            await verificationService.releaseVerificationTokenLock(retryLockRecord).catch(() => {});
          }
          throw retryErr;
        }
        return this.getApplicationById(existingByCheckout._id, customerUser);
      }
    }

    // 1. Resolve Visa from DB
    const visaIdentifier = data.visaId || data.countryId || data.visa;
    if (!visaIdentifier) throw ApiError.badRequest('Visa reference is required');

    let visa = null;
    if (mongoose.Types.ObjectId.isValid(visaIdentifier)) {
      visa = await Visa.findOne({ _id: visaIdentifier, isDeleted: false }).populate('country');
    }
    if (!visa) {
      const safeId = escapeRegex(String(visaIdentifier));
      visa = await Visa.findOne({
        $or: [
          { slug: String(visaIdentifier).toLowerCase() },
          { displayName: { $regex: new RegExp(`^${safeId}$`, 'i') } }
        ],
        isDeleted: false
      }).populate('country');
    }

    if (!visa || !visa.isActive || visa.isDeleted) {
      throw ApiError.badRequest(`Visa product '${visaIdentifier}' is inactive or does not exist`);
    }

    const country = visa.country;
    if (!country || !country.isActive || country.isDeleted) {
      throw ApiError.badRequest('Destination country for this visa is inactive or does not exist');
    }

    // Ensure total travellers bounded safely (1..8)
    if (Array.isArray(data.travellers) && data.travellers.length > 8) {
      throw ApiError.badRequest('A maximum of 8 travellers is supported per application.');
    }

    // 2. Validate travellers list
    const travellers = Array.isArray(data.travellers) && data.travellers.length > 0
      ? data.travellers.map((t, idx) => ({
          travellerId: t.travellerId || `trav_${idx + 1}`,
          name: t.name || `${t.firstName || ''} ${t.lastName || ''}`.trim() || 'Applicant',
          firstName: t.firstName || (t.name ? t.name.split(' ')[0] : ''),
          lastName: t.lastName || (t.name ? t.name.split(' ').slice(1).join(' ') : ''),
          email: t.email || data.applicantEmail || customerUser?.email || '',
          phone: t.phone || data.applicantPhone || customerUser?.phone || '',
          passportNumber: (t.passportNumber && t.passportNumber !== 'Pending' && t.passportNumber !== '—') ? t.passportNumber.trim() : '',
          placeOfIssue: (t.placeOfIssue && t.placeOfIssue !== '—') ? t.placeOfIssue.trim() : '',
          issueDate: (t.issueDate && t.issueDate !== '—') ? t.issueDate.trim() : '',
          expiryDate: (t.expiryDate && t.expiryDate !== '—') ? t.expiryDate.trim() : '',
          nationality: t.nationality || 'Indian',
          dob: (t.dob && t.dob !== '—') ? t.dob.trim() : '',
          gender: (t.gender && t.gender !== '—') ? t.gender : 'Male',
          fatherName: t.fatherName ? String(t.fatherName).trim() : '',
          motherName: t.motherName ? String(t.motherName).trim() : '',
          spouseName: t.spouseName ? String(t.spouseName).trim() : '',
          address: t.address ? String(t.address).trim() : '',
          fileNumber: t.fileNumber ? String(t.fileNumber).trim() : ''
        }))
      : [
          {
            travellerId: 'trav_1',
            name: data.applicantName || customerUser?.name || 'Applicant',
            firstName: customerUser?.firstName || '',
            lastName: customerUser?.lastName || '',
            email: data.applicantEmail || customerUser?.email || '',
            phone: data.applicantPhone || customerUser?.phone || '',
            passportNumber: (data.passportNumber && data.passportNumber !== 'Pending' && data.passportNumber !== '—') ? data.passportNumber.trim() : '',
            placeOfIssue: (data.placeOfIssue && data.placeOfIssue !== '—') ? data.placeOfIssue.trim() : '',
            issueDate: (data.issueDate && data.issueDate !== '—') ? data.issueDate.trim() : '',
            expiryDate: (data.expiryDate && data.expiryDate !== '—') ? data.expiryDate.trim() : '',
            nationality: data.nationality || 'Indian',
            dob: (data.dob && data.dob !== '—') ? data.dob.trim() : '',
            gender: (data.gender && data.gender !== '—') ? data.gender : 'Male',
            fatherName: '',
            motherName: '',
            spouseName: '',
            address: '',
            fileNumber: ''
          }
        ];

    // 2.2 Strict Name Validation for Travellers
    for (const [idx, t] of travellers.entries()) {
      if (t.name) {
        const nameCheck = validateName(t.name);
        if (!nameCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1}: ${nameCheck.error}`);
        }
      }
      if (t.firstName) {
        const fnCheck = validateFirstName(t.firstName);
        if (!fnCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1} first name: ${fnCheck.error}`);
        }
      }
      if (t.lastName) {
        const lnCheck = validateLastName(t.lastName);
        if (!lnCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1} last name: ${lnCheck.error}`);
        }
      }
    }

    // 2.5 Strict Passport Dates, Expiry, Validity & Age Eligibility Validation for Travellers
    for (const [idx, t] of travellers.entries()) {
      if (t.dob) {
        const dobCheck = validateDateOfBirth(t.dob);
        if (!dobCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1}: ${dobCheck.error}`);
        }
        if (visa.minimumAge != null || visa.maximumAge != null) {
          const ageCheck = validateAgeEligibility(t.dob, visa.minimumAge, visa.maximumAge);
          if (!ageCheck.isValid) {
            throw ApiError.badRequest(`Traveller ${idx + 1}: ${ageCheck.error}`);
          }
        }
      }
      if (t.issueDate) {
        const issueCheck = validatePassportIssueDate(t.issueDate);
        if (!issueCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1}: ${issueCheck.error}`);
        }
      }
      if (t.issueDate && t.expiryDate) {
        const dateCheck = validatePassportDates(t.issueDate, t.expiryDate);
        if (!dateCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1}: ${dateCheck.error}`);
        }
      }
      if (t.expiryDate && visa.passportValidityRequiredMonths > 0) {
        const validityCheck = validateMinimumPassportValidity(t.expiryDate, visa.passportValidityRequiredMonths);
        if (!validityCheck.isValid) {
          throw ApiError.badRequest(`Traveller ${idx + 1}: ${validityCheck.error}`);
        }
      }
    }

    const additionalInformation = typeof data.additionalInformation === 'string'
      ? data.additionalInformation.trim()
      : '';

    const previousVisaRefusal = Boolean(data.previousVisaRefusal);
    const previousVisaRefusalCountry = data.previousVisaRefusalCountry
      ? String(data.previousVisaRefusalCountry).trim()
      : (country.name || '');
    const previousVisaRefusalReason = typeof data.previousVisaRefusalReason === 'string'
      ? data.previousVisaRefusalReason.trim()
      : '';

    if (previousVisaRefusal && !previousVisaRefusalReason) {
      throw ApiError.badRequest('Please explain the reason for your previous visa refusal.');
    }

    const travellerCount = travellers.length;

    // 3. SECURE BACKEND PRICING CALCULATION (Permanent Snapshot; never coerce missing pricing to 0)
    if (
      visa.governmentFee === undefined ||
      visa.governmentFee === null ||
      typeof visa.governmentFee !== 'number' ||
      Number.isNaN(visa.governmentFee) ||
      visa.governmentFee < 0 ||
      visa.serviceFee === undefined ||
      visa.serviceFee === null ||
      typeof visa.serviceFee !== 'number' ||
      Number.isNaN(visa.serviceFee) ||
      visa.serviceFee < 0
    ) {
      throw ApiError.badRequest('Visa pricing configuration is missing or invalid for this offering.');
    }

    const governmentFee = Number(visa.governmentFee);
    const serviceFee = Number(visa.serviceFee);
    const totalGovernmentFee = Math.round(governmentFee * travellerCount);
    const totalServiceFee = Math.round(serviceFee * travellerCount);
    const totalAmountPerPerson = governmentFee + serviceFee;
    const totalAmount = totalGovernmentFee + totalServiceFee;
    const currency = visa.currency || 'INR';

    const pricingSnapshot = {
      governmentFee,
      serviceFee,
      totalGovernmentFee,
      totalServiceFee,
      totalAmountPerPerson,
      travellerCount,
      totalAmount,
      currency
    };

    const isZeroGovFee = totalGovernmentFee === 0;
    const isZeroServiceFee = totalServiceFee === 0;
    const initialGovPaymentStatus = isZeroGovFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING;
    const initialServicePaymentStatus = isZeroServiceFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING;
    const initialPaymentStatus = isZeroGovFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING;

    // 3.5 Format validation on primary applicant contact info
    const primaryTraveller = travellers[0];
    const applicantPhone = primaryTraveller?.phone || data.applicantPhone || customerUser?.phone || '';
    const applicantEmail = primaryTraveller?.email || data.applicantEmail || customerUser?.email || '';

    const emailCheck = validateEmail(applicantEmail);
    if (!emailCheck.isValid) {
      throw ApiError.badRequest(emailCheck.error || 'A valid email address is required.');
    }

    const phoneCheck = validatePhone(applicantPhone, {
      nationality: primaryTraveller?.nationality || 'Indian',
      country: country?.name || 'India'
    });
    if (!phoneCheck.isValid) {
      throw ApiError.badRequest(phoneCheck.error || 'A valid 10-digit Indian mobile number is required.');
    }

    // Zero-gov-fee apps advance immediately into eligible admin review once docs & OTP pass
    const initialStatus = isZeroGovFee
      ? APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW
      : APPLICATION_STATUS.APPLICATION_RECEIVED;

    // 4. Validate OTP / verificationToken readiness BEFORE locking or mutating state
    const otpCode = data.otp ? String(data.otp).trim() : '';
    let verificationToken = data.verificationToken ? String(data.verificationToken).trim() : '';

    if (!otpCode && !verificationToken) {
      throw ApiError.badRequest('Mobile number OTP verification is required to submit your visa application.');
    }

    if (!otpCode && !checkoutSessionId) {
      throw ApiError.badRequest('Checkout session identifier is required for verification token submission.');
    }

    // 5. Block unauthorized overwrite of existing applications; allow safe update ONLY for same unpaid owner
    const clientRef = data.applicationId || data.id;
    let application = null;
    if (clientRef && typeof clientRef === 'string' && clientRef.trim()) {
      const cleanRef = clientRef.trim().toUpperCase();
      const matched = await Application.findOne({ referenceNumber: cleanRef });
      if (matched) {
        if (matched.isDeleted) {
          throw ApiError.forbidden('Specified application reference is unavailable.');
        }
        const matchedOwnerId = matched.customer?._id ? matched.customer._id.toString() : matched.customer?.toString();
        if (!matchedOwnerId || matchedOwnerId !== customerUser._id.toString()) {
          throw ApiError.forbidden('You do not have permission to modify this application.');
        }
        if (
          matched.paymentStatus === PAYMENT_STATUS.SUCCESS ||
          matched.governmentPaymentStatus === PAYMENT_STATUS.SUCCESS ||
          matched.status !== APPLICATION_STATUS.APPLICATION_RECEIVED
        ) {
          throw ApiError.conflict('Paid or active applications cannot be overwritten.');
        }
        application = matched;
      }
    }

    // 5.1 Pre-authorize ALL referenced documents BEFORE locking OTP or persisting Application
    // Preserve raw per-traveller docs maps (stripped from normalized Mongoose subdocs) so every traveller's staged uploads are checked and claimed
    const travellersForDocAttach = Array.isArray(data.travellers) && data.travellers.length > 0
      ? travellers.map((t, idx) => ({ ...t, docs: data.travellers[idx]?.docs }))
      : travellers;
    const docItemsToAttach = this._collectSubmissionDocumentItems(
      data,
      travellersForDocAttach[0] || primaryTraveller,
      travellersForDocAttach
    );
    await this._assertSubmissionDocumentsAuthorized({
      items: docItemsToAttach,
      customerUser,
      existingApplication: application,
      uploadSessionToken,
      checkoutSessionId
    });

    // Reject submission if any traveller supplied a rejected/INVALID photograph validation result
    if (Array.isArray(data.travellers)) {
      for (const [idx, t] of data.travellers.entries()) {
        const photoVal = t?.docs?.passport_photo?.validationResult || t?.docs?.photo?.validationResult;
        if (photoVal && (photoVal.status === 'INVALID' || photoVal.canContinue === false)) {
          throw ApiError.badRequest(
            `Traveller ${idx + 1}: Photograph did not pass quality validation. Please upload a clearer photograph.`
          );
        }
      }
    }

    // Server-side independent required-document completeness check across ALL travellers + shared docs
    const reqDocs = Array.isArray(visa.requiredDocuments) ? [...visa.requiredDocuments] : [];
    const hasPhotoRequirementEntry = reqDocs.some((r) => {
      const label = typeof r === 'string'
        ? r
        : `${r?.id || ''} ${r?.requirementKey || ''} ${r?.documentType || ''} ${r?.title || ''} ${r?.name || ''}`;
      return /photo|photograph|portrait/i.test(label);
    });
    const isPhotoMandatoryByConfig =
      visa.passportPhotoRequired !== false &&
      (visa.passportPhotoRequired === true || visa.photoRequirements?.required === true);

    if (isPhotoMandatoryByConfig && !hasPhotoRequirementEntry) {
      reqDocs.push({
        id: 'passport_photo',
        name: 'Passport Size Photo',
        documentType: 'PASSPORT_PHOTO',
        required: true
      });
    }

    if (reqDocs.length > 0) {
      const existingAppDocs = application
        ? await Document.find({ application: application._id, isDeleted: false })
        : [];
      const candidateDocs = [...existingAppDocs, ...docItemsToAttach];
      const missingDocs = findMissingRequiredDocuments(reqDocs, travellers, candidateDocs, {
        previousVisaRefusal
      });
      if (missingDocs.length > 0) {
        throw ApiError.badRequest(
          `Missing required documents: ${missingDocs.join(', ')}`,
          { missingDocuments: missingDocs }
        );
      }
    }

    // 5.2 Verify raw Email OTP if supplied, then acquire exclusive FINALIZING lock (released on transient error before app commit)
    const checkoutEmail = String(applicantEmail || customerUser?.email || '').trim().toLowerCase();
    if (!checkoutEmail) {
      throw ApiError.badRequest('A verified email address is required to submit your application.');
    }
    if (customerUser?.email && String(customerUser.email).trim().toLowerCase() !== checkoutEmail) {
      throw ApiError.badRequest('Checkout verification email must match your signed-in account email address.');
    }
    if (otpCode) {
      const verifyResult = await verificationService.verifyOtp({
        target: checkoutEmail,
        type: 'EMAIL',
        code: otpCode,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId,
        applicantPhone,
        currentUser: customerUser,
        req
      });
      if (!verifyResult || !verifyResult.isVerified || !verifyResult.verificationToken) {
        throw ApiError.badRequest('Invalid or expired email verification code.');
      }
      verificationToken = verifyResult.verificationToken;
    }

    const otpLockRecord = await verificationService.acquireVerificationTokenLock({
      target: checkoutEmail,
      type: 'EMAIL',
      verificationToken,
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId
    });
    if (!otpLockRecord) {
      throw ApiError.badRequest('Email verification is invalid, expired, or bound to a different email address or checkout session.');
    }

    let persistedNewApplication = false;
    try {
      if (application) {
        application.pricingSnapshot = pricingSnapshot;
        application.travellers = travellers;
        application.additionalInformation = additionalInformation;
        application.previousVisaRefusal = previousVisaRefusal;
        application.previousVisaRefusalCountry = previousVisaRefusalCountry;
        application.previousVisaRefusalReason = previousVisaRefusalReason;
        if (checkoutSessionId) application.checkoutSessionId = checkoutSessionId;
        if (data.passportOcr) application.passportOcr = data.passportOcr;
        if (data.passportPhoto) application.passportPhoto = data.passportPhoto;
        if (data.legalConsent && data.legalConsent.accepted) {
          application.legalConsent = {
            accepted: true,
            termsAccepted: Boolean(data.legalConsent.termsAccepted ?? true),
            privacyAccepted: Boolean(data.legalConsent.privacyAccepted ?? true),
            refundAccepted: Boolean(data.legalConsent.refundAccepted ?? true),
            dataProcessingAccepted: Boolean(data.legalConsent.dataProcessingAccepted ?? true),
            termsVersion: String(data.legalConsent.termsVersion || '1.0-draft'),
            privacyVersion: String(data.legalConsent.privacyVersion || '1.0-draft'),
            refundVersion: String(data.legalConsent.refundVersion || '1.0-draft'),
            acceptedAt: new Date(),
            acceptedIp: req?.ip || ''
          };
        }
        await application.save();
      } else {
        if (!(await verificationService.verifyLockOwnership(otpLockRecord))) {
          throw ApiError.conflict('Your checkout verification lock expired due to a delay. Please retry submitting.');
        }

        // Legal readiness gate applies to NEW unrestricted commercial submissions without invalidating existing applications or Stage 2 fees
        const legalPolicyState = await siteSettingsService.assertCommercialLegalReadiness();
        if (legalPolicyState.isUnrestrictedProduction && !data.legalConsent?.accepted) {
          throw ApiError.badRequest(
            'Explicit acceptance of published Terms & Conditions, Privacy Policy, and Refund Policy is required.'
          );
        }

        // Never adopt unverified client reference strings; always generate cryptographically random MV-XXXXXX server-side
        const referenceNumber = await this._generateUniqueReference();

        try {
          application = await Application.create({
            referenceNumber,
            customer: customerUser._id,
            checkoutSessionId,
            visa: visa._id,
            country: country._id,
            pricingSnapshot,
            travellers,
            additionalInformation,
            previousVisaRefusal,
            previousVisaRefusalCountry,
            previousVisaRefusalReason,
            status: initialStatus,
            requiredAction: REQUIRED_ACTION.NONE,
            paymentStatus: initialPaymentStatus,
            governmentPaymentStatus: initialGovPaymentStatus,
            servicePaymentStatus: initialServicePaymentStatus,
            adminMessage: isZeroGovFee
              ? 'Application submitted. No government fee payment required; documents queued for verification.'
              : 'Application received and awaiting government fee payment.',
            expectedCompletionDate: visa.guaranteedDate || '',
            timeline: [
              { stage: 'Application Submitted', completed: true, current: false, timestamp: new Date().toISOString() },
              { stage: 'Documents Verified', completed: false, current: isZeroGovFee, timestamp: '' },
              { stage: 'Application Processing', completed: false, current: false, timestamp: '' },
              { stage: 'Visa Issued', completed: false, current: false, timestamp: '' }
            ],
            passportOcr: data.passportOcr || {},
            passportPhoto: data.passportPhoto || {},
            legalConsent:
              data.legalConsent && data.legalConsent.accepted
                ? {
                    accepted: true,
                    termsAccepted: Boolean(data.legalConsent.termsAccepted ?? true),
                    privacyAccepted: Boolean(data.legalConsent.privacyAccepted ?? true),
                    refundAccepted: Boolean(data.legalConsent.refundAccepted ?? true),
                    dataProcessingAccepted: Boolean(data.legalConsent.dataProcessingAccepted ?? true),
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
                : null
          });
          persistedNewApplication = true;
        } catch (createErr) {
          // Concurrent duplicate submit race on (customer, checkoutSessionId) partial unique index
          if (createErr?.code === 11000 && checkoutSessionId) {
            await verificationService.assertLockOwnership(
              otpLockRecord,
              'Checkout verification lock ownership was superseded by another submission.'
            );
            const concurrentWinner = await Application.findOne({
              customer: customerUser._id,
              checkoutSessionId,
              isDeleted: false
            });
            if (concurrentWinner) {
              application = concurrentWinner;
            } else {
              throw createErr;
            }
          } else {
            throw createErr;
          }
        }
      }

      // Verify FINALIZING lock ownership before linking staged documents and consuming OTP
      await verificationService.assertLockOwnership(
        otpLockRecord,
        'Checkout verification lock ownership changed while processing. Please retry safely.'
      );

      // 6. Atomically claim and link authorized staged documents to this Application & Customer
      if (docItemsToAttach.length > 0) {
        await documentService.claimAndLinkStagedDocuments({
          application,
          customerUser,
          uploadSessionToken,
          checkoutSessionId,
          items: docItemsToAttach
        });
      }

      // 7. Confirm ownership persisted through document claiming and commit OTP consumption atomically
      await verificationService.assertLockOwnership(
        otpLockRecord,
        'Checkout verification lock ownership expired before final commit; aborting safely.'
      );
      const committed = await verificationService.commitVerificationTokenLock({ lockRecord: otpLockRecord });
      if (!committed) {
        throw ApiError.conflict('Verification lock could not be finalized; please retry cleanly.');
      }
    } catch (finalizeErr) {
      // Compensate on transient error: release OTP FINALIZING lock back to VERIFIED only for current owner
      await verificationService.releaseVerificationTokenLock(otpLockRecord).catch(() => {});
      if (persistedNewApplication && application?._id) {
        if (finalizeErr?.statusCode === 409 && !checkoutSessionId) {
          // Only soft-delete an uncommitted non-checkout draft on 409; checkoutSessionId applications may be adopted by a recovering superseding worker
          await Application.findOneAndUpdate(
            {
              _id: application._id,
              customer: customerUser._id,
              governmentPaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
            },
            { $set: { isDeleted: true } }
          ).catch(() => {});
        } else {
          logger.warn('Application created before staged document claim completed; recoverable via checkoutSessionId retry:', {
            applicationId: application._id.toString(),
            checkoutSessionId
          });
        }
      }
      throw finalizeErr;
    }

    await auditService.log({
      actor: customerUser._id,
      actorEmail: customerUser.email || customerUser.phone || 'customer',
      actorRole: customerUser.role,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      newValues: { referenceNumber: application.referenceNumber, pricingSnapshot, travellerCount, status: initialStatus },
      req
    });

    await applicationDraftService.markFinalizedByCheckout({
      customerId: customerUser._id,
      checkoutSessionId,
      referenceNumber: application.referenceNumber,
      guestToken: req?.cookies?.nimufly_draft_token || ''
    });

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.APPLICATION_RECEIVED,
      serviceType: 'VISA',
      resourceType: 'APPLICATION',
      resourceId: String(application._id),
      applicationRef: application.referenceNumber,
      recipientEmail: application.applicantEmail || customerUser.email || '',
      recipientPhone: application.applicantPhone || customerUser.phone || '',
      variables: {
        customerName: application.applicantName || customerUser.name || 'Traveller',
        applicationId: application.referenceNumber,
        destination: visa?.countryName || application.countryId || 'Destination',
        serviceName: visa?.visaType ? `${visa.countryName || ''} ${visa.visaType}`.trim() : 'Visa Application',
        applicationStatus: initialStatus
      },
      contextKey: 'created'
    });

    return this.getApplicationById(application._id, customerUser);
  }

  /**
   * Fetch applications with search, status filtering, and pagination
   */
  async getApplications({
    customerId = null,
    query = '',
    status = 'ALL',
    queue = 'all',
    page = 1,
    limit = 20,
    includeDeleted = false
  } = {}) {
    const filter = {};
    if (!includeDeleted) filter.isDeleted = false;
    if (customerId) filter.customer = customerId;

    if (status && status !== 'ALL' && status !== 'All') {
      filter.status = status;
    }

    const andClauses = [];
    if (queue === 'active') {
      filter.customer = filter.customer || { $ne: null };
      andClauses.push({
        $or: [
          { governmentPaymentStatus: PAYMENT_STATUS.SUCCESS },
          {
            governmentPaymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
            'pricingSnapshot.totalGovernmentFee': 0
          }
        ]
      });
    } else if (queue === 'unpaid') {
      andClauses.push({
        governmentPaymentStatus: { $nin: [PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.NO_PAYMENT_REQUIRED] },
        paymentStatus: { $nin: [PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.NO_PAYMENT_REQUIRED] }
      });
    } else if (queue === 'service_due') {
      filter.status = APPLICATION_STATUS.VISA_ISSUED;
      filter.servicePaymentStatus = PAYMENT_STATUS.PENDING;
    }

    if (query) {
      const q = escapeRegex(query.trim());
      andClauses.push({
        $or: [
          { referenceNumber: { $regex: q, $options: 'i' } },
          { 'travellers.name': { $regex: q, $options: 'i' } },
          { 'travellers.email': { $regex: q, $options: 'i' } },
          { 'travellers.passportNumber': { $regex: q, $options: 'i' } }
        ]
      });
    }

    if (andClauses.length === 1 && !filter.$or) {
      Object.assign(filter, andClauses[0]);
    } else if (andClauses.length > 0) {
      filter.$and = andClauses;
    }

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (cleanPage - 1) * cleanLimit;

    const [applications, total] = await Promise.all([
      Application.find(filter)
        .select('-__v -passportOcr')
        .populate('visa', 'title displayName visaType stayPeriod validity entryType processingTime governmentFee serviceFee currency')
        .populate('country', 'name displayName slug code flagEmoji flagUrl image')
        .populate('customer', 'name email phone')
        .populate({
          path: 'documents',
          match: { isDeleted: false },
          select: 'documentCategory documentType requirementKey travellerId applicableTravellerIds name originalFilename status mimeType fileSize rejectionReason'
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(cleanLimit)
        .lean(),
      Application.countDocuments(filter)
    ]);

    return {
      items: applications,
      pagination: {
        page: cleanPage,
        limit: cleanLimit,
        total,
        totalPages: Math.ceil(total / cleanLimit) || 1
      }
    };
  }

  /**
   * Find single application by Reference Number or MongoDB ObjectId
   */
  async getApplicationById(idOrRef, currentUser = null) {
    if (!currentUser) {
      throw ApiError.unauthorized('Authentication required to access application details');
    }
    if (!idOrRef) return null;
    const clean = String(idOrRef).trim();

    let query;
    if (mongoose.Types.ObjectId.isValid(clean)) {
      query = { _id: clean, isDeleted: false };
    } else {
      query = { referenceNumber: clean.toUpperCase(), isDeleted: false };
    }

    const application = await Application.findOne(query)
      .populate('visa', 'title displayName visaType stayPeriod validity entryType processingTime requiredDocuments')
      .populate('country', 'name displayName slug code flagEmoji flagUrl image')
      .populate('customer', 'name email phone')
      .populate({
        path: 'documents',
        match: { isDeleted: false }
      });

    if (!application) return null;

    if (!isAdminUser(currentUser)) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have access to this application');
      }
    }

    return application;
  }

  /**
   * Update application details (Customer editing unpaid app or Admin managing status/notes)
   */
  async updateApplication(idOrRef, updates, req = null) {
    const currentUser = req?.user || null;
    if (!currentUser) {
      throw ApiError.unauthorized('Authentication required to update application');
    }

    const application = await this.getApplicationById(idOrRef, currentUser);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    const isAdmin = isAdminUser(currentUser);
    const isCustomer = currentUser.role === ROLES.CUSTOMER;
    if (!isAdmin && !isCustomer) {
      throw ApiError.forbidden('You do not have permission to update this application');
    }

    if (!isAdmin) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();

      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to update this application');
      }

      const lockedStatuses = [
        APPLICATION_STATUS.PROCESSING,
        APPLICATION_STATUS.APPROVED,
        APPLICATION_STATUS.VISA_ISSUED,
        APPLICATION_STATUS.COMPLETED
      ];
      if (
        application.paymentStatus === PAYMENT_STATUS.SUCCESS ||
        application.governmentPaymentStatus === PAYMENT_STATUS.SUCCESS ||
        lockedStatuses.includes(application.status)
      ) {
        throw ApiError.badRequest('Application has already been submitted and paid for, and cannot be modified.');
      }
    }

    const previous = application.toJSON();
    let statusChanged = false;

    // 1. Customer editable fields: travellers & applicant details
    if (Array.isArray(updates.travellers) && updates.travellers.length > 0) {
      application.travellers = updates.travellers.map((t, idx) => ({
        travellerId: t.travellerId || `trav_${idx + 1}`,
        name: t.name || `${t.firstName || ''} ${t.lastName || ''}`.trim() || 'Applicant',
        firstName: t.firstName || '',
        lastName: t.lastName || '',
        email: t.email || '',
        phone: t.phone || '',
        passportNumber: t.passportNumber || '',
        placeOfIssue: t.placeOfIssue || '',
        issueDate: t.issueDate || '',
        expiryDate: t.expiryDate || '',
        nationality: t.nationality || 'Indian',
        dob: t.dob || '',
        gender: t.gender || 'Male',
        fatherName: t.fatherName || '',
        motherName: t.motherName || '',
        spouseName: t.spouseName || '',
        address: t.address || '',
        fileNumber: t.fileNumber || ''
      }));

      for (const t of application.travellers) {
        if (t.issueDate) {
          const issueCheck = validatePassportIssueDate(t.issueDate);
          if (!issueCheck.isValid) throw ApiError.badRequest(issueCheck.error);
        }
        if (t.dob) {
          const dobCheck = validateDateOfBirth(t.dob);
          if (!dobCheck.isValid) throw ApiError.badRequest(dobCheck.error);
          if (application.visa && typeof application.visa === 'object') {
            const ageCheck = validateAgeEligibility(t.dob, application.visa.eligibilityRules?.minAge, application.visa.eligibilityRules?.maxAge);
            if (!ageCheck.isValid) throw ApiError.badRequest(ageCheck.error);
          }
        }
        if (t.issueDate && t.expiryDate) {
          const dateCheck = validatePassportDates(t.issueDate, t.expiryDate);
          if (!dateCheck.isValid) {
            throw ApiError.badRequest(dateCheck.error);
          }
        }
        if (t.expiryDate) {
          const validityCheck = validateMinimumPassportValidity(t.expiryDate);
          if (!validityCheck.isValid) {
            throw ApiError.badRequest(validityCheck.error);
          }
        }
      }

      // Recalculate pricing snapshot if traveller count changed
      const newCount = application.travellers.length;
      if (application.pricingSnapshot && application.pricingSnapshot.travellerCount !== newCount) {
        const perPerson = application.pricingSnapshot.totalAmountPerPerson;
        const gov = application.pricingSnapshot.governmentFee || 0;
        const srv = application.pricingSnapshot.serviceFee || 0;
        application.pricingSnapshot.travellerCount = newCount;
        application.pricingSnapshot.totalGovernmentFee = Math.round(gov * newCount);
        application.pricingSnapshot.totalServiceFee = Math.round(srv * newCount);
        application.pricingSnapshot.totalAmount = perPerson * newCount;
      }
    }

    if (updates.additionalInformation !== undefined) {
      application.additionalInformation = typeof updates.additionalInformation === 'string'
        ? updates.additionalInformation.trim()
        : '';
    }
    if (updates.previousVisaRefusal !== undefined) {
      application.previousVisaRefusal = Boolean(updates.previousVisaRefusal);
    }
    if (updates.previousVisaRefusalCountry !== undefined) {
      application.previousVisaRefusalCountry = String(updates.previousVisaRefusalCountry).trim();
    }
    if (updates.previousVisaRefusalReason !== undefined) {
      application.previousVisaRefusalReason = String(updates.previousVisaRefusalReason).trim();
    }
    if (application.previousVisaRefusal && !application.previousVisaRefusalReason) {
      throw ApiError.badRequest('Please explain the reason for your previous visa refusal.');
    }

    // 2. Admin editable fields (strictly restricted to verified Admin/SuperAdmin)
    if (isAdmin) {
      if (updates.status && updates.status !== application.status) {
        const protectedStatuses = [
          APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
          APPLICATION_STATUS.PROCESSING,
          APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED,
          APPLICATION_STATUS.APPROVED,
          APPLICATION_STATUS.VISA_ISSUED,
          APPLICATION_STATUS.COMPLETED
        ];
        const govCheck = await verifyPaymentSatisfactionWithRecord({
          PaymentModel: Payment,
          resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
          resourceDoc: application,
          stage: PAYMENT_STAGE.GOVERNMENT_FEE
        });
        if (protectedStatuses.includes(updates.status) && !govCheck.satisfied) {
          throw ApiError.badRequest(`Cannot advance application to '${updates.status}' until government fee payment is verified.`);
        }

        if (!canTransitionApplicationStatus(application.status, updates.status)) {
          throw ApiError.badRequest(
            `Invalid status transition from '${application.status}' to '${updates.status}'.`
          );
        }

        if (updates.status === APPLICATION_STATUS.VISA_ISSUED) {
          const issuedVisaDocs = await Document.find({
            application: application._id,
            documentCategory: DOCUMENT_CATEGORY.ISSUED_VISA,
            isDeleted: false
          });
          if (!issuedVisaDocs || issuedVisaDocs.length === 0) {
            throw ApiError.badRequest(
              'Cannot mark VISA_ISSUED without uploading at least one official issued visa PDF. Use the Visa Issuance section to upload and confirm issuance.'
            );
          }
          for (const trav of application.travellers || []) {
            const hasDocForTrav = issuedVisaDocs.some(
              (d) =>
                d.travellerId === trav.travellerId ||
                (Array.isArray(d.applicableTravellerIds) && d.applicableTravellerIds.includes(trav.travellerId))
            );
            if (!hasDocForTrav) {
              throw ApiError.badRequest(
                `Issued visa PDF is missing for traveller '${trav.name || trav.travellerId}'. Use the Visa Issuance workflow.`
              );
            }
          }
          const mixedRejected = (application.travellers || []).some((t) => t.issuanceStatus === ISSUANCE_OUTCOME.REJECTED);
          if (mixedRejected) {
            throw ApiError.conflict('Cannot mark group application VISA_ISSUED while any traveller has an unresolved REJECTED outcome.');
          }
          if (!application.visaDetails?.issuedAt) {
            application.visaDetails = {
              ...(application.visaDetails || {}),
              issuedAt: new Date(),
              issuedBy: currentUser._id
            };
          }
        }

        if (updates.status === APPLICATION_STATUS.COMPLETED) {
          await assertPaymentSatisfiedWithRecord({
            PaymentModel: Payment,
            resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
            resourceDoc: application,
            stage: PAYMENT_STAGE.SERVICE_FEE,
            message: 'Cannot mark application COMPLETED until NimuFly service fee is verified.'
          });
        }

        application.status = updates.status;
        statusChanged = true;

        const nowIso = new Date().toISOString();
        const timeline = application.timeline || [];
        if (updates.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW) {
          application.timeline = timeline.map((t) =>
            t.stage === 'Documents Verified' ? { ...t, current: true, completed: false } : t
          );
        } else if (updates.status === APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED) {
          application.timeline = timeline.map((t) =>
            t.stage === 'Documents Verified' ? { ...t, current: true, completed: false, note: 'Action Required' } : t
          );
        } else if (updates.status === APPLICATION_STATUS.PROCESSING) {
          application.timeline = timeline.map((t) => {
            if (t.stage === 'Documents Verified') return { ...t, completed: true, current: false, timestamp: t.timestamp || nowIso };
            if (t.stage === 'Application Processing') return { ...t, completed: false, current: true };
            return t;
          });
        } else if (updates.status === APPLICATION_STATUS.APPROVED) {
          application.timeline = timeline.map((t) => {
            if (t.stage === 'Documents Verified') return { ...t, completed: true, current: false, timestamp: t.timestamp || nowIso };
            if (t.stage === 'Application Processing') return { ...t, completed: true, current: false, timestamp: t.timestamp || nowIso };
            if (t.stage === 'Visa Issued') return { ...t, completed: false, current: true };
            return t;
          });
        } else if (updates.status === APPLICATION_STATUS.VISA_ISSUED || updates.status === APPLICATION_STATUS.COMPLETED) {
          application.timeline = timeline.map((t) => ({ ...t, completed: true, current: false, timestamp: t.timestamp || nowIso }));
          if (updates.status === APPLICATION_STATUS.VISA_ISSUED) {
            const srvPolicy = await verifyPaymentSatisfactionWithRecord({
              PaymentModel: Payment,
              resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
              resourceDoc: application,
              stage: PAYMENT_STAGE.SERVICE_FEE
            });
            application.requiredAction = srvPolicy.satisfied ? REQUIRED_ACTION.VIEW_VISA : REQUIRED_ACTION.PAY_SERVICE_FEE;
          }
        }
      }

      if (updates.adminMessage !== undefined) {
        application.adminMessage = updates.adminMessage.trim();
      }
      if (updates.adminNotes !== undefined) {
        application.adminNotes = updates.adminNotes.trim();
      }
      if (updates.requiredAction !== undefined) {
        application.requiredAction = updates.requiredAction;
      }
      if (updates.paymentStatus !== undefined || updates.governmentPaymentStatus !== undefined || updates.servicePaymentStatus !== undefined) {
        throw ApiError.forbidden('Direct manual mutation of payment status flags is prohibited. Payment states must be established via verified payment processing.');
      }
      if (updates.visaDetails) {
        application.visaDetails = { ...application.visaDetails, ...updates.visaDetails };
      }

      // Handle batch document verification updates from admin dashboard with unified DOCUMENT_STATUS
      if (Array.isArray(updates.documents)) {
        for (const docUpdate of updates.documents) {
          const docId = docUpdate.id || docUpdate.documentId;
          const rawStatus = docUpdate.status || docUpdate.verificationStatus;
          if (!docId || !rawStatus) continue;
          const normalizedDocStatus =
            rawStatus === 'ACTION_REQUIRED' ? DOCUMENT_STATUS.NEEDS_REUPLOAD : String(rawStatus).toUpperCase();
          if (!Object.values(DOCUMENT_STATUS).includes(normalizedDocStatus)) continue;
          if (mongoose.Types.ObjectId.isValid(docId)) {
            const targetDoc = await Document.findOne({ _id: docId, application: application._id, isDeleted: false });
            if (targetDoc && (targetDoc.status !== normalizedDocStatus || docUpdate.rejectionReason || docUpdate.note)) {
              targetDoc.status = normalizedDocStatus;
              if (docUpdate.rejectionReason !== undefined) targetDoc.rejectionReason = docUpdate.rejectionReason;
              if (docUpdate.note !== undefined) targetDoc.note = docUpdate.note;
              targetDoc.verifiedAt = new Date();
              targetDoc.verifiedBy = req?.user?._id;
              targetDoc.reviewHistory = [
                ...(Array.isArray(targetDoc.reviewHistory) ? targetDoc.reviewHistory : []),
                {
                  status: normalizedDocStatus,
                  reason: docUpdate.rejectionReason || '',
                  note: docUpdate.note || '',
                  reviewedBy: req?.user?._id || null,
                  reviewedAt: new Date()
                }
              ];
              await targetDoc.save();
            }
          }
        }
      }
    }

    await application.save();

    await auditService.log({
      actor: currentUser._id,
      actorEmail: currentUser.email || currentUser.phone || 'user',
      actorRole: currentUser.role,
      action: statusChanged ? AUDIT_ACTIONS.STATUS_CHANGE : AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      previousValues: previous,
      newValues: application.toJSON(),
      req
    });

    if (statusChanged) {
      const statusEventMap = {
        [APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW]: NOTIFICATION_EVENTS.DOCUMENTS_UNDER_REVIEW,
        [APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED]: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
        [APPLICATION_STATUS.PROCESSING]: NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED,
        [APPLICATION_STATUS.APPROVED]: NOTIFICATION_EVENTS.VISA_APPROVED,
        [APPLICATION_STATUS.REJECTED]: NOTIFICATION_EVENTS.VISA_REJECTED,
        [APPLICATION_STATUS.COMPLETED]: NOTIFICATION_EVENTS.APPLICATION_COMPLETED
      };
      const mappedEvent = statusEventMap[application.status];
      if (mappedEvent) {
        notificationService.dispatchEventSafely({
          event: mappedEvent,
          serviceType: 'VISA',
          resourceType: 'APPLICATION',
          resourceId: String(application._id),
          applicationRef: application.referenceNumber,
          recipientEmail: application.applicantEmail || '',
          recipientPhone: application.applicantPhone || '',
          variables: {
            customerName: application.applicantName || 'Traveller',
            applicationId: application.referenceNumber,
            destination: application.country?.displayName || application.country?.name || application.countryId || 'Destination',
            serviceName: 'Visa Application',
            applicationStatus: application.status
          },
          contextKey: `${application.status}:${Array.isArray(application.timeline) ? application.timeline.length : 0}`
        });
      }
    }

    return this.getApplicationById(application._id, currentUser);
  }

  /**
   * Submit an application for processing
   * Strictly validates applicant info, visa existence, and required documents from database
   */
  async submitApplication(idOrRef, currentUser = null, req = null) {
    const resolvedUser = currentUser || req?.user || null;
    if (!resolvedUser) {
      throw ApiError.unauthorized('Authentication required to submit application');
    }
    const application = await this.getApplicationById(idOrRef, resolvedUser);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    if (resolvedUser.role === ROLES.CUSTOMER) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();

      if (!ownerId || ownerId !== resolvedUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to submit this application');
      }
    }

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.GOVERNMENT_FEE,
      message: 'Payment must be confirmed before submitting application for consulate review.'
    });

    // Check if already submitted or locked
    const lockedStatuses = [
      APPLICATION_STATUS.PROCESSING,
      APPLICATION_STATUS.APPROVED,
      APPLICATION_STATUS.VISA_ISSUED,
      APPLICATION_STATUS.COMPLETED
    ];
    if (lockedStatuses.includes(application.status)) {
      throw ApiError.badRequest(`Application has already been submitted and is in status '${application.status}'`);
    }

    // 1. Verify required applicant details
    if (!application.travellers || application.travellers.length === 0) {
      throw ApiError.badRequest('At least one traveller is required before submitting the application.');
    }

    for (const [idx, t] of application.travellers.entries()) {
      if (!t.name || !t.name.trim()) {
        throw ApiError.badRequest(`Traveller #${idx + 1} is missing a full name.`);
      }
      if (!t.passportNumber || !t.passportNumber.trim()) {
        throw ApiError.badRequest(`Traveller #${idx + 1} (${t.name}) is missing a passport number.`);
      }
      if (!t.nationality || !t.nationality.trim()) {
        throw ApiError.badRequest(`Traveller #${idx + 1} (${t.name}) is missing nationality.`);
      }
    }

    // 2. Verify selected visa product
    const visa = await Visa.findById(application.visa);
    if (!visa || !visa.isActive || visa.isDeleted) {
      throw ApiError.badRequest('The visa offering for this application is inactive or not found.');
    }

    // 3. Verify required documents strictly per traveller + shared docs according to Visa configuration
    const reqDocs = Array.isArray(visa.requiredDocuments) ? visa.requiredDocuments : [];
    if (reqDocs.length > 0) {
      const uploadedDocs = await Document.find({
        application: application._id,
        isDeleted: false
      });

      const missingDocs = findMissingRequiredDocuments(reqDocs, application.travellers, uploadedDocs, {
        previousVisaRefusal: application.previousVisaRefusal
      });

      if (missingDocs.length > 0) {
        throw ApiError.badRequest(
          `Cannot submit application: missing required documents: ${missingDocs.join(', ')}`,
          {
            missingDocuments: missingDocs,
            requiredDocuments: reqDocs
          }
        );
      }
    }

    const previous = application.toJSON();

    // 4. Update status and lifecycle
    application.status = APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;
    application.requiredAction = REQUIRED_ACTION.NONE;
    application.adminMessage = 'Application submitted successfully. Consulate document review is in progress.';

    const timeline = application.timeline || [];
    application.timeline = timeline.map((t) => {
      if (t.stage === 'Application Submitted') return { ...t, completed: true, current: false, timestamp: new Date().toISOString() };
      if (t.stage === 'Documents Verified') return { ...t, completed: false, current: true };
      return t;
    });

    await application.save();

    await auditService.log({
      actor: resolvedUser._id,
      actorEmail: resolvedUser.email || resolvedUser.phone || 'user',
      actorRole: resolvedUser.role,
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      previousValues: previous,
      newValues: application.toJSON(),
      req
    });

    return this.getApplicationById(application._id, resolvedUser);
  }

  /**
   * Administrator workflow: Create structured correction requests targeting specific travellers/documents
   */
  async requestCorrections(idOrRef, { requests = [], adminMessage = '', requiredAction = REQUIRED_ACTION.UPLOAD_DOCUMENT }, currentUser = null, req = null) {
    const resolvedAdmin = currentUser || req?.user || null;
    if (!resolvedAdmin || !isAdminUser(resolvedAdmin)) {
      throw ApiError.forbidden('Only authorized administrators can request application corrections.');
    }

    const application = await this.getApplicationById(idOrRef, resolvedAdmin);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.GOVERNMENT_FEE,
      message: 'Cannot request document corrections before government fee is verified.'
    });

    if (!canTransitionApplicationStatus(application.status, APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED)) {
      throw ApiError.badRequest(`Cannot request corrections while application is in status '${application.status}'.`);
    }

    if (!Array.isArray(requests) || requests.length === 0) {
      throw ApiError.badRequest('At least one specific correction request item is required.');
    }

    const previous = application.toJSON();
    const validTravIds = new Set((application.travellers || []).map((t) => t.travellerId));
    const createdItems = [];

    for (const item of requests) {
      const reqTravId = String(item.travellerId || '').trim();
      if (reqTravId && reqTravId !== 'SHARED' && !validTravIds.has(reqTravId)) {
        throw ApiError.badRequest(`Invalid travellerId '${reqTravId}' in correction request.`);
      }

      let linkedDoc = null;
      if (item.documentId && mongoose.Types.ObjectId.isValid(item.documentId)) {
        linkedDoc = await Document.findOne({ _id: item.documentId, application: application._id, isDeleted: false });
        if (!linkedDoc) {
          throw ApiError.badRequest(`Document '${item.documentId}' does not belong to this application.`);
        }
        linkedDoc.status = DOCUMENT_STATUS.NEEDS_REUPLOAD;
        linkedDoc.rejectionReason = item.reason;
        linkedDoc.verifiedBy = resolvedAdmin._id;
        linkedDoc.verifiedAt = new Date();
        linkedDoc.reviewHistory = [
          ...(Array.isArray(linkedDoc.reviewHistory) ? linkedDoc.reviewHistory : []),
          {
            status: DOCUMENT_STATUS.NEEDS_REUPLOAD,
            reason: item.reason,
            note: adminMessage || 'Administrator requested replacement document',
            reviewedBy: resolvedAdmin._id,
            reviewedAt: new Date()
          }
        ];
        await linkedDoc.save();
      }

      createdItems.push({
        requestId: `req_${crypto.randomBytes(6).toString('hex')}`,
        targetType: item.targetType || (linkedDoc ? 'DOCUMENT_REPLACEMENT' : 'ADDITIONAL_DOCUMENT'),
        travellerId: linkedDoc?.travellerId || reqTravId || '',
        documentId: linkedDoc ? linkedDoc._id.toString() : (item.documentId || ''),
        requirementKey: linkedDoc?.requirementKey || item.requirementKey || '',
        documentType: linkedDoc?.documentType || item.documentType || 'Supporting Document',
        reason: String(item.reason).trim(),
        status: CORRECTION_REQUEST_STATUS.OPEN,
        createdAt: new Date(),
        createdBy: resolvedAdmin._id
      });
    }

    application.correctionRequests = [
      ...(Array.isArray(application.correctionRequests) ? application.correctionRequests : []),
      ...createdItems
    ];
    application.status = APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED;
    application.requiredAction = requiredAction || REQUIRED_ACTION.UPLOAD_DOCUMENT;
    application.adminMessage = adminMessage?.trim() || createdItems[0].reason;
    application.timeline = (application.timeline || []).map((t) =>
      t.stage === 'Documents Verified'
        ? { ...t, completed: false, current: true, note: 'Correction requested' }
        : t
    );

    await application.save();

    await auditService.log({
      actor: resolvedAdmin._id,
      actorEmail: resolvedAdmin.email || resolvedAdmin.phone || 'admin',
      actorRole: resolvedAdmin.role,
      action: AUDIT_ACTIONS.CORRECTION_REQUESTED,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      previousValues: previous,
      newValues: { correctionRequests: createdItems, status: application.status },
      req
    });

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
      serviceType: 'VISA',
      resourceType: 'APPLICATION',
      resourceId: String(application._id),
      applicationRef: application.referenceNumber,
      recipientEmail: application.applicantEmail || '',
      recipientPhone: application.applicantPhone || '',
      variables: {
        customerName: application.applicantName || 'Traveller',
        applicationId: application.referenceNumber,
        destination: application.country?.displayName || application.country?.name || 'Destination',
        serviceName: 'Visa Application',
        applicationStatus: application.status
      },
      contextKey: `corr:${createdItems.map((c) => c.requestId || c.id || '').filter(Boolean).sort().join('_') || `count_${(application.correctionRequests || []).length}`}`
    });

    return this.getApplicationById(application._id, resolvedAdmin);
  }

  /**
   * Administrator workflow: Verify issuance prerequisites and atomically mark VISA_ISSUED
   */
  async confirmVisaIssuance(idOrRef, payload = {}, currentUser = null, req = null) {
    const resolvedAdmin = currentUser || req?.user || null;
    if (!resolvedAdmin || !isAdminUser(resolvedAdmin)) {
      throw ApiError.forbidden('Only authorized administrators can issue visas.');
    }

    const application = await this.getApplicationById(idOrRef, resolvedAdmin);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.GOVERNMENT_FEE,
      message: 'Government fee payment must be verified before issuing a visa.'
    });

    const eligibleStatuses = [
      APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
      APPLICATION_STATUS.PROCESSING,
      APPLICATION_STATUS.APPROVED,
      APPLICATION_STATUS.VISA_ISSUED,
      APPLICATION_STATUS.COMPLETED
    ];
    if (!eligibleStatuses.includes(application.status)) {
      throw ApiError.badRequest(`Visa cannot be issued when application status is '${application.status}'.`);
    }

    // Fetch uploaded ISSUED_VISA PDFs
    const issuedDocs = await Document.find({
      application: application._id,
      documentCategory: DOCUMENT_CATEGORY.ISSUED_VISA,
      isDeleted: false
    });
    if (!issuedDocs || issuedDocs.length === 0) {
      throw ApiError.badRequest('Upload at least one official issued visa PDF before confirming visa issuance.');
    }

    const travellers = application.travellers || [];
    const inputIssuances = Array.isArray(payload.issuances) ? payload.issuances : [];
    const resolvedIssuances = [];
    const now = new Date();

    for (const trav of travellers) {
      const matchingInput = inputIssuances.find((i) => i.travellerId === trav.travellerId);
      const outcome = matchingInput?.outcome || ISSUANCE_OUTCOME.ISSUED;

      if (outcome === ISSUANCE_OUTCOME.REJECTED || outcome === ISSUANCE_OUTCOME.PENDING) {
        resolvedIssuances.push({
          travellerId: trav.travellerId,
          outcome,
          visaNumber: '',
          issueDate: '',
          expiryDate: '',
          validity: '',
          entryType: '',
          remarks: matchingInput?.remarks || '',
          documentId: '',
          issuedAt: null
        });
        continue;
      }

      // Verify actual issued PDF covers this traveller
      let matchingDoc = null;
      if (matchingInput?.documentId) {
        matchingDoc = issuedDocs.find((d) => d._id.toString() === String(matchingInput.documentId));
      }
      if (!matchingDoc) {
        matchingDoc = issuedDocs.find(
          (d) =>
            d.travellerId === trav.travellerId ||
            (Array.isArray(d.applicableTravellerIds) && d.applicableTravellerIds.includes(trav.travellerId))
        );
      }
      if (!matchingDoc) {
        throw ApiError.badRequest(
          `Issued visa PDF is missing for traveller '${trav.name || trav.travellerId}'. Upload per-traveller or shared visa PDF first.`
        );
      }

      resolvedIssuances.push({
        travellerId: trav.travellerId,
        outcome: ISSUANCE_OUTCOME.ISSUED,
        visaNumber: (matchingInput?.visaNumber || payload.docNumber || '').trim(),
        issueDate: (matchingInput?.issueDate || payload.issueDate || '').trim(),
        expiryDate: (matchingInput?.expiryDate || payload.expiryDate || payload.validUntil || '').trim(),
        validity: (matchingInput?.validity || payload.validity || '').trim(),
        entryType: (matchingInput?.entryType || payload.entryType || '').trim(),
        remarks: (matchingInput?.remarks || payload.remarks || '').trim(),
        documentId: matchingDoc._id.toString(),
        issuedAt: now
      });
    }

    const issuedCount = resolvedIssuances.filter((r) => r.outcome === ISSUANCE_OUTCOME.ISSUED).length;
    const rejectedCount = resolvedIssuances.filter((r) => r.outcome === ISSUANCE_OUTCOME.REJECTED).length;
    const pendingCount = resolvedIssuances.filter((r) => r.outcome === ISSUANCE_OUTCOME.PENDING).length;

    // Persist explicit per-traveller outcomes without falsely marking partial groups VISA_ISSUED
    application.travellers = travellers.map((t) => {
      const resItem = resolvedIssuances.find((r) => r.travellerId === t.travellerId);
      const tObj = typeof t.toObject === 'function' ? t.toObject() : { ...t };
      return {
        ...tObj,
        issuanceStatus: resItem?.outcome || ISSUANCE_OUTCOME.PENDING,
        rejectionReason: resItem?.outcome === ISSUANCE_OUTCOME.REJECTED ? (resItem.remarks || 'Declined by consulate') : ''
      };
    });

    if (rejectedCount > 0 || pendingCount > 0 || issuedCount !== travellers.length) {
      application.visaDetails = {
        ...(typeof application.visaDetails?.toObject === 'function' ? application.visaDetails.toObject() : (application.visaDetails || {})),
        issuances: resolvedIssuances
      };
      await application.save();
      throw ApiError.conflict(
        'Multi-traveller application has mixed or pending outcomes. All travellers must have ISSUED outcomes before marking the application VISA_ISSUED or requesting Stage 2 service fee.'
      );
    }

    // Idempotent check if already VISA_ISSUED / COMPLETED
    if (
      (application.status === APPLICATION_STATUS.VISA_ISSUED || application.status === APPLICATION_STATUS.COMPLETED) &&
      application.visaDetails?.issuedAt
    ) {
      return this.getApplicationById(application._id, resolvedAdmin);
    }

    const previous = application.toJSON();
    const srvAuth = getAuthoritativeStageAmount(PAYMENT_RESOURCE_TYPE.APPLICATION, application, PAYMENT_STAGE.SERVICE_FEE);
    if (!srvAuth.valid) {
      throw ApiError.badRequest(srvAuth.reason || 'Authoritative service fee pricing snapshot is missing.');
    }
    const isZeroSrvFee = srvAuth.amount === 0;
    if (isZeroSrvFee && application.servicePaymentStatus !== PAYMENT_STATUS.SUCCESS) {
      application.servicePaymentStatus = PAYMENT_STATUS.NO_PAYMENT_REQUIRED;
    }

    const primaryIssuance = resolvedIssuances[0] || {};
    application.visaDetails = {
      docNumber: (payload.docNumber || primaryIssuance.visaNumber || '').trim(),
      issueDate: (payload.issueDate || primaryIssuance.issueDate || '').trim(),
      expiryDate: (payload.expiryDate || payload.validUntil || primaryIssuance.expiryDate || '').trim(),
      validUntil: (payload.validUntil || payload.expiryDate || primaryIssuance.expiryDate || '').trim(),
      validity: (payload.validity || primaryIssuance.validity || '').trim(),
      entryType: (payload.entryType || primaryIssuance.entryType || '').trim(),
      remarks: (payload.remarks || primaryIssuance.remarks || '').trim(),
      issuedAt: now,
      issuedBy: resolvedAdmin._id,
      downloadUrl: '',
      issuances: resolvedIssuances
    };

    application.status = APPLICATION_STATUS.VISA_ISSUED;
    const isSrvSatisfied = (await verifyPaymentSatisfactionWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.SERVICE_FEE
    })).satisfied;
    application.requiredAction = isSrvSatisfied ? REQUIRED_ACTION.VIEW_VISA : REQUIRED_ACTION.PAY_SERVICE_FEE;
    application.adminMessage =
      payload.adminMessage?.trim() ||
      (isSrvSatisfied
        ? 'Your visa has been officially issued! You can download your visa PDF now.'
        : 'Your visa has been officially issued! Complete NimuFly service fee payment to unlock your visa PDF.');

    const nowIso = now.toISOString();
    application.timeline = (application.timeline || []).map((t) => ({
      ...t,
      completed: true,
      current: false,
      timestamp: t.timestamp || nowIso
    }));

    await application.save();

    await auditService.log({
      actor: resolvedAdmin._id,
      actorEmail: resolvedAdmin.email || resolvedAdmin.phone || 'admin',
      actorRole: resolvedAdmin.role,
      action: AUDIT_ACTIONS.VISA_ISSUED,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      previousValues: previous,
      newValues: { status: application.status, visaDetails: application.visaDetails, servicePaymentStatus: application.servicePaymentStatus },
      req
    });

    notificationService.dispatchEventSafely({
      event: NOTIFICATION_EVENTS.VISA_ISSUED,
      serviceType: 'VISA',
      resourceType: 'APPLICATION',
      resourceId: String(application._id),
      applicationRef: application.referenceNumber,
      recipientEmail: application.applicantEmail || '',
      recipientPhone: application.applicantPhone || '',
      variables: {
        customerName: application.applicantName || 'Traveller',
        applicationId: application.referenceNumber,
        destination: application.country?.displayName || application.country?.name || 'Destination',
        serviceName: 'Visa Application',
        applicationStatus: application.status
      },
      contextKey: 'issued'
    });

    return this.getApplicationById(application._id, resolvedAdmin);
  }

  /**
   * Get application status and timeline summary
   */
  async getApplicationStatus(idOrRef, currentUser = null) {
    const application = await this.getApplicationById(idOrRef, currentUser);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    return {
      id: application.referenceNumber,
      referenceNumber: application.referenceNumber,
      status: application.status,
      paymentStatus: application.paymentStatus,
      requiredAction: application.requiredAction,
      adminMessage: application.adminMessage,
      timeline: application.timeline,
      expectedCompletionDate: application.expectedCompletionDate,
      travellerCount: application.travellers?.length || 1,
      totalAmount: application.pricingSnapshot?.totalAmount || 0,
      currency: application.pricingSnapshot?.currency || 'INR'
    };
  }

  /**
   * Handle Customer re-upload action when ADDITIONAL_INFORMATION_REQUIRED
   */
  async updateApplicationAction(
    idOrRef,
    {
      actionType = REQUIRED_ACTION.UPLOAD_DOCUMENT,
      message = '',
      correctionRequestId = '',
      documentId = '',
      replacementDocumentId = '',
      correctionResponses = [],
      updatedFields = null
    } = {},
    currentUser = null,
    req = null
  ) {
    const resolvedUser = currentUser || req?.user || null;
    if (!resolvedUser) {
      throw ApiError.unauthorized('Authentication required to perform actions on an application.');
    }

    const application = await this.getApplicationById(idOrRef, resolvedUser);
    if (!application) throw ApiError.notFound(`Application '${idOrRef}' not found`);

    const isAdmin = isAdminUser(resolvedUser);
    if (!isAdmin) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();
      if (!ownerId || ownerId !== resolvedUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to modify actions for this application.');
      }
    }

    await assertPaymentSatisfiedWithRecord({
      PaymentModel: Payment,
      resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
      resourceDoc: application,
      stage: PAYMENT_STAGE.GOVERNMENT_FEE,
      message: 'Government fee must be verified before submitting application corrections.'
    });

    if (!isAdmin && application.status !== APPLICATION_STATUS.ADDITIONAL_INFORMATION_REQUIRED) {
      throw ApiError.badRequest('Customer actions can only be submitted when additional information is requested.');
    }

    const previous = application.toJSON();
    const responses = Array.isArray(correctionResponses) && correctionResponses.length > 0
      ? correctionResponses
      : (correctionRequestId
          ? [{ requestId: correctionRequestId, replacementDocumentId: replacementDocumentId || documentId || '', note: message }]
          : []);

    const existingReqs = Array.isArray(application.correctionRequests)
      ? application.correctionRequests.map((r) => (typeof r.toObject === 'function' ? r.toObject() : { ...r }))
      : [];

    if (responses.length > 0 && existingReqs.length > 0) {
      for (const resp of responses) {
        const reqIdx = existingReqs.findIndex((r) => r.requestId === resp.requestId);
        if (reqIdx === -1) {
          throw ApiError.badRequest(`Correction request '${resp.requestId}' does not belong to this application.`);
        }
        const targetReq = existingReqs[reqIdx];
        if (targetReq.status === CORRECTION_REQUEST_STATUS.SUBMITTED || targetReq.status === CORRECTION_REQUEST_STATUS.APPROVED) {
          throw ApiError.conflict(`Correction request '${resp.requestId}' has already been submitted.`);
        }
        if (targetReq.status !== CORRECTION_REQUEST_STATUS.OPEN) {
          throw ApiError.badRequest(`Correction request '${resp.requestId}' is no longer open.`);
        }

        if (targetReq.targetType !== 'INFORMATION_CORRECTION') {
          const repDocId = resp.replacementDocumentId || '';
          if (!repDocId || !mongoose.Types.ObjectId.isValid(repDocId)) {
            throw ApiError.badRequest('A valid uploaded replacement document ID is required.');
          }
          const repDoc = await Document.findOne({ _id: repDocId, application: application._id, isDeleted: false });
          if (!repDoc) {
            throw ApiError.forbidden('Replacement document does not belong to this application.');
          }
          if (repDoc.documentCategory === DOCUMENT_CATEGORY.ISSUED_VISA) {
            throw ApiError.forbidden('Issued visa documents cannot be submitted as customer replacements.');
          }
          if (targetReq.travellerId && targetReq.travellerId !== 'SHARED' && repDoc.travellerId && repDoc.travellerId !== targetReq.travellerId) {
            throw ApiError.forbidden('Replacement document traveller does not match requested traveller.');
          }
          repDoc.status = DOCUMENT_STATUS.PENDING;
          repDoc.correctionRequestId = targetReq.requestId;
          repDoc.note = resp.note || 'Customer uploaded replacement document for review';
          await repDoc.save();
          targetReq.replacementDocumentId = repDoc._id.toString();
        }

        targetReq.status = CORRECTION_REQUEST_STATUS.SUBMITTED;
        targetReq.customerNote = String(resp.note || message || '').trim();
        targetReq.submittedAt = new Date();
        existingReqs[reqIdx] = targetReq;
      }

      application.correctionRequests = existingReqs;
    } else {
      // Single non-structured replacement / action path: verify replacementDocumentId if supplied
      const repDocId = replacementDocumentId || documentId || '';
      if (repDocId && mongoose.Types.ObjectId.isValid(repDocId)) {
        const repDoc = await Document.findOne({ _id: repDocId, application: application._id, isDeleted: false });
        if (!repDoc) {
          throw ApiError.forbidden('Replacement document does not belong to this application.');
        }
        repDoc.status = DOCUMENT_STATUS.PENDING;
        repDoc.note = message || 'Customer uploaded replacement document for review';
        await repDoc.save();
      }

      if (existingReqs.length === 1 && existingReqs[0].status === CORRECTION_REQUEST_STATUS.OPEN) {
        existingReqs[0].status = CORRECTION_REQUEST_STATUS.SUBMITTED;
        existingReqs[0].customerNote = message || '';
        existingReqs[0].submittedAt = new Date();
        if (repDocId) existingReqs[0].replacementDocumentId = String(repDocId);
        application.correctionRequests = existingReqs;
      }
    }

    if (updatedFields && typeof updatedFields.additionalInformation === 'string') {
      application.additionalInformation = updatedFields.additionalInformation.trim();
    }

    const stillOpenCount = (application.correctionRequests || []).filter(
      (r) => r.status === CORRECTION_REQUEST_STATUS.OPEN
    ).length;

    if (stillOpenCount === 0) {
      application.status = APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;
      application.requiredAction = REQUIRED_ACTION.NONE;
      application.adminMessage = message || 'Updated documents uploaded by customer. Specialist re-verification underway.';
      application.timeline = (application.timeline || []).map((t) =>
        t.stage === 'Documents Verified' ? { ...t, completed: false, current: true, note: 'Customer corrections submitted' } : t
      );
    } else {
      application.adminMessage = `Partial correction submitted (${stillOpenCount} requested item(s) still pending).`;
    }

    if (responses.length === 0 && stillOpenCount === 0) {
      try {
        await Document.updateMany(
          { application: application._id, status: DOCUMENT_STATUS.NEEDS_REUPLOAD },
          { status: DOCUMENT_STATUS.PENDING, note: 'Customer submitted correction response' }
        );
      } catch {
        // Ignore non-fatal legacy document note update
      }
    }

    await application.save();

    await auditService.log({
      actor: resolvedUser._id,
      actorEmail: resolvedUser.email || resolvedUser.phone || 'customer',
      actorRole: resolvedUser.role,
      action: AUDIT_ACTIONS.CORRECTION_SUBMITTED,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      previousValues: previous,
      newValues: application.toJSON(),
      req
    });

    return this.getApplicationById(application._id, resolvedUser);
  }

  /**
   * Securely claim an unclaimed historical guest application ONLY with multi-factor application ownership proof.
   * Rejects passport-only, phone-only, recycled-phone risks, and conflicting identities; fails closed to manual support.
   */
  async claimGuestApplication({ referenceNumber, passportNumber = '', verificationKey = '', customerUser, req = null }) {
    if (!customerUser) {
      throw ApiError.unauthorized('Authentication required to link an application');
    }
    if (customerUser.role !== ROLES.CUSTOMER) {
      throw ApiError.forbidden('Only customer accounts can claim historical visa applications');
    }

    const cleanRef = String(referenceNumber || '').trim().toUpperCase();
    if (!/^MV-\d{6}$/.test(cleanRef)) {
      throw ApiError.badRequest('Invalid application reference number or verification credentials');
    }

    const rawPassportInput = String(passportNumber || verificationKey || '').trim();
    const passportClean = rawPassportInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const isCrediblePassport = passportClean.length >= 6 && passportClean.length <= 12 && /\d/.test(passportClean);
    if (!isCrediblePassport) {
      throw ApiError.badRequest(
        'A valid passport number (6–12 alphanumeric characters) plus a verified matching phone or email on your account is required. Contact customer support for manual recovery.'
      );
    }

    const application = await Application.findOne({
      referenceNumber: cleanRef,
      isDeleted: false
    });

    if (!application) {
      throw ApiError.badRequest('Invalid application reference number or verification credentials');
    }

    if (application.customer && application.customer.toString() === customerUser._id.toString()) {
      return this.getApplicationById(application._id, customerUser);
    }

    if (application.customer) {
      throw ApiError.badRequest('Invalid application reference number or verification credentials');
    }

    // Factor 1 (Mandatory): Application-specific passport number must match a traveller on this guest application
    const isPassportMatch = (application.travellers || []).some((t) => {
      const p = String(t.passportNumber || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      return p.length >= 6 && p === passportClean;
    });

    if (!isPassportMatch) {
      throw ApiError.badRequest('Invalid application reference number or verification credentials');
    }

    // Collect application applicant emails and canonical phones for Factor 2 + conflict checks
    const appEmails = [
      ...new Set(
        (application.travellers || [])
          .map((t) => String(t.email || '').trim().toLowerCase())
          .filter((e) => e && /^\S+@\S+\.\S+$/.test(e))
      )
    ];

    const appCanonicalPhones = [
      ...new Set(
        (application.travellers || [])
          .map((t) => canonicalizeVerifiedPhone(t.phone))
          .filter(Boolean)
      )
    ];

    // Factor 2 (Mandatory): Caller must hold a verified contact channel matching the historical application
    const callerEmail = String(customerUser.email || '').trim().toLowerCase();
    const callerPhoneCanonical = customerUser.phone ? canonicalizeVerifiedPhone(customerUser.phone) : '';
    const isVerifiedEmailMatch = Boolean(customerUser.isEmailVerified && callerEmail && appEmails.includes(callerEmail));
    const isVerifiedPhoneMatch = Boolean(
      customerUser.isPhoneVerified && callerPhoneCanonical && appCanonicalPhones.includes(callerPhoneCanonical)
    );

    if (!isVerifiedEmailMatch && !isVerifiedPhoneMatch) {
      throw ApiError.forbidden(
        'Automatic application recovery could not be verified: your signed-in account needs a verified phone number or email matching this application. Please contact customer support for manual verification.'
      );
    }

    // Conflict & Recycled Phone Protection:
    // 1. If the caller has an account email that contradicts the guest application's applicant email, fail closed
    if (callerEmail && appEmails.length > 0 && !appEmails.includes(callerEmail)) {
      throw ApiError.forbidden(
        'Application contact records conflict with your account email. Please contact customer support for manual ownership verification.'
      );
    }

    // 2. When verifying via phone without verified email match, check recycled carrier phone & conflicting owner risks
    if (!isVerifiedEmailMatch) {
      if (appEmails.length > 0) {
        const conflictingEmailOwner = await User.findOne({
          email: { $in: appEmails },
          _id: { $ne: customerUser._id }
        });
        if (conflictingEmailOwner) {
          throw ApiError.forbidden(
            'This historical application is associated with another email identity. Please sign in with that verified email or contact customer support for manual recovery.'
          );
        }
      }

      if (callerPhoneCanonical) {
        const phoneDigits10 = callerPhoneCanonical.replace(/\D/g, '').slice(-10);
        const phoneCandidates = [...new Set([callerPhoneCanonical, `+91${phoneDigits10}`, `91${phoneDigits10}`, phoneDigits10].filter(Boolean))];
        const conflictingPhoneUser = await User.findOne({
          _id: { $ne: customerUser._id },
          $or: [
            { canonicalPhone: callerPhoneCanonical },
            { phone: { $in: phoneCandidates } }
          ]
        });
        if (conflictingPhoneUser) {
          throw ApiError.forbidden(
            'Multiple accounts share this mobile number, preventing safe automatic recovery. Please contact customer support for manual verification.'
          );
        }
      }
    }

    const updatedApp = await Application.findOneAndUpdate(
      {
        _id: application._id,
        customer: null,
        isDeleted: false
      },
      {
        $set: { customer: customerUser._id }
      },
      { new: true }
    );

    if (!updatedApp) {
      throw ApiError.badRequest('Invalid application reference number or verification credentials');
    }

    // Bind unclaimed documents belonging to that guest application cleanly to the claiming owner
    await Document.updateMany(
      { application: application._id, customer: null, isDeleted: false },
      { $set: { customer: customerUser._id } }
    );

    await auditService.log({
      actor: customerUser._id,
      actorEmail: customerUser.email || customerUser.phone || 'customer',
      actorRole: customerUser.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.APPLICATION,
      entityId: application._id,
      newValues: { customer: customerUser._id, claimedAt: new Date() },
      req
    });

    return this.getApplicationById(application._id, customerUser);
  }

  /**
   * Submit post-application feedback / rating (Owner or Admin only)
   */
  async submitFeedback(idOrRef, { rating, comment = '' }, currentUser = null) {
    if (!currentUser) {
      throw ApiError.unauthorized('Authentication required to submit feedback');
    }
    const application = await this.getApplicationById(idOrRef, currentUser);
    if (!application) throw ApiError.notFound('Application not found');

    if (!isAdminUser(currentUser)) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You are not authorized to submit feedback for this application');
      }
    }

    const numRating = Number(rating);
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      throw ApiError.badRequest('Rating must be an integer between 1 and 5');
    }

    const cleanComment = typeof comment === 'string' ? comment.trim().slice(0, 1000) : '';

    const feedback = await Feedback.findOneAndUpdate(
      { application: application._id },
      {
        application: application._id,
        referenceNumber: application.referenceNumber,
        customer: application.customer?._id || application.customer || currentUser._id,
        rating: numRating,
        comment: cleanComment
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    application.feedback = {
      rating: numRating,
      comment: cleanComment,
      submittedAt: new Date()
    };
    await application.save();

    return feedback;
  }

  /**
   * Get feedback for application (Owner or Admin only)
   */
  async getApplicationFeedback(idOrRef, currentUser = null) {
    if (!currentUser) {
      throw ApiError.unauthorized('Authentication required to view feedback');
    }
    const application = await this.getApplicationById(idOrRef, currentUser);
    if (!application) throw ApiError.notFound('Application not found');

    if (!isAdminUser(currentUser)) {
      const ownerId = application.customer?._id
        ? application.customer._id.toString()
        : application.customer?.toString();
      if (!ownerId || ownerId !== currentUser._id.toString()) {
        throw ApiError.forbidden('You do not have permission to view feedback for this application');
      }
    }

    return application.feedback?.rating ? application.feedback : null;
  }

  /**
   * Permanently delete an application and associated uploaded documents (Admin only)
   */
  async deleteApplication(idOrRef, currentUser = null, req = null) {
    const isObjectId = mongoose.isValidObjectId(idOrRef);
    const cleanRef = String(idOrRef || '').trim().toUpperCase();
    const application = await Application.findOne({
      $or: [
        { referenceNumber: cleanRef },
        ...(isObjectId ? [{ _id: idOrRef }] : [])
      ]
    });

    if (!application) {
      throw ApiError.notFound('Application not found');
    }

    // 1. Clean up attached Document records & R2 files safely
    const attachedDocs = await Document.find({ application: application._id });
    for (const doc of attachedDocs) {
      if (doc.storageKey) {
        // Safe check: verify no other document/application references this storage key
        const shared = await Document.countDocuments({
          storageKey: doc.storageKey,
          application: { $ne: application._id }
        });
        if (shared === 0) {
          try {
            await storageService.deleteFile(doc.storageKey);
          } catch (delErr) {
            logger.warn(`Failed to delete document ${doc.storageKey} from storage:`, delErr?.message);
          }
        }
      }
    }

    // 2. Clean up any storage keys stored in application.travellers.docs
    const travellerKeys = new Set();
    if (Array.isArray(application.travellers)) {
      application.travellers.forEach((t) => {
        if (t.docs) {
          Object.values(t.docs).forEach((d) => {
            if (d?.storageKey) travellerKeys.add(d.storageKey);
            if (d?.frontStorageKey) travellerKeys.add(d.frontStorageKey);
            if (d?.backStorageKey) travellerKeys.add(d.backStorageKey);
          });
        }
      });
    }

    for (const key of travellerKeys) {
      const shared = await Document.countDocuments({ storageKey: key, application: { $ne: application._id } });
      if (shared === 0) {
        try {
          await storageService.deleteFile(key);
        } catch (delErr) {
          logger.warn(`Failed to delete traveller document ${key} from storage:`, delErr?.message);
        }
      }
    }

    // 3. Delete Document records from MongoDB
    await Document.deleteMany({ application: application._id });

    // 4. Delete Feedback if any
    await Feedback.deleteMany({ application: application._id });

    // 5. Delete the Application
    await Application.findByIdAndDelete(application._id);

    // 6. Audit log
    if (currentUser) {
      try {
        await auditService.log({
          action: 'DELETE',
          entity: 'APPLICATION',
          entityId: application._id,
          actor: currentUser._id,
          actorEmail: currentUser.email || currentUser.phone || 'admin',
          actorRole: currentUser.role,
          newValues: { referenceNumber: application.referenceNumber },
          req
        });
      } catch (e) {
        // audit log failure should not break deletion
      }
    }

    logger.info(`[ADMIN] Application ${application.referenceNumber} (${application._id}) permanently deleted`);

    return {
      deletedId: application._id,
      referenceNumber: application.referenceNumber
    };
  }
}

export const applicationService = new ApplicationService();
export default applicationService;
