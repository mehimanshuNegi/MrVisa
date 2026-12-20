import Joi from 'joi';
import {
  APPLICATION_STATUS,
  REQUIRED_ACTION,
  CORRECTION_TARGET_TYPE,
  ISSUANCE_OUTCOME
} from '../constants/statuses.js';
import { validateName, validateFirstName, validateLastName } from '../utils/nameValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validatePhone } from '../utils/phoneValidator.js';

const nameValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validateName(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

const firstNameValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validateFirstName(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

const lastNameValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validateLastName(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

const emailValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validateEmail(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

const phoneValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validatePhone(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.cleanNumber || result.normalized;
};

const passportNumberCustom = (value, helpers) => {
  if (!value || value === 'Pending' || value === '—') return '';
  const clean = String(value).replace(/[\s-]/g, '').toUpperCase();
  if (clean.length < 6 || clean.length > 12 || !/^[A-Z0-9]+$/.test(clean) || !/\d/.test(clean)) {
    return helpers.message('Valid passport number (6–12 alphanumeric characters) is required');
  }
  return clean;
};

const travellerInputSchema = Joi.object({
  travellerId: Joi.string().allow('').optional(),
  name: Joi.string().trim().custom(nameValidatorCustom).required().messages({
    'any.required': 'Traveller name is required'
  }),
  firstName: Joi.string().trim().custom(firstNameValidatorCustom).allow('').optional(),
  lastName: Joi.string().trim().custom(lastNameValidatorCustom).allow('').optional(),
  email: Joi.string().trim().allow('').custom(emailValidatorCustom).optional(),
  phone: Joi.string().allow('').custom(phoneValidatorCustom).optional(),
  passportNumber: Joi.string().trim().allow('').custom(passportNumberCustom).optional(),
  placeOfIssue: Joi.string().allow('').optional(),
  issueDate: Joi.string().allow('').optional(),
  expiryDate: Joi.string().allow('').optional(),
  nationality: Joi.string().allow('').optional(),
  dob: Joi.string().allow('').optional(),
  gender: Joi.string().allow('').optional(),
  fatherName: Joi.string().allow('').optional(),
  motherName: Joi.string().allow('').optional(),
  spouseName: Joi.string().allow('').optional(),
  address: Joi.string().allow('').optional(),
  fileNumber: Joi.string().allow('').optional(),
  docs: Joi.object().optional()
});

export const createApplicationSchema = Joi.object({
  id: Joi.string().allow('').optional(),
  applicationId: Joi.string().allow('').optional(),
  visaId: Joi.string().trim().required().messages({
    'any.required': 'Visa offering identifier (visaId) is required'
  }),
  countryId: Joi.string().trim().allow('').optional(),
  status: Joi.string().valid(...Object.values(APPLICATION_STATUS)).optional(),
  travellers: Joi.array().items(travellerInputSchema).min(1).max(8).optional(),
  documents: Joi.array().items(Joi.object()).optional(),
  applicantName: Joi.string().trim().optional(),
  applicantEmail: Joi.string().trim().custom(emailValidatorCustom).optional(),
  applicantPhone: Joi.string().allow('').custom(phoneValidatorCustom).optional(),
  additionalInformation: Joi.string().allow('').optional(),
  previousVisaRefusal: Joi.boolean().optional(),
  previousVisaRefusalCountry: Joi.string().allow('').optional(),
  previousVisaRefusalReason: Joi.string().allow('').optional(),
  passportOcr: Joi.object().optional(),
  passportPhoto: Joi.object().optional(),
  otp: Joi.string().allow('').optional(),
  verificationToken: Joi.string().allow('').optional(),
  checkoutSessionId: Joi.string().trim().max(128).allow('').optional(),
  uploadSessionToken: Joi.string().trim().max(128).allow('').optional(),
  legalConsent: Joi.object({
    accepted: Joi.boolean().required(),
    termsAccepted: Joi.boolean().optional(),
    privacyAccepted: Joi.boolean().optional(),
    refundAccepted: Joi.boolean().optional(),
    dataProcessingAccepted: Joi.boolean().optional(),
    termsVersion: Joi.string().trim().allow('').optional(),
    privacyVersion: Joi.string().trim().allow('').optional(),
    refundVersion: Joi.string().trim().allow('').optional()
  }).optional()
}).options({ stripUnknown: true });

export const updateApplicationSchema = Joi.object({
  status: Joi.string().valid(...Object.values(APPLICATION_STATUS)).optional(),
  adminMessage: Joi.string().allow('').optional(),
  adminNotes: Joi.string().allow('').optional(),
  requiredAction: Joi.string().valid(...Object.values(REQUIRED_ACTION)).optional(),
  travellers: Joi.array().items(travellerInputSchema).min(1).max(8).optional(),
  applicantName: Joi.string().trim().optional(),
  applicantEmail: Joi.string().trim().custom(emailValidatorCustom).optional(),
  applicantPhone: Joi.string().optional(),
  additionalInformation: Joi.string().allow('').optional(),
  previousVisaRefusal: Joi.boolean().optional(),
  previousVisaRefusalCountry: Joi.string().allow('').optional(),
  previousVisaRefusalReason: Joi.string().allow('').optional(),
  passportOcr: Joi.object().optional(),
  documents: Joi.array().items(Joi.object()).optional(),
  visaDetails: Joi.object({
    docNumber: Joi.string().allow('').optional(),
    issueDate: Joi.string().allow('').optional(),
    expiryDate: Joi.string().allow('').optional(),
    validUntil: Joi.string().allow('').optional(),
    validity: Joi.string().allow('').optional(),
    entryType: Joi.string().allow('').optional(),
    remarks: Joi.string().allow('').optional(),
    downloadUrl: Joi.string().allow('').optional()
  }).optional()
});

export const submitFeedbackSchema = Joi.object({
  rating: Joi.number().integer().min(1).max(5).required().messages({
    'number.base': 'Rating must be a number between 1 and 5',
    'number.integer': 'Rating must be an integer between 1 and 5',
    'number.min': 'Rating must be at least 1 star',
    'number.max': 'Rating cannot exceed 5 stars',
    'any.required': 'Rating is required'
  }),
  comment: Joi.string().max(1000).allow('').optional()
});

export const submitApplicationSchema = Joi.object({
  notes: Joi.string().allow('').optional()
});

export const updateActionSchema = Joi.object({
  actionType: Joi.string().valid(...Object.values(REQUIRED_ACTION)).default(REQUIRED_ACTION.UPLOAD_DOCUMENT),
  message: Joi.string().allow('').optional(),
  correctionRequestId: Joi.string().trim().allow('').optional(),
  documentId: Joi.string().trim().allow('').optional(),
  replacementDocumentId: Joi.string().trim().allow('').optional(),
  correctionResponses: Joi.array().items(
    Joi.object({
      requestId: Joi.string().trim().required(),
      replacementDocumentId: Joi.string().trim().allow('').optional(),
      note: Joi.string().trim().max(1000).allow('').optional()
    })
  ).optional(),
  updatedFields: Joi.object().optional(),
  documentUpdates: Joi.array().items(Joi.object()).optional()
});

export const createCorrectionRequestsSchema = Joi.object({
  adminMessage: Joi.string().trim().max(1000).allow('').optional(),
  requiredAction: Joi.string().valid(...Object.values(REQUIRED_ACTION)).optional(),
  requests: Joi.array().min(1).items(
    Joi.object({
      targetType: Joi.string().valid(...Object.values(CORRECTION_TARGET_TYPE)).default(CORRECTION_TARGET_TYPE.DOCUMENT_REPLACEMENT),
      travellerId: Joi.string().trim().allow('').optional(),
      documentId: Joi.string().trim().allow('').optional(),
      requirementKey: Joi.string().trim().allow('').optional(),
      documentType: Joi.string().trim().allow('').optional(),
      reason: Joi.string().trim().min(3).max(500).required()
    })
  ).required()
});

export const confirmVisaIssuanceSchema = Joi.object({
  docNumber: Joi.string().trim().max(100).allow('').optional(),
  issueDate: Joi.string().trim().max(50).allow('').optional(),
  expiryDate: Joi.string().trim().max(50).allow('').optional(),
  validUntil: Joi.string().trim().max(50).allow('').optional(),
  validity: Joi.string().trim().max(100).allow('').optional(),
  entryType: Joi.string().trim().max(100).allow('').optional(),
  remarks: Joi.string().trim().max(1000).allow('').optional(),
  adminMessage: Joi.string().trim().max(1000).allow('').optional(),
  issuances: Joi.array().items(
    Joi.object({
      travellerId: Joi.string().trim().required(),
      outcome: Joi.string().valid(...Object.values(ISSUANCE_OUTCOME)).default(ISSUANCE_OUTCOME.ISSUED),
      visaNumber: Joi.string().trim().max(100).allow('').optional(),
      issueDate: Joi.string().trim().max(50).allow('').optional(),
      expiryDate: Joi.string().trim().max(50).allow('').optional(),
      validity: Joi.string().trim().max(100).allow('').optional(),
      entryType: Joi.string().trim().max(100).allow('').optional(),
      remarks: Joi.string().trim().max(500).allow('').optional(),
      documentId: Joi.string().trim().allow('').optional()
    })
  ).optional()
});

export const applicationQuerySchema = Joi.object({
  query: Joi.string().trim().allow('').optional(),
  status: Joi.string().allow('').optional(),
  queue: Joi.string().valid('all', 'active', 'unpaid', 'service_due').optional(),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(50)
});

export const claimApplicationSchema = Joi.object({
  referenceNumber: Joi.string().trim().uppercase().required().messages({
    'any.required': 'Application reference number is required'
  }),
  passportNumber: Joi.string().trim().allow('').optional(),
  verificationKey: Joi.string().trim().allow('').optional()
}).or('passportNumber', 'verificationKey').messages({
  'object.missing': 'Passport number is required to verify application ownership'
});

const draftStepEnum = [
  'name',
  'details',
  'passport_upload',
  'passport_processing',
  'passport_back_upload',
  'passport_back_processing',
  'passport_review',
  'passport_photo',
  'travellers',
  'documents',
  'review',
  'payment'
];

export const saveApplicationDraftSchema = Joi.object({
  serviceType: Joi.string().valid('VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL').default('VISA'),
  serviceSlug: Joi.string().trim().max(120).allow('').optional(),
  packageId: Joi.string().trim().max(120).allow('').optional(),
  configVersion: Joi.number().integer().min(1).allow(null).optional(),
  pendingOrderRef: Joi.string().trim().max(120).allow('').optional(),
  preserveExistingSensitive: Joi.boolean().optional(),
  formData: Joi.object().unknown(true).default({}),
  uploadedDocuments: Joi.object().unknown(true).default({}),
  visaSlug: Joi.string().trim().max(120).allow('').optional(),
  countrySlug: Joi.string().trim().max(120).allow('').optional(),
  visaId: Joi.string().trim().max(120).allow('').optional(),
  checkoutSessionId: Joi.string().trim().max(120).required(),
  uploadSessionToken: Joi.string().trim().max(256).allow('').optional(),
  currentStep: Joi.string().valid(...draftStepEnum).default('name'),
  applicantFullName: Joi.string().trim().max(150).allow('').optional(),
  activeTravellerId: Joi.string().trim().max(120).allow('').optional(),
  ocrTargetTravellerId: Joi.string().trim().max(120).allow('').optional(),
  expectedRevision: Joi.number().integer().min(1).allow(null).optional(),
  travellers: Joi.array().max(8).items(
    Joi.object({
      id: Joi.string().trim().max(120).required(),
      travellerId: Joi.string().trim().max(120).allow('').optional(),
      firstName: Joi.string().trim().max(100).allow('').optional(),
      lastName: Joi.string().trim().max(100).allow('').optional(),
      name: Joi.string().trim().max(180).allow('').optional(),
      dob: Joi.string().trim().max(40).allow('').optional(),
      gender: Joi.string().trim().max(40).allow('').optional(),
      nationality: Joi.string().trim().max(80).allow('').optional(),
      email: Joi.string().trim().max(180).allow('').optional(),
      phone: Joi.string().trim().max(40).allow('').optional(),
      passportNumber: Joi.string().trim().max(40).allow('').optional(),
      issueDate: Joi.string().trim().max(40).allow('').optional(),
      expiryDate: Joi.string().trim().max(40).allow('').optional(),
      placeOfIssue: Joi.string().trim().max(120).allow('').optional(),
      fatherName: Joi.string().trim().max(150).allow('').optional(),
      motherName: Joi.string().trim().max(150).allow('').optional(),
      spouseName: Joi.string().trim().max(150).allow('').optional(),
      address: Joi.string().trim().max(500).allow('').optional(),
      docs: Joi.object().unknown(true).optional()
    }).options({ stripUnknown: true })
  ).default([]),
  travellerOcrMap: Joi.object().unknown(true).default({}),
  sharedDocs: Joi.object().unknown(true).default({}),
  additionalInformation: Joi.string().trim().max(2000).allow('').optional(),
  previousVisaRefusal: Joi.boolean().default(false),
  previousVisaRefusalReason: Joi.string().trim().max(1000).allow('').optional()
}).options({ stripUnknown: true });

export const claimApplicationDraftSchema = Joi.object({
  checkoutSessionId: Joi.string().trim().max(120).allow('').optional(),
  serviceType: Joi.string().valid('VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL').optional(),
  serviceSlug: Joi.string().trim().max(120).allow('').optional(),
  visaSlug: Joi.string().trim().max(120).allow('').optional()
}).options({ stripUnknown: true });

export default {
  createApplicationSchema,
  updateApplicationSchema,
  submitApplicationSchema,
  updateActionSchema,
  applicationQuerySchema,
  claimApplicationSchema,
  saveApplicationDraftSchema,
  claimApplicationDraftSchema
};
