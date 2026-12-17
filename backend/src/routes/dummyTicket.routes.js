import { Router } from 'express';
import {
  getAllDummyTicketServices,
  getDummyTicketServiceById,
  createDummyTicketService,
  updateDummyTicketService,
  toggleDummyTicketServiceStatus,
  deleteDummyTicketService
} from '../controllers/dummyTicket.controller.js';
import {
  quoteDummyTicketRequest,
  createDummyTicketRequest,
  getAllDummyTicketRequests,
  getMyDummyTicketRequests,
  getDummyTicketRequestById,
  getDummyTicketRequestDocuments,
  updateDummyTicketRequestStatus,
  requestDummyTicketCorrections,
  submitDummyTicketCorrection,
  uploadDummyTicketDeliverable,
  deleteDummyTicketRequest
} from '../controllers/dummyTicketRequest.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { requireHostedTestAccessIfEnabled } from '../middleware/hostedTesting.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { flexibleUploadMiddleware } from '../middleware/upload.middleware.js';
import { uploadLimiter } from '../middleware/rateLimiter.middleware.js';
import {
  createDummyTicketServiceSchema,
  updateDummyTicketServiceSchema,
  dummyTicketQuerySchema,
  dummyTicketQuoteSchema,
  createDummyTicketRequestSchema,
  updateDummyTicketStatusSchema,
  dummyTicketCorrectionRequestSchema,
  submitDummyTicketCorrectionSchema
} from '../validators/dummyTicket.validator.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

// ==========================================
// DUMMY TICKET CUSTOMER REQUESTS & BOOKINGS
// (Must precede /:idOrSlug route!)
// ==========================================
router.post('/requests/quote', validate(dummyTicketQuoteSchema), quoteDummyTicketRequest);
router.post('/requests', authenticate, requireHostedTestAccessIfEnabled, validate(createDummyTicketRequestSchema), createDummyTicketRequest);
router.get('/requests/my', authenticate, getMyDummyTicketRequests);
router.get('/requests', authenticate, authorize(ROLES.ADMIN), getAllDummyTicketRequests);
router.get('/requests/:id', authenticate, getDummyTicketRequestById);
router.get('/requests/:id/documents', authenticate, getDummyTicketRequestDocuments);
router.post('/requests/:id/corrections', authenticate, requireHostedTestAccessIfEnabled, validate(submitDummyTicketCorrectionSchema), submitDummyTicketCorrection);
router.patch('/requests/:id/corrections', authenticate, authorize(ROLES.ADMIN), validate(dummyTicketCorrectionRequestSchema), requestDummyTicketCorrections);
router.patch('/requests/:id/status', authenticate, authorize(ROLES.ADMIN), validate(updateDummyTicketStatusSchema), updateDummyTicketRequestStatus);
router.post('/requests/:id/deliverable', authenticate, authorize(ROLES.ADMIN), uploadLimiter, flexibleUploadMiddleware, uploadDummyTicketDeliverable);
router.delete('/requests/:id', authenticate, authorize(ROLES.ADMIN), deleteDummyTicketRequest);

// ==========================================
// DUMMY TICKET SERVICE PACKAGES / CATALOG
// ==========================================
router.get('/', validate(dummyTicketQuerySchema, 'query'), getAllDummyTicketServices);
router.get('/:idOrSlug', getDummyTicketServiceById);

router.post('/', authenticate, authorize(ROLES.ADMIN), validate(createDummyTicketServiceSchema), createDummyTicketService);
router.put('/:id', authenticate, authorize(ROLES.ADMIN), validate(updateDummyTicketServiceSchema), updateDummyTicketService);
router.patch('/:id/status', authenticate, authorize(ROLES.ADMIN), toggleDummyTicketServiceStatus);
router.delete('/:id', authenticate, authorize(ROLES.ADMIN), deleteDummyTicketService);

export default router;
