/**
 * Nationality-aware passport number validation and intra-application duplicate detection.
 */

const NATIONALITY_PATTERNS = [
  {
    match: ['indian', 'india', 'ind'],
    pattern: /^[A-Z][0-9]{7}$/,
    hint: 'Indian passport numbers must start with a letter followed by 7 digits (e.g. Z1234567).'
  },
  {
    match: ['american', 'united states', 'usa', 'us'],
    pattern: /^([0-9]{9}|[A-Z][0-9]{8})$/,
    hint: 'US passport numbers must be 9 digits or 1 letter followed by 8 digits.'
  },
  {
    match: ['british', 'united kingdom', 'uk', 'gbr'],
    pattern: /^[A-Z0-9]{9}$/,
    hint: 'UK passport numbers must be 9 alphanumeric characters.'
  },
  {
    match: ['emirati', 'united arab emirates', 'uae', 'are'],
    pattern: /^[A-Z0-9]{7,9}$/,
    hint: 'UAE passport numbers must be 7 to 9 alphanumeric characters.'
  },
  {
    match: ['canadian', 'canada', 'can'],
    pattern: /^[A-Z]{2}[0-9]{6}$/,
    hint: 'Canadian passport numbers must be 2 letters followed by 6 digits.'
  },
  {
    match: ['australian', 'australia', 'aus'],
    pattern: /^[A-Z][A-Z0-9][0-9]{7}$/,
    hint: 'Australian passport numbers must follow standard 9-character passport format.'
  },
  {
    match: ['singaporean', 'singapore', 'sgp'],
    pattern: /^[A-Z][0-9]{7}[A-Z]$/,
    hint: 'Singapore passport numbers must be 9 alphanumeric characters ending in a letter.'
  }
];

export function normalizePassportNumber(raw) {
  return String(raw || '').replace(/[\s-]/g, '').toUpperCase().trim();
}

export function validatePassportNumberByNationality(rawPassportNumber, rawNationality = '') {
  const clean = normalizePassportNumber(rawPassportNumber);
  if (!clean) {
    return { isValid: false, normalized: '', error: 'Passport number is required.' };
  }

  if (clean.length < 6 || clean.length > 12) {
    return { isValid: false, normalized: clean, error: 'Passport number must be 6 to 12 characters.' };
  }

  if (!/^[A-Z0-9]+$/.test(clean) || !/\d/.test(clean)) {
    return {
      isValid: false,
      normalized: clean,
      error: 'Passport number must use letters and digits, with at least one number.'
    };
  }

  const nat = String(rawNationality || '').trim().toLowerCase();
  if (nat && nat !== 'other' && nat !== 'other nationality') {
    const rule = NATIONALITY_PATTERNS.find((entry) =>
      entry.match.some((alias) => nat === alias || nat.includes(alias))
    );
    if (rule && !rule.pattern.test(clean)) {
      return { isValid: false, normalized: clean, error: rule.hint };
    }
  }

  return { isValid: true, normalized: clean, error: null };
}

export function findDuplicatePassportTraveller(travellers = [], currentTravellerId = '', rawPassportNumber = '') {
  const clean = normalizePassportNumber(rawPassportNumber);
  if (!clean || !Array.isArray(travellers)) return null;

  for (let i = 0; i < travellers.length; i += 1) {
    const t = travellers[i];
    if (!t || (currentTravellerId && t.id === currentTravellerId)) continue;
    if (normalizePassportNumber(t.passportNumber) === clean) {
      return { traveller: t, index: i };
    }
  }
  return null;
}
