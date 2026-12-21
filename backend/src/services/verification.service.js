import crypto from 'crypto';
import { VerificationCode } from '../models/VerificationCode.js';
import { User } from '../models/User.js';
import { authService } from './auth.service.js';
import { emailService } from './email.service.js';
import { smsService } from './sms.service.js';
import { hostedTestingService } from './hostedTesting.service.js';
import { ApiError } from '../utils/apiError.js';
import { env } from '../config/environment.js';
import { logger } from '../utils/logger.js';
import { validatePhone, canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { ROLES } from '../constants/roles.js';

export const FINALIZING_LOCK_STALE_MS = 60 * 1000;
export const OTP_TARGET_WINDOW_MS = 15 * 60 * 1000;
export const OTP_TARGET_MAX_PER_WINDOW = 8;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

class VerificationService {
  _normalizeTarget(target, type) {
    if (!target) return '';
    if (type === 'EMAIL') {
      return String(target).trim().toLowerCase();
    }
    if (type === 'PHONE') {
      return canonicalizeVerifiedPhone(target);
    }
    return String(target).trim();
  }

  _getOtpHmacKey() {
    if (env.OTP_HMAC_SECRET && String(env.OTP_HMAC_SECRET).trim().length >= 32) {
      return String(env.OTP_HMAC_SECRET).trim();
    }
    if (!env.JWT_ACCESS_SECRET || String(env.JWT_ACCESS_SECRET).trim().length < 32) {
      if (env.NODE_ENV === 'production') {
        throw ApiError.internal('OTP HMAC key material is not configured safely.');
      }
    }
    const baseSecret = String(env.JWT_ACCESS_SECRET || env.JWT_REFRESH_SECRET || process.pid);
    // Domain-separated key derivation for OTP protection (never hardcoded literal)
    return crypto.createHmac('sha256', baseSecret).update('nimufly-otp-subkey-v1').digest('hex');
  }

  _hashOtp(code, target, { type = 'PHONE', purpose = 'GENERAL', checkoutSessionId = '', salt = '' } = {}) {
    const recordSalt = salt || crypto.randomBytes(16).toString('hex');
    const key = this._getOtpHmacKey();
    const scopedId = purpose === 'CHECKOUT_OTP' ? String(checkoutSessionId || '').trim() : '';
    const hmac = crypto
      .createHmac('sha256', key)
      .update(`${recordSalt}:${String(type).toUpperCase()}:${String(purpose).toUpperCase()}:${scopedId}:${target}:${code}`)
      .digest('hex');
    return `${recordSalt}:${hmac}`;
  }

  _verifyOtpHash(storedHash, code, target, context = {}) {
    const cleanStored = String(storedHash || '').trim();
    if (!cleanStored.includes(':')) {
      return false;
    }
    const [recordSalt] = cleanStored.split(':');
    if (!recordSalt) return false;
    const expected = this._hashOtp(code, target, { ...context, salt: recordSalt });
    const a = Buffer.from(cleanStored);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  _isLocalDevelopmentIp(rawIp = '') {
    const clean = String(rawIp || '').trim().toLowerCase();
    if (!clean) return true;
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'].includes(clean);
  }

  /**
   * Resolves a configured local-only simulation OTP code for challenge generation.
   * Never bypasses OTP creation, hashing, expiry, cooldown, attempts, or binding.
   */
  _resolveDevSimulationOtpCode({ type, purpose, ip = '', remoteAddress = '' }) {
    if (process.env.NODE_ENV !== 'development' || env.NODE_ENV !== 'development') return '';
    if (String(process.env.ALLOW_SMS_SIMULATION || '').trim().toLowerCase() !== 'true') return '';
    if (type !== 'PHONE') return '';
    if (smsService._detectProvider() !== 'simulation') return '';

    const boundHost = String(process.env.HOST || env.HOST || '127.0.0.1').trim().toLowerCase();
    if (!['127.0.0.1', '::1', 'localhost'].includes(boundHost)) return '';

    if (!this._isLocalDevelopmentIp(ip)) return '';
    if (remoteAddress && !this._isLocalDevelopmentIp(remoteAddress)) return '';

    if (['LOGIN_OTP', 'PROFILE_VERIFY', 'GENERAL'].includes(purpose)) {
      const code = String(process.env.DEV_AUTH_OTP_CODE || '').trim();
      return /^\d{6}$/.test(code) ? code : '';
    }
    if (purpose === 'CHECKOUT_OTP') {
      const code = String(process.env.DEV_CHECKOUT_OTP_CODE || '').trim();
      return /^\d{6}$/.test(code) ? code : '';
    }
    return '';
  }

  /**
   * Generates and dispatches a 6-digit verification OTP.
   * Enforces 60-second cooldown and rate limiting.
   */
  async sendOtp({ target: rawTarget, type: rawType, purpose: rawPurpose = 'GENERAL', checkoutSessionId = '', serviceType: rawServiceType = '', ip = '', remoteAddress = '', hostedTestAuthorized = false }) {
    const type = String(rawType || '').toUpperCase();
    const purpose = String(rawPurpose || 'GENERAL').toUpperCase();
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const serviceType = String(rawServiceType || '').trim().toUpperCase();

    if (!['EMAIL', 'PHONE'].includes(type)) {
      throw ApiError.badRequest('Invalid verification type. Must be EMAIL or PHONE.');
    }
    if (!['GENERAL', 'CHECKOUT_OTP', 'LOGIN_OTP', 'PROFILE_VERIFY'].includes(purpose)) {
      throw ApiError.badRequest('Invalid verification purpose.');
    }
    if (!['', 'VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'].includes(serviceType)) {
      throw ApiError.badRequest('Invalid verification service type.');
    }
    if (purpose === 'CHECKOUT_OTP' && !cleanCheckoutSessionId) {
      throw ApiError.badRequest('Checkout session context is required for checkout OTP verification.');
    }

    if (type === 'EMAIL') {
      const emailCheck = validateEmail(rawTarget);
      if (!emailCheck.isValid) {
        throw ApiError.badRequest(emailCheck.error);
      }
    } else {
      const phoneCheck = validatePhone(rawTarget);
      if (!phoneCheck.isValid) {
        throw ApiError.badRequest(phoneCheck.error);
      }
    }

    const target = this._normalizeTarget(rawTarget, type);
    if (!target) {
      throw ApiError.badRequest(`${type === 'EMAIL' ? 'Email address' : 'Phone number'} is required.`);
    }

    const scopedCheckoutId = purpose === 'CHECKOUT_OTP' ? cleanCheckoutSessionId : '';

    const now = new Date();
    const cooldownCutoff = new Date(now.getTime() - OTP_RESEND_COOLDOWN_SECONDS * 1000);
    const windowCutoff = new Date(now.getTime() - OTP_TARGET_WINDOW_MS);

    // Check 60-second cooldown and persistent target-level 15-minute window limit
    const existing = await VerificationCode.findOne({ target, type }).sort({ lastSentAt: -1, createdAt: -1 });
    if (existing && existing.lastSentAt) {
      const elapsedSeconds = Math.floor((now.getTime() - new Date(existing.lastSentAt).getTime()) / 1000);
      if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
        const remaining = OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds;
        throw ApiError.badRequest(`Please wait ${remaining} seconds before requesting a new code.`);
      }
    }

    const windowStartedAt = existing?.windowStartedAt && new Date(existing.windowStartedAt) > windowCutoff
      ? new Date(existing.windowStartedAt)
      : now;
    const currentWindowCount = existing?.windowStartedAt && new Date(existing.windowStartedAt) > windowCutoff
      ? Number(existing.sendCountInWindow || 0)
      : 0;
    if (currentWindowCount >= OTP_TARGET_MAX_PER_WINDOW) {
      throw ApiError.tooManyRequests(
        'Too many verification codes sent to this mobile number or email recently. Please wait 15 minutes before requesting another code.'
      );
    }

    // Generate 6-digit numeric OTP (local dev OR restricted hosted-test simulation only when all guards pass)
    const devSimCode = this._resolveDevSimulationOtpCode({ type, purpose, ip, remoteAddress });
    let hostedSimCode = '';
    if (!devSimCode && type === 'PHONE' && hostedTestingService.isFlagEnabled()) {
      if (!hostedTestingService.isProperlyConfigured()) {
        throw ApiError.serviceUnavailable('Hosted testing mode is active with incomplete configuration.');
      }
      if (!hostedTestAuthorized) {
        throw ApiError.forbidden('Authorized hosted testing session is required.');
      }
      const isAllowlisted = hostedTestingService.isPhoneAllowlisted(target);
      if (!isAllowlisted) {
        if (smsService._detectProvider() === 'none') {
          throw ApiError.forbidden('This mobile number is not allowlisted for restricted hosted OTP testing.');
        }
      } else {
        const candidates = typeof authService._buildPhoneLookupCandidates === 'function'
          ? authService._buildPhoneLookupCandidates(target)
          : [target];
        const existingOwner = await User.findOne({
          $or: [{ canonicalPhone: target }, { phone: { $in: candidates } }]
        });
        if (existingOwner && (existingOwner.role !== ROLES.CUSTOMER || !existingOwner.isHostedTestAccount)) {
          throw ApiError.forbidden(
            'Hosted testing OTP simulation is strictly prohibited for admin and existing non-test customer accounts.'
          );
        }
        hostedSimCode = hostedTestingService.resolveOtpCodeForAuthorizedTester({
          type,
          purpose,
          target,
          isAuthorizedTester: hostedTestAuthorized
        });
      }
    }
    const code = devSimCode || hostedSimCode || crypto.randomInt(100000, 1000000).toString();
    const codeHash = this._hashOtp(code, target, {
      type,
      purpose,
      checkoutSessionId: scopedCheckoutId
    });
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000); // 10 minutes

    // Expire any stale active OTPs whose TTL already elapsed so they cannot block new requests
    await VerificationCode.updateMany(
      {
        target,
        type,
        status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] },
        expiresAt: { $lte: now }
      },
      { $set: { status: 'EXPIRED', finalizingAt: null, finalizingOwnerToken: '' } }
    );

    // Store in DB atomically guarding against concurrent cooldown bypass
    let storedRecord;
    try {
      storedRecord = await VerificationCode.findOneAndUpdate(
        {
          target,
          type,
          purpose,
          checkoutSessionId: scopedCheckoutId,
          $or: [
            { lastSentAt: { $lte: cooldownCutoff } },
            { lastSentAt: null },
            { lastSentAt: { $exists: false } }
          ]
        },
        {
          target,
          type,
          purpose,
          checkoutSessionId: scopedCheckoutId,
          serviceType: purpose === 'CHECKOUT_OTP' ? serviceType : '',
          codeHash,
          status: 'PENDING',
          attempts: 0,
          verificationToken: '',
          hostedTestSimulated: Boolean(hostedSimCode),
          lastSentAt: now,
          windowStartedAt,
          sendCountInWindow: currentWindowCount + 1,
          expiresAt,
          verifiedAt: null,
          finalizingAt: null,
          finalizingOwnerToken: ''
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (upsertErr) {
      if (upsertErr?.code === 11000) {
        throw ApiError.badRequest(`Please wait ${OTP_RESEND_COOLDOWN_SECONDS} seconds before requesting a new code.`);
      }
      throw upsertErr;
    }

    // Dispatch via configured provider
    let isSimulatedDelivery = false;
    let isHostedSimulated = false;
    if (type === 'EMAIL') {
      const dispatch = await emailService.sendVerificationOtpEmail({ email: target, code });
      if (!dispatch.delivered) {
        try {
          await VerificationCode.findByIdAndUpdate(storedRecord?._id, {
            $set: { status: 'EXPIRED', lastSentAt: existing?.lastSentAt || null }
          });
        } catch {
          // ignore cleanup notice
        }
        if (dispatch.unconfigured) {
          throw ApiError.badRequest(
            'Email delivery provider is currently unconfigured in this environment. Please contact administrator.'
          );
        }
        throw ApiError.badRequest(dispatch.error || 'Failed to dispatch verification email. Please try again.');
      }
      isSimulatedDelivery = Boolean(dispatch?.simulated);
    } else if (hostedSimCode && smsService._detectProvider() === 'none') {
      hostedTestingService.logSafeSimulationNotice(target, purpose);
      isSimulatedDelivery = true;
      isHostedSimulated = true;
    } else {
      const dispatch = await smsService.sendOtpSms({ phone: target, code, purpose });
      if (!dispatch.delivered) {
        try {
          await VerificationCode.findByIdAndUpdate(storedRecord?._id, {
            $set: { status: 'EXPIRED', lastSentAt: existing?.lastSentAt || null }
          });
        } catch {
          // ignore cleanup notice
        }
        if (dispatch.unconfigured) {
          throw ApiError.badRequest(
            'SMS provider is currently not configured in this deployment environment. Phone verification via live SMS is unavailable.'
          );
        }
        throw ApiError.badRequest(dispatch.error || 'Failed to dispatch verification SMS. Please try again.');
      }
      isSimulatedDelivery = Boolean(dispatch?.simulated);
    }

    return {
      success: true,
      ...(isSimulatedDelivery
        ? {
            simulated: true,
            ...(isHostedSimulated ? { hostedTestSimulation: true } : {}),
            deliveryMode: isHostedSimulated ? 'HOSTED_TEST_SIMULATION' : 'SIMULATION'
          }
        : {}),
      message: isHostedSimulated
        ? 'Verification code generated in restricted hosted testing mode (no SMS dispatched).'
        : isSimulatedDelivery
          ? 'Verification code generated in simulation mode (no SMS dispatched).'
          : `Verification code sent successfully to ${type === 'EMAIL' ? 'your email' : 'your phone'}.`,
      cooldownSeconds: 60
    };
  }

  /**
   * Verifies the provided OTP code atomically against a PENDING record,
   * prevents OTP replay, binds purpose/checkout context, and establishes
   * a customer session for CHECKOUT_OTP / LOGIN_OTP flows.
   */
  async verifyOtp({
    target: rawTarget,
    type: rawType,
    code: rawCode,
    purpose: rawPurpose = '',
    checkoutSessionId = '',
    serviceType: rawServiceType = '',
    applicantName = '',
    contactName = '',
    applicantEmail = '',
    isThirdPartyBooking = false,
    currentUser = null,
    hostedTestAuthorized = false,
    req = null
  }) {
    const type = String(rawType || '').toUpperCase();
    const requestedPurpose = rawPurpose ? String(rawPurpose).toUpperCase() : '';
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const requestedServiceType = String(rawServiceType || '').trim().toUpperCase();

    if (!['EMAIL', 'PHONE'].includes(type)) {
      throw ApiError.badRequest('Invalid verification type.');
    }

    const target = this._normalizeTarget(rawTarget, type);
    const code = String(rawCode || '').trim();

    if (!target || !code) {
      throw ApiError.badRequest('Target and verification code are required.');
    }

    const lookupQuery = { target, type, status: 'PENDING' };
    if (requestedPurpose) {
      lookupQuery.purpose = requestedPurpose;
      if (requestedPurpose === 'CHECKOUT_OTP' && cleanCheckoutSessionId) {
        lookupQuery.checkoutSessionId = cleanCheckoutSessionId;
      }
    }

    let record = await VerificationCode.findOne(lookupQuery).sort({ createdAt: -1 });
    if (!record && requestedPurpose) {
      // Fall back to latest PENDING OTP for this target+type so cross-purpose rejection message triggers explicitly
      record = await VerificationCode.findOne({ target, type, status: 'PENDING' }).sort({ createdAt: -1 });
    }
    if (!record) {
      throw ApiError.badRequest('No active verification code found. Please request a new code.');
    }

    if (new Date() > new Date(record.expiresAt)) {
      await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'EXPIRED' } });
      throw ApiError.badRequest('Verification code has expired. Please request a new code.');
    }

    if (record.attempts >= 5) {
      await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'MAX_ATTEMPTS' } });
      throw ApiError.badRequest('Too many incorrect attempts. Please request a new verification code.');
    }

    // Enforce strict purpose binding: GENERAL OTP can NEVER be redeemed for CHECKOUT_OTP, LOGIN_OTP, or PROFILE_VERIFY
    const recordPurpose = record.purpose || 'GENERAL';
    const effectivePurpose = requestedPurpose || recordPurpose;
    if (requestedPurpose && recordPurpose !== requestedPurpose) {
      throw ApiError.badRequest('Verification code was issued for a different action. Please request a new code.');
    }
    if (!requestedPurpose && ['CHECKOUT_OTP', 'LOGIN_OTP', 'PROFILE_VERIFY'].includes(recordPurpose)) {
      throw ApiError.badRequest('Verification purpose must match the issued verification code.');
    }
    if (effectivePurpose === 'CHECKOUT_OTP') {
      if (!cleanCheckoutSessionId || (record.checkoutSessionId && record.checkoutSessionId !== cleanCheckoutSessionId)) {
        throw ApiError.badRequest('Verification code is bound to a different checkout session. Please request a new code.');
      }
      const recordSvc = String(record.serviceType || '').trim().toUpperCase();
      if (requestedServiceType) {
        const compatibleWithVisa = requestedServiceType === 'VISA' && (recordSvc === '' || recordSvc === 'VISA');
        if (!compatibleWithVisa && recordSvc !== requestedServiceType) {
          throw ApiError.badRequest('Verification code was issued for a different service checkout. Please request a new code.');
        }
      } else if (recordSvc && recordSvc !== 'VISA') {
        throw ApiError.badRequest('Verification code was issued for a different service checkout. Please request a new code.');
      }
    }

    const isMatch = this._verifyOtpHash(record.codeHash, code, target, {
      type,
      purpose: recordPurpose,
      checkoutSessionId: record.checkoutSessionId || ''
    });

    if (!isMatch) {
      const updatedAttempt = await VerificationCode.findOneAndUpdate(
        { _id: record._id, status: 'PENDING', attempts: { $lt: 5 } },
        { $inc: { attempts: 1 } },
        { new: true }
      );
      const nextAttempts = updatedAttempt ? updatedAttempt.attempts : 5;
      if (nextAttempts >= 5 && updatedAttempt) {
        await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'MAX_ATTEMPTS' } });
      }
      const remainingAttempts = Math.max(0, 5 - nextAttempts);
      throw ApiError.badRequest(
        `Invalid verification code. ${remainingAttempts > 0 ? `${remainingAttempts} attempt(s) remaining.` : 'Maximum attempts exceeded.'}`
      );
    }

    // Enforce customer boundary before consuming the OTP if authenticating
    if (currentUser && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(currentUser.role) && ['CHECKOUT_OTP', 'LOGIN_OTP'].includes(effectivePurpose)) {
      throw ApiError.forbidden('Administrative accounts cannot authenticate through customer mobile OTP.');
    }

    if (record.hostedTestSimulated) {
      if (
        !hostedTestingService.isProperlyConfigured() ||
        !hostedTestAuthorized ||
        !hostedTestingService.isPhoneAllowlisted(target)
      ) {
        throw ApiError.forbidden('Hosted testing simulation session or allowlist verification failed.');
      }
    }

    // Atomic PENDING -> VERIFIED transition so concurrent requests cannot replay this OTP
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verifiedRecord = await VerificationCode.findOneAndUpdate(
      {
        _id: record._id,
        status: 'PENDING',
        expiresAt: { $gt: new Date() },
        attempts: { $lt: 5 }
      },
      {
        $set: {
          status: 'VERIFIED',
          verifiedAt: new Date(),
          verificationToken
        }
      },
      { new: true }
    );

    if (!verifiedRecord) {
      throw ApiError.badRequest('Verification code has already been used or expired. Please request a new code.');
    }

    // Establish / preserve customer authentication session for PHONE OTP checkout and login flows
    let session = null;
    if (type === 'PHONE' && (effectivePurpose === 'CHECKOUT_OTP' || effectivePurpose === 'LOGIN_OTP')) {
      try {
        if (currentUser) {
          if (!currentUser.isActive) {
            throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
          }
          // Preserve already authenticated customer without switching or replacing verified phone during family bookings
          const currentNormalizedPhone = currentUser.phone ? canonicalizeVerifiedPhone(currentUser.phone) : '';
          if (currentNormalizedPhone && currentNormalizedPhone === target && !currentUser.isPhoneVerified) {
            await User.findByIdAndUpdate(currentUser._id, {
              $set: {
                phone: currentNormalizedPhone,
                isPhoneVerified: true,
                phoneVerifiedAt: new Date(),
                canonicalPhone: currentNormalizedPhone
              }
            });
          }
          session = {
            user: typeof currentUser.toJSON === 'function' ? currentUser.toJSON() : currentUser,
            tokens: null,
            isNewUser: false,
            preservedExistingSession: true
          };
        } else {
          session = await authService.authenticateOrRegisterPhoneCustomer({
            phone: target,
            purpose: effectivePurpose,
            applicantName,
            contactName,
            applicantEmail,
            isThirdPartyBooking,
            hostedTestSimulation: Boolean(verifiedRecord.hostedTestSimulated),
            req
          });
        }
      } catch (sessionErr) {
        // Compensate on transient user/token issuance failure so OTP is not stranded in VERIFIED state
        // without an issued session; intentional policy errors (403/404) remain failed without rollback
        const statusCode = sessionErr?.statusCode || 500;
        if (![403, 404].includes(statusCode)) {
          try {
            await VerificationCode.findOneAndUpdate(
              { _id: verifiedRecord._id, status: 'VERIFIED', verificationToken },
              { $set: { status: 'PENDING', verifiedAt: null, verificationToken: '' } }
            );
          } catch {
            // ignore compensation cleanup notice
          }
        }
        throw sessionErr;
      }
    } else if (currentUser) {
      try {
        const update = {};
        if (type === 'EMAIL' && currentUser.email?.toLowerCase() === target) {
          update.isEmailVerified = true;
          update.emailVerifiedAt = new Date();
        }
        if (type === 'PHONE' && currentUser.phone && canonicalizeVerifiedPhone(currentUser.phone) === target) {
          update.phone = target;
          update.isPhoneVerified = true;
          update.phoneVerifiedAt = new Date();
          update.canonicalPhone = target;
        }
        if (Object.keys(update).length > 0) {
          await User.findByIdAndUpdate(currentUser._id, { $set: update });
        }
      } catch (err) {
        if (err?.code === 11000) {
          throw ApiError.conflict('This verified mobile number is already registered to another NimuFly account.');
        }
        logger.warn('User verification profile update notice:', err?.message);
      }
    }

    return {
      success: true,
      isVerified: true,
      target,
      type,
      purpose: effectivePurpose,
      serviceType: verifiedRecord.serviceType || requestedServiceType || '',
      verificationToken,
      ...(session ? { session } : {}),
      message: `${type === 'EMAIL' ? 'Email' : 'Phone'} verified successfully.`
    };
  }

  /**
   * Confirms whether a target holds a valid, active verification proof WITHOUT leaking verification tokens.
   */
  async checkVerificationStatus({ target: rawTarget, type: rawType, verificationToken = '' }) {
    const type = String(rawType || '').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    const token = String(verificationToken || '').trim();
    if (!target || !token) return { isVerified: false };

    const record = await VerificationCode.findOne({
      target,
      type,
      verificationToken: token,
      status: 'VERIFIED',
      expiresAt: { $gt: new Date() }
    }).sort({ verifiedAt: -1 });

    return {
      isVerified: Boolean(record)
    };
  }

  /**
   * Acquires an exclusive in-flight finalization lock (VERIFIED -> FINALIZING) with an
   * atomic per-attempt owner token so an expired lock can never leave split-brain ownership.
   */
  async acquireVerificationTokenLock({
    target: rawTarget,
    type: rawType,
    verificationToken,
    purpose = '',
    checkoutSessionId = '',
    serviceType: rawServiceType = ''
  }) {
    const type = String(rawType || '').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    const token = String(verificationToken || '').trim();
    const requestedServiceType = String(rawServiceType || '').trim().toUpperCase();
    if (!target || !token) return null;

    const now = new Date();
    const staleCutoff = new Date(now.getTime() - FINALIZING_LOCK_STALE_MS);
    const ownerToken = crypto.randomBytes(16).toString('hex');

    const query = {
      target,
      type,
      verificationToken: token,
      expiresAt: { $gt: now },
      $or: [
        { status: 'VERIFIED' },
        { status: 'FINALIZING', finalizingAt: { $lte: staleCutoff } },
        { status: 'FINALIZING', finalizingAt: null }
      ]
    };

    if (purpose) {
      query.purpose = String(purpose).toUpperCase();
    }
    if (checkoutSessionId) {
      query.checkoutSessionId = String(checkoutSessionId).trim();
    }
    if (requestedServiceType) {
      if (requestedServiceType === 'VISA') {
        query.serviceType = { $nin: ['DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'] };
      } else {
        query.serviceType = requestedServiceType;
      }
    } else if (String(purpose).toUpperCase() === 'CHECKOUT_OTP') {
      query.serviceType = { $nin: ['DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'] };
    }

    return await VerificationCode.findOneAndUpdate(
      query,
      {
        $set: { status: 'FINALIZING', finalizingAt: now, finalizingOwnerToken: ownerToken },
        $inc: { finalizingEpoch: 1 }
      },
      { new: true }
    );
  }

  /**
   * Confirms whether the caller still exclusively owns its active FINALIZING lock
   */
  async verifyLockOwnership(lockRecordOrId, ownerTokenOverride = '') {
    const lockId = lockRecordOrId?._id || lockRecordOrId;
    const ownerToken = String(ownerTokenOverride || lockRecordOrId?.finalizingOwnerToken || '').trim();
    if (!lockId || !ownerToken) return false;
    const current = await VerificationCode.findOne({
      _id: lockId,
      status: 'FINALIZING',
      finalizingOwnerToken: ownerToken
    });
    return Boolean(current);
  }

  /**
   * Throws Conflict (409) immediately if caller lost exclusive FINALIZING lock ownership
   */
  async assertLockOwnership(lockRecordOrId, message = 'Your checkout verification lock expired or was superseded. Please retry safely.') {
    const stillOwned = await this.verifyLockOwnership(lockRecordOrId);
    if (!stillOwned) {
      throw ApiError.conflict(message);
    }
    return true;
  }

  /**
   * Releases an in-flight finalization lock (FINALIZING -> VERIFIED) strictly for the owning attempt
   */
  async releaseVerificationTokenLock(lockRecordOrId) {
    const lockId = lockRecordOrId?._id || lockRecordOrId;
    if (!lockId) return false;
    const query = { _id: lockId, status: 'FINALIZING' };
    if (lockRecordOrId?.finalizingOwnerToken) {
      query.finalizingOwnerToken = lockRecordOrId.finalizingOwnerToken;
    }
    const released = await VerificationCode.findOneAndUpdate(
      query,
      { $set: { status: 'VERIFIED', finalizingAt: null, finalizingOwnerToken: '' } },
      { new: true }
    );
    return Boolean(released);
  }

  /**
   * Finalizes a verification token (FINALIZING/VERIFIED -> CONSUMED) strictly verifying lock owner
   */
  async commitVerificationTokenLock({
    lockRecord = null,
    target: rawTarget = '',
    type: rawType = 'PHONE',
    verificationToken = '',
    purpose = '',
    checkoutSessionId = ''
  }) {
    if (lockRecord?._id) {
      const lockQuery = {
        _id: lockRecord._id,
        status: { $in: ['FINALIZING', 'VERIFIED'] }
      };
      if (lockRecord.finalizingOwnerToken) {
        lockQuery.finalizingOwnerToken = lockRecord.finalizingOwnerToken;
      }
      const committed = await VerificationCode.findOneAndUpdate(
        lockQuery,
        { $set: { status: 'CONSUMED', finalizingAt: null, finalizingOwnerToken: '' } },
        { new: true }
      );
      if (committed) return true;
      return false;
    }
    const type = String(rawType || '').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    const token = String(verificationToken || '').trim();
    if (!target || !token) return false;

    const query = {
      target,
      type,
      verificationToken: token,
      status: 'VERIFIED',
      expiresAt: { $gt: new Date() }
    };
    if (purpose) query.purpose = String(purpose).toUpperCase();
    if (checkoutSessionId) query.checkoutSessionId = String(checkoutSessionId).trim();

    const committed = await VerificationCode.findOneAndUpdate(
      query,
      { $set: { status: 'CONSUMED', finalizingAt: null, finalizingOwnerToken: '' } },
      { new: true }
    );
    return Boolean(committed);
  }

  /**
   * Atomically consumes a verification token upon successful submission to prevent replay attacks
   */
  async consumeVerificationToken({
    target: rawTarget,
    type: rawType,
    verificationToken,
    purpose = '',
    checkoutSessionId = '',
    serviceType = ''
  }) {
    const lock = await this.acquireVerificationTokenLock({
      target: rawTarget,
      type: rawType,
      verificationToken,
      purpose,
      checkoutSessionId,
      serviceType
    });
    if (!lock) return false;
    return await this.commitVerificationTokenLock({ lockRecord: lock });
  }

  /**
   * Checks whether the matching verification token has already been consumed for idempotent checkout retries
   */
  async hasConsumedVerificationToken({
    target: rawTarget,
    type: rawType = 'PHONE',
    verificationToken = '',
    purpose = '',
    checkoutSessionId = '',
    serviceType = ''
  }) {
    const type = String(rawType || '').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    const token = String(verificationToken || '').trim();
    if (!target || !token) return false;

    const query = {
      target,
      type,
      verificationToken: token,
      status: 'CONSUMED'
    };
    if (purpose) query.purpose = String(purpose).toUpperCase();
    if (checkoutSessionId) query.checkoutSessionId = String(checkoutSessionId).trim();
    if (serviceType) {
      query.serviceType = serviceType === 'VISA'
        ? { $nin: ['DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'] }
        : String(serviceType).trim().toUpperCase();
    } else if (String(purpose).toUpperCase() === 'CHECKOUT_OTP') {
      query.serviceType = { $nin: ['DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'] };
    }

    const existing = await VerificationCode.findOne(query);
    return Boolean(existing);
  }

  /**
   * Invalidates any active/pending OTPs for a target (e.g. when mobile number is edited)
   */
  async invalidateOtp({ target: rawTarget, type: rawType }) {
    const type = String(rawType || '').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    if (!target) return;

    await VerificationCode.updateMany(
      { target, type, status: { $in: ['PENDING', 'VERIFIED'] } },
      { $set: { status: 'EXPIRED' } }
    );
  }
}

export const verificationService = new VerificationService();
export default verificationService;
