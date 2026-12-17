import { applicationService } from '../services/application.service.js';
import {
  documentService,
  getSensibleFilename,
  resolveUploadSessionToken,
  resolveCheckoutSessionId,
  generateUploadSessionToken
} from '../services/document.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/apiError.js';
import { ROLES } from '../constants/roles.js';
import { sanitizeApplicationForCustomer } from '../utils/sanitize.js';

export const createApplication = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Customer authentication is required to submit an application.');
  }
  const application = await applicationService.createApplication(req.body, req.user, req);
  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const responseData = isAdmin ? application : sanitizeApplicationForCustomer(application);
  return ApiResponse.created(res, responseData, 'Application initialized successfully');
});

export const getApplications = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to access applications');
  }

  const { query, status, queue, page, limit } = req.query;

  // Strictly restrict listing arbitrary customers to ADMIN/SUPER_ADMIN; all others see only own applications
  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const customerId = isAdmin ? (req.query.customerId || null) : req.user._id;

  const result = await applicationService.getApplications({
    customerId,
    query,
    status,
    queue,
    page,
    limit
  });

  const items = isAdmin
    ? result.items
    : result.items.map(sanitizeApplicationForCustomer);

  return ApiResponse.paginated(res, items, result.pagination, 'Applications retrieved successfully');
});

export const getApplicationById = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to access application details');
  }
  const application = await applicationService.getApplicationById(req.params.idOrRef, req.user);
  if (!application) throw ApiError.notFound(`Application '${req.params.idOrRef}' not found`);

  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const responseData = isAdmin ? application : sanitizeApplicationForCustomer(application);
  return ApiResponse.success(res, responseData, 'Application details retrieved');
});

export const updateApplication = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to update application');
  }

  const application = await applicationService.updateApplication(req.params.idOrRef || req.params.id, req.body, req);
  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const responseData = isAdmin ? application : sanitizeApplicationForCustomer(application);
  return ApiResponse.success(res, responseData, 'Application updated successfully');
});

export const submitApplication = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to submit application');
  }

  const application = await applicationService.submitApplication(req.params.idOrRef || req.params.id, req.user, req);
  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const responseData = isAdmin ? application : sanitizeApplicationForCustomer(application);
  return ApiResponse.success(res, responseData, 'Application submitted successfully for consulate review');
});

export const getApplicationStatus = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to check application status');
  }
  const statusData = await applicationService.getApplicationStatus(req.params.idOrRef || req.params.id, req.user);
  return ApiResponse.success(res, statusData, 'Application status retrieved successfully');
});

export const getApplicationDocuments = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to view application documents');
  }

  const docs = await documentService.getDocumentsByApplication(req.params.idOrRef || req.params.id, req.user);
  return ApiResponse.success(res, docs, 'Application documents retrieved successfully');
});

export const uploadDocumentForApplication = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to upload documents to an application');
  }
  if (!req.file) {
    throw ApiError.badRequest('No document file was provided');
  }

  const applicationId = req.params.idOrRef || req.params.id;
  const {
    travellerId,
    documentType,
    documentCategory,
    requirementKey,
    correctionRequestId,
    previousStorageKey,
    previousDocumentId,
    supersedesDocumentId
  } = req.body;
  const verificationKey = req.body.verificationKey || req.headers['x-verification-key'] || '';
  const uploadSessionToken = resolveUploadSessionToken(req);
  const checkoutSessionId = resolveCheckoutSessionId(req);

  const result = await documentService.uploadDocument({
    applicationId,
    travellerId,
    documentType,
    documentCategory,
    requirementKey,
    correctionRequestId,
    file: req.file,
    previousStorageKey,
    previousDocumentId: previousDocumentId || supersedesDocumentId,
    verificationKey,
    uploadSessionToken,
    checkoutSessionId,
    currentUser: req.user,
    req
  });

  return ApiResponse.created(res, result, 'Document uploaded successfully');
});

export const getApplicationDocumentSignedUrl = asyncHandler(async (req, res) => {
  const { idOrRef, docId } = req.params;
  const mode = req.query.mode === 'download' ? 'download' : 'preview';
  const { document, application } = await documentService.getDocumentForApplication(idOrRef, docId, req.user);

  const sensibleFilename = getSensibleFilename(document, application);
  const disposition = mode === 'download' ? `attachment; filename="${sensibleFilename}"` : 'inline';
  const signedUrl = await storageService.getSignedUrl(document.storageKey, 900, {
    responseContentDisposition: disposition,
    responseContentType: document.mimeType || 'image/jpeg'
  });

  return ApiResponse.success(res, {
    documentId: document._id ? document._id.toString() : docId,
    id: document._id ? document._id.toString() : docId,
    name: document.name,
    documentType: document.documentType,
    originalFilename: document.originalFilename,
    downloadFilename: sensibleFilename,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    signedUrl,
    fileUrl: signedUrl
  }, 'Document access URL generated successfully');
});

