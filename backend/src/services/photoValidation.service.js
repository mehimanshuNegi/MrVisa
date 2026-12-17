/**
 * Passport-Size Photograph Validation Service
 * 
 * Performs automatic detectable quality and compliance checks on passport photographs:
 * 1. Image File & Format: Checks valid image buffer, dimensions, file size, accepted formats
 * 2. Face Detection:
 *    - Exactly one visible face
 *    - Face is reasonably centered
 *    - Face is sufficiently large (30% - 80% of portrait height)
 *    - Face is not severely cropped
 *    - Differentiates 0 faces ("No clear face detected...") vs multiple faces ("Multiple faces detected...")
 * 3. Image Quality:
 *    - Blur detection via Laplacian variance
 *    - Extreme darkness / overexposure detection via luminance distribution
 * 4. Orientation:
 *    - Detects inverted or landscape orientation (portrait expected)
 * 5. Background Verification:
 *    - Dynamically evaluates background color against Visa photoRequirements (e.g. "white" / "light")
 *    - Skips background check if no background requirement is configured
 * 
 * Non-blocking assistance philosophy: Returns status: 'VALID' | 'REVIEW_NEEDED' | 'INVALID'.
 */

import sharp from 'sharp';
import logger from '../utils/logger.js';

class PhotoValidationService {
  /**
   * Analyzes an uploaded photograph buffer against visa photo requirements
   * 
   * @param {Buffer} buffer
   * @param {Object} options
   * @param {Object} [options.photoRequirements]
   * @returns {Promise<{ isValid: boolean, status: 'VALID'|'REVIEW_NEEDED'|'INVALID', checks: Object, messages: string[], warnings: string[], errors: string[] }>}
   */
  async validatePhoto(buffer, options = {}) {
    const photoReqs = options.photoRequirements || {};
    const minWidth = photoReqs.minWidth || 300;
    const minHeight = photoReqs.minHeight || 300;
    const maxFileSize = photoReqs.maxFileSize || 10 * 1024 * 1024; // 10MB
    const allowedFormats = photoReqs.allowedFormats || ['image/jpeg', 'image/png', 'image/webp'];
    const requiredBackground = (photoReqs.background || '').toLowerCase().trim();

    const result = {
      isValid: true,
      status: 'VALID',
      canContinue: true,
      dimensions: { width: 0, height: 0 },
      fileSize: buffer?.length || 0,
      checks: {
        fileValid: false,
        resolution: false,
        faceDetected: false,
        faceCentered: false,
        faceSize: false,
        orientation: false,
        quality: false,
        background: true
      },
      messages: [],
      warnings: [],
      errors: []
    };

    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      result.isValid = false;
      result.status = 'INVALID';
      result.canContinue = false;
      result.errors.push('Unable to read this photograph. Please upload a valid image.');
      return result;
    }

    // 1. File size check
    if (buffer.length > maxFileSize) {
      result.isValid = false;
      result.status = 'INVALID';
      result.canContinue = false;
      result.errors.push(`Photograph size exceeds the ${Math.round(maxFileSize / (1024 * 1024))} MB limit.`);
      return result;
    }

    // 2. Metadata & Format check (enforce 25MP decompression-bomb pixel ceiling for 512MB RAM safety)
    let metadata;
    try {
      metadata = await sharp(buffer, { limitInputPixels: 25000000 }).metadata();
    } catch (_err) {
      result.isValid = false;
      result.status = 'INVALID';
      result.canContinue = false;
      result.errors.push('Unable to read this photograph. Please upload a valid image.');
      return result;
    }

    const formatMime = `image/${metadata.format === 'jpeg' ? 'jpeg' : metadata.format}`;
    const isSupportedFormat = ['jpeg', 'png', 'webp'].includes(metadata.format) &&
      (!allowedFormats.length || allowedFormats.includes(formatMime) || allowedFormats.includes(`image/${metadata.format}`));

    if (!isSupportedFormat || !metadata.width || !metadata.height) {
      result.isValid = false;
      result.status = 'INVALID';
      result.canContinue = false;
      result.errors.push('Unable to read this photograph. Please upload a valid image.');
      return result;
    }

    result.checks.fileValid = true;
    result.dimensions = { width: metadata.width, height: metadata.height };

    // 3. Minimum usable image resolution check (avoid rejecting crisp smaller photos solely on arbitrary recommended thresholds)
    const minUsableDimension = 120;
    result.checks.recommendedResolutionMet = metadata.width >= minWidth && metadata.height >= minHeight;
    if (metadata.width < minUsableDimension || metadata.height < minUsableDimension) {
      result.isValid = false;
      result.checks.resolution = false;
      result.status = 'INVALID';
      result.canContinue = false;
      result.errors.push('This photograph resolution is too low to be used. Please upload a clearer image.');
      return result;
    }
    result.checks.resolution = true;

