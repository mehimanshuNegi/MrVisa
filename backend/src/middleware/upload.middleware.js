import path from 'path';
import multer from 'multer';
import { ApiError } from '../utils/apiError.js';
import { findPdfHeaderOffset } from '../utils/fileValidator.js';
import { logger } from '../utils/logger.js';

const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];

/**
 * Validates buffer signature (magic bytes) to prevent renamed/corrupt files
 */
export function validateBufferMagicBytes(buffer, mimetype = '', filename = '') {
  if (!buffer || buffer.length === 0) {
    return { isValid: false, error: 'Unable to read this file. Please upload a valid document.' };
  }

  const ext = (path.extname(filename || '') || '').toLowerCase();
  const checkLength = Math.min(buffer.length, 1024);
  const prefix = buffer.subarray(0, checkLength).toString('utf-8', 0, checkLength).toLowerCase();
  if (
    prefix.includes('<script') ||
    prefix.includes('<html') ||
    prefix.includes('<!doctype html') ||
    prefix.includes('<svg') ||
    prefix.includes('<?xml') ||
    prefix.includes('onload=') ||
    prefix.includes('onerror=')
  ) {
    logger.warn('[UploadMiddleware] Rejected active script/markup payload', { ext, mimetype, fileSize: buffer.length });
    return { isValid: false, error: ext === '.pdf' ? 'Unable to read this PDF. Please upload a valid PDF document.' : 'Please upload a supported file format.' };
  }

  // 1. PDF signature (%PDF- within first 1024 bytes per ISO 32000-1)
  const pdfOffset = findPdfHeaderOffset(buffer);
  const isPdf = pdfOffset >= 0;

  // 2. JPEG signature (\xFF\xD8\xFF)
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;

  // 3. PNG signature (\x89PNG\r\n\x1a\n)
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4E &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0D &&
    buffer[5] === 0x0A &&
    buffer[6] === 0x1A &&
    buffer[7] === 0x0A;

  // 4. WEBP signature (RIFF....WEBP)
  const isWebp =
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50;

  // 5. DOCX signature (PK\x03\x04 - ZIP archive)
  const isDocx = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04;

  // 6. DOC signature (OLE Compound File) -> \xD0\xCF\x11\xE0
  const isDoc = buffer.length >= 8 && buffer[0] === 0xD0 && buffer[1] === 0xCF && buffer[2] === 0x11 && buffer[3] === 0xE0;

  // Enforce extension consistency when filename includes an extension
  if (ext === '.pdf' && !isPdf) {
    logger.warn('[UploadMiddleware] PDF extension mismatch', { ext, mimetype, fileSize: buffer.length });
    return { isValid: false, error: 'Unable to read this PDF. Please upload a valid PDF document.' };
  }
  if (
    (['.jpg', '.jpeg'].includes(ext) && !isJpeg) ||
    (ext === '.png' && !isPng) ||
    (ext === '.webp' && !isWebp) ||
    (ext === '.doc' && !isDoc) ||
    (ext === '.docx' && !isDocx)
  ) {
    logger.warn('[UploadMiddleware] Extension/signature mismatch', { ext, mimetype, fileSize: buffer.length });
    return { isValid: false, error: 'Please upload a supported file format.' };
  }

  if (isPdf) return { isValid: true, detectedType: 'application/pdf', extension: 'pdf' };
  if (isJpeg) return { isValid: true, detectedType: 'image/jpeg', extension: 'jpg' };
  if (isPng) return { isValid: true, detectedType: 'image/png', extension: 'png' };
  if (isWebp) return { isValid: true, detectedType: 'image/webp', extension: 'webp' };
  if (isDocx) return { isValid: true, detectedType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx' };
  if (isDoc) return { isValid: true, detectedType: 'application/msword', extension: 'doc' };

  logger.warn('[UploadMiddleware] Unrecognized file signature', { ext, mimetype, fileSize: buffer.length });
  return {
    isValid: false,
    error: mimetype === 'application/pdf' || ext === '.pdf'
      ? 'Unable to read this PDF. Please upload a valid PDF document.'
      : 'Please upload a supported file format.'
  };
}

/**
 * Reusable Multer memory storage middleware with file size and MIME filtering
 */
export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB maximum file size for high-res documents & multi-page PDFs
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const filename = (file.originalname || '').toLowerCase();
    const hasAllowedExt = /\.(jpe?g|png|webp|pdf|docx?)$/i.test(filename);
    if (ALLOWED_MIME_TYPES.includes(file.mimetype) || hasAllowedExt) {
      cb(null, true);
    } else {
      cb(
        ApiError.badRequest('Please upload a supported file format.'),
        false
      );
    }
  }
});

/**
 * Flexible upload middleware accepting single file under any common field name:
 * 'file', 'document', 'passportFile', 'attachment', etc.
 */
export const flexibleUploadMiddleware = (req, res, next) => {
  uploadMiddleware.any()(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(ApiError.badRequest('File size exceeds the 25 MB maximum limit. Please compress or select a smaller file.'));
      }
      return next(err);
    }
    if (!req.file && Array.isArray(req.files) && req.files.length > 0) {
      req.file =
        req.files.find((f) => ['file', 'document', 'passportFile', 'attachment', 'passport', 'photo'].includes(f.fieldname)) ||
        req.files[0];
    }
    next();
  });
};

/**
 * Dedicated Passport OCR/Photo Multer upload instance (10 MB strict ceiling before OCR/Sharp)
 */
export const MAX_PASSPORT_UPLOAD_BYTES = 10 * 1024 * 1024;

export const passportUploadLimitMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PASSPORT_UPLOAD_BYTES,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const filename = (file.originalname || '').toLowerCase();
    const hasAllowedExt = /\.(jpe?g|png|webp|pdf)$/i.test(filename);
    const allowedOcrMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowedOcrMimes.includes(file.mimetype) || hasAllowedExt) {
      cb(null, true);
    } else {
      cb(
        ApiError.badRequest('Please upload a supported file format.'),
        false
      );
    }
  }
});

/**
 * Flexible passport upload middleware supporting multiple common field names:
 * 'passportFile', 'file', 'passport', 'photo', or any uploaded file attachment.
 */
export const passportUploadMiddleware = (req, res, next) => {
  passportUploadLimitMiddleware.any()(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(ApiError.badRequest('Passport upload exceeds the 10 MB maximum limit. Please upload a smaller scan or photo.'));
      }
      return next(err);
    }
    if (!req.file && Array.isArray(req.files) && req.files.length > 0) {
      req.file =
        req.files.find((f) => ['passportFile', 'file', 'passport', 'image', 'photo'].includes(f.fieldname)) ||
        req.files[0];
    }
    next();
  });
};

export default uploadMiddleware;
