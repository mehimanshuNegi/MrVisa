/**
 * Application Data Access Service
 * Handles fetching, submission, and status management for customer visa applications.
 * Normalized for API and Database mapping.
 */

import { mockApplications } from '../data/mockApplications.js';
import { APPLICATION_STATUS, REQUIRED_ACTION } from '../models/status.js';
import { isMockMode } from './apiConfig.js';
import { apiClient, ApiError, AUTH_CONTEXTS } from './apiClient.js';

const STORAGE_KEY = 'mrvisa_applications';

import {
  documentService,
  normalizeDocument,
  getUploadSessionToken,
  setUploadSessionToken
} from './documentService.js';
export { normalizeDocument };

/**
 * Normalizes traveller record with stable IDs
 */
export function normalizeTraveller(rawTrav, index = 0) {
  if (!rawTrav) return null;
  const tId = rawTrav.id || rawTrav.travellerId || `trav_${index + 1}`;
  const fullName = rawTrav.name || `${rawTrav.firstName || ''} ${rawTrav.lastName || ''}`.trim() || 'Applicant';
  return {
    id: tId,
    travellerId: tId,
    name: fullName,
    firstName: rawTrav.firstName || fullName.split(' ')[0] || '',
    lastName: rawTrav.lastName || fullName.split(' ').slice(1).join(' ') || '',
    email: rawTrav.email || '',
    phone: rawTrav.phone || '',
    passportNumber: rawTrav.passportNumber || '',
    placeOfIssue: rawTrav.placeOfIssue || '',
    issueDate: rawTrav.issueDate || rawTrav.passportIssueDate || rawTrav.passportIssuedOn || '',
    passportIssuedOn: rawTrav.passportIssuedOn || rawTrav.issueDate || rawTrav.passportIssueDate || '',
    expiryDate: rawTrav.expiryDate || rawTrav.passportExpiry || '',
    nationality: rawTrav.nationality || 'Indian',
    dob: rawTrav.dob || rawTrav.dateOfBirth || '',
    dateOfBirth: rawTrav.dateOfBirth || rawTrav.dob || '',
    gender: rawTrav.gender || 'Male',
    issuanceStatus: rawTrav.issuanceStatus || 'PENDING',
    rejectionReason: rawTrav.rejectionReason || '',
    documents: Array.isArray(rawTrav.documents)
      ? rawTrav.documents.map((d) => normalizeDocument(d, '', tId)).filter(Boolean)
      : []
  };
}

/**
 * Normalizes raw application data into a predictable frontend entity
 */