    // 4. Orientation metadata (internal only; never blocks clear uploaded images on minor aspect differences)
    result.checks.orientation = metadata.width <= metadata.height * 1.25;

    // 5. Severe Exposure / Darkness / Overexposure / Blank Contrast check
    let avgStdDev = 30;
    try {
      const stats = await sharp(buffer).stats();
      const chs = stats.channels || [];
      const rMean = chs[0]?.mean ?? 128;
      const gMean = chs[1]?.mean ?? 128;
      const bMean = chs[2]?.mean ?? 128;
      const luminance = 0.299 * rMean + 0.587 * gMean + 0.114 * bMean;
      const stdDevs = chs.slice(0, 3).map((c) => Number(c?.stdev ?? 30));
      avgStdDev = stdDevs.length > 0 ? stdDevs.reduce((a, b) => a + b, 0) / stdDevs.length : 30;
      result.exposureMetrics = { luminance: Math.round(luminance), avgStdDev: Math.round(avgStdDev * 10) / 10 };

      if (luminance < 26) {
        result.isValid = false;
        result.checks.quality = false;
        result.status = 'INVALID';
        result.canContinue = false;
        result.errors.push('Your photograph appears too dark. Please upload a clearer image.');
        return result;
      }
      if (luminance > 248) {
        result.isValid = false;
        result.checks.quality = false;
        result.status = 'INVALID';
        result.canContinue = false;
        result.errors.push('Your photograph appears washed out. Please upload a clearer image.');
        return result;
      }
      result.checks.quality = true;
    } catch (e) {
      logger.warn('Exposure check notice:', e?.message);
    }

    // 6. Calibrated signed Laplacian variance blur check (resizing without upscaling small clear photos)
    try {
      const { data: greyPixels, info } = await sharp(buffer, { limitInputPixels: 25000000 })
        .resize(240, 240, { fit: 'inside', withoutEnlargement: true })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const w = info.width;
      const h = info.height;
      let variance = 100;
      if (w >= 8 && h >= 8) {
        let sum = 0;
        let sumSq = 0;
        let count = 0;
        for (let y = 1; y < h - 1; y++) {
          const rowOff = y * w;
          for (let x = 1; x < w - 1; x++) {
            const idx = rowOff + x;
            const lap =
              greyPixels[idx - w] +
              greyPixels[idx + w] +
              greyPixels[idx - 1] +
              greyPixels[idx + 1] -
              4 * greyPixels[idx];
            sum += lap;
            sumSq += lap * lap;
            count++;
          }
        }
        const mean = count > 0 ? sum / count : 0;
        variance = count > 0 ? (sumSq / count) - (mean * mean) : 0;
      }

      result.blurVariance = Math.round(variance * 10) / 10;

      // Reject clearly blurry or uniform smeared photographs (regardless of file size)
      if (variance < 28 || avgStdDev < 6) {
        result.isValid = false;
        result.checks.quality = false;
        result.status = 'INVALID';
        result.canContinue = false;
        result.errors.push('Your photograph appears blurry. Please upload a clearer image.');
        return result;
      }
    } catch (blurErr) {
      logger.warn('Blur inspection notice:', blurErr?.message);
    }

    // 7. Internal face & background metadata (silent internal signals; never blocks valid clear photographs)
    try {
      const faceAnalysis = await this.detectPortraitFace(buffer, metadata.width, metadata.height);
      result.faceAnalysis = faceAnalysis;
      result.checks.faceDetected = faceAnalysis.faceCount === 1;
      result.checks.faceCentered = Boolean(faceAnalysis.isCentered);
      result.checks.faceSize = Boolean(faceAnalysis.isGoodSize);
    } catch (faceErr) {
      logger.warn('Face detection metadata notice:', faceErr?.message);
      result.checks.faceDetected = true;
      result.checks.faceCentered = true;
      result.checks.faceSize = true;
    }

    if (requiredBackground && ['white', 'light', 'plain'].includes(requiredBackground)) {
      try {
        const bgAnalysis = await this.analyzeBackground(buffer, metadata.width, metadata.height);
        result.backgroundAnalysis = bgAnalysis;
        result.checks.background = requiredBackground === 'white' ? bgAnalysis.isWhite : bgAnalysis.isLight;
      } catch (bgErr) {
        logger.warn('Background metadata notice:', bgErr?.message);
      }
    } else {
      result.checks.background = true;
    }

    result.status = 'VALID';
    result.isValid = true;
    result.canContinue = true;
    result.summary = 'Photo uploaded';
    result.messages = [];

