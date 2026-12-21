import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from backend root or system environment
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEV_JWT_ACCESS_FALLBACK = 'dev_nimufly_access_secret_do_not_use_in_prod_32chars';
const DEV_JWT_REFRESH_FALLBACK = 'dev_nimufly_refresh_secret_do_not_use_in_prod_32chars';

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

// Production Fail-Closed Security Validation
if (isProd) {
  const missingSecrets = [];
  if (!process.env.MONGODB_URI) missingSecrets.push('MONGODB_URI');
  if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_FALLBACK) {
    missingSecrets.push('JWT_ACCESS_SECRET');
  }
  if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_FALLBACK) {
    missingSecrets.push('JWT_REFRESH_SECRET');
  }

  if (missingSecrets.length > 0) {
    throw new Error(
      `[SECURITY ERROR] Production cannot start: Missing or invalid required environment secrets (${missingSecrets.join(', ')}). Fail closed.`
    );
  }

  const unsafeSimVars = [];
  if (String(process.env.ALLOW_SMS_SIMULATION || '').trim().toLowerCase() === 'true') {
    unsafeSimVars.push('ALLOW_SMS_SIMULATION');
  }
  if (String(process.env.DEV_AUTH_OTP_CODE || '').trim()) {
    unsafeSimVars.push('DEV_AUTH_OTP_CODE');
  }
  if (String(process.env.DEV_CHECKOUT_OTP_CODE || '').trim()) {
    unsafeSimVars.push('DEV_CHECKOUT_OTP_CODE');
  }
  if (unsafeSimVars.length > 0) {
    throw new Error(
      `[SECURITY ERROR] Production cannot start with unsafe OTP simulation configuration (${unsafeSimVars.join(', ')}). Fail closed.`
    );
  }
}

const isDevSimulationEnabled =
  nodeEnv === 'development' && String(process.env.ALLOW_SMS_SIMULATION || '').trim().toLowerCase() === 'true';
const rawDevAuthOtp = String(process.env.DEV_AUTH_OTP_CODE || '').trim();
const rawDevCheckoutOtp = String(process.env.DEV_CHECKOUT_OTP_CODE || '').trim();

const isHostedTestModeEnabled =
  String(process.env.HOSTED_TEST_MODE || '').trim().toLowerCase() === 'true';
