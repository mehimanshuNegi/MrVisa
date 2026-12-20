import crypto from 'crypto';
import { ApplicationDraft, DRAFT_STEPS } from '../models/ApplicationDraft.js';
import { Document } from '../models/Document.js';
import { storageService } from './storage.service.js';
import {
  generateUploadSessionToken,
  hashUploadSessionToken,
  resolveUploadSessionToken
} from './document.service.js';
import { env } from '../config/environment.js';
import { ApiError } from '../utils/apiError.js';
import { ROLES } from '../constants/roles.js';
import { logger } from '../utils/logger.js';
import {
  encryptSensitivePayload,
  decryptSensitivePayload,
  shouldTreatFieldAsSensitive
} from '../utils/fieldEncryption.js';

export const DRAFT_COOKIE_NAME = 'nimufly_draft_token';
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours inactivity expiry

const DRAFT_SERVICE_TYPES = ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'];
const EXTRA_SENSITIVE_DRAFT_PATTERNS = [
  /\bgstin\b/i,
  /\bbank\s*account\b/i,
  /\baccount\s*(no|num|number)\b/i
];

/**
 * Aligns draft key sensitivity detection with `fieldEncryption.js` while normalizing
 * camelCase / snake_case / kebab-case boundaries so benign fields like `company_name`
 * are not false-positived as `pan`, while `companyPanNumber`, `pan_number`, `bankIfsc`,
 * `aadhaar_number`, `passportNumber`, `gstin`, etc. remain strictly protected.
 */
