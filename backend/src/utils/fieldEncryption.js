import crypto from 'crypto';
import env from '../config/environment.js';
import { ApiError } from './apiError.js';

const SENSITIVE_FIELD_PATTERNS = [
  /account\s*(no|num|number)/i,
  /account_number/i,
  /bank_account/i,
  /bank\s*detail/i,
  /\bifsc\b|ifsc_code/i,
  /\biban\b|\bswift\b|routing/i,
  /\bpan\b|pan_num|pan_card/i,
  /aadhaa?r/i,
  /passport/i,
  /\btin\b|\bssn\b|tax\s*id/i
];

let warnedDerivedFallback = false;

/**
 * Parses and validates an explicit 256-bit (32-byte) encryption key.
 * Supported formats:
 * - 64-character hexadecimal string (32 bytes)
 * - 44-character (or padded/unpadded) base64 string decoding to exact 32 bytes
 */
export function parseStrictFieldKey32(rawValue, varName = 'FIELD_ENCRYPTION_KEY') {
  const raw = String(rawValue || '').trim();
  if (!raw) return null;

  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  // Strictly validate base64 decoding to 32 bytes
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 32) {
      return buf;
    }
  }

  throw new Error(
    `Invalid ${varName} format: must be a 64-character hex string or a base64-encoded 32-byte (256-bit) key.`
  );
}

function getKeyFingerprint(keyBuf) {
  return crypto.createHash('sha256').update(keyBuf).digest('hex').slice(0, 8);
}

export function isDedicatedFieldKeyConfigured() {
  return Boolean(String(process.env.FIELD_ENCRYPTION_KEY || '').trim());
}

export function isDedicatedFieldEncryptionRequired() {
  return env.NODE_ENV === 'production' && !env.HOSTED_TEST_MODE;
}

function resolvePrimaryEncryptionKey({ allowTestFallback = true } = {}) {
  const explicitRaw = String(process.env.FIELD_ENCRYPTION_KEY || '').trim();
  if (explicitRaw) {
    const key = parseStrictFieldKey32(explicitRaw, 'FIELD_ENCRYPTION_KEY');
    return { key, keyId: getKeyFingerprint(key), isDedicated: true };
  }

  if (isDedicatedFieldEncryptionRequired() || !allowTestFallback) {
    throw ApiError.serviceUnavailable(
      'Sensitive data encryption is not configured for commercial production. Configure FIELD_ENCRYPTION_KEY (32-byte hex or base64) before accepting sensitive submissions.'
    );
  }

  if (!warnedDerivedFallback) {
    warnedDerivedFallback = true;
    console.warn(
      '[FieldEncryption] Dedicated FIELD_ENCRYPTION_KEY is not set; using deterministic non-commercial fallback key for restricted testing/development.'
    );
  }

  // Deterministic fallback ONLY for local dev / restricted HOSTED_TEST_MODE (independent of ephemeral startup randomness)
  const testSeed =
    String(process.env.HOSTED_TEST_ACCESS_KEY || '').trim() ||
    String(process.env.MONGODB_URI || '').trim() ||
    'nimufly-restricted-testing-key-seed';
  const fallbackKey = crypto.createHash('sha256').update(`nimufly:field-enc:testing-fallback:${testSeed}`).digest();
  return { key: fallbackKey, keyId: 'tstfbk01', isDedicated: false };
}

function resolveCandidateDecryptionKeys() {
  const keys = [];
  const primaryRaw = String(process.env.FIELD_ENCRYPTION_KEY || '').trim();
  if (primaryRaw) {
    try {
      const k = parseStrictFieldKey32(primaryRaw, 'FIELD_ENCRYPTION_KEY');
      keys.push({ key: k, keyId: getKeyFingerprint(k) });
    } catch {
      // Malformed primary key ignored here so error surfaces cleanly
    }
  }

  const prevRaw = String(process.env.FIELD_ENCRYPTION_KEY_PREVIOUS || '').trim();
  if (prevRaw) {
    try {
      const kPrev = parseStrictFieldKey32(prevRaw, 'FIELD_ENCRYPTION_KEY_PREVIOUS');
      keys.push({ key: kPrev, keyId: getKeyFingerprint(kPrev) });
    } catch {
      // Ignore malformed optional previous key
    }
  }

  // Allow reading test-mode fallback ciphertexts ONLY when not in unrestricted production
  if (!isDedicatedFieldEncryptionRequired()) {
    const testSeed =
      String(process.env.HOSTED_TEST_ACCESS_KEY || '').trim() ||
      String(process.env.MONGODB_URI || '').trim() ||
      'nimufly-restricted-testing-key-seed';
    keys.push({
      key: crypto.createHash('sha256').update(`nimufly:field-enc:testing-fallback:${testSeed}`).digest(),
      keyId: 'tstfbk01'
    });
  }

  return keys;
}

export function maskSensitiveString(value) {
  if (value === undefined || value === null) return '';
  const str = String(value).trim();
  if (!str) return '';
  if (str.length <= 4) return '*'.repeat(str.length);
  return `${'*'.repeat(Math.min(12, Math.max(4, str.length - 4)))}${str.slice(-4)}`;
}

