import crypto from 'crypto';
import { VerificationCode } from '../models/VerificationCode.js';
import { User } from '../models/User.js';
import { authService } from './auth.service.js';
import { emailService } from './email.service.js';
import { smsService } from './sms.service.js';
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

export const ALLOWED_OTP_PURPOSES = Object.freeze([
  'GENERAL',
  'REGISTER_OTP',
  'LOGIN_OTP',
  'CHECKOUT_OTP',
  'EMAIL_CHANGE_OTP',
  'EMAIL_CHANGE_CURRENT_OTP',
  'PROFILE_VERIFY',
  'CLAIM_OTP'
]);

const STRICT_PURPOSE_SET = new Set([
  'REGISTER_OTP',
  'LOGIN_OTP',
  'CHECKOUT_OTP',
  'EMAIL_CHANGE_OTP',
  'EMAIL_CHANGE_CURRENT_OTP',
  'PROFILE_VERIFY',
  'CLAIM_OTP'
]);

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
    return crypto.createHmac('sha256', baseSecret).update('nimufly-otp-subkey-v1').digest('hex');
  }

  _hashOtp(code, target, { type = 'EMAIL', purpose = 'GENERAL', checkoutSessionId = '', salt = '' } = {}) {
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

  /**
   * Generates and dispatches a 6-digit verification OTP via Resend (email-first).
   * SMS OTP is disabled unless SMS_ENABLED=true (retained for future scope).
   * Never generates simulated/fixed OTPs and never exposes codes in responses or logs.
   */
  async sendOtp({
    target: rawTarget,
    type: rawType = 'EMAIL',
    purpose: rawPurpose = 'GENERAL',
    checkoutSessionId = '',
    serviceType: rawServiceType = '',
    currentUser = null
  }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
    const purpose = String(rawPurpose || 'GENERAL').toUpperCase();
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const serviceType = String(rawServiceType || '').trim().toUpperCase();

    if (!['EMAIL', 'PHONE'].includes(type)) {
      throw ApiError.badRequest('Invalid verification type. Must be EMAIL or PHONE.');
    }
    if (!ALLOWED_OTP_PURPOSES.includes(purpose)) {
      throw ApiError.badRequest('Invalid verification purpose.');
    }
    if (!['', 'VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'].includes(serviceType)) {
      throw ApiError.badRequest('Invalid verification service type.');
    }
    if (purpose === 'CHECKOUT_OTP' && !cleanCheckoutSessionId) {
      throw ApiError.badRequest('Checkout session context is required for checkout OTP verification.');
    }

    // Active platform authentication and checkout verification use Email OTP via Resend.
    if (type === 'PHONE' && !env.SMS_ENABLED) {
      throw ApiError.badRequest(
        'Mobile SMS verification is currently unavailable. Please verify using your email address.'
      );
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

    // Pre-flight guardrails for purpose-specific email requests (prevent wasting Resend quota)
    if (type === 'EMAIL') {
      if (purpose === 'REGISTER_OTP') {
        const existingAccount = await User.findOne({ email: target });
        if (existingAccount) {
          throw ApiError.conflict('An account with this email address already exists. Please sign in instead.');
        }
      }
      if (purpose === 'EMAIL_CHANGE_CURRENT_OTP') {
        if (!currentUser) {
          throw ApiError.unauthorized('Please sign in to confirm your current email address.');
        }
        const currentEmail = String(currentUser.email || '').trim().toLowerCase();
        if (!currentEmail || currentEmail !== target) {
          throw ApiError.forbidden('Verification code can only be sent to your current account email address.');
        }
      }
      if (purpose === 'EMAIL_CHANGE_OTP') {
        if (!currentUser) {
          throw ApiError.unauthorized('Please sign in to change your email address.');
        }
        if (String(currentUser.email || '').toLowerCase() === target) {
          throw ApiError.badRequest('New email address must be different from your current email.');
        }
        const existingOwner = await User.findOne({ email: target });
        if (existingOwner && existingOwner._id.toString() !== currentUser._id.toString()) {
          throw ApiError.conflict('This email address is already registered to another account.');
        }
      }
      if (purpose === 'CHECKOUT_OTP' && currentUser) {
        const accountEmail = String(currentUser.email || '').trim().toLowerCase();
        if (accountEmail && accountEmail !== target) {
          throw ApiError.badRequest(
            'Please use your signed-in account email address for checkout verification.'
          );
        }
      }
      if (purpose === 'LOGIN_OTP') {
        const existingOwner = await User.findOne({ email: target });
        if (existingOwner && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(existingOwner.role)) {
          throw ApiError.forbidden('Administrative accounts must sign in with email and password.');
        }
      }
    }

    const scopedCheckoutId = purpose === 'CHECKOUT_OTP' ? cleanCheckoutSessionId : '';
    const now = new Date();
    const cooldownCutoff = new Date(now.getTime() - OTP_RESEND_COOLDOWN_SECONDS * 1000);
    const windowCutoff = new Date(now.getTime() - OTP_TARGET_WINDOW_MS);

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
        'Too many verification codes were sent recently. Please wait 15 minutes before requesting another code.'
      );
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const codeHash = this._hashOtp(code, target, {
      type,
      purpose,
      checkoutSessionId: scopedCheckoutId
    });
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);

    // Expire any stale active OTPs whose TTL already elapsed
    await VerificationCode.updateMany(
      {
        target,
        type,
        status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] },
        expiresAt: { $lte: now }
      },
      { $set: { status: 'EXPIRED', finalizingAt: null, finalizingOwnerToken: '' } }
    );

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
          hostedTestSimulated: false,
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

    // Dispatch via real provider (fails closed when unconfigured or rate-limited)
    if (type === 'EMAIL') {
      const dispatch = await emailService.sendVerificationOtpEmail({ email: target, code, purpose });
      if (!dispatch.delivered) {
        try {
          await VerificationCode.findByIdAndUpdate(storedRecord?._id, {
            $set: { status: 'EXPIRED', lastSentAt: existing?.lastSentAt || null }
          });
        } catch {
          // ignore cleanup notice
        }
        if (dispatch.rateLimited) {
          throw ApiError.tooManyRequests(
            'Email verification is temporarily busy. Please wait a minute and try again.'
          );
        }
        if (dispatch.unconfigured) {
          throw ApiError.serviceUnavailable(
            'Email verification is temporarily unavailable. Please try again shortly.'
          );
        }
        throw ApiError.serviceUnavailable(
          'Unable to send verification email right now. Please try again shortly.'
        );
      }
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
          throw ApiError.serviceUnavailable(
            'SMS verification is unavailable. Please verify using your email address.'
          );
        }
        throw ApiError.badRequest(dispatch.error || 'Failed to send verification SMS.');
      }
    }

    return {
      success: true,
      message: `A 6-digit verification code has been sent to ${type === 'EMAIL' ? 'your email address' : 'your mobile number'}.`,
      cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS
    };
  }

  /**
   * Verifies the provided OTP code atomically against a PENDING record,
   * prevents OTP replay, enforces purpose/service/session binding,
   * and establishes a customer session for CHECKOUT_OTP / LOGIN_OTP email flows.
   */
  async verifyOtp({
    target: rawTarget,
    type: rawType = 'EMAIL',
    code: rawCode,
    purpose: rawPurpose = '',
    checkoutSessionId = '',
    serviceType: rawServiceType = '',
    applicantName = '',
    contactName = '',
    applicantPhone = '',
    isThirdPartyBooking = false,
    currentUser = null,
    req = null
  }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
    const requestedPurpose = rawPurpose ? String(rawPurpose).toUpperCase() : '';
    const cleanCheckoutSessionId = String(checkoutSessionId || '').trim();
    const requestedServiceType = String(rawServiceType || '').trim().toUpperCase();

    if (!['EMAIL', 'PHONE'].includes(type)) {
      throw ApiError.badRequest('Invalid verification type.');
    }

    if (type === 'PHONE' && !env.SMS_ENABLED) {
      throw ApiError.badRequest(
        'Mobile SMS verification is currently unavailable. Please verify using your email address.'
      );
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
      record = await VerificationCode.findOne({ target, type, status: 'PENDING' }).sort({ createdAt: -1 });
    }
    if (!record) {
      throw ApiError.badRequest('No active verification code found. Please request a new code.');
    }

    // Historical simulated OTP records can NEVER be redeemed in active production operations
    if (record.hostedTestSimulated) {
      await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'EXPIRED' } });
      throw ApiError.badRequest('Verification code has expired. Please request a new code.');
    }

    if (new Date() > new Date(record.expiresAt)) {
      await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'EXPIRED' } });
      throw ApiError.badRequest('Verification code has expired. Please request a new code.');
    }

    if (record.attempts >= 5) {
      await VerificationCode.findByIdAndUpdate(record._id, { $set: { status: 'MAX_ATTEMPTS' } });
      throw ApiError.badRequest('Too many incorrect attempts. Please request a new verification code.');
    }

    const recordPurpose = record.purpose || 'GENERAL';
    const effectivePurpose = requestedPurpose || recordPurpose;
    if (requestedPurpose && recordPurpose !== requestedPurpose) {
      throw ApiError.badRequest('Verification code was issued for a different action. Please request a new code.');
    }
    if (!requestedPurpose && STRICT_PURPOSE_SET.has(recordPurpose)) {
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

    if (
      currentUser &&
      [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(currentUser.role) &&
      ['CHECKOUT_OTP', 'LOGIN_OTP'].includes(effectivePurpose)
    ) {
      throw ApiError.forbidden('Administrative accounts cannot authenticate through customer OTP.');
    }

    // Atomic PENDING -> VERIFIED transition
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

    // Establish / preserve customer authentication session for EMAIL OTP login & checkout flows
    let session = null;
    if (type === 'EMAIL' && (effectivePurpose === 'CHECKOUT_OTP' || effectivePurpose === 'LOGIN_OTP')) {
      try {
        if (currentUser) {
          if (!currentUser.isActive) {
            throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
          }
          const currentEmail = String(currentUser.email || '').trim().toLowerCase();
          if (currentEmail && currentEmail !== target) {
            throw ApiError.forbidden('Checkout email must match your signed-in account email address.');
          }
          if (currentEmail === target && !currentUser.isEmailVerified) {
            await User.findByIdAndUpdate(currentUser._id, {
              $set: {
                isEmailVerified: true,
                emailVerifiedAt: new Date()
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
          session = await authService.authenticateOrRegisterEmailCustomer({
            email: target,
            purpose: effectivePurpose,
            applicantName,
            contactName,
            applicantPhone,
            isThirdPartyBooking,
            req
          });
        }
      } catch (sessionErr) {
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
    } else if (currentUser && type === 'EMAIL' && effectivePurpose === 'PROFILE_VERIFY') {
      try {
        if (String(currentUser.email || '').toLowerCase() === target) {
          await User.findByIdAndUpdate(currentUser._id, {
            $set: {
              isEmailVerified: true,
              emailVerifiedAt: new Date()
            }
          });
        }
      } catch (err) {
        logger.warn('User email verification profile update notice:', err?.message);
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
      message: `${type === 'EMAIL' ? 'Email address' : 'Phone number'} verified successfully.`
    };
  }

  /**
   * Confirms whether a target holds a valid, active verification proof WITHOUT leaking tokens.
   */
  async checkVerificationStatus({ target: rawTarget, type: rawType = 'EMAIL', verificationToken = '' }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
    const target = this._normalizeTarget(rawTarget, type);
    const token = String(verificationToken || '').trim();
    if (!target || !token) return { isVerified: false };

    const record = await VerificationCode.findOne({
      target,
      type,
      verificationToken: token,
      status: 'VERIFIED',
      hostedTestSimulated: { $ne: true },
      expiresAt: { $gt: new Date() }
    }).sort({ verifiedAt: -1 });

    return {
      isVerified: Boolean(record)
    };
  }

  async acquireVerificationTokenLock({
    target: rawTarget,
    type: rawType = 'EMAIL',
    verificationToken,
    purpose = '',
    checkoutSessionId = '',
    serviceType: rawServiceType = ''
  }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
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
      hostedTestSimulated: { $ne: true },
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

  async assertLockOwnership(
    lockRecordOrId,
    message = 'Your checkout verification lock expired or was superseded. Please retry safely.'
  ) {
    const stillOwned = await this.verifyLockOwnership(lockRecordOrId);
    if (!stillOwned) {
      throw ApiError.conflict(message);
    }
    return true;
  }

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

  async commitVerificationTokenLock({
    lockRecord = null,
    target: rawTarget = '',
    type: rawType = 'EMAIL',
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
      return Boolean(committed);
    }
    const type = String(rawType || 'EMAIL').toUpperCase();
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

  async consumeVerificationToken({
    target: rawTarget,
    type: rawType = 'EMAIL',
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

  async hasConsumedVerificationToken({
    target: rawTarget,
    type: rawType = 'EMAIL',
    verificationToken = '',
    purpose = '',
    checkoutSessionId = '',
    serviceType = ''
  }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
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

  async invalidateOtp({ target: rawTarget, type: rawType = 'EMAIL' }) {
    const type = String(rawType || 'EMAIL').toUpperCase();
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
