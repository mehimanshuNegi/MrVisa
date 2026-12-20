/**
 * Passport OCR & MRZ Extraction Service
 * Uses @arcships/light-ocr for native on-device optical character recognition
 * Combined with sharp for image preprocessing and ICAO Doc 9303 MRZ parsing.
 */

import { spawn } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  extractMrzLinesFromText,
  parseTd3Mrz,
  extractIssueDateFromText,
  extractVizFieldsFromText,
  detectPassportFront,
  detectPassportBack,
  extractBackPageDetails,
  extractVisiblePassportNumber,
  checkPassportConsistency,
  mergePassportFrontBack
} from '../utils/mrzParser.js';
import { validatePassportDates } from '../utils/dateValidator.js';
import { storageService } from './storage.service.js';
import { documentService, generateUploadSessionToken } from './document.service.js';
import { logger } from '../utils/logger.js';
import { isPdfPayload } from '../utils/pdfConverter.js';
import { validateFilePayload } from '../utils/fileValidator.js';
import { ApiError } from '../utils/apiError.js';
import { metricsCollector } from '../utils/metrics.js';
import { env } from '../config/environment.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OCR_WORKER_SCRIPT = path.resolve(__dirname, '../workers/ocrWorker.js');
const PDF_RASTER_WORKER_SCRIPT = path.resolve(__dirname, '../workers/pdfRasterWorker.js');
const ocrSessionStorage = new AsyncLocalStorage();

/**
 * Pure-JS header parser for PNG, JPEG, WEBP, BMP, and GIF dimensions.
 * Avoids invoking native Sharp inside the Express parent process during upload bounds checks.
 */
function parseImageHeaderDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;

  // PNG: signature 89 50 4E 47 0D 0A 1A 0A + IHDR width/height at offsets 16..23
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
  ) {
    return {
      format: 'png',
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20)
    };
  }

  // GIF: GIF87a / GIF89a
  if (buffer.length >= 10 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return {
      format: 'gif',
      width: buffer.readUInt16LE(6),
      height: buffer.readUInt16LE(8)
    };
  }

  // BMP: BM
  if (buffer.length >= 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return {
      format: 'bmp',
      width: Math.abs(buffer.readInt32LE(18)),
      height: Math.abs(buffer.readInt32LE(22))
    };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buffer.length >= 30) {
      const w = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const h = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      return { format: 'webp', width: w, height: h };
    }
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      return {
        format: 'webp',
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff
      };
    }
    if (chunk === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      return {
        format: 'webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1
      };
    }
  }

  // JPEG: FF D8 ... SOF markers (C0..CF excluding C4, C8, CC)
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buffer.length) {
        return {
          format: 'jpeg',
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7)
        };
      }
      if (offset + 3 >= buffer.length) break;
      const segLen = buffer.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return null;
}

export const MAX_OCR_INPUT_PIXELS = 20000000; // 20 MP ceiling before decode/resize
export const MAX_OCR_DIMENSION_SIDE = 6000; // Reject absurd single-axis dimensions before resize
export const MAX_OCR_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB OCR upload limit
export const MAX_OCR_QUEUE_DEPTH = 2;
export const MAX_OCR_QUEUED_BYTES = 12 * 1024 * 1024; // 12 MB cumulative queued payload cap
export const OCR_WORK_MAX_SIDE = 1280; // Tuned working dimension preserving MRZ & reducing child RSS
const rawOcrTimeoutMs = parseInt(process.env.OCR_EXECUTION_TIMEOUT_MS || '', 10);
// Default 45s sits safely below the 60s frontend HTTP timeout while giving CPU-constrained
// containers (e.g. Render Starter) headroom for worker startup + ONNX load + fallback pass.
export const OCR_EXECUTION_TIMEOUT_MS =
  Number.isFinite(rawOcrTimeoutMs) && rawOcrTimeoutMs >= 10000 && rawOcrTimeoutMs <= 55000
    ? rawOcrTimeoutMs
    : 45000;
const OCR_MIN_ROTATION_REMAINING_MS = 10000;

function throwIfOcrAborted(signal) {
  if (signal?.aborted) {
    const abortErr = ApiError.serviceUnavailable('Passport OCR operation aborted.');
    abortErr.code = 'OCR_ABORTED';
    throw abortErr;
  }
}

function isOcrAbortError(err, signal = null) {
  return Boolean(
    signal?.aborted ||
    err?.code === 'OCR_ABORTED' ||
    err?.code === 'OCR_TIMEOUT' ||
    err?.code === 'OCR_CANCELLED'
  );
}

// =========================================================================
// PRODUCTION MEMORY OPTIMIZATIONS (Render 512MB RAM instance protection)
// =========================================================================

// 1. Disable Sharp/libvips cache so intermediate images are freed immediately from native RAM
sharp.cache(false);
// 2. Limit Sharp concurrency to 1 thread to prevent thread-pool memory multiplication
sharp.concurrency(1);
// 3. Enable SIMD CPU vectorization for speed and compact processing
sharp.simd(true);

function buildSafeWorkerEnv() {
  const safeKeys = ['PATH', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'TZ'];
  const out = {
    NODE_ENV: env.NODE_ENV || 'production',
    MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || '2'
  };
  for (const k of safeKeys) {
    if (process.env[k]) out[k] = process.env[k];
  }
  return out;
}

/**
 * Bounded OCR admission controller & concurrency serializer:
 * - Strictly 1 active OCR worker process at a time.
 * - Caps both queued request count (maxQueue) AND cumulative queued bytes (maxQueuedBytes).
 * - Rejects before spawning when parent RSS + reserved child footprint exceeds memoryBudgetMB.
 * - Supports client-disconnect / timeout AbortSignal cancellation & SIGKILL teardown.
 */
class OcrConcurrencyLock {
  constructor({
    maxConcurrent = 1,
    maxQueue = MAX_OCR_QUEUE_DEPTH,
    maxQueuedBytes = MAX_OCR_QUEUED_BYTES
  } = {}) {
    this.queue = [];
    this.running = 0;
    this.queuedBytes = 0;
    this.maxConcurrent = maxConcurrent;
    this.maxQueue = maxQueue;
    this.maxQueuedBytes = maxQueuedBytes;
    this.activeChild = null;
  }

  isOcrEnabled() {
    return env.ENABLE_PASSPORT_OCR !== false && String(env.OCR_MODE || 'subprocess').toLowerCase() !== 'disabled';
  }

  getMemoryBudgetStatus() {
    const mem = process.memoryUsage();
    const parentRssMB = Number((mem.rss / 1048576).toFixed(1));
    const budgetMB = Number(env.OCR_MEMORY_BUDGET_MB) > 0 ? Number(env.OCR_MEMORY_BUDGET_MB) : 512;
    const childReserveMB = Number(env.OCR_CHILD_RESERVE_MB) > 0 ? Number(env.OCR_CHILD_RESERVE_MB) : 260;
    const projectedCombinedMB = Number((parentRssMB + childReserveMB).toFixed(1));
    return {
      parentRssMB,
      childReserveMB,
      budgetMB,
      projectedCombinedMB,
      withinBudget: projectedCombinedMB <= budgetMB
    };
  }

  checkAdmission({ fileSizeBytes = 0 } = {}) {
    if (!this.isOcrEnabled()) {
      return { admitted: true, ocrDisabled: true };
    }
    const cleanBytes = Math.max(0, Number(fileSizeBytes) || 0);
    if (cleanBytes > MAX_OCR_FILE_SIZE_BYTES) {
      throw ApiError.badRequest('Passport document exceeds the 10 MB limit for scanning. Please compress the file or enter details manually.');
    }

    const memStatus = this.getMemoryBudgetStatus();
    if (!memStatus.withinBudget) {
      metricsCollector.recordOcrOutcome('memoryRejected');
      const err = ApiError.serviceUnavailable(
        'Passport scanning is temporarily paused due to server memory load. Your document can still be uploaded for manual entry.'
      );
      err.code = 'OCR_MEMORY_PRESSURE';
      err.retryAfterSeconds = 10;
      err.canContinueManually = true;
      throw err;
    }

    if (this.running >= this.maxConcurrent) {
      if (this.queue.length >= this.maxQueue || this.queuedBytes + cleanBytes > this.maxQueuedBytes) {
        metricsCollector.recordOcrOutcome('queueRejected');
        const busyErr = ApiError.serviceUnavailable(
          'Passport OCR processor is currently busy. Please retry in a few seconds or enter details manually.'
        );
        busyErr.code = this.queue.length >= this.maxQueue ? 'OCR_QUEUE_OVERLOADED' : 'OCR_QUEUE_MEMORY_LIMIT';
        busyErr.retryAfterSeconds = 5;
        busyErr.canContinueManually = true;
        throw busyErr;
      }
    }
    return { admitted: true, ocrDisabled: false, memStatus };
  }