export const getApplicationDocumentFile = asyncHandler(async (req, res) => {
  const { idOrRef, docId } = req.params;
  const mode = req.query.mode === 'download' ? 'download' : 'preview';
  const { document, application } = await documentService.getDocumentForApplication(idOrRef, docId, req.user);

  const sensibleFilename = getSensibleFilename(document, application);
  const mimeType = document.mimeType || 'image/jpeg';

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', mode === 'download' ? `attachment; filename="${encodeURIComponent(sensibleFilename)}"` : 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');

  try {
    const { stream, contentType, contentLength } = await storageService.getObjectStream(document.storageKey);
    if (contentType) res.setHeader('Content-Type', contentType);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    return stream.pipe(res);
  } catch (err) {
    logger.warn(`Direct stream failed for ${document.storageKey}, redirecting to signed URL:`, { error: err.message });
    const signedUrl = await storageService.getSignedUrl(document.storageKey, 300, {
      responseContentDisposition: mode === 'download' ? `attachment; filename="${sensibleFilename}"` : 'inline',
      responseContentType: mimeType
    });
    return res.redirect(signedUrl);
  }
});

export const updateCustomerAction = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to perform actions on an application');
  }

  const application = await applicationService.updateApplicationAction(req.params.idOrRef || req.params.id, req.body, req.user, req);
  const isAdmin = req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN;
  const responseData = isAdmin ? application : sanitizeApplicationForCustomer(application);
  return ApiResponse.success(res, responseData, 'Action processed successfully');
});

export const requestApplicationCorrections = asyncHandler(async (req, res) => {
  const application = await applicationService.requestCorrections(
    req.params.idOrRef || req.params.id,
    req.body,
    req.user,
    req
  );
  return ApiResponse.success(res, application, 'Correction requests created and customer notified');
});

export const uploadIssuedVisaPdf = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('Issued visa PDF file is required.');
  }
  const applicationId = req.params.idOrRef || req.params.id;
  let applicableTravellerIds = [];
  if (req.body.applicableTravellerIds) {
    try {
      applicableTravellerIds = typeof req.body.applicableTravellerIds === 'string'
        ? JSON.parse(req.body.applicableTravellerIds)
        : req.body.applicableTravellerIds;
    } catch {
      applicableTravellerIds = String(req.body.applicableTravellerIds).split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  const result = await documentService.uploadIssuedVisaPdf({
    applicationId,
    file: req.file,
    travellerId: req.body.travellerId || '',
    applicableTravellerIds,
    documentName: req.body.documentName || '',
    currentUser: req.user,
    req
  });
  return ApiResponse.created(res, result, 'Issued visa PDF uploaded successfully');
});

export const confirmVisaIssuance = asyncHandler(async (req, res) => {
  const application = await applicationService.confirmVisaIssuance(
    req.params.idOrRef || req.params.id,
    req.body,
    req.user,
    req
  );
  return ApiResponse.success(res, application, 'Visa issuance confirmed successfully');
});

export const claimGuestApplication = asyncHandler(async (req, res) => {
  const application = await applicationService.claimGuestApplication({
    referenceNumber: req.body.referenceNumber,
    passportNumber: req.body.passportNumber,
    verificationKey: req.body.verificationKey,
    customerUser: req.user,
    req
  });
  return ApiResponse.success(
    res,
    sanitizeApplicationForCustomer(application),
    'Application successfully linked to your account'
  );
});

export const submitFeedback = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to submit feedback');
  }
  const { rating, comment } = req.body;
  const feedback = await applicationService.submitFeedback(
    req.params.idOrRef || req.params.id,
    { rating, comment },
    req.user
  );
  return ApiResponse.created(res, feedback, 'Thank you for your feedback!');
});

export const getApplicationFeedback = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Authentication required to retrieve feedback');
  }
  const feedback = await applicationService.getApplicationFeedback(
    req.params.idOrRef || req.params.id,
    req.user
  );
  return ApiResponse.success(res, feedback, 'Application feedback retrieved');
});