const rawHostedTestPhones = String(process.env.HOSTED_TEST_ALLOWED_PHONES || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const rawHostedTestAccessKey = String(process.env.HOSTED_TEST_ACCESS_KEY || '').trim();
const rawHostedTestAuthOtp = String(process.env.HOSTED_TEST_AUTH_OTP_CODE || '').trim();
const rawHostedTestCheckoutOtp = String(process.env.HOSTED_TEST_CHECKOUT_OTP_CODE || '').trim();

const rawEnablePassportOcr = process.env.ENABLE_PASSPORT_OCR;
const hasExplicitEnableOcr =
  rawEnablePassportOcr !== undefined && String(rawEnablePassportOcr).trim() !== '';

export const env = {
  NODE_ENV: nodeEnv,
  HOST: String(process.env.HOST || (isProd ? '0.0.0.0' : '127.0.0.1')).trim(),
  PORT: parseInt(process.env.PORT || '5000', 10),
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',

  // Database
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/nimufly',

  // JWT (Dev defaults permitted ONLY outside production)
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || (isProd ? '' : DEV_JWT_ACCESS_FALLBACK),
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || (isProd ? '' : DEV_JWT_REFRESH_FALLBACK),
  JWT_ACCESS_EXPIRY: process.env.JWT_ACCESS_EXPIRY || '15m',
  JWT_REFRESH_EXPIRY: process.env.JWT_REFRESH_EXPIRY || '7d',

  // Default Admin Credentials (Initial Seeding)
  DEFAULT_ADMIN_NAME: process.env.DEFAULT_ADMIN_NAME || 'NimuFly Admin',
  DEFAULT_ADMIN_EMAIL: process.env.DEFAULT_ADMIN_EMAIL || 'admin@nimufly.com',
  DEFAULT_ADMIN_PASSWORD: process.env.DEFAULT_ADMIN_PASSWORD || (isProd ? '' : ''),

  // Storage (Cloudflare R2 / S3 / Local)
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER || (isProd ? 's3' : 'local'),
  STORAGE_ENDPOINT: process.env.STORAGE_ENDPOINT || '',
  STORAGE_REGION: process.env.STORAGE_REGION || 'auto',
  STORAGE_BUCKET: process.env.STORAGE_BUCKET || 'nimufly-documents',
  STORAGE_ACCESS_KEY_ID: process.env.STORAGE_ACCESS_KEY_ID || '',
  STORAGE_SECRET_ACCESS_KEY: process.env.STORAGE_SECRET_ACCESS_KEY || '',
  SIGNED_URL_EXPIRY_SECONDS: parseInt(process.env.SIGNED_URL_EXPIRY_SECONDS || '900', 10),

  // Razorpay
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || '',
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || '',
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || '',

  // Google OAuth
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',

  // Local Development OTP Integrity & Simulation Controls
  OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET || '',
  ALLOW_SMS_SIMULATION: isDevSimulationEnabled,
  DEV_AUTH_OTP_CODE: isDevSimulationEnabled && /^\d{6}$/.test(rawDevAuthOtp) ? rawDevAuthOtp : '',
  DEV_CHECKOUT_OTP_CODE: isDevSimulationEnabled && /^\d{6}$/.test(rawDevCheckoutOtp) ? rawDevCheckoutOtp : '',

  // Restricted Private Hosted Testing Configuration (disabled by default; separate from local dev vars)
  HOSTED_TEST_MODE: isHostedTestModeEnabled,
  HOSTED_TEST_ALLOWED_PHONES: isHostedTestModeEnabled ? rawHostedTestPhones : [],
  HOSTED_TEST_ACCESS_KEY: isHostedTestModeEnabled ? rawHostedTestAccessKey : '',
  HOSTED_TEST_AUTH_OTP_CODE:
    isHostedTestModeEnabled && /^\d{6}$/.test(rawHostedTestAuthOtp) ? rawHostedTestAuthOtp : '',
  HOSTED_TEST_CHECKOUT_OTP_CODE:
    isHostedTestModeEnabled && /^\d{6}$/.test(rawHostedTestCheckoutOtp) ? rawHostedTestCheckoutOtp : '',

  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), // 15 mins
  RATE_LIMIT_MAX: parseInt(process.env.RATE_LIMIT_MAX || '1000', 10),

  // Passport OCR Memory & Admission Governance (defaults to false in production unless explicitly 'true')
  ENABLE_PASSPORT_OCR: hasExplicitEnableOcr
    ? String(rawEnablePassportOcr).trim().toLowerCase() === 'true'
    : !isProd,
  OCR_MODE: process.env.OCR_MODE || 'subprocess', // 'subprocess' | 'disabled'
  OCR_MEMORY_BUDGET_MB: parseInt(process.env.OCR_MEMORY_BUDGET_MB || '512', 10),
  OCR_CHILD_RESERVE_MB: parseInt(process.env.OCR_CHILD_RESERVE_MB || '260', 10),

  // Centralized Notification System (keeps SIMULATION mode by default; live requires explicit env auth + !HOSTED_TEST_MODE)
  NOTIFICATION_DELIVERY_MODE: String(process.env.NOTIFICATION_DELIVERY_MODE || 'SIMULATION').trim().toUpperCase(),
  NOTIFICATION_ALLOW_LIVE_DELIVERY: String(process.env.NOTIFICATION_ALLOW_LIVE_DELIVERY || '').trim().toLowerCase() === 'true',
  MSG91_ROUTE: String(process.env.MSG91_ROUTE || '').trim()
};

export const isProduction = env.NODE_ENV === 'production';
export const isDevelopment = env.NODE_ENV === 'development';
export default env;