  async acquire({ fileSizeBytes = 0, signal = null } = {}) {
    const cleanBytes = Math.max(0, Number(fileSizeBytes) || 0);
    this.checkAdmission({ fileSizeBytes: cleanBytes });

    if (signal?.aborted) {
      const abortErr = ApiError.serviceUnavailable('Passport scan request cancelled by client.');
      abortErr.code = 'OCR_CANCELLED';
      throw abortErr;
    }

    if (this.running < this.maxConcurrent) {
      this.running++;
      return;
    }

    this.queuedBytes += cleanBytes;
    return await new Promise((resolve, reject) => {
      const entry = {
        bytes: cleanBytes,
        settled: false,
        resolve: () => {
          if (entry.settled) return;
          entry.settled = true;
          this.queuedBytes = Math.max(0, this.queuedBytes - entry.bytes);
          if (signal && entry.onAbort) signal.removeEventListener('abort', entry.onAbort);
          resolve();
        },
        reject: (err) => {
          if (entry.settled) return;
          entry.settled = true;
          this.queuedBytes = Math.max(0, this.queuedBytes - entry.bytes);
          if (signal && entry.onAbort) signal.removeEventListener('abort', entry.onAbort);
          reject(err);
        },
        onAbort: null
      };

      if (signal) {
        entry.onAbort = () => {
          const idx = this.queue.indexOf(entry);
          if (idx !== -1) this.queue.splice(idx, 1);
          const cancelErr = ApiError.serviceUnavailable('Passport scan request cancelled while queued.');
          cancelErr.code = 'OCR_CANCELLED';
          entry.reject(cancelErr);
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }

      this.queue.push(entry);
    });
  }

  release() {
    this.running = Math.max(0, this.running - 1);
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next.settled) {
        this.running++;
        next.resolve();
        return;
      }
    }
  }

  getStats() {
    return {
      running: this.running,
      maxConcurrent: this.maxConcurrent,
      queued: this.queue.length,
      maxQueue: this.maxQueue,
      queuedBytes: this.queuedBytes,
      maxQueuedBytes: this.maxQueuedBytes,
      ocrEnabled: this.isOcrEnabled()
    };
  }

  async runExclusive(fn, timeoutMs = OCR_EXECUTION_TIMEOUT_MS, { fileSizeBytes = 0, signal = null } = {}) {
    await this.acquire({ fileSizeBytes, signal });
    const opController = new AbortController();
    const onParentAbort = () => opController.abort(new Error('Client disconnected'));
    if (signal) {
      if (signal.aborted) {
        opController.abort(new Error('Client disconnected'));
      } else {
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    let timer = null;
    let settledNormal = false;
    let workPromise = null;
    const finalizeTeardown = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      if (!opController.signal.aborted) opController.abort();
      if (this.activeChild && !this.activeChild.killed) {
        try {
          this.activeChild.kill('SIGKILL');
        } catch { /* ignore */ }
        this.activeChild = null;
      }
      this.release();
    };
    try {
      workPromise = Promise.resolve().then(() => fn(opController.signal));
      if (!timeoutMs || timeoutMs <= 0) {
        const res = await workPromise;
        settledNormal = true;
        finalizeTeardown();
        return res;
      }
      const res = await Promise.race([
        workPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            metricsCollector.recordOcrOutcome('timeout');
            opController.abort(new Error('OCR timeout'));
            if (this.activeChild && !this.activeChild.killed) {
              try {
                this.activeChild.kill('SIGKILL');
              } catch { /* ignore */ }
            }
            const tErr = ApiError.serviceUnavailable('Passport OCR processing timed out under load. You can retry or enter details manually.');
            tErr.code = 'OCR_TIMEOUT';
            tErr.retryAfterSeconds = 5;
            tErr.canContinueManually = true;
            reject(tErr);
          }, timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        })
      ]);
      settledNormal = true;
      finalizeTeardown();
      return res;
    } catch (err) {
      if (!settledNormal && workPromise) {
        // Release slot only once the aborted worker closes so two ONNX children never overlap in memory
        workPromise.catch(() => {}).finally(finalizeTeardown);
      } else {
        finalizeTeardown();
      }
      throw err;
    }
  }
}

/**
 * Production-safe memory diagnostics logger.
 * Logs process memory numbers only. NEVER logs any PII, text, or image data.
 */
function logMemoryDiagnostic(stage, details = '') {
  const mem = process.memoryUsage();
  const toMb = (bytes) => (bytes / 1024 / 1024).toFixed(1) + 'MB';
  logger.info(`[PDF OCR MEMORY] [${stage}] rss=${toMb(mem.rss)} heapUsed=${toMb(mem.heapUsed)} heapTotal=${toMb(mem.heapTotal)} external=${toMb(mem.external)} arrayBuffers=${toMb(mem.arrayBuffers)}${details ? ` (${details})` : ''}`);
}

class PassportOcrService {
  constructor() {
    this.engineInitError = null;
    this.lastOcrError = null;
    this.lastChildRssMB = 0;
    this.peakCombinedRssMB = 0;
    this.ocrLock = new OcrConcurrencyLock({
      maxConcurrent: 1,
      maxQueue: MAX_OCR_QUEUE_DEPTH,
      maxQueuedBytes: MAX_OCR_QUEUED_BYTES
    });
  }

  getQueueStats() {
    const parentRssMB = Number((process.memoryUsage().rss / 1048576).toFixed(1));
    return {
      ...this.ocrLock.getStats(),
      parentRssMB,
      lastChildRssMB: this.lastChildRssMB,
      peakCombinedRssMB: this.peakCombinedRssMB
    };
  }

  checkAdmission({ fileSizeBytes = 0 } = {}) {
    return this.ocrLock.checkAdmission({ fileSizeBytes });
  }

  async validateImageBounds(buffer) {
    const fastMeta = parseImageHeaderDimensions(buffer);
    if (fastMeta && fastMeta.width > 0 && fastMeta.height > 0) {
      const { width, height } = fastMeta;
      if (width > MAX_OCR_DIMENSION_SIDE || height > MAX_OCR_DIMENSION_SIDE || width * height > MAX_OCR_INPUT_PIXELS) {
        throw ApiError.badRequest(
          `Image dimensions (${width}x${height}) exceed the maximum supported scanning resolution (${MAX_OCR_DIMENSION_SIDE}px / 20 MP). Please upload a smaller image or enter details manually.`
        );
      }
      return fastMeta;
    }
    return { width: 0, height: 0, format: 'unknown' };
  }

