import { Router } from 'express';
import {
  createApplication,
  getApplications,
  getApplicationById,
  updateApplication,
  submitApplication,
  getApplicationStatus,
  getApplicationDocuments,
  getApplicationDocumentSignedUrl,
  getApplicationDocumentFile,
  uploadDocumentForApplication,
  updateCustomerAction,
  requestApplicationCorrections,
  uploadIssuedVisaPdf,
  confirmVisaIssuance,
  claimGuestApplication,
  submitFeedback,
  getApplicationFeedback,
  processPassportOcr,
  ocrPreUploadAdmissionMiddleware,
  processPassportPhoto,
  deleteApplication
} from '../controllers/application.controller.js';
import {
  getApplicationDraft,
  saveApplicationDraft,
  claimApplicationDraft,
  deleteApplicationDraft,
  getDraftDocumentPreview
} from '../controllers/applicationDraft.controller.js';
import { authenticate, optionalAuthenticate, authorize } from '../middleware/auth.middleware.js';
import { requireHostedTestAccessIfEnabled } from '../middleware/hostedTesting.middleware.js';
import { ROLES } from '../constants/roles.js';
import { validate } from '../middleware/validate.middleware.js';
import { uploadMiddleware, passportUploadMiddleware } from '../middleware/upload.middleware.js';
import {
  createApplicationSchema,
  updateApplicationSchema,
  submitApplicationSchema,
  updateActionSchema,
  createCorrectionRequestsSchema,
  confirmVisaIssuanceSchema,
  applicationQuerySchema,
  claimApplicationSchema,
  submitFeedbackSchema,
  saveApplicationDraftSchema,
  claimApplicationDraftSchema
} from '../validators/application.validator.js';
import { claimLimiter, uploadLimiter } from '../middleware/rateLimiter.middleware.js';

const router = Router();

// 0. Passport-first OCR endpoint (Admission-gated BEFORE buffering -> Temp upload session or Authenticated Customer)
router.post('/passport-ocr', uploadLimiter, optionalAuthenticate, requireHostedTestAccessIfEnabled, ocrPreUploadAdmissionMiddleware, passportUploadMiddleware, processPassportOcr);

// 0.1 Passport Photograph validation and upload endpoint (Temp upload session or Authenticated Customer)
router.post('/passport-photo', uploadLimiter, optionalAuthenticate, requireHostedTestAccessIfEnabled, passportUploadMiddleware, processPassportPhoto);

// 0.2 Server-Side Application Draft Persistence (Must precede /:idOrRef route)
router.get('/draft', optionalAuthenticate, getApplicationDraft);
router.put('/draft', optionalAuthenticate, requireHostedTestAccessIfEnabled, validate(saveApplicationDraftSchema), saveApplicationDraft);
router.post('/draft', optionalAuthenticate, requireHostedTestAccessIfEnabled, validate(saveApplicationDraftSchema), saveApplicationDraft);
router.post('/draft/claim', authenticate, requireHostedTestAccessIfEnabled, validate(claimApplicationDraftSchema), claimApplicationDraft);
router.get('/draft/document-preview/:docId', optionalAuthenticate, getDraftDocumentPreview);
router.delete('/draft', optionalAuthenticate, deleteApplicationDraft);

// 1. Finalize Application (Requires authenticated customer session established via OTP/login)
router.post('/', authenticate, requireHostedTestAccessIfEnabled, validate(createApplicationSchema), createApplication);

// 2. Customer or Admin applications list (Secured)
router.get('/', authenticate, validate(applicationQuerySchema, 'query'), getApplications);

// 3. Customer claim/link unclaimed guest application (Secured & rate-limited)
router.post('/claim', claimLimiter, authenticate, requireHostedTestAccessIfEnabled, validate(claimApplicationSchema), claimGuestApplication);

// 4. Single Application Details (Authenticated Owner or Admin only)
router.get('/:idOrRef', authenticate, getApplicationById);

// 5. Application Status and Timeline Summary (Authenticated Owner or Admin only)
router.get('/:idOrRef/status', authenticate, getApplicationStatus);

// 6. Update Application Details (Customer editing draft or Admin managing status/notes)
router.put('/:idOrRef', authenticate, requireHostedTestAccessIfEnabled, validate(updateApplicationSchema), updateApplication);
router.patch('/:idOrRef', authenticate, requireHostedTestAccessIfEnabled, validate(updateApplicationSchema), updateApplication);

// 6.1 Delete Application permanently (Admin Only)
router.delete('/:idOrRef', authenticate, authorize(ROLES.ADMIN), deleteApplication);

// 7. Submit Application for consulate review (Validates required applicant info & documents)
router.post('/:idOrRef/submit', authenticate, requireHostedTestAccessIfEnabled, validate(submitApplicationSchema), submitApplication);

// 8. Application Documents Sub-routes
router.get('/:idOrRef/documents', authenticate, getApplicationDocuments);
router.get('/:idOrRef/documents/:docId/file', authenticate, getApplicationDocumentFile);
router.get('/:idOrRef/documents/:docId/download', authenticate, getApplicationDocumentFile);
router.get('/:idOrRef/documents/:docId/preview', authenticate, getApplicationDocumentFile);
router.get('/:idOrRef/documents/:docId/url', authenticate, getApplicationDocumentSignedUrl);
router.get('/:idOrRef/documents/:docId', authenticate, getApplicationDocumentSignedUrl);
router.post('/:idOrRef/documents', uploadLimiter, authenticate, requireHostedTestAccessIfEnabled, uploadMiddleware.single('file'), uploadDocumentForApplication);

// 9. Customer action response & Admin structured correction requests
router.post('/:idOrRef/actions', authenticate, requireHostedTestAccessIfEnabled, validate(updateActionSchema), updateCustomerAction);
router.post('/:idOrRef/correction-requests', authenticate, authorize(ROLES.ADMIN), validate(createCorrectionRequestsSchema), requestApplicationCorrections);

// 9.1 Admin Issued Visa PDF Upload & Official Issuance Confirmation
router.post('/:idOrRef/issued-visas', uploadLimiter, authenticate, authorize(ROLES.ADMIN), uploadMiddleware.single('file'), uploadIssuedVisaPdf);
router.post('/:idOrRef/issue-visa', authenticate, authorize(ROLES.ADMIN), validate(confirmVisaIssuanceSchema), confirmVisaIssuance);

// 10. Post-application feedback & rating (Authenticated Owner or Admin only)
router.post('/:idOrRef/feedback', authenticate, validate(submitFeedbackSchema), submitFeedback);
router.get('/:idOrRef/feedback', authenticate, getApplicationFeedback);

export default router;
