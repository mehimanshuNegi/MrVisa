export const DEFAULT_VISA_PROCESSING_FALLBACK = 'Processing time varies';
export const VISA_PROCESSING_DISCLAIMER = 'Subject to embassy or immigration authority review.';

const LEGACY_TIMELINE_PATTERNS = [
  /\bguarantee(?:d)?\b/i,
  /\bapprox\.?\b/i,
  /\b\d{1,2}:\d{2}\s*(?:am|pm)?\b/i,
  /\b20\d{2}\b/,
  /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?\b/i,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i
];

export function isLegacyVisaTimelineValue(rawValue) {
  if (typeof rawValue !== 'string') return false;
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  return LEGACY_TIMELINE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Formats the backend/database `visa.processingTime` string as the single source of truth.
 * - Preserves configured duration and units without inventing estimates.
 * - Strips misleading instant-delivery parenthetical qualifiers (e.g. `(Delivery: Instant)`).
 * - Rejects legacy hardcoded calendar dates, timestamps, or "Guaranteed" wording,
 *   returning `"Processing time varies"` instead of stale or fabricated dates.
 */
export function formatVisaProcessingTime(rawProcessingTime) {
  if (typeof rawProcessingTime !== 'string') {
    return DEFAULT_VISA_PROCESSING_FALLBACK;
  }

  const trimmed = rawProcessingTime.trim();
  if (!trimmed || isLegacyVisaTimelineValue(trimmed)) {
    return DEFAULT_VISA_PROCESSING_FALLBACK;
  }

  const cleaned = trimmed
    .replace(/\(\s*delivery\s*:\s*instant\s*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || isLegacyVisaTimelineValue(cleaned)) {
    return DEFAULT_VISA_PROCESSING_FALLBACK;
  }

  return cleaned;
}

export function hasSpecificVisaProcessingTime(rawProcessingTime) {
  return formatVisaProcessingTime(rawProcessingTime) !== DEFAULT_VISA_PROCESSING_FALLBACK;
}

export function formatVisaProcessingHeading(rawProcessingTime) {
  const display = formatVisaProcessingTime(rawProcessingTime);
  if (display === DEFAULT_VISA_PROCESSING_FALLBACK) {
    return DEFAULT_VISA_PROCESSING_FALLBACK;
  }
  return `Estimated processing time: ${display}`;
}