  async _rasterizePdfInWorker(pdfBuffer, { maxPages = 2, signal = null, timeoutMs = OCR_EXECUTION_TIMEOUT_MS } = {}) {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--max-old-space-size=128', PDF_RASTER_WORKER_SCRIPT], {
        env: buildSafeWorkerEnv(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      this.ocrLock.activeChild = child;
      child.stdin.on('error', () => {});
      child.stderr.on('data', () => {});

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      let settled = false;
      let responseMsg = null;

      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        rl.close();
        if (this.ocrLock.activeChild === child) {
          this.ocrLock.activeChild = null;
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        const abortErr = ApiError.serviceUnavailable('Passport OCR operation aborted.');
        abortErr.code = 'OCR_ABORTED';
        reject(abortErr);
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        const timeoutErr = ApiError.serviceUnavailable('Passport PDF processing timed out. Please try a smaller scan or enter details manually.');
        timeoutErr.code = 'OCR_TIMEOUT';
        reject(timeoutErr);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      rl.on('line', (line) => {
        if (!line || !line.trim()) return;
        try {
          responseMsg = JSON.parse(line);
        } catch { /* ignore */ }
      });

      child.on('close', (code, sig) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (!responseMsg || !responseMsg.ok) {
          reject(new Error(responseMsg?.error || `PDF raster worker exited (code=${code}, signal=${sig || 'none'})`));
          return;
        }
        const pageBuffers = (responseMsg.pagesBase64 || []).map((b64) => Buffer.from(b64, 'base64'));
        resolve({
          totalPages: Number(responseMsg.totalPages || pageBuffers.length),
          pageBuffers
        });
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });

      const payload = JSON.stringify({
        cmd: 'rasterize',
        id: 1,
        maxPages,
        maxSide: OCR_WORK_MAX_SIDE,
        pdfBase64: pdfBuffer.toString('base64')
      });
      child.stdin.end(`${payload}\n`);
    });
  }

  _spawnIsolatedWorker() {
    const child = spawn(process.execPath, ['--max-old-space-size=128', OCR_WORKER_SCRIPT], {
      env: buildSafeWorkerEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.ocrLock.activeChild = child;
    child.stdin.on('error', () => {});
    child.stderr.on('data', () => {});

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    const pending = new Map();
    let closed = false;
    let exitError = null;

    rl.on('line', (line) => {
      if (!line || !line.trim()) return;
      try {
        const msg = JSON.parse(line);
        const handler = pending.get(msg.id);
        if (handler) {
          pending.delete(msg.id);
          handler.resolve(msg);
        }
      } catch { /* ignore non-JSON line */ }
    });

    child.on('exit', (code, sig) => {
      closed = true;
      if (this.ocrLock.activeChild === child) {
        this.ocrLock.activeChild = null;
      }
      exitError = new Error(`OCR worker exited (code=${code}, signal=${sig || 'none'})`);
      for (const [, handler] of pending.entries()) {
        handler.reject(exitError);
      }
      pending.clear();
      rl.close();
    });

    child.on('error', (err) => {
      closed = true;
      exitError = err;
      for (const [, handler] of pending.entries()) {
        handler.reject(err);
      }
      pending.clear();
      rl.close();
    });

    let seq = 0;
    const sendCommand = (cmdObj, signal = null) => {
      if (closed) {
        return Promise.reject(exitError || new Error('OCR worker already closed'));
      }
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          pending.delete(id);
          try {
            child.kill('SIGKILL');
          } catch { /* ignore */ }
          reject(ApiError.serviceUnavailable('Passport OCR operation aborted.'));
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }
        pending.set(id, {
          resolve: (msg) => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve(msg);
          },
          reject: (err) => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(err);
          }
        });
        const payload = JSON.stringify({ ...cmdObj, id });
        if (closed || child.killed || !child.stdin.writable) {
          pending.delete(id);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(exitError || new Error('OCR worker stream closed before write'));
          return;
        }
        child.stdin.write(`${payload}\n`, (writeErr) => {
          if (writeErr) {
            const h = pending.get(id);
            if (h) {
              pending.delete(id);
              h.reject(writeErr);
            }
          }
        });
      });
    };

    const sendInspect = (imgBuffer, signal = null, cacheKey = '') =>
      sendCommand(
        { cmd: 'inspect', imageBase64: imgBuffer.toString('base64'), ...(cacheKey ? { cacheKey } : {}) },
        signal
      );

    const sendRecognize = (imgBuffer, signal = null, prepMode = 'raw', cacheKey = '') =>
      sendCommand(
        cacheKey
          ? { cmd: 'recognize', prepMode, cacheKey }
          : { cmd: 'recognize', prepMode, imageBase64: imgBuffer.toString('base64') },
        signal
      );

    const closeWorker = async () => {
      if (closed) return;
      try {
        child.stdin.end(`${JSON.stringify({ cmd: 'shutdown', id: ++seq })}\n`);
      } catch { /* ignore */ }
      await new Promise((resolve) => {
        const forceTimer = setTimeout(() => {
          if (!closed && !child.killed) {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
          }
          resolve();
        }, 500);
        if (typeof forceTimer.unref === 'function') forceTimer.unref();
        child.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    };

    return { sendInspect, sendRecognize, closeWorker, child };
  }

  async _withWorkerSession(fn, { fileSizeBytes = 0, signal = null, timeoutMs = OCR_EXECUTION_TIMEOUT_MS } = {}) {
    if (!this.ocrLock.isOcrEnabled()) {
      return await fn(null, null);
    }
    return await this.ocrLock.runExclusive(async (opSignal) => {
      const session = this._spawnIsolatedWorker();
      const deadlineAt = timeoutMs > 0 ? Date.now() + timeoutMs : 0;
      return await ocrSessionStorage.run({ session, opSignal, deadlineAt, cachedImageKey: '' }, async () => {
        try {
          return await fn(session, opSignal);
        } finally {
          await session.closeWorker();
        }
      });
    }, timeoutMs, { fileSizeBytes, signal });
  }

  /**
   * Stage 1: Inspect image quality, dimensions, format, brightness
   */
  async checkImageQuality(buffer) {
    const activeSessionCtx = ocrSessionStorage.getStore();
    if (activeSessionCtx?.session && typeof activeSessionCtx.session.sendInspect === 'function') {
      try {
        const nextCacheKey = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const workerInspect = await activeSessionCtx.session.sendInspect(
          buffer,
          activeSessionCtx.opSignal || null,
          nextCacheKey
        );
        activeSessionCtx.cachedImageKey = workerInspect?.cachedImageKey || '';
        const q = workerInspect?.quality || {
          ok: false,
          width: 0,
          height: 0,
          issues: ['UNREADABLE_IMAGE'],
          message: 'Image quality is too low to reliably read this passport.'
        };
        if (q.boundsExceeded) {
          throw ApiError.badRequest(q.message);
        }
        return q;
      } catch (err) {
        if (err?.statusCode === 400 || err?.statusCode === 503) throw err;
        logger.warn('Worker image quality inspection notice:', err?.message);
        return {
          ok: false,
          width: 0,
          height: 0,
          issues: ['UNREADABLE_IMAGE'],
          message: 'Image quality is too low to reliably read this passport.'
        };
      }
    }

    try {
      const metadata = await sharp(buffer, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).metadata();
      const stats = await sharp(buffer, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).stats();

      const issues = [];
      const width = metadata.width || 0;
      const height = metadata.height || 0;

      // Minimum dimension check
      if (width < 350 || height < 250) {
        issues.push('INSUFFICIENT_RESOLUTION');
      }

      // Extreme brightness check (channel means)
      if (stats.channels && stats.channels.length > 0) {
        const avgBrightness =
          stats.channels.reduce((sum, ch) => sum + ch.mean, 0) / stats.channels.length;
        if (avgBrightness < 25) {
          issues.push('VERY_DARK');
        } else if (avgBrightness > 248) {
          issues.push('VERY_BRIGHT');
        }
      }

      const ok = issues.length === 0;

      return {
        ok,
        width,
        height,
        format: metadata.format,
        issues,
        message: ok ? null : 'Image quality is too low to reliably read this passport.'
      };
    } catch (err) {
      logger.warn('Image quality inspection notice:', err?.message);
      return {
        ok: false,
        width: 0,
        height: 0,
        issues: ['UNREADABLE_IMAGE'],
        message: 'Image quality is too low to reliably read this passport.'
      };
    }
  }

  /**
   * Preprocesses image for optimal OCR recognition:
   * - Auto-rotates orientation based on EXIF
   * - Rescales if needed
   * - Normalizes contrast and applies subtle sharpening
   */
  async preprocessImage(buffer) {
    try {
      return await sharp(buffer, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
        .rotate()
        .resize({ width: OCR_WORK_MAX_SIDE, height: OCR_WORK_MAX_SIDE, withoutEnlargement: false, fit: 'inside' })
        .grayscale()
        .normalize()
        .sharpen({ sigma: 1.2, m1: 1.0, m2: 2.0 })
        .jpeg({ quality: 88 })
        .toBuffer();
    } catch (err) {
      logger.warn('Image preprocessing fallback to original buffer:', err?.message);
      return buffer;
    }
  }

  /**
   * Crops the bottom 35% of the document image where MRZ typically resides
   */
  async cropMrzBand(buffer) {
    try {
      const meta = await sharp(buffer, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).metadata();
      const width = meta.width || 1200;
      const height = meta.height || 800;

      const bandHeight = Math.round(height * 0.35);
      const top = height - bandHeight;

      return await sharp(buffer, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
        .extract({ left: 0, top, width, height: bandHeight })
        .grayscale()
        .linear(1.3, -20)
        .sharpen()
        .png()
        .toBuffer();
    } catch (err) {
      logger.warn('Failed to crop MRZ band:', err?.message);
      return null;
    }
  }

  /**
   * Safely deletes an existing stored file to prevent duplicates or orphaned storage
   */
  async cleanupOldFile(storageKey) {
    if (!storageKey) return;
    try {
      if (typeof storageService.deleteFile === 'function') {
        await storageService.deleteFile(storageKey);
      }
    } catch (err) {
      logger.warn('Duplicate/old file cleanup notice:', err?.message);
    }
  }

  /**
   * Runs light-ocr recognition safely inside the bounded isolated child worker
   */
  async recognizeText(buffer, options = {}) {
    if (!this.ocrLock.isOcrEnabled()) {
      return { lines: [], fullText: '', error: null, ocrDisabled: true };
    }
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { lines: [], fullText: '', error: 'Empty OCR input buffer' };
    }
    if (buffer.length > MAX_OCR_FILE_SIZE_BYTES) {
      throw ApiError.badRequest('Passport document exceeds the 10 MB limit for scanning.');
    }

    const executeRecognition = async (workerSession, execSignal) => {
      const startTime = Date.now();
      const prepMode = options.prepMode || 'raw';
      try {
        if (execSignal?.aborted) {
          const abortErr = ApiError.serviceUnavailable('Passport OCR operation aborted.');
          abortErr.code = 'OCR_ABORTED';
          throw abortErr;
        }
        const meta = await this.validateImageBounds(buffer);

        if (execSignal?.aborted) {
          const abortErr = ApiError.serviceUnavailable('Passport OCR operation aborted.');
          abortErr.code = 'OCR_ABORTED';
          throw abortErr;
        }

        const activeCacheKey = ocrSessionStorage.getStore()?.cachedImageKey || '';
        logger.info(`[OCR Execution] recognizeEncoded started (isolated worker): size=${buffer.length} bytes, prepMode=${prepMode}, orig=${meta.width}x${meta.height}, cached=${Boolean(activeCacheKey)}`);
        const sendPromise = workerSession.sendRecognize(buffer, execSignal, prepMode, activeCacheKey);
        sendPromise.catch(() => {});
        let workerRes;
        if (execSignal) {
          let onExecAbort;
          const abortPromise = new Promise((_, reject) => {
            onExecAbort = () => {
              const abortErr = ApiError.serviceUnavailable('Passport OCR operation aborted.');
              abortErr.code = 'OCR_ABORTED';
              reject(abortErr);
            };
            if (execSignal.aborted) {
              onExecAbort();
              return;
            }
            execSignal.addEventListener('abort', onExecAbort, { once: true });
          });
          try {
            workerRes = await Promise.race([sendPromise, abortPromise]);
          } finally {
            if (onExecAbort) execSignal.removeEventListener('abort', onExecAbort);
          }
        } else {
          workerRes = await sendPromise;
        }
        if (workerRes?.childRssMB) {
          this.lastChildRssMB = workerRes.childRssMB;
          const parentMB = Number((process.memoryUsage().rss / 1048576).toFixed(1));
          const combinedMB = Number((parentMB + workerRes.childRssMB).toFixed(1));
          if (combinedMB > this.peakCombinedRssMB) this.peakCombinedRssMB = combinedMB;
        }
        if (!workerRes?.ok) {
          this.lastOcrError = workerRes?.error || 'OCR worker recognition failed';
          return { lines: [], fullText: '', error: this.lastOcrError, childRssMB: workerRes?.childRssMB || 0 };
        }
        const lines = workerRes.lines || [];
        const fullText = workerRes.fullText || '';
        this.lastOcrError = null;
        metricsCollector.recordOcrOutcome('processed');
        logger.info(`[OCR Result] recognizeEncoded completed in ${Date.now() - startTime}ms: detectedLines=${lines.length}, childRssMB=${workerRes.childRssMB}`);
        return { lines, fullText, error: null, childRssMB: workerRes.childRssMB };
      } catch (err) {
        if (isOcrAbortError(err, execSignal)) {
          throw err;
        }
        this.lastOcrError = err?.message || String(err);
        if (err?.statusCode === 400 || err?.statusCode === 503) {
          throw err;
        }
        logger.error(`[OCR Error] recognizeEncoded failed in ${Date.now() - startTime}ms: ${this.lastOcrError}`);
        return { lines: [], fullText: '', error: this.lastOcrError };
      }
    };

    const activeSessionCtx = ocrSessionStorage.getStore();
    if (activeSessionCtx?.session) {
      return await executeRecognition(activeSessionCtx.session, options.signal || activeSessionCtx.opSignal || null);
    }

    return await this._withWorkerSession(
      (session, opSignal) => executeRecognition(session, opSignal),
      { fileSizeBytes: buffer.length, signal: options.signal || null, timeoutMs: options.timeoutMs || OCR_EXECUTION_TIMEOUT_MS }
    );
  }

  /**
   * Internal helper: Extracts front passport fields and MRZ from an image buffer
   */
  async _extractPassportFrontFromImageBuffer({
    imageBuffer,
    userFullName = '',
    originalFilename = '',
    uploadedDocument = null,
    startTime = Date.now()
  }) {
    const stages = [
      { id: 'image_checked', label: 'Image checked', status: 'pending' },
      { id: 'passport_detected', label: 'Passport detected', status: 'pending' },
      { id: 'mrz_detected', label: 'MRZ detected', status: 'pending' },
      { id: 'extracting_details', label: 'Extracting details', status: 'pending' },
      { id: 'verifying_details', label: 'Verifying information', status: 'pending' }
    ];

    // Stage 1: Quality Check
    const quality = await this.checkImageQuality(imageBuffer);
    stages[0].status = quality.ok ? 'completed' : 'warning';

    // If quality is critically low, return early with clear non-blocking options
    if (!quality.ok && quality.issues.includes('INSUFFICIENT_RESOLUTION')) {
      logger.warn(`[OCR FRONT Quality] Insufficient resolution: ${quality.width}x${quality.height}`);
      return {
        success: false,
        pageType: 'front',
        qualityFailed: true,
        message: 'Image quality is too low to reliably read this passport.',
        canContinueManually: true,
        stages,
        extractedData: {
          fullName: userFullName || '',
          firstName: userFullName ? userFullName.split(' ')[0] : '',
          lastName: userFullName ? userFullName.split(' ').slice(1).join(' ') : '',
          passportNumber: '',
          dateOfBirth: '',
          nationality: 'Indian',
          gender: 'Male',
          issueDate: '',
          expiryDate: ''
        },
        fieldStatus: {
          fullName: userFullName ? 'HIGH' : 'MISSING',
          passportNumber: 'MISSING',
          dateOfBirth: 'MISSING',
          nationality: 'HIGH',
          gender: 'HIGH',
          issueDate: 'MISSING',
          expiryDate: 'MISSING'
        },
        uploadedDocument
      };
    }

    const activeCtx = ocrSessionStorage.getStore();
    const opSignal = activeCtx?.opSignal || null;
    const deadlineAt = activeCtx?.deadlineAt || 0;
    const getRemainingMs = () => (deadlineAt > 0 ? deadlineAt - Date.now() : Infinity);

    // Stage 2 & 3: Run OCR
    let ocrText = '';
    let mrzLines = [];
    let parsedMrz = null;

    throwIfOcrAborted(opSignal);

    // ATTEMPT 1: Raw image OCR (reuses worker's normalized <=1280px cache when available)
    try {
      const rawOcr = await this.recognizeText(imageBuffer, { prepMode: 'raw' });
      ocrText = rawOcr.fullText;
      mrzLines = extractMrzLinesFromText(ocrText);
      if (mrzLines.length >= 2) {
        parsedMrz = parseTd3Mrz(mrzLines[0], mrzLines[1]);
      }
    } catch (err1) {
      if (isOcrAbortError(err1, opSignal)) throw err1;
      logger.warn(`[OCR FRONT Attempt 1] Raw OCR notice: ${err1?.message}`);
    }

    throwIfOcrAborted(opSignal);

    // ATTEMPT 2: Preprocessing + MRZ Crop + Sideways Rotation recovery if needed (all Sharp runs in worker)
    if (!parsedMrz || !parsedMrz.checks?.docNumber || !parsedMrz.checks?.expiry) {
      try {
        logger.info(`[OCR FRONT Preprocessing] Running worker image enhancements (EXIF, resize, grayscale, normalize)...`);
        const prepOcr = await this.recognizeText(imageBuffer, { prepMode: 'enhance' });
        ocrText += '\n' + prepOcr.fullText;
        const newMrzLines = extractMrzLinesFromText(prepOcr.fullText);

        if (newMrzLines.length >= 2) {
          const secondParse = parseTd3Mrz(newMrzLines[0], newMrzLines[1]);
          if (secondParse.passportNumber || secondParse.fullName) {
            parsedMrz = secondParse;
            mrzLines = newMrzLines;
          }
        }
      } catch (err2) {
        if (isOcrAbortError(err2, opSignal)) throw err2;
        logger.warn(`[OCR FRONT Attempt 2] Preprocessed OCR notice: ${err2?.message}`);
      }

      throwIfOcrAborted(opSignal);

      if (!parsedMrz && getRemainingMs() > 4000) {
        try {
          logger.info(`[OCR FRONT MRZ Crop] Attempting dedicated bottom MRZ crop band inside worker...`);
          const cropOcr = await this.recognizeText(imageBuffer, { prepMode: 'cropMrz' });
          const cropLines = extractMrzLinesFromText(cropOcr.fullText);
          if (cropLines.length >= 2) {
            parsedMrz = parseTd3Mrz(cropLines[0], cropLines[1]);
            mrzLines = cropLines;
          }
        } catch (err3) {
          if (isOcrAbortError(err3, opSignal)) throw err3;
          logger.warn(`[OCR FRONT Attempt 2 Crop] MRZ crop notice: ${err3?.message}`);
        }
      }

      throwIfOcrAborted(opSignal);

      // Attempt 3: Recover sideways scans uploaded without EXIF orientation tags.
      // Skip blind 90/270 rotations when the page is already landscape AND recognized as an upright front page,
      // or when insufficient deadline remains.
      const isPortraitScan = (quality.height || 0) > (quality.width || 0);
      const alreadyUprightFront = !isPortraitScan && detectPassportFront(ocrText).isFront;
      const needsOrientationRecovery =
        !alreadyUprightFront &&
        ((!parsedMrz && mrzLines.length < 2) ||
          (isPortraitScan && (!parsedMrz?.checks?.docNumber || !parsedMrz?.checks?.expiry)));
      if (needsOrientationRecovery && quality.ok && getRemainingMs() >= OCR_MIN_ROTATION_REMAINING_MS) {
        for (const rotMode of ['rotate270', 'rotate90']) {
          throwIfOcrAborted(opSignal);
          if (getRemainingMs() < OCR_MIN_ROTATION_REMAINING_MS) {
            logger.info(`[OCR FRONT Rotation] Skipping ${rotMode}; insufficient remaining deadline (${getRemainingMs()}ms).`);
            break;
          }
          try {
            logger.info(`[OCR FRONT Rotation] Attempting ${rotMode} orientation recovery inside worker...`);
            const rotOcr = await this.recognizeText(imageBuffer, { prepMode: rotMode });
            const rotLines = extractMrzLinesFromText(rotOcr.fullText);
            if (rotLines.length >= 2) {
              const rotParsed = parseTd3Mrz(rotLines[0], rotLines[1]);
              const rotValid = Boolean(rotParsed?.checks?.docNumber && rotParsed?.checks?.expiry);
              if (rotValid || !parsedMrz) {
                parsedMrz = rotParsed;
                mrzLines = rotLines;
                ocrText = rotOcr.fullText;
              }
              if (rotValid) break;
            }
          } catch (errRot) {
            if (isOcrAbortError(errRot, opSignal)) throw errRot;
            logger.warn(`[OCR FRONT ${rotMode}] Rotation notice: ${errRot?.message}`);
          }
        }
      }
    }

    throwIfOcrAborted(opSignal);

    logger.info(`[OCR FRONT MRZ Parsing] linesExtracted=${mrzLines.length}, mrzParsed=${!!parsedMrz}, validDocCheck=${!!parsedMrz?.checks?.docNumber}`);

    // Wrong page detection
    const frontDetection = detectPassportFront(ocrText);
    if (!frontDetection.isFront && !parsedMrz) {
      const isEngineFailure = !!(this.lastOcrError || this.engineInitError);
      logger.warn(`[OCR FRONT Detection] Front passport not identified. isEngineFailure=${isEngineFailure}`);
      return {
        success: false,
        pageType: 'front',
        wrongPage: !isEngineFailure,
        ocrEngineError: isEngineFailure,
        isFrontDetected: false,
        message: isEngineFailure
          ? "OCR engine was unable to read this image on the server. You can enter details manually."
          : "We couldn't identify a passport page in this image.",
        errors: [
          isEngineFailure
            ? "OCR engine was unable to read this image on the server. You can enter details manually."
            : "We couldn't identify a passport page in this image."
        ],
        canContinueManually: true,
        uploadedDocument,
        stages
      };
    }

    stages[1].status = 'completed';
    const mrzFound = !!parsedMrz && mrzLines.length >= 2;
    stages[2].status = mrzFound ? 'completed' : 'warning';
    stages[3].status = 'completed';

    // Extract Visual Inspection Zone (VIZ) fields
    const vizFields = extractVizFieldsFromText(ocrText, parsedMrz);
    const detectedIssueDate = vizFields.issueDate || extractIssueDateFromText(ocrText, parsedMrz);
    const visibleDocNumber = vizFields.visibleDocNumber || extractVisiblePassportNumber(ocrText);
    const detectedPlaceOfIssue = vizFields.placeOfIssue || '';
    const detectedExpiryDate = vizFields.expiryDate || '';
    const detectedDob = vizFields.dateOfBirth || '';

    // Build structured front data
    const extractedData = {
      fullName: parsedMrz?.fullName || userFullName || '',
      firstName: parsedMrz?.firstName || (userFullName ? userFullName.split(' ')[0] : ''),
      lastName: parsedMrz?.lastName || (userFullName ? userFullName.split(' ').slice(1).join(' ') : ''),
      passportNumber: parsedMrz?.passportNumber || visibleDocNumber || '',
      dateOfBirth: parsedMrz?.dateOfBirth || detectedDob || '',
      nationality: parsedMrz?.nationality || vizFields.nationality || 'Indian',
      gender: parsedMrz?.gender || vizFields.gender || 'Male',
      issueDate: detectedIssueDate || '',
      passportIssuedOn: detectedIssueDate || '',
      expiryDate: parsedMrz?.expiryDate || detectedExpiryDate || '',
      placeOfIssue: detectedPlaceOfIssue || '',
      placeOfBirth: vizFields.placeOfBirth || ''
    };

    // Stage 5: Validation
    stages[4].status = 'completed';

    // Merge front data with source and confidence metadata
    const merged = mergePassportFrontBack({
      frontData: {
        ...extractedData,
        visibleDocNumber
      },
      backData: {},
      mrzData: parsedMrz,
      userFullName
    });

    const fieldStatus = { ...merged.fieldStatus };

    // Corroboration checks
    if (parsedMrz?.checks?.docNumber || (visibleDocNumber && parsedMrz?.passportNumber === visibleDocNumber)) {
      fieldStatus.passportNumber = 'HIGH';
    }
    if (parsedMrz?.checks?.dob || (detectedDob && parsedMrz?.dateOfBirth === detectedDob)) {
      fieldStatus.dateOfBirth = 'HIGH';
    }
    if (parsedMrz?.checks?.expiry || (detectedExpiryDate && parsedMrz?.expiryDate === detectedExpiryDate)) {
      fieldStatus.expiryDate = 'HIGH';
    }

    // Determine issueDate confidence status
    // HIGH: Verified when VIZ + MRZ agree (issueDate <= today, < mrzExpiry, > mrzDob, valid period)
    // MEDIUM: Review when only one reliable source is available (e.g. VIZ issue date available, MRZ unavailable)
    // LOW: Enter manually when extraction is uncertain or violates date rules
    if (detectedIssueDate) {
      if (parsedMrz?.expiryDate) {
        const today = new Date().toISOString().split('T')[0];
        const dateCheck = validatePassportDates(detectedIssueDate, parsedMrz.expiryDate);
        const isPastOrToday = detectedIssueDate <= today;
        const isBeforeExpiry = detectedIssueDate < parsedMrz.expiryDate;
        const isAfterDob = !parsedMrz.dateOfBirth || detectedIssueDate > parsedMrz.dateOfBirth;

        if (isPastOrToday && isBeforeExpiry && isAfterDob && dateCheck.isValid) {
          fieldStatus.issueDate = 'HIGH';
          fieldStatus.passportIssuedOn = 'HIGH';
        } else if (!isPastOrToday || !isBeforeExpiry || !dateCheck.isValid) {
          fieldStatus.issueDate = 'LOW';
          fieldStatus.passportIssuedOn = 'LOW';
        } else {
          fieldStatus.issueDate = 'MEDIUM';
          fieldStatus.passportIssuedOn = 'MEDIUM';
        }
      } else {
        fieldStatus.issueDate = 'MEDIUM';
        fieldStatus.passportIssuedOn = 'MEDIUM';
      }
    } else {
      fieldStatus.issueDate = 'MISSING';
      fieldStatus.passportIssuedOn = 'MISSING';
    }

    if (detectedPlaceOfIssue) {
      fieldStatus.placeOfIssue = 'HIGH';
    }

    // Check visible passport number vs MRZ passport number
    let passportNumberMismatch = false;
    if (
      visibleDocNumber &&
      parsedMrz?.passportNumber &&
      visibleDocNumber !== parsedMrz.passportNumber
    ) {
      passportNumberMismatch = true;
      fieldStatus.passportNumber = 'LOW';
    }

    // Validate dates if present
    let dateValidation = { isValid: true, error: null };
    if (extractedData.issueDate && extractedData.expiryDate) {
      dateValidation = validatePassportDates(extractedData.issueDate, extractedData.expiryDate);
      if (!dateValidation.isValid) {
        fieldStatus.expiryDate = 'LOW';
        fieldStatus.issueDate = 'LOW';
        fieldStatus.passportIssuedOn = 'LOW';
      }
    }

    if (merged.fields?.issueDate) {
      merged.fields.issueDate.confidence = fieldStatus.issueDate;
    }
    if (merged.fields?.passportIssuedOn) {
      merged.fields.passportIssuedOn.confidence = fieldStatus.passportIssuedOn;
    }

    const durationMs = Date.now() - startTime;
    logger.info(`[OCR FRONT Response] Success: docDetected=true, hasMrz=${!!parsedMrz}, fieldsPopulated=${Object.keys(merged.extractedData || {}).length}, duration=${durationMs}ms`);

    return {
      success: true,
      pageType: 'front',
      isFrontDetected: true,
      status: 'FRONT_DETECTED',
      durationMs,
      stages,
      extractedData: merged.extractedData,
      fields: merged.fields,
      fieldStatus,
      dateValidation,
      passportNumberMismatch,
      uploadedDocument,
      canContinueManually: true,
      message: 'Front side detected'
    };
  }

  /**
   * STEP 1 — FRONT / PHOTO PAGE PROCESSING
   * Seamlessly handles both images (JPG, PNG, WEBP) and PDFs (converting relevant page to image)
   */
  async processPassportFront({
    buffer,
    originalFilename,
    mimeType,
    userFullName = '',
    previousStorageKey = null,
    uploadSessionToken = '',
    checkoutSessionId = '',
    currentUser = null,
    signal = null
  }) {
    const startTime = Date.now();
    logger.info(`[OCR FRONT Received] originalFilename=${originalFilename || 'unknown'}, mimeType=${mimeType || 'unknown'}, size=${buffer?.length || 0} bytes`);

    if (signal?.aborted) {
      const err = ApiError.serviceUnavailable('Passport scan request cancelled by client.');
      err.code = 'OCR_CANCELLED';
      throw err;
    }

    const effectiveSessionToken = String(uploadSessionToken || '').trim() || generateUploadSessionToken();

    // Authorize replacement target strictly BEFORE touching R2 or running OCR
    const replacementTarget = previousStorageKey
      ? await documentService.authorizeReplacementTarget({
          previousStorageKey,
          currentUser,
          uploadSessionToken: effectiveSessionToken,
          checkoutSessionId
        })
      : null;

    const isPdf = isPdfPayload(buffer, mimeType, originalFilename);
    validateFilePayload(
      buffer,
      originalFilename || (isPdf ? 'passport_front.pdf' : 'passport_front.jpg'),
      mimeType || (isPdf ? 'application/pdf' : 'image/jpeg')
    );

    if (!isPdf) {
      await this.validateImageBounds(buffer);
    }

    const admission = this.checkAdmission({ fileSizeBytes: buffer?.length || 0 });

    // Store original uploaded document safely using storageService + track in Document collection
    let uploadedDocument = null;
    let stagedFrontKey = '';
    try {
      logger.info(`[OCR FRONT Storage] Uploading original document to storage (size: ${buffer?.length} bytes, isPdf: ${isPdf})`);
      const uploadResult = await storageService.uploadFile({
        buffer,
        originalFilename: originalFilename || (isPdf ? 'passport_front.pdf' : 'passport_front.jpg'),
        mimeType: mimeType || (isPdf ? 'application/pdf' : 'image/jpeg'),
        folder: 'documents'
      });
      stagedFrontKey = uploadResult.storageKey;

      const staged = await documentService.createStagedDocumentRecord({
        storageKey: uploadResult.storageKey,
        originalFilename: uploadResult.originalFilename,
        mimeType: uploadResult.mimeType,
        fileSize: uploadResult.fileSize,
        documentType: 'PASSPORT_FRONT',
        name: 'Passport Front Page',
        uploadSessionToken: effectiveSessionToken,
        checkoutSessionId,
        currentUser
      });

      if (replacementTarget) {
        await documentService.finalizeAuthorizedReplacement(replacementTarget);
      }

      uploadedDocument = {
        documentId: staged.document._id.toString(),
        name: 'Passport Front Page',
        originalFilename: uploadResult.originalFilename,
        storageKey: uploadResult.storageKey,
        fileSize: uploadResult.fileSize,
        mimeType: uploadResult.mimeType,
        uploadSessionToken: staged.uploadSessionToken
      };
      logger.info(`[OCR FRONT Storage] Document staged successfully: storageKey=${uploadResult.storageKey}`);
    } catch (uploadErr) {
      if (stagedFrontKey) {
        await storageService.deleteFile(stagedFrontKey).catch(() => {});
      }
      logger.error(`[OCR FRONT Storage] Document staging failed: ${uploadErr?.message}`);
      if (uploadErr?.statusCode && uploadErr.statusCode < 500) {
        throw uploadErr;
      }
      throw ApiError.serviceUnavailable('Unable to save your passport scan securely right now. Please retry.');
    }

    if (admission?.ocrDisabled) {
      logger.info('[OCR FRONT Degraded] Automatic passport OCR disabled; document staged cleanly for manual entry.');
      return {
        success: false,
        pageType: 'front',
        ocrUnavailable: true,
        ocrDisabled: true,
        manualEntryRequired: true,
        canContinueManually: true,
        isFrontDetected: false,
        status: 'MANUAL_ENTRY_REQUIRED',
        uploadedDocument,
        stages: [
          { id: 'image_checked', label: 'Document uploaded', status: 'completed' },
          { id: 'passport_detected', label: 'Manual entry required', status: 'warning' },
          { id: 'mrz_detected', label: 'MRZ skipped', status: 'pending' },
          { id: 'extracting_details', label: 'Enter details manually', status: 'pending' },
          { id: 'verifying_details', label: 'Ready for review', status: 'pending' }
        ],
        extractedData: {
          fullName: userFullName || '',
          firstName: userFullName ? userFullName.split(' ')[0] : '',
          lastName: userFullName ? userFullName.split(' ').slice(1).join(' ') : '',
          passportNumber: '',
          dateOfBirth: '',
          nationality: 'Indian',
          gender: 'Male',
          issueDate: '',
          expiryDate: ''
        },
        fieldStatus: {
          fullName: userFullName ? 'MEDIUM' : 'MISSING',
          passportNumber: 'MISSING',
          dateOfBirth: 'MISSING',
          nationality: 'MISSING',
          gender: 'MISSING',
          issueDate: 'MISSING',
          expiryDate: 'MISSING'
        },
        message: 'Passport scan saved securely. Automatic scanning is unavailable—please enter passport details manually.'
      };
    }

    // Direct Image OCR flow inside single bounded child worker session
    if (!isPdf) {
      return await this._withWorkerSession(
        async () =>
          await this._extractPassportFrontFromImageBuffer({
            imageBuffer: buffer,
            userFullName,
            originalFilename,
            uploadedDocument,
            startTime
          }),
        { fileSizeBytes: buffer?.length || 0, signal }
      );
    }

    // PDF -> Sequential isolated pdfRasterWorker -> bounded ocrWorker (0 overlap between PDF canvas and ONNX)
    logMemoryDiagnostic('memory before PDF processing', `fileSize=${buffer?.length || 0} bytes`);
    try {
      return await this.ocrLock.runExclusive(async (opSignal) => {
        const { totalPages, pageBuffers } = await this._rasterizePdfInWorker(buffer, {
          maxPages: 2,
          signal: opSignal
        });
        logger.info(`[OCR FRONT PDF] Rasterized ${pageBuffers.length}/${totalPages} PDF pages in isolated worker.`);
        if (!pageBuffers.length) {
          throw new Error('PDF has 0 pages');
        }

        const session = this._spawnIsolatedWorker();
        const deadlineAt = OCR_EXECUTION_TIMEOUT_MS > 0 ? Date.now() + OCR_EXECUTION_TIMEOUT_MS : 0;
        return await ocrSessionStorage.run({ session, opSignal, deadlineAt, cachedImageKey: '' }, async () => {
          try {
            let firstPageResult = null;

            for (let idx = 0; idx < pageBuffers.length; idx++) {
              const pageNum = idx + 1;
              let pageImgBuffer = pageBuffers[idx];
              pageBuffers[idx] = null;
              logMemoryDiagnostic('memory before OCR', `page ${pageNum}/${totalPages}, size=${pageImgBuffer?.length || 0} bytes`);

              let pageResult = null;
              try {
                pageResult = await this._extractPassportFrontFromImageBuffer({
                  imageBuffer: pageImgBuffer,
                  userFullName,
                  originalFilename,
                  uploadedDocument,
                  startTime
                });
              } finally {
                pageImgBuffer = null;
              }
              logMemoryDiagnostic('memory after OCR', `page ${pageNum}/${totalPages}`);

              if (pageResult.isFrontDetected || pageResult.success) {
                logger.info(`[OCR FRONT PDF] Passport front identified on PDF page ${pageNum}.`);

                if (pageBuffers.length >= 2) {
                  const otherIdx = idx === 0 ? 1 : 0;
                  const otherPageNum = otherIdx + 1;
                  let otherImgBuffer = pageBuffers[otherIdx];
                  pageBuffers[otherIdx] = null;
                  if (otherImgBuffer) {
                    try {
                      logger.info(`[OCR FRONT PDF] Checking page ${otherPageNum} for back page details...`);
                      const backResult = await this._extractPassportBackFromImageBuffer({
                        imageBuffer: otherImgBuffer,
                        frontExtractedData: pageResult.extractedData,
                        uploadedDocument,
                        startTime
                      });
                      otherImgBuffer = null;

                      if (backResult?.isBackDetected || Object.values(backResult?.extractedData || {}).some((v) => Boolean(v))) {
                        logger.info(`[OCR FRONT PDF] Successfully merged back page details from page ${otherPageNum}.`);
                        const mergedExtracted = {
                          ...pageResult.extractedData,
                          ...(backResult.extractedData || {}),
                          ...(backResult.mergedData || {})
                        };
                        if (pageResult.extractedData?.issueDate && !mergedExtracted.issueDate) {
                          mergedExtracted.issueDate = pageResult.extractedData.issueDate;
                        }
                        if (pageResult.extractedData?.passportIssuedOn && !mergedExtracted.passportIssuedOn) {
                          mergedExtracted.passportIssuedOn = pageResult.extractedData.passportIssuedOn;
                        }

                        const mergedFields = {
                          ...(pageResult.fields || {}),
                          ...(backResult.fields || {})
                        };
                        if (pageResult.fields?.issueDate && !mergedFields.issueDate?.value) {
                          mergedFields.issueDate = pageResult.fields.issueDate;
                        }
                        if (pageResult.fields?.passportIssuedOn && !mergedFields.passportIssuedOn?.value) {
                          mergedFields.passportIssuedOn = pageResult.fields.passportIssuedOn;
                        }

                        const mergedFieldStatus = {
                          ...(pageResult.fieldStatus || {}),
                          ...(backResult.fieldStatus || {}),
                          ...(pageResult.fieldStatus?.issueDate ? { issueDate: pageResult.fieldStatus.issueDate } : {}),
                          ...(pageResult.fieldStatus?.passportIssuedOn ? { passportIssuedOn: pageResult.fieldStatus.passportIssuedOn } : {}),
                          ...(pageResult.fieldStatus?.passportNumber ? { passportNumber: pageResult.fieldStatus.passportNumber } : {}),
                          ...(pageResult.fieldStatus?.dateOfBirth ? { dateOfBirth: pageResult.fieldStatus.dateOfBirth } : {}),
                          ...(pageResult.fieldStatus?.expiryDate ? { expiryDate: pageResult.fieldStatus.expiryDate } : {})
                        };

                        return {
                          ...pageResult,
                          extractedData: mergedExtracted,
                          fields: mergedFields,
                          fieldStatus: mergedFieldStatus,
                          consistency: backResult.consistency || null,
                          isCompleteDocument: true,
                          isBackDetected: true
                        };
                      }
                    } catch (backErr) {
                      otherImgBuffer = null;
                      if (isOcrAbortError(backErr, opSignal)) throw backErr;
                      logger.warn(`[OCR FRONT PDF] Back page inspection notice: ${backErr?.message}`);
                    }
                  }
                }

                return {
                  ...pageResult,
                  isCompleteDocument: true
                };
              }

              if (pageNum === 1) {
                firstPageResult = pageResult;
              }
            }

            logger.warn(`[OCR FRONT PDF] Passport front not identified across ${pageBuffers.length} pages.`);
            return {
              ...(firstPageResult || {}),
              success: false,
              pageType: 'front',
              wrongPage: true,
              isFrontDetected: false,
              message: "We couldn't read this PDF. Please upload a clearer passport scan.",
              errors: ["We couldn't read this PDF. Please upload a clearer passport scan."],
              canContinueManually: true,
              uploadedDocument
            };
          } finally {
            await session.closeWorker();
          }
        });
      }, OCR_EXECUTION_TIMEOUT_MS, { fileSizeBytes: buffer?.length || 0, signal });
    } catch (pdfErr) {
      if (pdfErr?.statusCode === 503 || pdfErr?.statusCode === 400) {
        throw pdfErr;
      }
      logger.warn(`[OCR FRONT PDF Error] Failed to process PDF: ${pdfErr?.message}`);
      return {
        success: false,
        pageType: 'front',
        qualityFailed: true,
        wrongPage: false,
        isFrontDetected: false,
        message: "We couldn't read this PDF. Please upload a clearer passport scan.",
        errors: ["We couldn't read this PDF. Please upload a clearer passport scan."],
        canContinueManually: true,
        uploadedDocument,
        stages: [
          { id: 'image_checked', label: 'Image checked', status: 'warning' },
          { id: 'passport_detected', label: 'Passport detected', status: 'pending' },
          { id: 'mrz_detected', label: 'MRZ detected', status: 'pending' },
          { id: 'extracting_details', label: 'Extracting details', status: 'pending' },
          { id: 'verifying_details', label: 'Verifying information', status: 'pending' }
        ],
        extractedData: {
          fullName: userFullName || '',
          firstName: userFullName ? userFullName.split(' ')[0] : '',
          lastName: userFullName ? userFullName.split(' ').slice(1).join(' ') : '',
          passportNumber: '',
          dateOfBirth: '',
          nationality: 'Indian',
          gender: 'Male',
          issueDate: '',
          expiryDate: ''
        },
        fieldStatus: {
          fullName: userFullName ? 'HIGH' : 'MISSING',
          passportNumber: 'MISSING',
          dateOfBirth: 'MISSING',
          nationality: 'HIGH',
          gender: 'HIGH',
          issueDate: 'MISSING',
          expiryDate: 'MISSING'
        }
      };
    } finally {
      logMemoryDiagnostic('memory after PDF processing');
      if (typeof global.gc === 'function') {
        try { global.gc(); } catch { /* ignore */ }
      }
    }
  }

  /**
   * Internal helper: Extracts back passport fields from an image buffer
   */
  async _extractPassportBackFromImageBuffer({
    imageBuffer,
    frontExtractedData = {},
    uploadedDocument = null,
    startTime = Date.now()
  }) {
    // Stage 1: Quality Check
    const quality = await this.checkImageQuality(imageBuffer);
    if (!quality.ok && quality.issues.includes('INSUFFICIENT_RESOLUTION')) {
      logger.warn(`[OCR BACK Quality] Insufficient resolution: ${quality.width}x${quality.height}`);
      return {
        success: false,
        pageType: 'back',
        qualityFailed: true,
        message: 'Image quality is too low to reliably read this passport.',
        canContinueManually: true,
        uploadedDocument,
        extractedData: {
          fatherName: '',
          motherName: '',
          spouseName: '',
          address: '',
          fileNumber: ''
        }
      };
    }

    // Run OCR on back page
    let ocrText = '';
    try {
      logger.info(`[OCR BACK OCR] Running text recognition...`);
      const rawOcr = await this.recognizeText(imageBuffer);
      ocrText = rawOcr.fullText;
    } catch (err) {
      logger.warn(`[OCR BACK OCR] Back page OCR notice: ${err?.message}`);
    }

    // Soft back page detection - document is already staged to R2 storage
    const backDetection = detectPassportBack(ocrText);
    if (!backDetection.isBack) {
      logger.info(`[OCR BACK Detection] Keywords not strongly matched on back page. Staging document and allowing manual entry.`);
      return {
        success: true,
        pageType: 'back',
        wrongPage: false,
        isBackDetected: false,
        message: "We couldn't identify the required passport back/second page. You can review and enter details manually.",
        canContinueManually: true,
        uploadedDocument,
        extractedData: {
          fatherName: '',
          motherName: '',
          spouseName: '',
          address: '',
          fileNumber: ''
        },
        mergedData: frontExtractedData,
        fieldStatus: frontExtractedData.fieldStatus || {}
      };
    }

    // Extract back page details
    const backDetails = extractBackPageDetails(ocrText);

    // Consistency check against front data
    const consistency = checkPassportConsistency(frontExtractedData, backDetails);

    // Merge front and back information with source and confidence tracking
    const merged = mergePassportFrontBack({
      frontData: frontExtractedData,
      backData: backDetails,
      mrzData: null,
      userFullName: frontExtractedData.fullName || '',
      frontFieldStatus: frontExtractedData.fieldStatus || {}
    });

    if (frontExtractedData?.issueDate && !merged.extractedData?.issueDate) {
      merged.extractedData.issueDate = frontExtractedData.issueDate;
    }
    if (frontExtractedData?.passportIssuedOn && !merged.extractedData?.passportIssuedOn) {
      merged.extractedData.passportIssuedOn = frontExtractedData.passportIssuedOn;
    }

    const durationMs = Date.now() - startTime;
    logger.info(`[OCR BACK Response] Success: docDetected=true, fieldsPopulated=${Object.keys(backDetails || {}).length}, duration=${durationMs}ms`);

    return {
      success: true,
      pageType: 'back',
      isBackDetected: true,
      status: 'BACK_DETECTED',
      durationMs,
      extractedData: backDetails,
      mergedData: merged.extractedData,
      fields: merged.fields,
      fieldStatus: merged.fieldStatus,
      consistency,
      uploadedDocument,
      canContinueManually: true,
      message: 'Back side processed'
    };
  }

  /**
   * STEP 2 — BACK / SECOND PAGE PROCESSING
   * Seamlessly handles both images and PDFs
   */
  async processPassportBack({
    buffer,
    originalFilename,
    mimeType,
    frontExtractedData = {},
    previousStorageKey = null,
    uploadSessionToken = '',
    checkoutSessionId = '',
    currentUser = null,
    signal = null
  }) {
    const startTime = Date.now();
    logger.info(`[OCR BACK Received] originalFilename=${originalFilename || 'unknown'}, mimeType=${mimeType || 'unknown'}, size=${buffer?.length || 0} bytes`);

    if (signal?.aborted) {
      const err = ApiError.serviceUnavailable('Passport scan request cancelled by client.');
      err.code = 'OCR_CANCELLED';
      throw err;
    }

    const effectiveSessionToken = String(uploadSessionToken || '').trim() || generateUploadSessionToken();

    // Authorize replacement target strictly BEFORE touching R2 or running OCR
    const replacementTarget = previousStorageKey
      ? await documentService.authorizeReplacementTarget({
          previousStorageKey,
          currentUser,
          uploadSessionToken: effectiveSessionToken,
          checkoutSessionId
        })
      : null;

    const isPdf = isPdfPayload(buffer, mimeType, originalFilename);
    validateFilePayload(
      buffer,
      originalFilename || (isPdf ? 'passport_back.pdf' : 'passport_back.jpg'),
      mimeType || (isPdf ? 'application/pdf' : 'image/jpeg')
    );

    if (!isPdf) {
      await this.validateImageBounds(buffer);
    }

    const admission = this.checkAdmission({ fileSizeBytes: buffer?.length || 0 });

    // Store original document safely using storageService + track in Document collection
    let uploadedDocument = null;
    let stagedBackKey = '';
    try {
      logger.info(`[OCR BACK Storage] Uploading original document to storage (size: ${buffer?.length} bytes, isPdf: ${isPdf})`);
      const uploadResult = await storageService.uploadFile({
        buffer,
        originalFilename: originalFilename || (isPdf ? 'passport_back.pdf' : 'passport_back.jpg'),
        mimeType: mimeType || (isPdf ? 'application/pdf' : 'image/jpeg'),
        folder: 'documents'
      });
      stagedBackKey = uploadResult.storageKey;

      const staged = await documentService.createStagedDocumentRecord({
        storageKey: uploadResult.storageKey,
        originalFilename: uploadResult.originalFilename,
        mimeType: uploadResult.mimeType,
        fileSize: uploadResult.fileSize,
        documentType: 'PASSPORT_BACK',
        name: 'Passport Back Page',
        uploadSessionToken: effectiveSessionToken,
        checkoutSessionId,
        currentUser
      });

      if (replacementTarget) {
        await documentService.finalizeAuthorizedReplacement(replacementTarget);
      }

      uploadedDocument = {
        documentId: staged.document._id.toString(),
        name: 'Passport Back Page',
        originalFilename: uploadResult.originalFilename,
        storageKey: uploadResult.storageKey,
        fileSize: uploadResult.fileSize,
        mimeType: uploadResult.mimeType,
        uploadSessionToken: staged.uploadSessionToken
      };
      logger.info(`[OCR BACK Storage] Document staged successfully: storageKey=${uploadResult.storageKey}`);
    } catch (uploadErr) {
      if (stagedBackKey) {
        await storageService.deleteFile(stagedBackKey).catch(() => {});
      }
      logger.error(`[OCR BACK Storage] Document staging failed: ${uploadErr?.message}`);
      if (uploadErr?.statusCode && uploadErr.statusCode < 500) {
        throw uploadErr;
      }
      throw ApiError.serviceUnavailable('Unable to save your passport back scan securely right now. Please retry.');
    }

    if (admission?.ocrDisabled) {
      logger.info('[OCR BACK Degraded] Automatic passport OCR disabled; back page staged cleanly for manual entry.');
      return {
        success: false,
        pageType: 'back',
        ocrUnavailable: true,
        ocrDisabled: true,
        manualEntryRequired: true,
        canContinueManually: true,
        isBackDetected: false,
        status: 'MANUAL_ENTRY_REQUIRED',
        uploadedDocument,
        extractedData: {
          fatherName: '',
          motherName: '',
          spouseName: '',
          address: '',
          fileNumber: ''
        },
        message: 'Passport back scan saved securely. Automatic scanning is unavailable—please enter details manually.'
      };
    }

    // Direct Image OCR flow inside single bounded child worker session
    if (!isPdf) {
      return await this._withWorkerSession(
        async () =>
          await this._extractPassportBackFromImageBuffer({
            imageBuffer: buffer,
            frontExtractedData,
            uploadedDocument,
            startTime
          }),
        { fileSizeBytes: buffer?.length || 0, signal }
      );
    }

    // PDF -> Sequential isolated pdfRasterWorker -> bounded ocrWorker
    logMemoryDiagnostic('memory before PDF processing', `back-page, fileSize=${buffer?.length || 0} bytes`);
    try {
      return await this.ocrLock.runExclusive(async (opSignal) => {
        const { totalPages, pageBuffers } = await this._rasterizePdfInWorker(buffer, {
          maxPages: 2,
          signal: opSignal
        });
        logger.info(`[OCR BACK PDF] Rasterized ${pageBuffers.length}/${totalPages} PDF pages in isolated worker.`);
        if (!pageBuffers.length) {
          throw new Error('PDF has 0 pages');
        }

        const session = this._spawnIsolatedWorker();
        const deadlineAt = OCR_EXECUTION_TIMEOUT_MS > 0 ? Date.now() + OCR_EXECUTION_TIMEOUT_MS : 0;
        return await ocrSessionStorage.run({ session, opSignal, deadlineAt, cachedImageKey: '' }, async () => {
          try {
            let firstPageResult = null;

            for (let idx = 0; idx < pageBuffers.length; idx++) {
              const pageNum = idx + 1;
              let pageImgBuffer = pageBuffers[idx];
              pageBuffers[idx] = null;

              let pageResult = null;
              try {
                pageResult = await this._extractPassportBackFromImageBuffer({
                  imageBuffer: pageImgBuffer,
                  frontExtractedData,
                  uploadedDocument,
                  startTime
                });
              } finally {
                pageImgBuffer = null;
              }
              logMemoryDiagnostic('memory after OCR', `back page ${pageNum}/${totalPages}`);

              if (pageResult.isBackDetected) {
                logger.info(`[OCR BACK PDF] Passport back identified on PDF page ${pageNum}.`);
                return pageResult;
              }

              if (pageNum === 1) {
                firstPageResult = pageResult;
              }
            }

            return firstPageResult;
          } finally {
            await session.closeWorker();
          }
        });
      }, OCR_EXECUTION_TIMEOUT_MS, { fileSizeBytes: buffer?.length || 0, signal });
    } catch (pdfErr) {
      if (pdfErr?.statusCode === 503 || pdfErr?.statusCode === 400) {
        throw pdfErr;
      }
      logger.warn(`[OCR BACK PDF Error] Failed to process PDF: ${pdfErr?.message}`);
      return {
        success: false,
        pageType: 'back',
        qualityFailed: true,
        message: "We couldn't read this PDF. Please upload a clearer passport scan.",
        errors: ["We couldn't read this PDF. Please upload a clearer passport scan."],
        canContinueManually: true,
        uploadedDocument,
        extractedData: {
          fatherName: '',
          motherName: '',
          spouseName: '',
          address: '',
          fileNumber: ''
        }
      };
    } finally {
      logMemoryDiagnostic('memory after PDF processing', 'back-page');
      if (typeof global.gc === 'function') {
        try { global.gc(); } catch { /* ignore */ }
      }
    }
  }

  /**
   * Unified entrypoint dispatching front or back processing
   */
  async processPassport({
    buffer,
    originalFilename,
    mimeType,
    userFullName = '',
    pageType = 'front',
    frontExtractedData = {},
    previousStorageKey = null,
    uploadSessionToken = '',
    checkoutSessionId = '',
    currentUser = null,
    signal = null
  }) {
    if (pageType === 'back') {
      return await this.processPassportBack({
        buffer,
        originalFilename,
        mimeType,
        frontExtractedData,
        previousStorageKey,
        uploadSessionToken,
        checkoutSessionId,
        currentUser,
        signal
      });
    }

    return await this.processPassportFront({
      buffer,
      originalFilename,
      mimeType,
      userFullName,
      previousStorageKey,
      uploadSessionToken,
      checkoutSessionId,
      currentUser,
      signal
    });
  }
}

export const passportOcrService = new PassportOcrService();
export default passportOcrService;

