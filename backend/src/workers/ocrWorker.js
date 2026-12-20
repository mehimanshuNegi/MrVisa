/**
 * Isolated Short-Lived Child Worker for Passport OCR (@arcships/light-ocr)
 *
 * Isolates native ONNX / C++ memory inside a bounded child process so native DLL/heap
 * allocations (~244 MB peak tuned vs +200 MB permanent retention in parent) are 100%
 * reclaimed by the OS immediately upon worker exit, and timeouts / disconnects can
 * terminate execution cleanly via SIGKILL.
 *
 * Security: Invoked strictly via child_process.spawn with clean stripped env
 * (no DB URIs, JWT secrets, Razorpay keys, or R2 credentials).
 */

import readline from 'node:readline';
import sharp from 'sharp';
import { createEngine } from '@arcships/light-ocr';

sharp.cache(false);
sharp.concurrency(1);
sharp.simd(true);

const MAX_OCR_INPUT_PIXELS = 20000000;
const MAX_OCR_DIMENSION_SIDE = 6000;
const OCR_WORK_MAX_SIDE = 1280;
const OCR_DETECTION_MAX_SIDE = 768;

let engine = null;
let cachedWorkImage = null; // { key: string, buffer: Buffer } — single <=1280px normalized buffer to avoid redundant IPC/resize