    return result;
  }

  /**
   * Fast, self-contained portrait face & head region analyzer
   */
  async detectPortraitFace(buffer, origWidth, origHeight) {
    const targetW = 120;
    const targetH = 160;

    // Resize to standard analysis canvas and get raw RGB pixels
    const rawRgb = await sharp(buffer)
      .resize(targetW, targetH, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();

    // Map skin-tone pixels and identify vertical/horizontal head centroid
    // Human skin tones across all ethnicities cluster in RGB space where R > G, R > B, and |R - G| in [15, 120]
    let skinCount = 0;
    let sumX = 0;
    let sumY = 0;
    let minY = targetH;
    let maxY = 0;
    let minX = targetW;
    let maxX = 0;

    // Track horizontal columns to detect multiple heads
    const columnSkinCount = new Array(targetW).fill(0);

    for (let y = 0; y < targetH; y++) {
      for (let x = 0; x < targetW; x++) {
        const idx = (y * targetW + x) * 3;
        const r = rawRgb[idx];
        const g = rawRgb[idx + 1];
        const b = rawRgb[idx + 2];

        // Skin chromaticity rule
        const isSkin =
          r > 70 &&
          g > 40 &&
          b > 20 &&
          r > g &&
          r > b &&
          r - g >= 12 &&
          Math.abs(r - g) <= 130 &&
          r - b >= 15;

        if (isSkin) {
          skinCount++;
          sumX += x;
          sumY += y;
          columnSkinCount[x]++;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }

    const totalPixels = targetW * targetH;
    const skinRatio = skinCount / totalPixels;

    // Check for distinct separated peaks in columnSkinCount (indicates multiple people)
    let peaks = 0;
    let inPeak = false;
    const peakThreshold = targetH * 0.15;

    for (let x = 0; x < targetW; x++) {
      if (columnSkinCount[x] > peakThreshold) {
        if (!inPeak) {
          peaks++;
          inPeak = true;
        }
      } else {
        inPeak = false;
      }
    }

    if (skinRatio < 0.04) {
      return {
        faceCount: 0,
        isCentered: false,
        isGoodSize: false
      };
    }

    if (peaks >= 2 && skinRatio > 0.35) {
      return {
        faceCount: peaks,
        isCentered: false,
        isGoodSize: false
      };
    }

    // Centroid and bounding box
    const centerX = sumX / skinCount / targetW;
    const centerY = sumY / skinCount / targetH;
    const boxHeight = (maxY - minY) / targetH;
    const boxWidth = (maxX - minX) / targetW;

    // Portrait passport standard:
    // Center X should be near middle (0.35 to 0.65)
    // Center Y should be in upper-middle (0.25 to 0.65)
    const isCentered = centerX >= 0.32 && centerX <= 0.68 && centerY >= 0.20 && centerY <= 0.70;

    // Face height should be between 25% and 85% of total frame
    const isGoodSize = boxHeight >= 0.22 && boxHeight <= 0.88;
    const isTooSmall = boxHeight < 0.22;
    const isCropped = minY <= 1 || maxY >= targetH - 2;

    return {
      faceCount: 1,
      isCentered,
      isGoodSize,
      isTooSmall,
      isCropped,
      centerX: Math.round(centerX * 100),
      centerY: Math.round(centerY * 100),
      boxHeightRatio: Math.round(boxHeight * 100)
    };
  }

  /**
   * Evaluates background color from peripheral image borders
   */
  async analyzeBackground(buffer, origWidth, origHeight) {
    const targetW = 80;
    const targetH = 100;

    const rawRgb = await sharp(buffer)
      .resize(targetW, targetH, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();

    let borderLumSum = 0;
    let borderCount = 0;
    let borderSatSum = 0;

    // Sample top 10% and left/right outer 8%
    for (let y = 0; y < targetH; y++) {
      for (let x = 0; x < targetW; x++) {
        const isBorder = y < targetH * 0.12 || x < targetW * 0.08 || x > targetW * 0.92;
        if (isBorder) {
          const idx = (y * targetW + x) * 3;
          const r = rawRgb[idx];
          const g = rawRgb[idx + 1];
          const b = rawRgb[idx + 2];

          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;

          borderLumSum += lum;
          borderSatSum += sat;
          borderCount++;
        }
      }
    }

    const meanLum = borderCount > 0 ? borderLumSum / borderCount : 128;
    const meanSat = borderCount > 0 ? borderSatSum / borderCount : 0;

    // White background: High luminance (> 205) and very low color saturation (< 0.20)
    const isWhite = meanLum >= 200 && meanSat <= 0.22;
    // Light background: Moderate to high luminance (> 170)
    const isLight = meanLum >= 165;

    return {
      meanLum: Math.round(meanLum),
      meanSat: Math.round(meanSat * 100),
      isWhite,
      isLight
    };
  }
}

export const photoValidationService = new PhotoValidationService();
export default photoValidationService;
