import { Router } from 'express';
import {
  getAllDocumentationServices,
  getDocumentationServiceById,
  createDocumentationService,
  updateDocumentationService,
  toggleDocumentationServiceStatus,
  deleteDocumentationService
} from '../controllers/documentation.controller.js';
import {
  quoteDocumentationRequest,
  createDocumentationRequest,
  getMyDocumentationRequests,
  getAllDocumentationRequests,
  getDocumentationRequestById,
  getDocumentationRequestDocuments,
  updateDocumentationRequestStatus,
  requestDocumentationCorrections,
  submitDocumentationCorrection,
  uploadDocumentationDeliverable
} from '../controllers/documentationRequest.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { requireHostedTestAccessIfEnabled } from '../middleware/hostedTesting.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { flexibleUploadMiddleware } from '../middleware/upload.middleware.js';
import { uploadLimiter } from '../middleware/rateLimiter.middleware.js';
import {
  createDocumentationServiceSchema,
  updateDocumentationServiceSchema,
  documentationQuerySchema,
  documentationQuoteSchema,
  createDocumentationRequestSchema,
  updateDocumentationRequestStatusSchema,
  documentationCorrectionRequestSchema,
  submitDocumentationCorrectionSchema
} from '../validators/documentation.validator.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

// ==========================================
// CUSTOMER DOCUMENTATION REQUESTS & APPLICATIONS
// (Must precede /:idOrSlug route!)
// ==========================================
router.post('/requests/quote', validate(documentationQuoteSchema), quoteDocumentationRequest);
router.post('/requests', authenticate, requireHostedTestAccessIfEnabled, validate(createDocumentationRequestSchema), createDocumentationRequest);
router.get('/requests/my', authenticate, getMyDocumentationRequests);
router.get('/requests', authenticate, authorize(ROLES.ADMIN), getAllDocumentationRequests);
router.get('/requests/:id', authenticate, getDocumentationRequestById);
router.get('/requests/:id/documents', authenticate, getDocumentationRequestDocuments);
router.post('/requests/:id/corrections', authenticate, requireHostedTestAccessIfEnabled, validate(submitDocumentationCorrectionSchema), submitDocumentationCorrection);
router.patch('/requests/:id/corrections', authenticate, authorize(ROLES.ADMIN), validate(documentationCorrectionRequestSchema), requestDocumentationCorrections);
router.patch('/requests/:id/status', authenticate, authorize(ROLES.ADMIN), validate(updateDocumentationRequestStatusSchema), updateDocumentationRequestStatus);
router.post('/requests/:id/deliverable', authenticate, authorize(ROLES.ADMIN), uploadLimiter, flexibleUploadMiddleware, uploadDocumentationDeliverable);

// ==========================================
// DOCUMENTATION SERVICE CATALOG
// ==========================================
router.get('/', validate(documentationQuerySchema, 'query'), getAllDocumentationServices);
router.get('/:idOrSlug', getDocumentationServiceById);

router.post('/', authenticate, authorize(ROLES.ADMIN), validate(createDocumentationServiceSchema), createDocumentationService);
router.put('/:id', authenticate, authorize(ROLES.ADMIN), validate(updateDocumentationServiceSchema), updateDocumentationService);
router.patch('/:id/status', authenticate, authorize(ROLES.ADMIN), toggleDocumentationServiceStatus);
router.delete('/:id', authenticate, authorize(ROLES.ADMIN), deleteDocumentationService);

export default router;