export function isSensitiveDraftKey(rawKey = '') {
  const normalized = String(rawKey || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .trim();
  if (!normalized) return false;
  if (shouldTreatFieldAsSensitive({}, normalized)) return true;
  return EXTRA_SENSITIVE_DRAFT_PATTERNS.some((re) => re.test(normalized));
}

function normalizeDraftServiceType(rawType) {
  const up = String(rawType || 'VISA').trim().toUpperCase();
  return DRAFT_SERVICE_TYPES.includes(up) ? up : 'VISA';
}

/**
 * Computes a collision-free indexed `visaSlug` scope key so existing Atlas `applicationdrafts`
 * indexes serve Visa, Documentation, Flight, and Hotel drafts with ZERO index migration.
 */
export function buildScopedDraftSlug({ serviceType = 'VISA', serviceSlug = '', visaSlug = '' } = {}) {
  const type = normalizeDraftServiceType(serviceType);
  const cleanService = String(serviceSlug || '').trim().toLowerCase();
  const cleanVisa = String(visaSlug || '').trim();
  if (type === 'DOCUMENTATION') {
    return `doc:${cleanService || cleanVisa.replace(/^doc:/, '') || 'default'}`;
  }
  if (type === 'DUMMY_TICKET') {
    return `flight:${cleanService || cleanVisa.replace(/^flight:/, '') || 'default'}`;
  }
  if (type === 'HOTEL') {
    return `hotel:${cleanService || cleanVisa.replace(/^hotel:/, '') || 'default'}`;
  }
  return cleanVisa;
}

function splitDraftFormData(rawFormData = {}) {
  if (!rawFormData || typeof rawFormData !== 'object' || Array.isArray(rawFormData)) {
    return { publicData: {}, sensitiveData: {} };
  }
  const publicData = {};
  const sensitiveData = {};
  for (const [k, v] of Object.entries(rawFormData)) {
    if (isSensitiveDraftKey(k)) {
      sensitiveData[k] = v;
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = splitDraftFormData(v);
      publicData[k] = nested.publicData;
      if (Object.keys(nested.sensitiveData).length > 0) {
        sensitiveData[k] = nested.sensitiveData;
      }
    } else {
      publicData[k] = v;
    }
  }
  return { publicData, sensitiveData };
}

function mergeDraftFormData(publicData = {}, sensitiveData = null) {
  if (!sensitiveData || typeof sensitiveData !== 'object' || Array.isArray(sensitiveData)) {
    return publicData && typeof publicData === 'object' ? publicData : {};
  }
  const merged = { ...(publicData && typeof publicData === 'object' ? publicData : {}) };
  for (const [k, v] of Object.entries(sensitiveData)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      merged[k] &&
      typeof merged[k] === 'object' &&
      !Array.isArray(merged[k])
    ) {
      merged[k] = mergeDraftFormData(merged[k], v);
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

const TRANSIENT_OCR_STEP_RECOVERY = Object.freeze({
  passport_processing: 'passport_upload',
  passport_back_processing: 'passport_back_upload'
});

function isAdminRole(user) {
  return Boolean(user && (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN));
}

function getDraftHmacSecret() {
  return String(env.OTP_HMAC_SECRET || env.JWT_REFRESH_SECRET || 'dev_draft_secret_only').trim();
}

export function hashDraftGuestToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto
    .createHmac('sha256', getDraftHmacSecret())
    .update(`draft_guest:${clean}`)
    .digest('hex');
}

export function generateDraftGuestToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function getDraftCookieOptions() {
  const isProd = env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: DRAFT_TTL_MS,
    path: '/api/v1/applications/draft'
  };
}

export function getClearDraftCookieOptions() {
  const { maxAge, ...opts } = getDraftCookieOptions();
  return opts;
}

function sanitizeDocMetadata(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object' || rawDoc.error) return null;
  const storageKey = String(rawDoc.storageKey || '').trim();
  const documentId = String(rawDoc.documentId || rawDoc.id || '').trim();
  if (!storageKey && !documentId) return null;

  return {
    name: String(rawDoc.name || rawDoc.originalFilename || '').trim(),
    originalFilename: String(rawDoc.originalFilename || rawDoc.name || '').trim(),
    storageKey,
    documentId,
    mimeType: String(rawDoc.mimeType || '').trim(),
    fileFormat: String(rawDoc.fileFormat || rawDoc.format || '').trim(),
    format: String(rawDoc.format || rawDoc.fileFormat || '').trim()
  };
}

function sanitizeOcrStateForDraft(rawState = {}) {
  if (!rawState || typeof rawState !== 'object') return {};
  const rawStep = String(rawState.savedStep || 'passport_upload').trim();
  const safeSavedStep = TRANSIENT_OCR_STEP_RECOVERY[rawStep] || (DRAFT_STEPS.includes(rawStep) ? rawStep : 'passport_upload');

  return {
    savedStep: safeSavedStep,
    frontDetectedSuccess: Boolean(rawState.frontDetectedSuccess),
    isOcrNameAuthoritative: Boolean(rawState.isOcrNameAuthoritative),
    ocrEditedFields: rawState.ocrEditedFields && typeof rawState.ocrEditedFields === 'object' ? rawState.ocrEditedFields : {},
    ocrStages: rawState.ocrStages && typeof rawState.ocrStages === 'object' ? rawState.ocrStages : {},
    ocrExtractedData: rawState.ocrExtractedData && typeof rawState.ocrExtractedData === 'object' ? rawState.ocrExtractedData : null,
    ocrFieldStatus: rawState.ocrFieldStatus && typeof rawState.ocrFieldStatus === 'object' ? rawState.ocrFieldStatus : {},
    ocrUploadedDoc: sanitizeDocMetadata(rawState.ocrUploadedDoc),
    ocrBackUploadedDoc: sanitizeDocMetadata(rawState.ocrBackUploadedDoc),
    passportPhotoDoc: sanitizeDocMetadata(rawState.passportPhotoDoc),
    passportPhotoValidation:
      rawState.passportPhotoValidation && typeof rawState.passportPhotoValidation === 'object'
        ? rawState.passportPhotoValidation
        : null,
    consistencyMismatches: Array.isArray(rawState.consistencyMismatches) ? rawState.consistencyMismatches : []
  };
}

function collectDraftStorageKeys({ travellers = [], sharedDocs = {}, travellerOcrMap = {}, uploadedDocuments = {} }) {
  const keys = new Set();
  for (const t of travellers) {
    if (t?.docs && typeof t.docs === 'object') {
      for (const docMeta of Object.values(t.docs)) {
        const k = String(docMeta?.storageKey || '').trim();
        if (k) keys.add(k);
      }
    }
  }
  for (const docMeta of Object.values(sharedDocs || {})) {
    const k = String(docMeta?.storageKey || '').trim();
    if (k) keys.add(k);
  }
  for (const docMeta of Object.values(uploadedDocuments || {})) {
    const k = String(docMeta?.storageKey || '').trim();
    if (k) keys.add(k);
  }
  for (const ocr of Object.values(travellerOcrMap || {})) {
    for (const field of ['ocrUploadedDoc', 'ocrBackUploadedDoc', 'passportPhotoDoc']) {
      const k = String(ocr?.[field]?.storageKey || '').trim();
      if (k) keys.add(k);
    }
  }
  return Array.from(keys);
}

class ApplicationDraftService {
  /**
   * Resolves authorized unclaimed/owned Document map for a draft's referenced storageKeys.
   * Rejects or drops any key that belongs to another customer or another session,
   * and omits expired/deleted records without throwing.
   */
  async _resolveAuthorizedDraftDocMap({ storageKeys = [], customerUser = null, checkoutSessionId = '', uploadSessionToken = '', guestTokenMatches = false }) {
    if (!Array.isArray(storageKeys) || storageKeys.length === 0) {
      return { validKeys: new Set(), validDocIds: [], missingCount: 0 };
    }

    const docs = await Document.find({
      storageKey: { $in: storageKeys },
      isDeleted: false
    }).select('_id storageKey customer checkoutSessionId stagingSessionHash stagingExpiresAt application documentationRequest dummyTicketRequest hotelRequest');

    const now = new Date();
    const tokenHash = uploadSessionToken ? hashUploadSessionToken(uploadSessionToken) : '';
    const validKeys = new Set();
    const validDocIds = [];
    const docsByKey = new Map();

    for (const d of docs) {
      docsByKey.set(d.storageKey, d);
    }

    let missingCount = 0;
    for (const key of storageKeys) {
      const doc = docsByKey.get(key);
      if (!doc) {
        missingCount += 1;
        continue;
      }
      // Never link documents belonging to another user or already finalized elsewhere
      if (doc.application || doc.documentationRequest || doc.dummyTicketRequest || doc.hotelRequest) {
        continue;
      }
      if (doc.customer && (!customerUser || doc.customer.toString() !== customerUser._id.toString())) {
        continue;
      }
      if (doc.stagingExpiresAt && new Date(doc.stagingExpiresAt) <= now) {
        missingCount += 1;
        continue;
      }

      const ownedByCustomer = Boolean(customerUser && doc.customer && doc.customer.toString() === customerUser._id.toString());
      const matchesSessionToken = Boolean(tokenHash && doc.stagingSessionHash && doc.stagingSessionHash === tokenHash);
      const matchesDraftCheckout = Boolean(
        guestTokenMatches &&
        checkoutSessionId &&
        doc.checkoutSessionId &&
        doc.checkoutSessionId === checkoutSessionId &&
        !doc.customer
      );

      if (ownedByCustomer || matchesSessionToken || matchesDraftCheckout) {
        validKeys.add(key);
        validDocIds.push(doc._id);
      }
    }

    return { validKeys, validDocIds, missingCount };
  }

  _filterDraftPayloadByAuthorizedKeys({ travellers = [], sharedDocs = {}, travellerOcrMap = {}, validKeys }) {
    const cleanTravellers = (Array.isArray(travellers) ? travellers : []).map((t, idx) => {
      const cleanDocs = {};
      if (t?.docs && typeof t.docs === 'object') {
        for (const [docKey, meta] of Object.entries(t.docs)) {
          const safe = sanitizeDocMetadata(meta);
          if (safe && (!safe.storageKey || validKeys.has(safe.storageKey))) {
            cleanDocs[docKey] = safe;
          }
        }
      }
      return {
        id: String(t?.id || t?.travellerId || `t_draft_${idx + 1}`).trim(),
        travellerId: String(t?.travellerId || t?.id || `t_draft_${idx + 1}`).trim(),
        firstName: String(t?.firstName || '').trim(),
        lastName: String(t?.lastName || '').trim(),
        name: String(t?.name || `${t?.firstName || ''} ${t?.lastName || ''}`.trim()).trim(),
        dob: String(t?.dob || '').trim(),
        gender: String(t?.gender || '').trim(),
        nationality: String(t?.nationality || '').trim(),
        email: String(t?.email || '').trim(),
        phone: String(t?.phone || '').trim(),
        passportNumber: String(t?.passportNumber || '').trim(),
        issueDate: String(t?.issueDate || '').trim(),
        expiryDate: String(t?.expiryDate || '').trim(),
        placeOfIssue: String(t?.placeOfIssue || '').trim(),
        fatherName: String(t?.fatherName || '').trim(),
        motherName: String(t?.motherName || '').trim(),
        spouseName: String(t?.spouseName || '').trim(),
        address: String(t?.address || '').trim(),
        docs: cleanDocs
      };
    });

    const cleanSharedDocs = {};
    for (const [docKey, meta] of Object.entries(sharedDocs || {})) {
      const safe = sanitizeDocMetadata(meta);
      if (safe && (!safe.storageKey || validKeys.has(safe.storageKey))) {
        cleanSharedDocs[docKey] = safe;
      }
    }

    const cleanOcrMap = {};
    for (const [travId, rawOcr] of Object.entries(travellerOcrMap || {})) {
      const ocr = sanitizeOcrStateForDraft(rawOcr);
      for (const field of ['ocrUploadedDoc', 'ocrBackUploadedDoc', 'passportPhotoDoc']) {
        if (ocr[field]?.storageKey && !validKeys.has(ocr[field].storageKey)) {
          ocr[field] = null;
        }
      }
      cleanOcrMap[String(travId)] = ocr;
    }

    return { cleanTravellers, cleanSharedDocs, cleanOcrMap };
  }

  /**
   * Saves or updates an active application draft for an authenticated customer or HttpOnly-cookie guest.
   * Enforces optimistic concurrency (expectedRevision) and extends linked staged document TTL.
   */
  async saveDraft({ req, payload }) {
    const customerUser = req.user || null;
    if (isAdminRole(customerUser)) {
      throw ApiError.forbidden('Administrative sessions cannot save customer visa drafts.');
    }

    const rawGuestCookie = String(req.cookies?.[DRAFT_COOKIE_NAME] || '').trim();
    const guestTokenHash = hashDraftGuestToken(rawGuestCookie);
    const serviceType = normalizeDraftServiceType(payload?.serviceType);
    const serviceSlug = String(payload?.serviceSlug || '').trim().toLowerCase();
    const packageId = String(payload?.packageId || '').trim();
    const visaSlug = buildScopedDraftSlug({ serviceType, serviceSlug, visaSlug: payload?.visaSlug });
    const countrySlug = String(payload?.countrySlug || '').trim();
    const visaId = String(payload?.visaId || '').trim();
    const checkoutSessionId = String(payload?.checkoutSessionId || '').trim();
    const uploadSessionToken = resolveUploadSessionToken(req, payload || {});
    const uploadSessionHash = uploadSessionToken ? hashUploadSessionToken(uploadSessionToken) : '';
    const expectedRevision = payload?.expectedRevision ? Number(payload.expectedRevision) : null;

    if (!visaSlug && !countrySlug) {
      throw ApiError.badRequest('Visa, service, or country identifier is required to save a draft.');
    }
    if (!checkoutSessionId) {
      throw ApiError.badRequest('Checkout session context is required to save a draft.');
    }

    const now = new Date();
    const newExpiresAt = new Date(now.getTime() + DRAFT_TTL_MS);

    let existingDraft = null;
    if (customerUser) {
      const query = {
        customer: customerUser._id,
        status: 'ACTIVE',
        expiresAt: { $gt: now },
        ...(visaSlug ? { visaSlug } : { countrySlug })
      };
      existingDraft = await ApplicationDraft.findOne(query).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');

      if (!existingDraft && guestTokenHash) {
        existingDraft = await ApplicationDraft.findOne({
          guestTokenHash,
          customer: null,
          status: 'ACTIVE',
          expiresAt: { $gt: now },
          ...(visaSlug ? { visaSlug } : { countrySlug })
        }).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');
      }
    } else if (guestTokenHash) {
      existingDraft = await ApplicationDraft.findOne({
        guestTokenHash,
        customer: null,
        status: 'ACTIVE',
        expiresAt: { $gt: now },
        ...(visaSlug ? { visaSlug } : { countrySlug })
      }).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');
    }

    // Never allow updating another draft if expectedRevision belongs to a stale tab state
    if (existingDraft && expectedRevision !== null && existingDraft.revision !== expectedRevision) {
      throw ApiError.conflict('Draft has a newer saved revision.', {
        latestRevision: existingDraft.revision,
        draft: typeof existingDraft.toJSON === 'function' ? existingDraft.toJSON() : existingDraft
      });
    }

    const rawStep = String(payload?.currentStep || 'name').trim();
    const safeStep = TRANSIENT_OCR_STEP_RECOVERY[rawStep] || (DRAFT_STEPS.includes(rawStep) ? rawStep : 'name');

    const storageKeys = collectDraftStorageKeys({
      travellers: payload?.travellers,
      sharedDocs: payload?.sharedDocs,
      travellerOcrMap: payload?.travellerOcrMap,
      uploadedDocuments: payload?.uploadedDocuments
    });

    const { validKeys, validDocIds } = await this._resolveAuthorizedDraftDocMap({
      storageKeys,
      customerUser,
      checkoutSessionId: existingDraft?.checkoutSessionId || checkoutSessionId,
      uploadSessionToken,
      guestTokenMatches: Boolean(existingDraft && guestTokenHash && existingDraft.guestTokenHash === guestTokenHash)
    });

    const { cleanTravellers, cleanSharedDocs, cleanOcrMap } = this._filterDraftPayloadByAuthorizedKeys({
      travellers: payload?.travellers,
      sharedDocs: payload?.sharedDocs,
      travellerOcrMap: payload?.travellerOcrMap,
      validKeys
    });

    const cleanUploadedDocuments = {};
    for (const [docKey, meta] of Object.entries(payload?.uploadedDocuments || {})) {
      const safe = sanitizeDocMetadata(meta);
      if (safe && (!safe.storageKey || validKeys.has(safe.storageKey))) {
        cleanUploadedDocuments[docKey] = {
          ...safe,
          requirementKey: String(meta?.requirementKey || docKey).trim(),
          documentType: String(meta?.documentType || safe.name || '').trim(),
          fileSize: Number(meta?.fileSize) || 0
        };
      }
    }

    const { publicData, sensitiveData } = splitDraftFormData(payload?.formData || {});
    const hasIncomingSensitive = Object.keys(sensitiveData).length > 0;
    const hasExistingCipher = Boolean(existingDraft?.sensitiveDataEncrypted);

    // Server-side integrity check: never rely solely on the client-provided preserveExistingSensitive flag.
    let existingCipherUnreadable = false;
    if (hasExistingCipher) {
      const existingDecrypted = decryptSensitivePayload(
        existingDraft.sensitiveDataEncrypted,
        `draft:${existingDraft.checkoutSessionId || ''}`
      );
      existingCipherUnreadable = !existingDecrypted;
    }

    let effectiveCheckoutSessionId = checkoutSessionId;
    let sensitiveDataEncrypted = '';

    if (existingCipherUnreadable) {
      if (hasIncomingSensitive) {
        throw ApiError.conflict(
          'Previously saved sensitive information could not be decrypted. Partial updates to sensitive fields are blocked to prevent data loss. Retry once encryption is restored, or choose Start Fresh to discard the old draft.'
        );
      }
      // Preserve unreadable ciphertext and its AAD-bound checkoutSessionId intact across non-sensitive saves
      sensitiveDataEncrypted = existingDraft.sensitiveDataEncrypted;
      effectiveCheckoutSessionId = existingDraft.checkoutSessionId || checkoutSessionId;
    } else if (hasIncomingSensitive) {
      try {
        sensitiveDataEncrypted = encryptSensitivePayload(sensitiveData, `draft:${checkoutSessionId}`);
        if (!sensitiveDataEncrypted) {
          throw new Error('Encryption returned empty ciphertext.');
        }
      } catch (encErr) {
        logger.error('Draft sensitive field encryption failed; aborting save to protect data:', encErr?.message);
        throw ApiError.serviceUnavailable(
          'Unable to securely save sensitive form fields right now. Your previously saved progress has been preserved.'
        );
      }
    } else if (payload?.preserveExistingSensitive && hasExistingCipher) {
      // Defensive preservation when client indicates it omitted sensitive fields after an earlier decrypt warning
      sensitiveDataEncrypted = existingDraft.sensitiveDataEncrypted;
      effectiveCheckoutSessionId = existingDraft.checkoutSessionId || checkoutSessionId;
    }

    // Refresh staging TTL (24h) on unclaimed documents still referenced by this active draft
    if (validDocIds.length > 0) {
      await Document.updateMany(
        {
          _id: { $in: validDocIds },
          application: null,
          documentationRequest: null,
          dummyTicketRequest: null,
          hotelRequest: null,
          isDeleted: false
        },
        {
          $set: {
            stagingExpiresAt: newExpiresAt,
            ...(customerUser ? { customer: customerUser._id } : {})
          }
        }
      ).catch((err) => logger.warn('Failed to extend staged document TTL:', err?.message));
    }

    let issuedGuestCookieToken = '';
    let savedDraft;

    if (existingDraft) {
      const nextSet = {
        serviceType,
        serviceSlug,
        packageId,
        configVersion: payload?.configVersion ?? existingDraft.configVersion ?? null,
        visaSlug: visaSlug || existingDraft.visaSlug,
        countrySlug: countrySlug || existingDraft.countrySlug,
        visaId: visaId || existingDraft.visaId,
        checkoutSessionId: effectiveCheckoutSessionId,
        ...(uploadSessionHash ? { uploadSessionHash } : {}),
        ...(customerUser ? { customer: customerUser._id } : {}),
        currentStep: safeStep,
        applicantFullName: String(payload?.applicantFullName || '').trim(),
        activeTravellerId: String(payload?.activeTravellerId || '').trim(),
        ocrTargetTravellerId: String(payload?.ocrTargetTravellerId || '').trim(),
        travellers: cleanTravellers,
        travellerOcrMap: cleanOcrMap,
        sharedDocs: cleanSharedDocs,
        formData: publicData,
        sensitiveDataEncrypted,
        uploadedDocuments: cleanUploadedDocuments,
        pendingOrderRef: String(payload?.pendingOrderRef || '').trim(),
        additionalInformation: String(payload?.additionalInformation || '').trim(),
        previousVisaRefusal: Boolean(payload?.previousVisaRefusal),
        previousVisaRefusalReason: payload?.previousVisaRefusal
          ? String(payload?.previousVisaRefusalReason || '').trim()
          : '',
        expiresAt: newExpiresAt
      };

      const filter = {
        _id: existingDraft._id,
        status: 'ACTIVE',
        ...(expectedRevision !== null ? { revision: expectedRevision } : {})
      };

      savedDraft = await ApplicationDraft.findOneAndUpdate(
        filter,
        { $set: nextSet, $inc: { revision: 1 } },
        { new: true }
      );

      if (!savedDraft) {
        const latest = await ApplicationDraft.findById(existingDraft._id);
        throw ApiError.conflict('Concurrent draft save superseded this update.', {
          latestRevision: latest?.revision || existingDraft.revision + 1,
          draft: latest ? (typeof latest.toJSON === 'function' ? latest.toJSON() : latest) : null
        });
      }
    } else {
      let nextGuestHash = '';
      if (!customerUser) {
        issuedGuestCookieToken = rawGuestCookie || generateDraftGuestToken();
        nextGuestHash = hashDraftGuestToken(issuedGuestCookieToken);
      }

      savedDraft = await ApplicationDraft.create({
        draftKey: `drf_${crypto.randomUUID()}`,
        serviceType,
        serviceSlug,
        packageId,
        configVersion: payload?.configVersion ?? null,
        customer: customerUser ? customerUser._id : null,
        guestTokenHash: nextGuestHash,
        checkoutSessionId,
        uploadSessionHash,
        visaSlug,
        countrySlug,
        visaId,
        currentStep: safeStep,
        applicantFullName: String(payload?.applicantFullName || '').trim(),
        activeTravellerId: String(payload?.activeTravellerId || '').trim(),
        ocrTargetTravellerId: String(payload?.ocrTargetTravellerId || '').trim(),
        travellers: cleanTravellers,
        travellerOcrMap: cleanOcrMap,
        sharedDocs: cleanSharedDocs,
        formData: publicData,
        sensitiveDataEncrypted,
        uploadedDocuments: cleanUploadedDocuments,
        pendingOrderRef: String(payload?.pendingOrderRef || '').trim(),
        additionalInformation: String(payload?.additionalInformation || '').trim(),
        previousVisaRefusal: Boolean(payload?.previousVisaRefusal),
        previousVisaRefusalReason: payload?.previousVisaRefusal
          ? String(payload?.previousVisaRefusalReason || '').trim()
          : '',
        revision: 1,
        status: 'ACTIVE',
        expiresAt: newExpiresAt
      });
    }

    return {
      draft: typeof savedDraft.toJSON === 'function' ? savedDraft.toJSON() : savedDraft,
      issuedGuestCookieToken
    };
  }

  /**
   * Restores the active non-expired draft for the authenticated customer or matching guest cookie.
   * Rotates guest uploadSessionToken if sessionStorage was lost after browser restart.
   */
  async getActiveDraft({ req, visaSlug = '', countrySlug = '', serviceType = 'VISA', serviceSlug = '' }) {
    const customerUser = req.user || null;
    if (isAdminRole(customerUser)) {
      return { draft: null, missingDocumentsCount: 0, expiredNotice: false, uploadSessionToken: '' };
    }

    const rawGuestCookie = String(req.cookies?.[DRAFT_COOKIE_NAME] || '').trim();
    const guestTokenHash = hashDraftGuestToken(rawGuestCookie);
    const normalizedType = normalizeDraftServiceType(serviceType);
    const cleanVisa = buildScopedDraftSlug({ serviceType: normalizedType, serviceSlug, visaSlug });
    const cleanCountry = String(countrySlug || '').trim();
    const now = new Date();

    const scopeQuery = cleanVisa
      ? { $or: [{ visaSlug: cleanVisa }, ...(normalizedType === 'VISA' && cleanCountry ? [{ countrySlug: cleanCountry, visaSlug: '' }] : [])] }
      : cleanCountry
        ? { countrySlug: cleanCountry }
        : {};

    let draft = null;
    let matchedViaGuestCookie = false;

    if (customerUser) {
      draft = await ApplicationDraft.findOne({
        customer: customerUser._id,
        status: 'ACTIVE',
        ...scopeQuery
      }).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');

      if (!draft && guestTokenHash) {
        draft = await ApplicationDraft.findOne({
          guestTokenHash,
          customer: null,
          status: 'ACTIVE',
          ...scopeQuery
        }).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');
        if (draft) {
          matchedViaGuestCookie = true;
        }
      }
    } else if (guestTokenHash) {
      draft = await ApplicationDraft.findOne({
        guestTokenHash,
        customer: null,
        status: 'ACTIVE',
        ...scopeQuery
      }).sort({ updatedAt: -1 }).select('+guestTokenHash +uploadSessionHash +sensitiveDataEncrypted');
      if (draft) {
        matchedViaGuestCookie = true;
      }
    }

    if (!draft) {
      return { draft: null, missingDocumentsCount: 0, expiredNotice: false, uploadSessionToken: '' };
    }

    if (new Date(draft.expiresAt) <= now) {
      await ApplicationDraft.findByIdAndUpdate(draft._id, { $set: { status: 'INVALIDATED' } }).catch(() => {});
      return { draft: null, missingDocumentsCount: 0, expiredNotice: true, uploadSessionToken: '' };
    }

    // Revalidate all staged document references in the restored draft
    const storageKeys = collectDraftStorageKeys({
      travellers: draft.travellers,
      sharedDocs: draft.sharedDocs,
      travellerOcrMap: draft.travellerOcrMap,
      uploadedDocuments: draft.uploadedDocuments
    });
    const clientUploadToken = resolveUploadSessionToken(req, {});
    const { validKeys, validDocIds, missingCount } = await this._resolveAuthorizedDraftDocMap({
      storageKeys,
      customerUser,
      checkoutSessionId: draft.checkoutSessionId,
      uploadSessionToken: clientUploadToken,
      guestTokenMatches: matchedViaGuestCookie || Boolean(customerUser && draft.customer?.toString() === customerUser._id.toString())
    });

    const { cleanTravellers, cleanSharedDocs, cleanOcrMap } = this._filterDraftPayloadByAuthorizedKeys({
      travellers: draft.travellers,
      sharedDocs: draft.sharedDocs,
      travellerOcrMap: draft.travellerOcrMap,
      validKeys
    });

    const cleanUploadedDocuments = {};
    for (const [docKey, meta] of Object.entries(draft.uploadedDocuments || {})) {
      const safe = sanitizeDocMetadata(meta);
      if (safe && (!safe.storageKey || validKeys.has(safe.storageKey))) {
        cleanUploadedDocuments[docKey] = {
          ...safe,
          requirementKey: String(meta?.requirementKey || docKey).trim(),
          documentType: String(meta?.documentType || safe.name || '').trim(),
          fileSize: Number(meta?.fileSize) || 0
        };
      }
    }

    let decryptedSensitive = null;
    let sensitiveDecryptionFailed = false;
    if (draft.sensitiveDataEncrypted) {
      decryptedSensitive = decryptSensitivePayload(
        draft.sensitiveDataEncrypted,
        `draft:${draft.checkoutSessionId || ''}`
      );
      if (!decryptedSensitive) {
        sensitiveDecryptionFailed = true;
        logger.warn('Draft sensitive payload could not be decrypted; preserving ciphertext untouched.');
      }
    }

    // Ensure sessionStorage has a valid uploadSessionToken even after closing & reopening browser
    let effectiveUploadToken = clientUploadToken;
    const dbUpdates = {};
    if (customerUser && !draft.customer) {
      dbUpdates.customer = customerUser._id;
    }

    if (!effectiveUploadToken && validDocIds.length > 0) {
      effectiveUploadToken = generateUploadSessionToken();
      const rotatedHash = hashUploadSessionToken(effectiveUploadToken);
      dbUpdates.uploadSessionHash = rotatedHash;
      await Document.updateMany(
        { _id: { $in: validDocIds }, application: null, isDeleted: false },
        {
          $set: {
            stagingSessionHash: rotatedHash,
            ...(customerUser ? { customer: customerUser._id } : {})
          }
        }
      ).catch(() => {});
    } else if (customerUser && validDocIds.length > 0) {
      await Document.updateMany(
        { _id: { $in: validDocIds }, application: null, customer: null, isDeleted: false },
        { $set: { customer: customerUser._id } }
      ).catch(() => {});
    }

    if (Object.keys(dbUpdates).length > 0) {
      await ApplicationDraft.findByIdAndUpdate(draft._id, { $set: dbUpdates }).catch(() => {});
    }

    const normalizedStep = TRANSIENT_OCR_STEP_RECOVERY[draft.currentStep] || draft.currentStep || 'name';
    const jsonDraft = typeof draft.toJSON === 'function' ? draft.toJSON() : { ...draft };
    jsonDraft.currentStep = normalizedStep;
    jsonDraft.travellers = cleanTravellers;
    jsonDraft.sharedDocs = cleanSharedDocs;
    jsonDraft.travellerOcrMap = cleanOcrMap;
    jsonDraft.uploadedDocuments = cleanUploadedDocuments;
    jsonDraft.formData = mergeDraftFormData(draft.formData || {}, decryptedSensitive);

    return {
      draft: jsonDraft,
      missingDocumentsCount: missingCount,
      expiredNotice: false,
      sensitiveDecryptionFailed,
      uploadSessionToken: effectiveUploadToken || ''
    };
  }

  /**
   * Transfers ownership of a guest draft & its staged documents cleanly to the newly authenticated customer.
   */
  async claimGuestDraft({ req, checkoutSessionId = '', visaSlug = '', serviceType = 'VISA', serviceSlug = '' }) {
    const customerUser = req.user;
    if (!customerUser || isAdminRole(customerUser)) {
      throw ApiError.forbidden('Customer authentication is required to transfer draft ownership.');
    }

    const rawGuestCookie = String(req.cookies?.[DRAFT_COOKIE_NAME] || '').trim();
    const guestTokenHash = hashDraftGuestToken(rawGuestCookie);
    if (!guestTokenHash) {
      return { claimed: false, draft: null };
    }

    const scopedSlug = buildScopedDraftSlug({ serviceType, serviceSlug, visaSlug });
    const now = new Date();
    const draft = await ApplicationDraft.findOne({
      guestTokenHash,
      status: 'ACTIVE',
      expiresAt: { $gt: now },
      ...(checkoutSessionId ? { checkoutSessionId } : {}),
      ...(scopedSlug ? { visaSlug: scopedSlug } : {})
    }).sort({ updatedAt: -1 }).select('+guestTokenHash');

    if (!draft) {
      return { claimed: false, draft: null };
    }

    if (draft.customer && draft.customer.toString() !== customerUser._id.toString()) {
      throw ApiError.forbidden('This draft already belongs to another customer account.');
    }

    draft.customer = customerUser._id;
    await draft.save();

    const keys = collectDraftStorageKeys({
      travellers: draft.travellers,
      sharedDocs: draft.sharedDocs,
      travellerOcrMap: draft.travellerOcrMap,
      uploadedDocuments: draft.uploadedDocuments
    });
    if (keys.length > 0) {
      await Document.updateMany(
        { storageKey: { $in: keys }, application: null, customer: null, isDeleted: false },
        { $set: { customer: customerUser._id } }
      ).catch(() => {});
    }

    return {
      claimed: true,
      draft: typeof draft.toJSON === 'function' ? draft.toJSON() : draft
    };
  }

  /**
   * Streams or resolves a short-lived authorized preview URL for a staged draft document
   * without storing persistent signed URLs in browser storage or the draft document.
   */
  async getAuthorizedDraftDocumentPreview({ req, documentId, visaSlug = '' }) {
    const customerUser = req.user || null;
    if (isAdminRole(customerUser)) {
      throw ApiError.forbidden('Administrative sessions cannot use guest draft previews.');
    }

    const doc = await Document.findOne({ _id: documentId, isDeleted: false });
    if (!doc || !doc.storageKey) {
      throw ApiError.notFound('Staged document not found or has expired.');
    }

    const rawGuestCookie = String(req.cookies?.[DRAFT_COOKIE_NAME] || '').trim();
    const guestTokenHash = hashDraftGuestToken(rawGuestCookie);
    const now = new Date();

    let authorized = Boolean(customerUser && doc.customer && doc.customer.toString() === customerUser._id.toString());
    if (!authorized) {
      const draftQuery = customerUser
        ? { customer: customerUser._id, status: 'ACTIVE', expiresAt: { $gt: now } }
        : guestTokenHash
          ? { guestTokenHash, customer: null, status: 'ACTIVE', expiresAt: { $gt: now } }
          : null;

      if (draftQuery) {
        if (visaSlug) draftQuery.visaSlug = visaSlug;
        const draft = await ApplicationDraft.findOne(draftQuery).sort({ updatedAt: -1 });
        if (draft) {
          const keys = collectDraftStorageKeys({
            travellers: draft.travellers,
            sharedDocs: draft.sharedDocs,
            travellerOcrMap: draft.travellerOcrMap,
            uploadedDocuments: draft.uploadedDocuments
          });
          authorized = keys.includes(doc.storageKey);
        }
      }
    }

    if (!authorized) {
      throw ApiError.forbidden('You are not authorized to preview this draft document.');
    }

    const previewUrl = await storageService.getSignedUrl(doc.storageKey, 300); // 5-min ephemeral preview URL
    return {
      documentId: String(doc._id),
      mimeType: doc.mimeType,
      originalFilename: doc.originalFilename,
      previewUrl
    };
  }

  /**
   * Invalidates active drafts cleanly after final application submission.
   */
  async markFinalizedByCheckout({ customerId, checkoutSessionId = '', referenceNumber = '', guestToken = '' }) {
    if (!customerId && !guestToken) return;
    const guestHash = guestToken ? hashDraftGuestToken(guestToken) : '';
    const orClauses = [];
    if (customerId && checkoutSessionId) {
      orClauses.push({ customer: customerId, checkoutSessionId });
    }
    if (guestHash) {
      orClauses.push({ guestTokenHash: guestHash, ...(checkoutSessionId ? { checkoutSessionId } : {}) });
    }
    if (orClauses.length === 0) return;

    await ApplicationDraft.updateMany(
      { $or: orClauses, status: 'ACTIVE' },
      {
        $set: {
          status: 'FINALIZED',
          finalizedApplicationRef: String(referenceNumber || '').trim()
        }
      }
    ).catch((err) => logger.warn('Failed to finalize active drafts:', err?.message));
  }

  async invalidateActiveDraft({ req, visaSlug = '', countrySlug = '', serviceType = 'VISA', serviceSlug = '' }) {
    const customerUser = req.user || null;
    const rawGuestCookie = String(req.cookies?.[DRAFT_COOKIE_NAME] || '').trim();
    const guestTokenHash = hashDraftGuestToken(rawGuestCookie);
    const scopedSlug = buildScopedDraftSlug({ serviceType, serviceSlug, visaSlug });
    const orClauses = [];

    if (customerUser && !isAdminRole(customerUser)) {
      orClauses.push({
        customer: customerUser._id,
        ...(scopedSlug ? { visaSlug: scopedSlug } : countrySlug ? { countrySlug } : {})
      });
    }
    if (guestTokenHash) {
      orClauses.push({
        guestTokenHash,
        ...(scopedSlug ? { visaSlug: scopedSlug } : countrySlug ? { countrySlug } : {})
      });
    }

    if (orClauses.length === 0) return { invalidatedCount: 0 };

    const res = await ApplicationDraft.updateMany(
      { $or: orClauses, status: 'ACTIVE' },
      { $set: { status: 'INVALIDATED' } }
    );
    return { invalidatedCount: res?.modifiedCount || 0 };
  }
}

export const applicationDraftService = new ApplicationDraftService();
export default applicationDraftService;