export function normalizeApplication(raw) {
  if (!raw) return null;
  const appId = raw.referenceNumber || raw.id || raw.applicationId || `MV-${Math.floor(100000 + Math.random() * 900000)}`;
  const travellers = Array.isArray(raw.travellers)
    ? raw.travellers.map((t, idx) => normalizeTraveller(t, idx)).filter(Boolean)
    : [];

  const rawDocs = Array.isArray(raw.documents) ? raw.documents : [];
  const documents = rawDocs.map((d) => normalizeDocument(d, appId)).filter(Boolean);

  const countryObj = typeof raw.country === 'object' && raw.country !== null ? raw.country : null;
  const visaObj = typeof raw.visa === 'object' && raw.visa !== null ? raw.visa : null;

  const countryDisplay = countryObj?.displayName || countryObj?.name || raw.countryName || raw.destination || 'Destination';
  const countrySlug = countryObj?.slug || raw.countryId || raw.visaId || '';
  const flagEmoji = raw.flagEmoji || countryObj?.flagEmoji || '🌍';
  const visaType = visaObj?.visaType || raw.visaType || 'E-Visa';

  const amountVal = raw.amountPaid || (raw.pricingSnapshot?.totalAmount !== undefined
    ? `₹${Number(raw.pricingSnapshot.totalAmount).toLocaleString('en-IN')}`
    : raw.amount || '₹0');

  return {
    id: appId,
    _id: raw._id || appId,
    applicationId: appId,
    referenceNumber: appId,
    userId: raw.customer?.id || raw.customer?._id || raw.userId || 'usr_guest_01',
    visaId: visaObj?.slug || visaObj?.id || raw.visaId || countrySlug,
    countryId: countrySlug,
    countryName: countryDisplay,
    destination: countryDisplay,
    flagEmoji,
    visaType,
    travellerCount: raw.travellerCount || travellers.length || raw.pricingSnapshot?.travellerCount || 1,
    travellers,
    documents,
    pricingSnapshot: raw.pricingSnapshot || null,
    submittedDate: raw.submittedDate || (raw.createdAt ? new Date(raw.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })),
    submittedAt: raw.submittedAt || (raw.createdAt ? new Date(raw.createdAt).toISOString() : new Date().toISOString()),
    status: raw.status || APPLICATION_STATUS.APPLICATION_RECEIVED,
    paymentStatus: raw.paymentStatus || 'PENDING',
    governmentPaymentStatus: raw.governmentPaymentStatus || (raw.paymentStatus === 'SUCCESS' ? 'SUCCESS' : 'PENDING'),
    servicePaymentStatus: raw.servicePaymentStatus || 'PENDING',
    amountPaid: amountVal,
    amount: amountVal,
    expectedDate: raw.expectedCompletionDate || raw.expectedDate || raw.expectedCompletion || 'Within processing window',
    expectedCompletion: raw.expectedCompletionDate || raw.expectedCompletion || raw.expectedDate || 'Within processing window',
    additionalInformation: raw.additionalInformation || '',
    previousVisaRefusal: Boolean(raw.previousVisaRefusal),
    previousVisaRefusalCountry: raw.previousVisaRefusalCountry || '',
    previousVisaRefusalReason: raw.previousVisaRefusalReason || '',
    feedback: raw.feedback || null,
    adminMessage: raw.adminMessage || '',
    adminNotes: raw.adminNotes || '',
    requiredAction: raw.requiredAction || REQUIRED_ACTION.NONE,
    correctionRequests: Array.isArray(raw.correctionRequests) ? raw.correctionRequests : [],
    visaDocNumber: raw.visaDocNumber || raw.visaDetails?.docNumber || '',
    validUntil: raw.validUntil || raw.visaDetails?.validUntil || '',
    entryType: raw.entryType || raw.visaDetails?.entryType || '',
    visaDetails: raw.visaDetails || {
      docNumber: raw.visaDocNumber || '',
      validUntil: raw.validUntil || '',
      entryType: raw.entryType || '',
      downloadUrl: raw.visaDetails?.downloadUrl || '',
      issuances: []
    },
    timeline: Array.isArray(raw.timeline) && raw.timeline.length > 0
      ? raw.timeline
      : [
          { stage: 'Application Submitted', completed: true, timestamp: raw.submittedDate || 'Just now' },
          { stage: 'Documents Verified', completed: false, current: true },
          { stage: 'Application Processing', completed: false, current: false },
          { stage: 'Visa Issued', completed: false, current: false }
        ]
  };
}

