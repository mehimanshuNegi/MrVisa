import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  documentService,
  resolveUploadSessionToken,
  resolveCheckoutSessionId
} from '../services/document.service.js';
import { storageService } from '../services/storage.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/apiError.js';
import { env } from '../config/environment.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_STORAGE_DIR = path.resolve(__dirname, '../../uploads');

export const createUploadSession = asyncHandler(async (req, res) => {
  const session = documentService.createUploadSession();
  return ApiResponse.created(res, session, 'Temporary upload session initialized');
});

export const uploadDocument = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('No document file was provided');
  }

  const applicationId = req.body.applicationId || req.params.applicationId || req.params.idOrRef;
  const {
    travellerId,
    documentType,
    documentCategory,
    serviceType,
    requirementKey,
    correctionRequestId,
    previousStorageKey,
    previousDocumentId,
    supersedesDocumentId,
    visaId
  } = req.body;
  const verificationKey = req.body.verificationKey || req.headers['x-verification-key'] || '';
  const uploadSessionToken = resolveUploadSessionToken(req);
  const checkoutSessionId = resolveCheckoutSessionId(req);

  const result = await documentService.uploadDocument({
    applicationId,
    travellerId,
    documentType,
    documentCategory,
    serviceType,
    requirementKey,
    correctionRequestId,
    file: req.file,
    previousStorageKey,
    previousDocumentId: previousDocumentId || supersedesDocumentId,
    visaId,
    verificationKey,
    uploadSessionToken,
    checkoutSessionId,
    currentUser: req.user || null,
    req
  });

  return ApiResponse.created(res, result, 'Document uploaded successfully');
});

export const getDocumentById = asyncHandler(async (req, res) => {
  const result = await documentService.getDocumentById(req.params.id, req.user);
  return ApiResponse.success(res, result, 'Document details retrieved');
});

export const getSignedUrl = asyncHandler(async (req, res) => {
  const mode = req.query.mode === 'download' ? 'download' : 'preview';
  const result = await documentService.getDocumentSignedUrl(req.params.id, req.user, { mode });
  return ApiResponse.success(res, result, 'Signed download URL generated');
});

export const getDocumentFile = asyncHandler(async (req, res) => {
  const mode = req.query.mode === 'download' ? 'download' : 'preview';
  const result = await documentService.getAuthorizedDocumentForStream(req.params.id, req.user, { mode });

  const sensibleFilename = result.downloadFilename || 'document';
  const mimeType = result.mimeType || 'image/jpeg';

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', mode === 'download' ? `attachment; filename="${encodeURIComponent(sensibleFilename)}"` : 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');

  try {
    const { stream, contentType, contentLength } = await storageService.getObjectStream(result.storageKey);
    if (contentType) res.setHeader('Content-Type', contentType);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    return stream.pipe(res);
  } catch {
    return res.redirect(result.signedUrl);
  }
});

export const deleteDocument = asyncHandler(async (req, res) => {
  const result = await documentService.deleteDocument(req.params.id, req.user, req);
  return ApiResponse.success(res, result, 'Document deleted successfully');
});

export const updateDocumentStatus = asyncHandler(async (req, res) => {
  const { status, rejectionReason, note } = req.body;
  const result = await documentService.updateDocumentStatus(
    req.params.id,
    { status, rejectionReason, note },
    req
  );
  return ApiResponse.success(res, result, 'Document status updated successfully');
});

/**
 * Endpoint for streaming locally stored files in development mode with HMAC token verification
 */
export const serveLocalRawFile = asyncHandler(async (req, res) => {
  if (env.NODE_ENV === 'production') {
    throw ApiError.notFound('Resource not found');
  }
  const storageKey = String(req.params[0] || req.params.key || '');
  const token = String(req.query.token || '');

  const expectedToken = crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(storageKey).digest('hex').substring(0, 16);
  const tokenBuf = Buffer.from(token, 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (!token || tokenBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(tokenBuf, expectedBuf)) {
    throw ApiError.unauthorized('Invalid or expired file access token');
  }

  const safePath = path.normalize(path.join(LOCAL_STORAGE_DIR, storageKey));
  if (!safePath.startsWith(LOCAL_STORAGE_DIR + path.sep) || !fs.existsSync(safePath)) {
    throw ApiError.notFound('File not found');
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(path.basename(safePath))}"`);
  res.sendFile(safePath);
});

export default {
  createUploadSession,
  uploadDocument,
  getDocumentById,
  getSignedUrl,
  getDocumentFile,
  deleteDocument,
  updateDocumentStatus,
  serveLocalRawFile
};
