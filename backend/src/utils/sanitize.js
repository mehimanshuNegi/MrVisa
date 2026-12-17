import { APPLICATION_STATUS, PAYMENT_STAGE, PAYMENT_RESOURCE_TYPE, REQUIRED_ACTION } from '../constants/statuses.js';
import { evaluatePaymentSatisfaction } from '../constants/paymentPolicy.js';

/**
 * Sanitizes user input for safe usage in MongoDB regular expressions
 * Escapes regex special characters to prevent ReDoS and regex injection attacks
 */
export function escapeRegex(string) {
  if (typeof string !== 'string') return '';
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Computes authoritative customer eligibility for accessing issued visa details/downloads
 */
export function evaluateVisaIssuanceAccess(application) {
  if (!application) {
    return { isActuallyIssued: false, canAccessDownload: false, paymentEligibility: 'PAYMENT_REQUIRED' };
  }

  const hasTravellerIssuance = Array.isArray(application.visaDetails?.issuances) &&
    application.visaDetails.issuances.some((i) => i && i.outcome === 'ISSUED');
  const hasIssuanceMetadata = Boolean(
    application.visaDetails?.issuedAt ||
    application.visaDetails?.docNumber ||
    application.visaDetails?.downloadUrl ||
    hasTravellerIssuance
  );
  const isActuallyIssued =
    (application.status === APPLICATION_STATUS.VISA_ISSUED ||
      application.status === APPLICATION_STATUS.COMPLETED) &&
    hasIssuanceMetadata;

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

  const canAccessDownload = Boolean(isActuallyIssued && paymentPolicy.satisfied);

  return {
    isActuallyIssued,
    canAccessDownload,
    paymentEligibility,
    isPaid,
    isZeroServiceFee
  };
}

/**
 * Strips internal/admin-only fields from Application objects for customer-facing responses
 */
export function sanitizeApplicationForCustomer(application) {
  if (!application) return null;
  const json = typeof application.toJSON === 'function' ? application.toJSON() : JSON.parse(JSON.stringify(application));

  // Strip internal operator notes, payment locks, and checkout session internals
  delete json.adminNotes;
  delete json.checkoutSessionId;
  delete json.paymentLocks;

  const visaAccess = evaluateVisaIssuanceAccess(json);

  // Sanitize attached documents to remove internal storage paths/keys and enforce delivery payment gate
  if (Array.isArray(json.documents)) {
    json.documents = json.documents.map((doc) => {
      const d = typeof doc?.toJSON === 'function' ? doc.toJSON() : { ...doc };
      delete d.storageKey;
      delete d.stagingSessionHash;
      delete d.stagingExpiresAt;
      delete d.checkoutSessionId;

      const docTypeLower = String(d.documentType || '').toLowerCase();
      const isVisaDoc =
        d.documentCategory === 'ISSUED_VISA' ||
        ['visa', 'issued_visa', 'e_visa', 'e-visa', 'evisa', 'visa_document'].includes(docTypeLower) ||
        docTypeLower.includes('issued_visa');
      if (isVisaDoc && !visaAccess.canAccessDownload) {
        delete d.signedUrl;
        delete d.fileUrl;
        delete d.downloadUrl;
        d.downloadLocked = true;
      }
      return d;
    });
  }

  // Gate visaDetails strictly across ALL statuses unless genuinely issued AND fee-eligible
  if (json.visaDetails) {
    if (!visaAccess.canAccessDownload) {
      json.visaDetails = {
        issuedAt: json.visaDetails.issuedAt || null,
        downloadUrl: '',
        locked: Boolean(visaAccess.isActuallyIssued),
        issuances: Array.isArray(json.visaDetails.issuances)
          ? json.visaDetails.issuances.map((item) => ({
              travellerId: item.travellerId,
              outcome: item.outcome,
              issuedAt: item.issuedAt || null,
              locked: true
            }))
          : []
      };
      json.visaDocNumber = '';
      json.validUntil = '';
      json.entryType = '';
      if (visaAccess.isActuallyIssued && !visaAccess.isPaid && !visaAccess.isZeroServiceFee) {
        json.requiredAction = REQUIRED_ACTION.PAY_SERVICE_FEE;
      }
    } else if (visaAccess.canAccessDownload && json.status === APPLICATION_STATUS.VISA_ISSUED) {
      json.requiredAction = REQUIRED_ACTION.VIEW_VISA;
    }
  }

  return json;
}

export default {
  escapeRegex,
  evaluateVisaIssuanceAccess,
  sanitizeApplicationForCustomer
};