class ApplicationService {
  /**
   * Helper to load stored user applications from localStorage in mock mode
   */
  _getStoredApplications() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.warn('Failed to read stored applications:', e);
      return [];
    }
  }

  /**
   * Helper to persist applications in localStorage in mock mode
   */
  _setStoredApplications(apps) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
    } catch (e) {
      console.warn('Failed to persist applications:', e);
    }
  }

  /**
   * Fetch all applications for current user session (getMyApplications)
   */
  async getMyApplications() {
    return this.getApplications();
  }

  /**
   * Fetch all applications
   */
  async getApplications(options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    if (isMockMode()) {
      const localApps = this._getStoredApplications();
      // Combine mock applications and local newly created applications
      const localIds = new Set(localApps.map((a) => a.id));
      const combined = [...localApps, ...mockApplications.filter((a) => !localIds.has(a.id))];
      return combined.map(normalizeApplication);
    }

    const params = new URLSearchParams();
    if (options?.query) params.set('query', options.query);
    if (options?.status && options.status !== 'All' && options.status !== 'ALL') params.set('status', options.status);
    if (options?.queue) params.set('queue', options.queue);
    if (options?.page) params.set('page', String(options.page));
    params.set('limit', String(options?.limit || 100));
    const qs = params.toString();

    const rawList = await apiClient(`/applications${qs ? `?${qs}` : ''}`, { authContext });
    const items = Array.isArray(rawList) ? rawList : rawList.data || [];
    return items.map(normalizeApplication);
  }

  /**
   * Fetch a single application by ID (e.g. MV-10284)
   */
  async getApplicationById(id, options = {}) {
    if (!id) return null;
    const cleanId = id.trim().toLowerCase();
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;

    if (isMockMode()) {
      const all = await this.getApplications();
      const found = all.find((a) => a.id.toLowerCase() === cleanId);
      return found ? normalizeApplication(found) : null;
    }

    const raw = await apiClient(`/applications/${encodeURIComponent(cleanId)}`, { authContext });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Submit a new visa application
   */
  async createApplication(applicationData) {
    if (isMockMode()) {
      const normalized = normalizeApplication(applicationData);
      const existing = this._getStoredApplications();
      this._setStoredApplications([normalized, ...existing.filter((a) => a.id !== normalized.id)]);
      return normalized;
    }

    const contextId = String(applicationData?.checkoutSessionId || '').trim();
    const uploadSessionToken = applicationData?.uploadSessionToken || getUploadSessionToken(contextId);
    const payload = {
      ...applicationData,
      ...(uploadSessionToken ? { uploadSessionToken } : {})
    };
    const headers = {
      ...(uploadSessionToken ? { 'x-upload-session-token': uploadSessionToken } : {}),
      ...(contextId ? { 'x-checkout-session-id': contextId } : {})
    };

    const raw = await apiClient('/applications', {
      method: 'POST',
      body: payload,
      headers
    });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Update an existing application's data
   */
  async updateApplication(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    if (isMockMode()) {
      const all = await this.getApplications();
      const idx = all.findIndex((a) => a.id.toLowerCase() === id.toLowerCase());
      if (idx === -1) throw new Error(`Application ${id} not found`);

      const updated = normalizeApplication({ ...all[idx], ...updates });
      const stored = this._getStoredApplications();
      const sIdx = stored.findIndex((a) => a.id.toLowerCase() === id.toLowerCase());
      if (sIdx >= 0) {
        stored[sIdx] = updated;
        this._setStoredApplications(stored);
      } else {
        this._setStoredApplications([updated, ...stored]);
      }
      return updated;
    }

    const raw = await apiClient(`/applications/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: updates,
      authContext
    });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Delete an application permanently (Admin action)
   */
  async deleteApplication(id, options = {}) {
    if (!id) throw new Error('Application ID is required');
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;

    if (isMockMode()) {
      const stored = this._getStoredApplications();
      const updated = stored.filter((a) => a.id !== id && a._id !== id);
      this._setStoredApplications(updated);
      return { success: true, deletedId: id };
    }

    const raw = await apiClient(`/applications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      authContext
    });
    return raw?.data || raw;
  }

  /**
   * Upload a document for a specific application
   */
  async uploadDocument(applicationId, documentData) {
    if (isMockMode()) {
      return this.updateApplicationAction(applicationId, {
        actionType: REQUIRED_ACTION.UPLOAD_DOCUMENT,
        documentUpdates: [documentData]
      });
    }

    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/documents`, {
      method: 'POST',
      body: documentData
    });
    return normalizeDocument(raw.data || raw, applicationId);
  }

  /**
   * Customer action update (e.g. re-uploading replacement documents for ADDITIONAL_INFORMATION_REQUIRED)
   */
  async updateApplicationAction(id, payload = {}) {
    const {
      actionType = REQUIRED_ACTION.UPLOAD_DOCUMENT,
      documentUpdates = [],
      message = '',
      correctionRequestId = '',
      replacementDocumentId = '',
      correctionResponses = [],
      updatedFields = undefined
    } = payload || {};

    if (isMockMode()) {
      const all = await this.getApplications();
      const current = all.find((a) => a.id.toLowerCase() === id.toLowerCase());
      if (!current) throw new Error(`Application ${id} not found`);

      // Advance state to DOCUMENTS_UNDER_REVIEW when required info is submitted
      const updatedApp = normalizeApplication({
        ...current,
        status: APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
        requiredAction: REQUIRED_ACTION.NONE,
        adminMessage: message || 'Updated documents uploaded by customer. Specialist re-verification underway.',
        documents: current.documents.map((d) => {
          if (d.status === 'NEEDS_REUPLOAD' || d.status === 'Needs Re-upload') {
            return { ...d, status: 'PENDING' };
          }
          return d;
        })
      });

      const localApps = this._getStoredApplications();
      const localIdx = localApps.findIndex((a) => a.id.toLowerCase() === id.toLowerCase());
      if (localIdx >= 0) {
        localApps[localIdx] = updatedApp;
        this._setStoredApplications(localApps);
      } else {
        this._setStoredApplications([updatedApp, ...localApps]);
      }

      return updatedApp;
    }

    const body = {
      actionType,
      documentUpdates,
      message,
      ...(correctionRequestId ? { correctionRequestId } : {}),
      ...(replacementDocumentId ? { replacementDocumentId } : {}),
      ...(Array.isArray(correctionResponses) && correctionResponses.length > 0 ? { correctionResponses } : {}),
      ...(updatedFields ? { updatedFields } : {})
    };

    const raw = await apiClient(`/applications/${encodeURIComponent(id)}/actions`, {
      method: 'POST',
      body
    });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Administrator: Request targeted corrections on documents / requirements
   */
  async requestCorrections(applicationId, payload) {
    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/correction-requests`, {
      method: 'POST',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Administrator: Upload an official issued visa PDF
   */
  async uploadIssuedVisaPdf(applicationId, formData) {
    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/issued-visas`, {
      method: 'POST',
      body: formData,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return normalizeDocument(raw.data || raw, applicationId);
  }

  /**
   * Administrator: Confirm official visa issuance once PDF(s) & details are complete
   */
  async confirmVisaIssuance(applicationId, payload) {
    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/issue-visa`, {
      method: 'POST',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return normalizeApplication(raw.data || raw);
  }

  /**
   * Fetch timeline steps for an application
   */
  async getApplicationTimeline(applicationId) {
    const app = await this.getApplicationById(applicationId);
    return app?.timeline || [];
  }

  /**
   * Fetch issued visa details for an application
   */
  async getApplicationVisa(applicationId) {
    const app = await this.getApplicationById(applicationId);
    return app?.visaDetails || null;
  }

  /**
   * Submit post-application feedback & rating
   */
  async submitFeedback(applicationId, { rating, comment = '' }) {
    if (isMockMode()) {
      return {
        applicationId,
        rating,
        comment,
        submittedAt: new Date().toISOString()
      };
    }

    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/feedback`, {
      method: 'POST',
      body: { rating, comment }
    });
    return raw.data || raw;
  }

  /**
   * Fetch feedback for an application
   */
  async getApplicationFeedback(applicationId, options = {}) {
    if (isMockMode()) return null;
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient(`/applications/${encodeURIComponent(applicationId)}/feedback`, { authContext });
    return raw.data || raw;
  }

  /**
   * Process passport image or PDF via backend OCR and MRZ parser
   * @param {File} file Passport document or image file (PDF/JPG/PNG/WEBP)
   * @param {string|object} options Applicant full name or options object
   */
  async processPassportOcr(file, options = '') {
    if (!file) {
      return {
        success: false,
        uploadFailed: true,
        status: 'UPLOAD_FAILED',
        canContinueManually: true,
        errorMessage: 'Please select a passport document or image file to upload.',
        message: 'Please select a passport document or image file to upload.',
        uploadedDocument: null
      };
    }

    const formData = new FormData();
    formData.append('file', file);

    const fullName = typeof options === 'string' ? options : (options?.fullName || '');
    const pageType = typeof options === 'object' ? (options?.pageType || 'front') : 'front';
    const frontExtractedData = typeof options === 'object' ? (options?.frontExtractedData || {}) : {};
    const previousStorageKey = typeof options === 'object' ? (options?.previousStorageKey || '') : '';
    const checkoutSessionId = typeof options === 'object' ? String(options?.checkoutSessionId || '').trim() : '';

    if (fullName) {
      formData.append('fullName', fullName);
      formData.append('name', fullName);
    }
    formData.append('pageType', pageType);
    if (Object.keys(frontExtractedData).length > 0) {
      formData.append('frontExtractedData', JSON.stringify(frontExtractedData));
    }
    if (previousStorageKey) {
      formData.append('previousStorageKey', previousStorageKey);
    }
    if (checkoutSessionId) {
      formData.append('checkoutSessionId', checkoutSessionId);
    }

    try {
      const uploadSessionToken = options?.uploadSessionToken || getUploadSessionToken(checkoutSessionId);
      const headers = {
        ...(uploadSessionToken ? { 'x-upload-session-token': uploadSessionToken } : {}),
        ...(checkoutSessionId ? { 'x-checkout-session-id': checkoutSessionId } : {})
      };
      const response = await apiClient('/applications/passport-ocr', {
        method: 'POST',
        body: formData,
        headers
      });
      const result = response.data || response;
      if (result?.uploadedDocument?.uploadSessionToken) {
        setUploadSessionToken(result.uploadedDocument.uploadSessionToken, checkoutSessionId);
      } else if (result?.uploadSessionToken) {
        setUploadSessionToken(result.uploadSessionToken, checkoutSessionId);
      }
      return result;
    } catch (err) {
      if (err?.status === 401) {
        throw new Error('Your session has expired. Please sign in again.');
      }
      // Manual fallback preservation: when OCR returns 503/429/timeout or fails transiently,
      // preserve the customer's original passport scan in private storage via /documents/upload
      const isOcrOverloadOrUnavailable = err?.status === 503 || err?.status === 429 || err?.status >= 500;
      if (isOcrOverloadOrUnavailable && file) {
        try {
          const fallbackForm = new FormData();
          fallbackForm.append('file', file);
          fallbackForm.append('documentType', pageType === 'back' ? 'PASSPORT_BACK' : 'PASSPORT_FRONT');
          fallbackForm.append('name', pageType === 'back' ? 'Passport Back Page' : 'Passport Front Page');
          if (previousStorageKey) fallbackForm.append('previousStorageKey', previousStorageKey);
          if (checkoutSessionId) fallbackForm.append('checkoutSessionId', checkoutSessionId);

          const staged = await documentService.uploadDocumentDirect(fallbackForm, '', { checkoutSessionId });
          const stagedDoc = {
            documentId: staged?.documentId || staged?.id || '',
            name: staged?.name || (pageType === 'back' ? 'Passport Back Page' : 'Passport Front Page'),
            originalFilename: staged?.originalFilename || file.name,
            storageKey: staged?.storageKey || '',
            fileSize: staged?.fileSize || file.size,
            mimeType: staged?.mimeType || file.type,
            uploadSessionToken: staged?.uploadSessionToken || getUploadSessionToken(checkoutSessionId)
          };
          return {
            success: false,
            pageType,
            ocrUnavailable: true,
            manualEntryRequired: true,
            canContinueManually: true,
            uploadedDocument: stagedDoc,
            message: 'Passport scan saved securely. Automatic reading is temporarily busy—please enter passport details manually.'
          };
        } catch {
          // fall through to standard uploadFailed return
        }
      }
      const message =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Passport document upload or OCR failed. Please retry or enter details manually.';
      return {
        success: false,
        uploadFailed: true,
        status: 'UPLOAD_FAILED',
        canContinueManually: true,
        errorMessage: message,
        message,
        uploadedDocument: null
      };
    }
  }

  /**
   * Upload and automatically validate passport-size photograph
   */
  async processPassportPhoto(file, options = {}) {
    const checkoutSessionId = String(options?.checkoutSessionId || '').trim();
    const formData = new FormData();
    formData.append('file', file);
    if (options.visaId) formData.append('visaId', options.visaId);
    if (options.previousStorageKey) formData.append('previousStorageKey', options.previousStorageKey);
    if (options.frontStorageKey) formData.append('frontStorageKey', options.frontStorageKey);
    if (checkoutSessionId) formData.append('checkoutSessionId', checkoutSessionId);

    try {
      const uploadSessionToken = options?.uploadSessionToken || getUploadSessionToken(checkoutSessionId);
      const headers = {
        ...(uploadSessionToken ? { 'x-upload-session-token': uploadSessionToken } : {}),
        ...(checkoutSessionId ? { 'x-checkout-session-id': checkoutSessionId } : {})
      };
      const response = await apiClient('/applications/passport-photo', {
        method: 'POST',
        body: formData,
        headers
      });

      const result = response?.data || response;
      if (result?.uploadSessionToken) {
        setUploadSessionToken(result.uploadSessionToken, checkoutSessionId);
      } else if (result?.uploadedDocument?.uploadSessionToken) {
        setUploadSessionToken(result.uploadedDocument.uploadSessionToken, checkoutSessionId);
      }
      return result;
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      const rawData = err?.response?.data || err?.data;
      const safeData =
        rawData && typeof rawData === 'object'
          ? {
              ...(rawData.code ? { code: rawData.code } : {}),
              ...(rawData.message ? { message: rawData.message } : {}),
              ...(Array.isArray(rawData.errors) ? { errors: rawData.errors } : {}),
              ...(rawData.retryAfterSeconds !== undefined ? { retryAfterSeconds: rawData.retryAfterSeconds } : {})
            }
          : null;

      if (status === 401) {
        const authErr = new ApiError('Your session has expired. Please sign in again.', 401, safeData);
        authErr.code = err?.code || safeData?.code || 'SESSION_EXPIRED';
        throw authErr;
      }

      const safeMessage =
        safeData?.message ||
        err?.message ||
        'Photograph upload failed. Please retry uploading a clear JPG, PNG, or WEBP photograph.';
      const preservedErr = new ApiError(safeMessage, status, safeData);
      preservedErr.code = err?.code || safeData?.code || null;
      if (err?.retryAfterSeconds !== undefined && preservedErr.retryAfterSeconds == null) {
        preservedErr.retryAfterSeconds = err.retryAfterSeconds;
      }
      throw preservedErr;
    }
  }

  /**
   * Securely link an unclaimed guest application to the authenticated customer account
   * @param {Object} params
   * @param {string} params.referenceNumber
   * @param {string} params.verificationKey
   */
  async claimGuestApplication({ referenceNumber, passportNumber = '', verificationKey = '' }) {
    const response = await apiClient('/applications/claim', {
      method: 'POST',
      body: JSON.stringify({
        referenceNumber,
        passportNumber: passportNumber || verificationKey,
        ...(verificationKey ? { verificationKey } : {})
      })
    });
    const app = response?.data || response;
    return normalizeApplication(app);
  }

  /**
   * Fetch active server-side application draft for customer or guest HttpOnly cookie
   */
  async getApplicationDraft({ visaSlug = '', countrySlug = '', serviceType = 'VISA', serviceSlug = '', checkoutSessionId = '' } = {}) {
    if (isMockMode()) {
      return { draft: null, missingDocumentsCount: 0, expiredNotice: false, uploadSessionToken: '' };
    }
    const uploadSessionToken = getUploadSessionToken(checkoutSessionId);
    const headers = {
      ...(uploadSessionToken ? { 'x-upload-session-token': uploadSessionToken } : {}),
      ...(checkoutSessionId ? { 'x-checkout-session-id': checkoutSessionId } : {})
    };
    const res = await apiClient('/applications/draft', {
      params: { visaSlug, countrySlug, serviceType, serviceSlug },
      headers,
      authContext: AUTH_CONTEXTS.CUSTOMER
    });
    const data = res?.data || res || {};
    const draft = data.draft || null;
    if (draft?.checkoutSessionId && data.uploadSessionToken) {
      setUploadSessionToken(data.uploadSessionToken, draft.checkoutSessionId);
    }
    return data;
  }

  /**
   * Persist application draft to server cleanly with optimistic concurrency revision
   */
  async saveApplicationDraft(payload, options = {}) {
    if (isMockMode()) {
      return { draft: null };
    }
    const contextId = String(payload?.checkoutSessionId || '').trim();
    const uploadSessionToken = payload?.uploadSessionToken || getUploadSessionToken(contextId);
    const headers = {
      ...(uploadSessionToken ? { 'x-upload-session-token': uploadSessionToken } : {}),
      ...(contextId ? { 'x-checkout-session-id': contextId } : {})
    };
    const res = await apiClient('/applications/draft', {
      method: 'PUT',
      body: {
        ...payload,
        ...(uploadSessionToken ? { uploadSessionToken } : {})
      },
      headers,
      keepalive: Boolean(options?.keepalive),
      authContext: AUTH_CONTEXTS.CUSTOMER
    });
    return res?.data || res || {};
  }

  /**
   * Transfer guest draft ownership onto the newly authenticated customer session
   */
  async claimApplicationDraft({ checkoutSessionId = '', visaSlug = '', serviceType = 'VISA', serviceSlug = '' } = {}) {
    if (isMockMode()) return { claimed: false };
    const res = await apiClient('/applications/draft/claim', {
      method: 'POST',
      body: { checkoutSessionId, visaSlug, serviceType, serviceSlug },
      authContext: AUTH_CONTEXTS.CUSTOMER
    });
    return res?.data || res || {};
  }

  /**
   * Clear active draft and guest draft cookie
   */
  async deleteApplicationDraft({ visaSlug = '', countrySlug = '', serviceType = 'VISA', serviceSlug = '' } = {}) {
    if (isMockMode()) return { invalidatedCount: 0 };
    const res = await apiClient('/applications/draft', {
      method: 'DELETE',
      params: { visaSlug, countrySlug, serviceType, serviceSlug },
      authContext: AUTH_CONTEXTS.CUSTOMER
    });
    return res?.data || res || {};
  }

  /**
   * Fetch ephemeral 5-min preview URL for a staged draft document without caching signed URLs
   */
  async getDraftDocumentPreviewUrl(documentId, visaSlug = '') {
    if (isMockMode() || !documentId) return '';
    const res = await apiClient(`/applications/draft/document-preview/${encodeURIComponent(documentId)}`, {
      params: visaSlug ? { visaSlug } : undefined,
      authContext: AUTH_CONTEXTS.CUSTOMER
    });
    const data = res?.data || res || {};
    return data.previewUrl || '';
  }
}

export const applicationService = new ApplicationService();
export default applicationService;