async function buildNormalizedWorkBuffer(imgBuf) {
  const meta = await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).metadata();
  const oversized = (meta.width || 0) > OCR_WORK_MAX_SIDE || (meta.height || 0) > OCR_WORK_MAX_SIDE;
  const supported = ['jpeg', 'png', 'webp'].includes(meta.format);
  if (oversized || !supported || meta.orientation) {
    return await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
      .rotate()
      .resize({ width: OCR_WORK_MAX_SIDE, height: OCR_WORK_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
  }
  return imgBuf;
}

async function getWorkerEngine() {
  if (engine) return engine;
  engine = await createEngine({
    intraOpThreads: 1,
    interOpThreads: 1,
    recognitionBatchSize: 1,
    queueCapacity: 1,
    detection: { strategy: 'bounded', maxSide: OCR_DETECTION_MAX_SIDE },
    reducedLimits: {
      maxWidth: 1600,
      maxHeight: 1600,
      maxPixels: 2560000,
      maxDetectionSide: OCR_DETECTION_MAX_SIDE,
      maxDetectionCandidates: 200,
      maxDetectionTiles: 1,
      maxRecognitionBatchSize: 1,
      maxRecognitionWidth: 2560,
      maxTemporaryBytes: 16 * 1024 * 1024
    }
  });
  return engine;
}

async function prepareImageForRecognition(imgBuf, prepMode = 'raw') {
  if (prepMode === 'enhance') {
    return await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
      .rotate()
      .resize({ width: OCR_WORK_MAX_SIDE, height: OCR_WORK_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .grayscale()
      .normalize()
      .sharpen({ sigma: 1.2, m1: 1.0, m2: 2.0 })
      .jpeg({ quality: 88 })
      .toBuffer();
  }

  if (prepMode === 'cropMrz') {
    const normalized = await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
      .rotate()
      .resize({ width: OCR_WORK_MAX_SIDE, height: OCR_WORK_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    const width = normalized.info.width || OCR_WORK_MAX_SIDE;
    const height = normalized.info.height || 800;
    const bandHeight = Math.max(40, Math.round(height * 0.35));
    const top = Math.max(0, height - bandHeight);
    return await sharp(normalized.data, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
      .extract({ left: 0, top, width, height: bandHeight })
      .grayscale()
      .linear(1.3, -20)
      .sharpen()
      .jpeg({ quality: 92 })
      .toBuffer();
  }

  if (prepMode === 'rotate270' || prepMode === 'rotate90') {
    const angle = prepMode === 'rotate270' ? 270 : 90;
    return await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS })
      .rotate()
      .rotate(angle)
      .resize({ width: OCR_WORK_MAX_SIDE, height: OCR_WORK_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
  }

  // Default ('raw' or direct buffer): auto-orient via EXIF & bound to OCR_WORK_MAX_SIDE
  return await buildNormalizedWorkBuffer(imgBuf);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

function writeMsg(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

rl.on('line', async (line) => {
  if (!line || !line.trim()) return;
  let req = null;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }

  if (req.cmd === 'shutdown') {
    cachedWorkImage = null;
    if (engine) {
      await engine.close().catch(() => {});
      engine = null;
    }
    writeMsg({ id: req.id, ok: true, closed: true });
    process.exit(0);
  }

  if (req.cmd === 'inspect') {
    try {
      let imgBuf = Buffer.from(String(req.imageBase64 || ''), 'base64');
      req.imageBase64 = null;
      const meta = await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).metadata();
      const width = meta.width || 0;
      const height = meta.height || 0;
      if (width > MAX_OCR_DIMENSION_SIDE || height > MAX_OCR_DIMENSION_SIDE || width * height > MAX_OCR_INPUT_PIXELS) {
        imgBuf = null;
        writeMsg({
          id: req.id,
          ok: true,
          quality: {
            ok: false,
            width,
            height,
            format: meta.format,
            issues: ['DIMENSION_LIMIT_EXCEEDED'],
            boundsExceeded: true,
            message: `Image dimensions (${width}x${height}) exceed the maximum supported scanning resolution (${MAX_OCR_DIMENSION_SIDE}px / 20 MP). Please upload a smaller image or enter details manually.`
          }
        });
        return;
      }
      const stats = await sharp(imgBuf, { limitInputPixels: MAX_OCR_INPUT_PIXELS }).stats();
      // Cache a single normalized <=1280px working buffer so subsequent OCR attempts skip
      // repeated full-resolution base64 IPC and redundant EXIF/resize decoding.
      const issues = [];
      if (width < 350 || height < 250) {
        issues.push('INSUFFICIENT_RESOLUTION');
      }
      if (stats.channels && stats.channels.length > 0) {
        const avgBrightness =
          stats.channels.reduce((sum, ch) => sum + ch.mean, 0) / stats.channels.length;
        if (avgBrightness < 25) issues.push('VERY_DARK');
        else if (avgBrightness > 248) issues.push('VERY_BRIGHT');
      }
      const ok = issues.length === 0;
      let cachedImageKey = '';
      if (req.cacheKey && !issues.includes('INSUFFICIENT_RESOLUTION')) {
        try {
          const workBuf = await buildNormalizedWorkBuffer(imgBuf);
          cachedWorkImage = { key: String(req.cacheKey), buffer: workBuf };
          cachedImageKey = String(req.cacheKey);
        } catch {
          cachedWorkImage = null;
        }
      } else {
        cachedWorkImage = null;
      }
      imgBuf = null;
      writeMsg({
        id: req.id,
        ok: true,
        cachedImageKey,
        quality: {
          ok,
          width,
          height,
          format: meta.format,
          issues,
          message: ok ? null : 'Image quality is too low to reliably read this passport.'
        }
      });
    } catch (err) {
      writeMsg({
        id: req.id,
        ok: true,
        quality: {
          ok: false,
          width: 0,
          height: 0,
          issues: ['UNREADABLE_IMAGE'],
          message: 'Image quality is too low to reliably read this passport.',
          error: err?.message || String(err)
        }
      });
    }
    return;
  }

  if (req.cmd === 'recognize') {
    const startMs = performance.now();
    try {
      const eng = await getWorkerEngine();
      let imgBuf = null;
      const requestedCacheKey = req.cacheKey ? String(req.cacheKey) : '';
      const usedCache = Boolean(requestedCacheKey && cachedWorkImage && cachedWorkImage.key === requestedCacheKey);
      if (usedCache) {
        imgBuf = cachedWorkImage.buffer;
      } else {
        imgBuf = Buffer.from(String(req.imageBase64 || ''), 'base64');
        req.imageBase64 = null;
      }
      const prepMode = req.prepMode || 'raw';
      // When reusing the already-normalized <=1280px working buffer, 'raw' skips redundant Sharp work
      let preparedBuf = usedCache && prepMode === 'raw'
        ? imgBuf
        : await prepareImageForRecognition(imgBuf, prepMode);
      if (!usedCache && preparedBuf !== imgBuf) {
        imgBuf = null;
      }
      const result = await eng.recognizeEncoded(preparedBuf, {
        useTextlineOrientation: false,
        detectionMaxSide: OCR_DETECTION_MAX_SIDE,
        recognitionBatchSize: 1
      });
      imgBuf = null;
      preparedBuf = null;
      const lines = Array.isArray(result?.lines)
        ? result.lines.map((l) => ({ text: String(l?.text || ''), confidence: Number(l?.confidence || 0) }))
        : [];
      const mem = process.memoryUsage();
      writeMsg({
        id: req.id,
        ok: true,
        lines,
        fullText: lines.map((l) => l.text).join('\n'),
        latencyMs: Number((performance.now() - startMs).toFixed(1)),
        childRssMB: Number((mem.rss / 1048576).toFixed(1)),
        childHeapUsedMB: Number((mem.heapUsed / 1048576).toFixed(1)),
        childExternalMB: Number((mem.external / 1048576).toFixed(1))
      });
    } catch (err) {
      const mem = process.memoryUsage();
      writeMsg({
        id: req.id,
        ok: false,
        lines: [],
        fullText: '',
        error: err?.message || String(err),
        childRssMB: Number((mem.rss / 1048576).toFixed(1))
      });
    }
  }
});

rl.on('close', async () => {
  cachedWorkImage = null;
  if (engine) {
    await engine.close().catch(() => {});
    engine = null;
  }
  process.exit(0);
});