export function maskSensitiveValue(value) {
  if (value === undefined || value === null) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    return maskSensitiveString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveValue(item));
  }
  if (typeof value === 'object') {
    if (value.text !== undefined) {
      return { ...value, text: maskSensitiveString(value.text) };
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (
        /account.*name|bank.*name|branch/i.test(k) &&
        !/number|num|ifsc|iban|swift|routing|pan|aadhaa?r/i.test(k)
      ) {
        out[k] = v;
      } else {
        out[k] = maskSensitiveValue(v);
      }
    }
    return out;
  }
  return value;
}

export function encryptSensitivePayload(payload, aadContext = 'documentation-request') {
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) {
    return '';
  }
  const { key, keyId } = resolvePrimaryEncryptionKey({ allowTestFallback: true });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(aadContext), 'utf8'));
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v2:${keyId}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitivePayload(encoded, aadContext = 'documentation-request') {
  if (!encoded || typeof encoded !== 'string') return null;
  const parts = encoded.split(':');
  let keyIdHint = null;
  let ivHex;
  let tagHex;
  let cipherHex;

  if (parts.length === 5 && parts[0] === 'v2') {
    [, keyIdHint, ivHex, tagHex, cipherHex] = parts;
  } else if (parts.length === 4 && parts[0] === 'v1') {
    [, ivHex, tagHex, cipherHex] = parts;
  } else {
    return null;
  }

  const candidates = resolveCandidateDecryptionKeys();
  const ordered = keyIdHint
    ? [
        ...candidates.filter((c) => c.keyId === keyIdHint),
        ...candidates.filter((c) => c.keyId !== keyIdHint)
      ]
    : candidates;

  for (const candidate of ordered) {
    try {
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(tagHex, 'hex');
      const ciphertext = Buffer.from(cipherHex, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidate.key, iv);
      decipher.setAAD(Buffer.from(String(aadContext), 'utf8'));
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return JSON.parse(decrypted);
    } catch {
      // Try next rotation candidate key
    }
  }
  return null;
}

export function shouldTreatFieldAsSensitive(field = {}, key = '') {
  if (field?.isSensitive) return true;
  if (Array.isArray(field?.subFields) && field.subFields.some((sf) => sf?.isSensitive)) {
    return true;
  }
  const haystack = `${key} ${field?.fieldId || ''} ${field?.title || ''}`;
  return SENSITIVE_FIELD_PATTERNS.some((re) => re.test(haystack));
}

function splitGroupSensitiveValues(fieldMeta, groupObj) {
  const subMetaMap = new Map(
    (Array.isArray(fieldMeta?.subFields) ? fieldMeta.subFields : []).map((sf) => [String(sf.fieldId), sf])
  );
  const maskedGroup = {};
  const secretGroup = {};
  const parentSensitive = Boolean(fieldMeta?.isSensitive);

  for (const [subKey, subVal] of Object.entries(groupObj)) {
    const subMeta = subMetaMap.get(subKey);
    const subSensitive =
      Boolean(subMeta?.isSensitive) ||
      (parentSensitive && !(/account.*name|bank.*name|branch/i.test(subKey) && !/number|num|ifsc|pan|aadhaa?r/i.test(subKey))) ||
      shouldTreatFieldAsSensitive(subMeta, subKey);

    if (subSensitive) {
      secretGroup[subKey] = subVal;
      maskedGroup[subKey] = maskSensitiveValue(subVal);
    } else {
      maskedGroup[subKey] = subVal;
    }
  }

  return { maskedGroup, secretGroup, hasSecret: Object.keys(secretGroup).length > 0 };
}

/**
 * Splits dynamic details recursively (supporting plain, nested groups, repeatable arrays,
 * and hybrid text-or-file objects) into:
 * - sanitizedDetails / detailsMasked: stored masked in MongoDB & customer responses
 * - sensitiveDetailsEncrypted: AES-256-GCM ciphertext (`select: false`)
 */
export function protectSensitiveDocumentationDetails({
  fields = [],
  details = {},
  aadContext = 'documentation-request'
}) {
  const safeInput = details && typeof details === 'object' ? { ...details } : {};
  const fieldByKey = new Map();
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f) continue;
    if (f.fieldId) fieldByKey.set(String(f.fieldId), f);
    if (f._id) fieldByKey.set(String(f._id), f);
    if (f.title) fieldByKey.set(String(f.title), f);
  }

  const sanitizedDetails = {};
  const sensitiveExtract = {};

  for (const [k, val] of Object.entries(safeInput)) {
    const meta = fieldByKey.get(k);
    if (val && typeof val === 'object' && !Array.isArray(val) && meta?.inputType === 'group') {
      const split = splitGroupSensitiveValues(meta, val);
      sanitizedDetails[k] = split.maskedGroup;
      if (split.hasSecret) {
        sensitiveExtract[k] = val;
      }
      continue;
    }

    // Also detect arbitrary nested sensitive sub-keys if object passed without subFields
    if (shouldTreatFieldAsSensitive(meta, k)) {
      sensitiveExtract[k] = val;
      sanitizedDetails[k] = maskSensitiveValue(val);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      const split = splitGroupSensitiveValues(meta, val);
      sanitizedDetails[k] = split.maskedGroup;
      if (split.hasSecret) {
        sensitiveExtract[k] = val;
      }
    } else {
      sanitizedDetails[k] = val;
    }
  }

  const sensitiveDetailsEncrypted = encryptSensitivePayload(sensitiveExtract, aadContext);

  return {
    sanitizedDetails,
    detailsMasked: sanitizedDetails,
    sensitiveDetailsEncrypted,
    hasSensitiveData: Object.keys(sensitiveExtract).length > 0
  };
}
