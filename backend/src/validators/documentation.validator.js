import Joi from 'joi';

const requirementSchema = Joi.object({
  _id: Joi.string().allow('').optional(),
  id: Joi.string().allow('').optional(),
  title: Joi.string().trim().required(),
  name: Joi.string().trim().allow('').optional(),
  description: Joi.string().trim().allow('').optional(),
  subtitle: Joi.string().trim().allow('').optional(),
  category: Joi.string().trim().default('Basic Information'),
  required: Joi.boolean().default(true),
  isRequired: Joi.boolean().optional(),
  inputType: Joi.string().trim().allow('').default('file'),
  placeholder: Joi.string().trim().allow('').optional(),
  options: Joi.array().items(Joi.string().trim().allow('')).optional(),
  acceptedFormats: Joi.array().items(Joi.string().trim().uppercase()).optional(),
  maxSizeMb: Joi.number().min(1).max(50).optional(),
  condition: Joi.string().trim().allow('').optional(),
  conditionField: Joi.string().trim().allow('').optional(),
  conditionValue: Joi.string().trim().allow('').optional(),
  displayOrder: Joi.number().integer().default(0),
  isActive: Joi.boolean().default(true)
});

export const createDocumentationServiceSchema = Joi.object({
  title: Joi.string().trim().required(),
  slug: Joi.string().trim().lowercase().allow('').optional(),
  category: Joi.string().trim().allow('').optional(),
  shortDescription: Joi.string().trim().allow('').optional(),
  description: Joi.string().trim().allow('').optional(),
  icon: Joi.string().trim().allow('').optional(),
  image: Joi.string().trim().allow('').optional(),
  features: Joi.array().items(Joi.string()).optional(),
  requiredDocuments: Joi.array().items(Joi.string()).optional(),
  requirements: Joi.array().items(requirementSchema).optional(),
  conditionPrompt: Joi.string().trim().allow('').optional(),
  conditionOptions: Joi.array().items(Joi.string().trim().allow('')).optional(),
  deliverablesHeader: Joi.string().trim().allow('').optional(),
  deliverables: Joi.array().items(Joi.string().trim().allow('')).optional(),
  processingTime: Joi.string().trim().allow('').optional(),
  governmentFee: Joi.number().min(0).optional(),
  serviceFee: Joi.number().min(0).optional(),
  additionalCharges: Joi.number().min(0).optional(),
  pricingUnit: Joi.string().valid('PER_ORDER', 'PER_PASSENGER').default('PER_ORDER').optional(),
  price: Joi.alternatives().try(Joi.number().min(0), Joi.string()).optional(),
  currency: Joi.string().trim().uppercase().default('INR'),
  displayOrder: Joi.number().integer().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional(),
  isActive: Joi.boolean().optional()
});

export const updateDocumentationServiceSchema = Joi.object({
  title: Joi.string().trim().optional(),
  slug: Joi.string().trim().lowercase().allow('').optional(),
  category: Joi.string().trim().allow('').optional(),
  shortDescription: Joi.string().trim().allow('').optional(),
  description: Joi.string().trim().allow('').optional(),
  icon: Joi.string().trim().allow('').optional(),
  image: Joi.string().trim().allow('').optional(),
  features: Joi.array().items(Joi.string()).optional(),
  requiredDocuments: Joi.array().items(Joi.string()).optional(),
  requirements: Joi.array().items(requirementSchema).optional(),
  conditionPrompt: Joi.string().trim().allow('').optional(),
  conditionOptions: Joi.array().items(Joi.string().trim().allow('')).optional(),
  deliverablesHeader: Joi.string().trim().allow('').optional(),
  deliverables: Joi.array().items(Joi.string().trim().allow('')).optional(),
  processingTime: Joi.string().trim().allow('').optional(),
  governmentFee: Joi.number().min(0).optional(),
  serviceFee: Joi.number().min(0).optional(),
  additionalCharges: Joi.number().min(0).optional(),
  pricingUnit: Joi.string().valid('PER_ORDER', 'PER_PASSENGER').optional(),
  price: Joi.alternatives().try(Joi.number().min(0), Joi.string()).optional(),
  currency: Joi.string().trim().uppercase().optional(),
  displayOrder: Joi.number().integer().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional(),
  isActive: Joi.boolean().optional()
});

export const documentationQuerySchema = Joi.object({
  query: Joi.string().trim().allow('').optional(),
  category: Joi.string().trim().allow('').optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE', 'ALL').default('ALL'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(50)
});

export const documentationQuoteSchema = Joi.object({
  serviceId: Joi.string().trim().optional(),
  serviceSlug: Joi.string().trim().optional(),
  slug: Joi.string().trim().optional(),
  quantity: Joi.number().integer().min(1).max(20).default(1)
}).or('serviceId', 'serviceSlug', 'slug');

export const createDocumentationRequestSchema = Joi.object({
  serviceId: Joi.string().trim().optional(),
  serviceSlug: Joi.string().trim().optional(),
  slug: Joi.string().trim().optional(),
  checkoutSessionId: Joi.string().trim().max(128).required().messages({
    'any.required': 'Checkout session identifier is required'
  }),
  otpCode: Joi.string().trim().pattern(/^\d{6}$/).optional(),
  verificationToken: Joi.string().trim().allow('').optional(),
  expectedTotalAmount: Joi.number().min(0).optional(),
  expectedPricingUpdatedAt: Joi.string().trim().allow('').optional(),
  applicant: Joi.object({
    name: Joi.string().trim().required(),
    email: Joi.string().trim().allow('').optional(),
    phone: Joi.string().trim().required()
  }).required(),
  details: Joi.object().unknown(true).default({}),
  documents: Joi.array().items(Joi.object().unknown(true)).default([])
}).or('serviceId', 'serviceSlug', 'slug').options({ stripUnknown: true });

export const updateDocumentationRequestStatusSchema = Joi.object({
  status: Joi.string().valid('PENDING', 'PENDING_PAYMENT', 'IN_REVIEW', 'ACTION_REQUIRED', 'PROCESSING', 'Ready', 'COMPLETED', 'REJECTED', 'CANCELLED').optional(),
  adminNotes: Joi.string().trim().max(2000).allow('').optional(),
  adminMessage: Joi.string().trim().max(2000).allow('').optional()
}).options({ stripUnknown: true });

export const documentationCorrectionRequestSchema = Joi.object({
  title: Joi.string().trim().min(2).max(120).optional(),
  documentType: Joi.string().trim().max(120).allow('').optional(),
  reason: Joi.string().trim().min(3).max(1000).required(),
  adminMessage: Joi.string().trim().max(2000).allow('').optional()
}).options({ stripUnknown: true });

export const submitDocumentationCorrectionSchema = Joi.object({
  correctionId: Joi.string().trim().allow('').optional(),
  documentId: Joi.string().trim().allow('').optional(),
  storageKey: Joi.string().trim().required(),
  documentType: Joi.string().trim().allow('').optional(),
  name: Joi.string().trim().allow('').optional(),
  originalFilename: Joi.string().trim().allow('').optional(),
  mimeType: Joi.string().trim().allow('').optional(),
  fileSize: Joi.number().min(0).optional(),
  customerNote: Joi.string().trim().max(1000).allow('').optional()
}).options({ stripUnknown: true });
