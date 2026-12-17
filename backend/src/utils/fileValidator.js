import path from 'path';
import { ApiError } from './apiError.js';
import { logger } from './logger.js';

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.doc', '.docx'];

/**
 * Inspects up to the first 1,024 bytes for a valid ISO 32000-1 %PDF header.
 * Allows safe leading UTF-8 BOM / whitespace / ASCII header bytes while
 * blocking disguised images, archives, executables, or HTML/SVG payloads.
 */
export function findPdfHeaderOffset(buffer) {
  if (!buffer || buffer.length < 4) return -1;

  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    return 0;
  }

  // Never treat buffers beginning with executable, archive, or image magic bytes as PDFs
  const hasDisguisedBinaryHeader =
    (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) || // JPEG
    (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) || // PNG
    (buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') || // WEBP
    (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) || // ZIP/DOCX
    (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) || // OLE/DOC
    (buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ PE
    (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) || // ELF
    (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38); // GIF
  if (hasDisguisedBinaryHeader) {
    return -1;
  }

  const scanLimit = Math.min(buffer.length, 1024);
  const idx = buffer.subarray(0, scanLimit).indexOf('%PDF-');
  return idx >= 0 ? idx : -1;
}

/**
 * Validates file buffer magic bytes and detects spoofed MIME types, HTML/SVG scripts
 */
export function validateFilePayload(buffer, originalFilename, claimedMimeType) {
  if (!buffer || buffer.length < 4) {
    throw ApiError.badRequest('Unable to read this file. Please upload a valid document.');
  }

  const ext = (path.extname(originalFilename || '') || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    logger.warn('[FileValidator] Rejected unsupported extension', { ext, claimedMimeType, fileSize: buffer.length });
    throw ApiError.badRequest('Please upload a supported file format.');
  }

  // Scan file prefix for HTML/XML/SVG/Script injection payloads
  const checkLength = Math.min(buffer.length, 1024);
  const prefix = buffer.slice(0, checkLength).toString('utf-8', 0, checkLength).toLowerCase();

  if (
    prefix.includes('<script') ||
    prefix.includes('<html') ||
    prefix.includes('<!doctype html') ||
    prefix.includes('<svg') ||
    prefix.includes('<?xml') ||
    prefix.includes('onload=') ||
    prefix.includes('onerror=')
  ) {
    logger.warn('[FileValidator] Rejected active script/markup payload', { ext, claimedMimeType, fileSize: buffer.length });
    throw ApiError.badRequest('File rejected: Malicious HTML, SVG, or executable script payload detected');
  }

  // Magic bytes signatures
  const pdfOffset = findPdfHeaderOffset(buffer);
  const isPdf = pdfOffset >= 0;
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isWebp =
    buffer.length >= 12 &&
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP';
  const isDoc = buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  const isDocx = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;

  const detectedKind = isPdf ? 'pdf' : isJpeg ? 'jpeg' : isPng ? 'png' : isWebp ? 'webp' : isDoc ? 'doc' : isDocx ? 'docx' : 'unknown';

  if (ext === '.pdf' && !isPdf) {
    logger.warn('[FileValidator] PDF signature mismatch', { ext, claimedMimeType, detectedKind, fileSize: buffer.length });
    throw ApiError.badRequest('Unable to read this PDF. Please upload a valid PDF document.');
  }
  if (
    (['.jpg', '.jpeg'].includes(ext) && !isJpeg) ||
    (ext === '.png' && !isPng) ||
    (ext === '.webp' && !isWebp) ||
    (ext === '.doc' && !isDoc) ||
    (ext === '.docx' && !isDocx)
  ) {
    logger.warn('[FileValidator] Extension/signature mismatch', { ext, claimedMimeType, detectedKind, fileSize: buffer.length });
    throw ApiError.badRequest('Please upload a supported file format.');
  }

  if (!isPdf && !isJpeg && !isPng && !isWebp && !isDoc && !isDocx) {
    logger.warn('[FileValidator] Unrecognized file signature', { ext, claimedMimeType, fileSize: buffer.length });
    throw ApiError.badRequest('Please upload a supported file format.');
  }

  let verifiedMime = 'application/octet-stream';
  if (isPdf) verifiedMime = 'application/pdf';
  else if (isJpeg) verifiedMime = 'image/jpeg';
  else if (isPng) verifiedMime = 'image/png';
  else if (isWebp) verifiedMime = 'image/webp';
  else if (isDoc) verifiedMime = 'application/msword';
  else if (isDocx) verifiedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  return { verifiedMime, ext, pdfOffset };
}
