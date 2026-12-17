import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/environment.js';
import { canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';
import { logger } from '../utils/logger.js';

export const HOSTED_TEST_COOKIE_NAME = 'nimufly_hosted_test';
export const HOSTED_TEST_SESSION_TTL_SECONDS = 4 * 60 * 60; // 4 hours

const JWT_HOSTED_TEST_OPTIONS = Object.freeze({
  issuer: 'nimufly-api',
  audience: 'nimufly-hosted-test',
  algorithms: ['HS256']
});

class HostedTestingService {
  isFlagEnabled() {
    return (
      env.HOSTED_TEST_MODE === true ||
      String(process.env.HOSTED_TEST_MODE || '').trim().toLowerCase() === 'true'
    );
  }

  _getConfiguredAccessKey() {
    return String(process.env.HOSTED_TEST_ACCESS_KEY ?? env.HOSTED_TEST_ACCESS_KEY ?? '').trim();
  }

  _getConfiguredAuthOtp() {
    const raw = String(process.env.HOSTED_TEST_AUTH_OTP_CODE ?? env.HOSTED_TEST_AUTH_OTP_CODE ?? '').trim();
    return /^\d{6}$/.test(raw) ? raw : '';
  }

  _getConfiguredCheckoutOtp() {
    const raw = String(process.env.HOSTED_TEST_CHECKOUT_OTP_CODE ?? env.HOSTED_TEST_CHECKOUT_OTP_CODE ?? '').trim();
    return /^\d{6}$/.test(raw) ? raw : '';
  }

  _getAllowedPhones() {
    const raw = String(process.env.HOSTED_TEST_ALLOWED_PHONES ?? '').trim();
    const list = raw
      ? raw.split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(env.HOSTED_TEST_ALLOWED_PHONES)
        ? env.HOSTED_TEST_ALLOWED_PHONES
        : [];
    const normalizedSet = new Set();
    for (const phone of list) {
      const canonical = canonicalizeVerifiedPhone(phone);
      if (canonical) normalizedSet.add(canonical);
    }
    return normalizedSet;
  }

  /**
   * Fails closed if HOSTED_TEST_MODE is true without strong key, allowlisted phones, and 6-digit OTPs.
   */
  isProperlyConfigured() {
    if (!this.isFlagEnabled()) return false;
    const accessKey = this._getConfiguredAccessKey();
    if (!accessKey || accessKey.length < 16) return false;
    if (this._getAllowedPhones().size === 0) return false;
    if (!this._getConfiguredAuthOtp() || !this._getConfiguredCheckoutOtp()) return false;
    if (!env.JWT_ACCESS_SECRET) return false;
    return true;
  }

  isPhoneAllowlisted(rawPhone) {
    if (!this.isProperlyConfigured()) return false;
    const canonical = canonicalizeVerifiedPhone(rawPhone);
    if (!canonical) return false;
    return this._getAllowedPhones().has(canonical);
  }

  verifyAccessKey(candidateKey) {
    if (!this.isProperlyConfigured()) {
      return false;
    }
    const candidate = String(candidateKey || '').trim();
    const expected = this._getConfiguredAccessKey();
    if (!candidate || !expected) return false;

    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
  }

  issueSessionToken() {
    if (!this.isProperlyConfigured()) {
      return '';
    }
    const jti = crypto.randomBytes(16).toString('hex');
    return jwt.sign(
      {
        purpose: 'HOSTED_TEST_ACCESS',
        jti
      },
      env.JWT_ACCESS_SECRET,
      {
        expiresIn: HOSTED_TEST_SESSION_TTL_SECONDS,
        issuer: JWT_HOSTED_TEST_OPTIONS.issuer,
        audience: JWT_HOSTED_TEST_OPTIONS.audience
      }
    );
  }

  extractTokenFromRequest(req) {
    if (!req) return '';
    const cookieTok = req.cookies?.[HOSTED_TEST_COOKIE_NAME];
    if (cookieTok && typeof cookieTok === 'string') {
      return cookieTok.trim();
    }
    const headerTok = req.headers?.['x-hosted-test-token'];
    if (headerTok && typeof headerTok === 'string') {
      return headerTok.trim();
    }
    return '';
  }

  verifySessionToken(token) {
    if (!this.isProperlyConfigured()) return false;
    const raw = String(token || '').trim();
    if (!raw) return false;
    try {
      const decoded = jwt.verify(raw, env.JWT_ACCESS_SECRET, JWT_HOSTED_TEST_OPTIONS);
      return decoded?.purpose === 'HOSTED_TEST_ACCESS';
    } catch {
      return false;
    }
  }

  isRequestAuthorized(req) {
    if (!this.isProperlyConfigured()) return false;
    // Check both cookie and header explicitly so direct API uploads work even under 3rd-party cookie blocking
    const cookieTok = String(req?.cookies?.[HOSTED_TEST_COOKIE_NAME] || '').trim();
    const headerTok = String(req?.headers?.['x-hosted-test-token'] || '').trim();
    return this.verifySessionToken(cookieTok) || this.verifySessionToken(headerTok);
  }

  resolveOtpCodeForAuthorizedTester({ type, purpose, target, isAuthorizedTester }) {
    if (!this.isProperlyConfigured()) return '';
    if (!isAuthorizedTester) return '';
    if (type !== 'PHONE') return '';
    if (!this.isPhoneAllowlisted(target)) return '';

    if (['LOGIN_OTP', 'PROFILE_VERIFY', 'GENERAL'].includes(purpose)) {
      return this._getConfiguredAuthOtp();
    }
    if (purpose === 'CHECKOUT_OTP') {
      return this._getConfiguredCheckoutOtp();
    }
    return '';
  }

  getCookieOptions() {
    const isProd = env.NODE_ENV === 'production';
    return {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      maxAge: HOSTED_TEST_SESSION_TTL_SECONDS * 1000,
      path: '/api/v1'
    };
  }

  getClearCookieOptions() {
    const { maxAge, ...opts } = this.getCookieOptions();
    return opts;
  }

  logSafeSimulationNotice(targetPhone, purpose) {
    const tail = String(targetPhone || '').slice(-4);
    logger.info(`[HostedTestOTP:SIMULATED] Issued restricted hosted testing OTP for ***${tail} (${purpose})`);
  }
}

export const hostedTestingService = new HostedTestingService();
export default hostedTestingService;
