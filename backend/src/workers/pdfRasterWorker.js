/**
 * Short-lived isolated PDF rasterization worker.
 * Keeps pdfjs-dist, @napi-rs/canvas, and sharp allocations strictly out of the
 * Express parent process so OS exits reclaim 100% of native memory before ONNX runs.
 */

import readline from 'node:readline';
import sharp from 'sharp';
import { withPdfDocument } from '../utils/pdfConverter.js';

sharp.cache(false);
sharp.concurrency(1);
sharp.simd(true);

const DEFAULT_MAX_SIDE = 1280;
const DEFAULT_MAX_PAGES = 2;

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

function writeMsgAndExit(obj, code = 0) {
  process.stdout.write(`${JSON.stringify(obj)}\n`, () => {
    process.exit(code);
  });
}

let workStarted = false;

rl.on('line', async (line) => {
  if (!line || !line.trim()) return;
  let req = null;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }

  if (req.cmd !== 'rasterize') return;
  workStarted = true;

  try {
    let pdfBuf = Buffer.from(String(req.pdfBase64 || ''), 'base64');
    req.pdfBase64 = null;
    const maxPagesRequested = Math.min(5, Math.max(1, Number(req.maxPages || DEFAULT_MAX_PAGES)));
    const maxSide = Math.min(1600, Math.max(640, Number(req.maxSide || DEFAULT_MAX_SIDE)));

    const payload = await withPdfDocument(pdfBuf, async (pdfDoc) => {
      const totalPages = pdfDoc.length || 0;
      if (totalPages === 0) {
        throw new Error('PDF has 0 pages');
      }
      const pagesToRender = Math.min(totalPages, maxPagesRequested);
      const pagesBase64 = [];

      for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
        let rawPageBuf = await pdfDoc.getPage(pageNum);
        const compressedBuf = await sharp(rawPageBuf, { limitInputPixels: 20000000 })
          .rotate()
          .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 88 })
          .toBuffer();
        rawPageBuf = null;
        pagesBase64.push(compressedBuf.toString('base64'));
      }

      return { totalPages, pagesBase64 };
    });

    pdfBuf = null;
    const mem = process.memoryUsage();
    writeMsgAndExit({
      id: req.id,
      ok: true,
      totalPages: payload.totalPages,
      pagesBase64: payload.pagesBase64,
      workerRssMB: Number((mem.rss / 1048576).toFixed(1))
    }, 0);
  } catch (err) {
    const mem = process.memoryUsage();
    writeMsgAndExit({
      id: req.id,
      ok: false,
      error: err?.message || String(err),
      workerRssMB: Number((mem.rss / 1048576).toFixed(1))
    }, 0);
  }
});

rl.on('close', () => {
  if (!workStarted) {
    process.exit(0);
  }
});