import { passportOcrService, MAX_OCR_FILE_SIZE_BYTES } from '../services/passportOcr.service.js';
import { photoValidationService } from '../services/photoValidation.service.js';
import { faceConsistencyService } from '../services/faceConsistency.service.js';
import { storageService } from '../services/storage.service.js';
import { Visa } from '../models/Visa.js';
import logger from '../utils/logger.js';

export function ocrPreUploadAdmissionMiddleware(req, res, next) {
  try {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_OCR_FILE_SIZE_BYTES + 512 * 1024) {
      return res.status(400).json({
        success: false,
        message: 'Passport upload exceeds the 10 MB maximum limit for scanning.'
      });
    }
    passportOcrService.checkAdmission({
      fileSizeBytes: Number.isFinite(contentLength) ? Math.min(contentLength, MAX_OCR_FILE_SIZE_BYTES) : 0
    });
    return next();
  } catch (err) {
    if (err?.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    return next(err);
  }
}

export const processPassportOcr = asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) {
    throw ApiError.badRequest('Please upload a passport document or image (PDF, JPG, PNG, or WEBP).');
  }

  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  const filename = (req.file.originalname || '').toLowerCase();
  const hasAllowedExt = /\.(jpe?g|png|webp|pdf)$/i.test(filename);

  if (!allowedMimeTypes.includes(req.file.mimetype) && !hasAllowedExt) {
    throw ApiError.badRequest('Invalid file format. Please upload a passport in PDF, JPG, PNG, or WEBP format.');
  }

  let frontExtractedData = {};
  if (req.body?.frontExtractedData) {
    try {
      frontExtractedData = typeof req.body.frontExtractedData === 'string'
        ? JSON.parse(req.body.frontExtractedData)
        : req.body.frontExtractedData;
    } catch {
      frontExtractedData = {};
    }
  }

  const uploadSessionToken = resolveUploadSessionToken(req);
  const checkoutSessionId = resolveCheckoutSessionId(req);

  const disconnectController = new AbortController();
  const onClientAbort = () => {
    if (!res.writableEnded) {
      disconnectController.abort(new Error('Client disconnected during OCR processing'));
    }
  };
  req.on('aborted', onClientAbort);
  res.on('close', onClientAbort);

  try {
    const result = await passportOcrService.processPassport({
      buffer: req.file.buffer,
      originalFilename: req.file.originalname,
      mimeType: req.file.mimetype,
      userFullName: req.body?.fullName || req.body?.name || '',
      pageType: req.body?.pageType || 'front',
      frontExtractedData,
      previousStorageKey: req.body?.previousStorageKey || null,
      uploadSessionToken,
      checkoutSessionId,
      currentUser: req.user || null,
      signal: disconnectController.signal
    });

    return ApiResponse.success(res, result, result.message || 'Passport processing completed');
  } finally {
    req.off('aborted', onClientAbort);
    res.off('close', onClientAbort);
    if (req.file) {
      req.file.buffer = null;
    }
  }
});

