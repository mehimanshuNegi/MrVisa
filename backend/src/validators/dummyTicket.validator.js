import Joi from 'joi';

const iataSchema = Joi.string().trim().uppercase().pattern(/^[A-Z]{3}$/).messages({
  'string.pattern.base': 'Airport IATA code must be a valid 3-letter code (e.g. DEL, DXB, LHR)'
});

export const createDummyTicketServiceSchema = Joi.object({
  title: Joi.string().trim().required(),
  slug: Joi.string().trim().lowercase().allow('').optional(),
  shortDescription: Joi.string().trim().allow('').optional(),
  description: Joi.string().trim().allow('').optional(),
  price: Joi.alternatives().try(Joi.number().min(0), Joi.string()).required(),
  additionalCharges: Joi.number().min(0).default(0).optional(),
  pricingUnit: Joi.string().valid('PER_BOOKING', 'PER_PASSENGER').required().messages({
    'any.required': 'Pricing unit (PER_BOOKING or PER_PASSENGER) is required'
  }),
  maxPassengers: Joi.number().integer().min(1).max(20).default(9).optional(),
  maxSegments: Joi.number().integer().min(1).max(10).default(6).optional(),
  supportedItineraryTypes: Joi.array().items(Joi.string().valid('One Way', 'Return', 'Multi-City')).optional(),
  limitations: Joi.string().trim().max(500).allow('').optional(),
  currency: Joi.string().trim().uppercase().default('INR'),
  type: Joi.string().trim().allow('').optional(),
  deliveryTime: Joi.string().trim().allow('').optional(),
  validity: Joi.string().trim().allow('').optional(),
  icon: Joi.string().trim().allow('').optional(),
  features: Joi.array().items(Joi.string()).optional(),
  displayOrder: Joi.number().integer().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional(),
  isActive: Joi.boolean().optional()
});

export const updateDummyTicketServiceSchema = Joi.object({
  title: Joi.string().trim().optional(),
  slug: Joi.string().trim().lowercase().allow('').optional(),
  shortDescription: Joi.string().trim().allow('').optional(),
  description: Joi.string().trim().allow('').optional(),
  price: Joi.alternatives().try(Joi.number().min(0), Joi.string()).optional(),
  additionalCharges: Joi.number().min(0).optional(),
  pricingUnit: Joi.string().valid('PER_BOOKING', 'PER_PASSENGER').optional(),
  maxPassengers: Joi.number().integer().min(1).max(20).optional(),
  maxSegments: Joi.number().integer().min(1).max(10).optional(),
  supportedItineraryTypes: Joi.array().items(Joi.string().valid('One Way', 'Return', 'Multi-City')).optional(),
  limitations: Joi.string().trim().max(500).allow('').optional(),
  currency: Joi.string().trim().uppercase().optional(),
  type: Joi.string().trim().allow('').optional(),
  deliveryTime: Joi.string().trim().allow('').optional(),
  validity: Joi.string().trim().allow('').optional(),
  icon: Joi.string().trim().allow('').optional(),
  features: Joi.array().items(Joi.string()).optional(),
  displayOrder: Joi.number().integer().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional(),
  isActive: Joi.boolean().optional()
});

export const dummyTicketQuerySchema = Joi.object({
  query: Joi.string().trim().allow('').optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE', 'ALL').default('ALL'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(50)
});

export const dummyTicketQuoteSchema = Joi.object({
  serviceId: Joi.string().trim().optional(),
  serviceSlug: Joi.string().trim().optional(),
  slug: Joi.string().trim().optional(),
  passengers: Joi.number().integer().min(1).max(20).default(1),
  segments: Joi.number().integer().min(1).max(10).default(1),
  tripType: Joi.string().valid('One Way', 'Return', 'Multi-City').optional()
}).or('serviceId', 'serviceSlug', 'slug');

const segmentSchema = Joi.object({
  from: Joi.string().trim().required(),
  to: Joi.string().trim().required(),
  fromIata: iataSchema.optional().allow(''),
  toIata: iataSchema.optional().allow(''),
  departureDate: Joi.string().trim().required()
});

export const createDummyTicketRequestSchema = Joi.object({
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
  tripType: Joi.string().valid('One Way', 'Return', 'Multi-City').default('One Way'),
  travellers: Joi.array().items(
    Joi.object({
      title: Joi.string().trim().allow('').default('Mr'),
      firstName: Joi.string().trim().required(),
      lastName: Joi.string().trim().required(),
      dateOfBirth: Joi.string().trim().allow('').optional(),
      nationality: Joi.string().trim().default('Indian')
    })
  ).min(1).required(),
  contact: Joi.object({
    dialCode: Joi.string().trim().default('+91'),
    phone: Joi.string().trim().required(),
    email: Joi.string().trim().allow('').optional()
  }).required(),
  flight: Joi.object({
    from: Joi.string().trim().allow('').optional(),
    to: Joi.string().trim().allow('').optional(),
    fromIata: iataSchema.optional().allow(''),
    toIata: iataSchema.optional().allow(''),
    departureDate: Joi.string().trim().allow('').optional(),
    returnDate: Joi.string().trim().allow('').optional(),
    segments: Joi.array().items(segmentSchema).optional()
  }).required(),
  purpose: Joi.string().trim().max(120).default('Visa Application'),
  message: Joi.string().trim().max(1000).allow('').optional(),
  requiredDate: Joi.string().trim().allow('').optional(),
  deliveryMethod: Joi.string().valid('WhatsApp', 'Email', 'Both').default('WhatsApp')
}).options({ stripUnknown: true });

export const updateDummyTicketStatusSchema = Joi.object({
  status: Joi.string().valid('PENDING_PAYMENT', 'New', 'In Progress', 'Under Review', 'Processing', 'ACTION_REQUIRED', 'Ready', 'Completed', 'COMPLETED', 'Cancelled', 'CANCELLED').optional(),
  adminNotes: Joi.string().trim().max(2000).allow('').optional(),
  adminMessage: Joi.string().trim().max(2000).allow('').optional()
}).options({ stripUnknown: true });

export const dummyTicketCorrectionRequestSchema = Joi.object({
  title: Joi.string().trim().min(2).max(120).optional(),
  documentType: Joi.string().trim().max(120).allow('').optional(),
  reason: Joi.string().trim().min(3).max(1000).required(),
  adminMessage: Joi.string().trim().max(2000).allow('').optional()
}).options({ stripUnknown: true });

export const submitDummyTicketCorrectionSchema = Joi.object({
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
