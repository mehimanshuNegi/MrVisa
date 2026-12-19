/**
 * Structured Production Logger
 * Provides consistent timestamps, log levels, and sanitizes sensitive data (passwords, tokens, payment secrets).
 */

const LOG_LEVELS = {
  ERROR: 'ERROR',
  WARN: 'WARN',
  INFO: 'INFO',
  DEBUG: 'DEBUG'
};

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'tokenhash',
  'refreshtoken',
  'adminrefreshtoken',
  'accesstoken',
  'authorization',
  'cookie',
  'set-cookie',
  'jwt_secret',
  'razorpay_key_secret',
  'razorpay_webhook_secret',
  'storage_secret_access_key',
  'secret',
  'otp',
  'code',
  'codehash',
  'verificationtoken',
  'uploadsessiontoken',
  'idtoken',
  'credential',
  'signature',
  'providersignature',
  'email',
  'phone',
  'passportnumber',
  'signedurl',
  'field_encryption_key',
  'field_encryption_key_previous',
  'sensitivedetailsencrypted',
  'detailsforstaff',
  'account_number',
  'accountnumber',
  'ifsc',
  'ifsc_code',
  'pan',
  'pannumber',
  'pan_card',
  'aadhaar',
  'aadhar',
  'aadhaarnumber',
  'aadhaar_number',
  'bank_account_details'
]);

function sanitize(data) {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) return data.map(sanitize);

  const cleaned = {};
  for (const [key, value] of Object.entries(data)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      cleaned[key] = '[REDACTED]';
    } else if (value && typeof value === 'object') {
      cleaned[key] = sanitize(value);
    } else {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function formatLog(level, message, meta = null) {
  const timestamp = new Date().toISOString();
  let log = `[${timestamp}] [${level}] ${message}`;
  if (meta) {
    try {
      const sanitizedMeta = sanitize(meta);
      log += ` | ${JSON.stringify(sanitizedMeta)}`;
    } catch {
      log += ` | [Unserializable metadata]`;
    }
  }
  return log;
}

export const logger = {
  info: (message, meta) => console.log(formatLog(LOG_LEVELS.INFO, message, meta)),
  warn: (message, meta) => console.warn(formatLog(LOG_LEVELS.WARN, message, meta)),
  error: (message, meta) => console.error(formatLog(LOG_LEVELS.ERROR, message, meta)),
  debug: (message, meta) => {
    if (process.env.NODE_ENV !== 'production') {
      console.log(formatLog(LOG_LEVELS.DEBUG, message, meta));
    }
  }
};

export default logger;