export const processPassportPhoto = asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) {
    throw ApiError.badRequest('Please upload a passport-size photograph (JPG, PNG, or WEBP).');
  }

  const uploadSessionToken = resolveUploadSessionToken(req) || generateUploadSessionToken();
  const checkoutSessionId = resolveCheckoutSessionId(req);

  // Authorize replacement target BEFORE modifying or reading R2
  const replacementTarget = req.body?.previousStorageKey
    ? await documentService.authorizeReplacementTarget({
        previousStorageKey: req.body.previousStorageKey,
        currentUser: req.user || null,
        uploadSessionToken,
        checkoutSessionId
      })
    : null;

  // Authorize frontStorageKey read BEFORE passing to face consistency service
  if (req.body?.frontStorageKey) {
    await documentService.assertCanAccessStorageKey(req.body.frontStorageKey, {
      currentUser: req.user || null,
      uploadSessionToken,
      checkoutSessionId
    });
  }

  // Fetch visa photo requirements if visaId is provided
  let photoRequirements = {};
  if (req.body?.visaId) {
    try {
      const visa = await Visa.findById(req.body.visaId);
      if (visa && visa.photoRequirements) {
        photoRequirements = visa.photoRequirements;
      }
    } catch (e) {
      logger.warn('Visa fetch for photo requirements notice:', e?.message);
    }
  }

  // 0. Magic-bytes & HTML/SVG XSS validation BEFORE passing buffer to Sharp image decoding
  const { validateFilePayload } = await import('../utils/fileValidator.js');
  try {
    const payloadInfo = validateFilePayload(
      req.file.buffer,
      req.file.originalname || 'passport_photograph.jpg',
      req.file.mimetype || 'image/jpeg'
    );
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(payloadInfo.verifiedMime)) {
      throw ApiError.badRequest('Unable to read this photograph. Please upload a valid image.');
    }
  } catch (valErr) {
    logger.warn('[PhotoUpload] Rejected invalid photograph payload', { reason: valErr?.message });
    throw ApiError.badRequest('Unable to read this photograph. Please upload a valid image.');
  }

  let validation;
  let uploadedDocument = null;
  let faceConsistency = null;
  try {
    // 1. Run automatic quality validation
    validation = await photoValidationService.validatePhoto(req.file.buffer, {
      photoRequirements
    });

    // 2. Stage photo in private storage ONLY when it passes image-quality validation
    if (validation.status !== 'INVALID' && validation.canContinue !== false) {
      let stagedStorageKey = '';
      try {
        const uploadResult = await storageService.uploadFile({
          buffer: req.file.buffer,
          originalFilename: req.file.originalname || 'passport_photograph.jpg',
          mimeType: req.file.mimetype || 'image/jpeg',
          folder: 'documents'
        });
        stagedStorageKey = uploadResult.storageKey;

        const staged = await documentService.createStagedDocumentRecord({
          storageKey: uploadResult.storageKey,
          originalFilename: uploadResult.originalFilename,
          mimeType: uploadResult.mimeType,
          fileSize: uploadResult.fileSize,
          documentType: 'PASSPORT_PHOTO',
          name: 'Passport Size Photograph',
          uploadSessionToken,
          checkoutSessionId,
          currentUser: req.user || null
        });

        if (replacementTarget) {
          await documentService.finalizeAuthorizedReplacement(replacementTarget);
        }

        uploadedDocument = {
          documentId: staged.document._id.toString(),
          name: 'Passport Size Photograph',
          documentType: 'PASSPORT_PHOTO',
          originalFilename: uploadResult.originalFilename,
          storageKey: uploadResult.storageKey,
          fileSize: uploadResult.fileSize,
          mimeType: uploadResult.mimeType,
          uploadSessionToken: staged.uploadSessionToken
        };
      } catch (uploadErr) {
        if (stagedStorageKey) {
          await storageService.deleteFile(stagedStorageKey).catch(() => {});
        }
        logger.error('Passport photo storage staging failed:', { error: uploadErr?.message });
        if (uploadErr?.statusCode && uploadErr.statusCode < 500) {
          throw uploadErr;
        }
        throw ApiError.serviceUnavailable('Unable to save your photograph securely right now. Please retry.');
      }

      // 3. Privacy-conscious internal face consistency metadata
      if (req.body?.frontStorageKey) {
        try {
          faceConsistency = await faceConsistencyService.comparePassportWithPhoto({
            photoBuffer: req.file.buffer,
            frontStorageKey: req.body.frontStorageKey
          });
        } catch (faceErr) {
          logger.warn('Face consistency comparison notice:', faceErr?.message);
        }
      }
    }
  } finally {
    if (req.file) {
      req.file.buffer = null;
    }
  }

  return ApiResponse.success(
    res,
    {
      uploadedDocument,
      uploadSessionToken: uploadedDocument?.uploadSessionToken || uploadSessionToken,
      validation,
      faceConsistency,
      canContinue: validation.status !== 'INVALID' && validation.canContinue !== false && Boolean(uploadedDocument),
      status: validation.status,
      summary: validation.summary || 'Photograph processed',
      messages: validation.errors?.length ? validation.errors : (validation.messages || [])
    },
    validation.errors?.[0] || validation.summary || 'Passport photograph processed'
  );
});

export const deleteApplication = asyncHandler(async (req, res) => {
  const { idOrRef } = req.params;
  const result = await applicationService.deleteApplication(idOrRef, req.user || null, req);
  return ApiResponse.success(res, result, 'Application permanently deleted');
});

export default {
  createApplication,
  getApplications,
  getApplicationById,
  updateApplication,
  submitApplication,
  getApplicationStatus,
  getApplicationDocuments,
  uploadDocumentForApplication,
  updateCustomerAction,
  claimGuestApplication,
  submitFeedback,
  getApplicationFeedback,
  processPassportOcr,
  processPassportPhoto,
  deleteApplication
};
