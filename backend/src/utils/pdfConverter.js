/**
 * Lightweight PDF to Image Conversion Utility
 * Converts PDF pages to high-resolution in-memory image buffers for OCR processing
 * Uses pdf-to-img (powered by pdfjs-dist and @napi-rs/canvas)
 * Zero temporary files written to disk; memory resources explicitly disposed.
 */

import { pdf } from 'pdf-to-img';
import { logger } from './logger.js';
import { findPdfHeaderOffset } from './fileValidator.js';

export const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10MB limit
export const MAX_PDF_PAGES_FOR_OCR = 5; // Bounded PDF page count against decompression/CPU/RAM exhaustion
export const DEFAULT_PDF_OCR_SCALE = 1.4; // Bounded rasterization scale (~1280px) to cap RGBA canvas allocation

/**
 * Detects whether a payload represents a PDF file based on MIME, extension, or %PDF- magic bytes
 */
export function isPdfPayload(buffer, mimeType = '', filename = '') {
  if (mimeType && mimeType.toLowerCase() === 'application/pdf') return true;
  if (filename && filename.toLowerCase().endsWith('.pdf')) return true;
  if (findPdfHeaderOffset(buffer) >= 0) {
    return true;
  }
  return false;
}

/**
 * Safely loads a PDF document, executes the provided worker callback,
 * and guarantees immediate cleanup/destruction of PDF resources.
 *
 * @param {Buffer} pdfBuffer - The raw PDF buffer
 * @param {Function} callback - async (doc) => result
 * @param {Object} options - { scale, format }
 * @returns {Promise<any>}
 */
export async function withPdfDocument(pdfBuffer, callback, options = {}) {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new Error('Empty PDF payload provided');
  }

  if (pdfBuffer.length > MAX_PDF_SIZE_BYTES) {
    throw new Error(`PDF file size (${Math.round(pdfBuffer.length / (1024 * 1024))}MB) exceeds maximum limit of 10MB`);
  }

  const headerOffset = findPdfHeaderOffset(pdfBuffer);
  if (headerOffset < 0) {
    throw new Error('Unable to read this PDF. Please upload a valid PDF document.');
  }

  const normalizedBuffer = headerOffset > 0 ? pdfBuffer.subarray(headerOffset) : pdfBuffer;

  const scale = options.scale || DEFAULT_PDF_OCR_SCALE;
  const format = options.format || 'jpeg';

  let doc = null;
  try {
    // Pass isolated Uint8Array so pdfjs does not detach the caller's ArrayBuffer
    const uint8View = new Uint8Array(normalizedBuffer.buffer.slice(normalizedBuffer.byteOffset, normalizedBuffer.byteOffset + normalizedBuffer.byteLength));
    doc = await pdf(uint8View, { scale, format });
    if (doc && typeof doc.length === 'number' && doc.length > MAX_PDF_PAGES_FOR_OCR) {
      throw new Error(`PDF page count (${doc.length}) exceeds maximum limit of ${MAX_PDF_PAGES_FOR_OCR} pages for OCR processing`);
    }
    return await callback(doc);
  } finally {
    if (doc) {
      try {
        if (typeof doc.destroy === 'function') {
          await doc.destroy();
        }
      } catch (destroyErr) {
        logger.warn('PDF resource cleanup notice:', destroyErr?.message);
      }
      doc = null;
    }
  }
}
