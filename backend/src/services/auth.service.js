import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { User } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { ApiError } from '../utils/apiError.js';
import { env } from '../config/environment.js';
import { ROLES } from '../constants/roles.js';
import { auditService } from './audit.service.js';
import { emailService } from './email.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import { logger } from '../utils/logger.js';
import { googleAuthService } from './googleAuth.service.js';
import { validatePhone } from '../utils/phoneValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validateName } from '../utils/nameValidator.js';

// Coalesces simultaneous legitimate refresh calls sharing the exact in-flight token digest
// so concurrent browser tabs / simultaneous API failures share the single rotation without false replay revocations.
const inFlightRefreshOperations = new Map();

export function hashRefreshToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex');
}

class AuthService {
  _resolveSessionPurpose(user) {
    return user?.role === ROLES.ADMIN || user?.role === ROLES.SUPER_ADMIN ? 'ADMIN' : 'CUSTOMER';
  }

  /**
   * Generates Access and Refresh Token pair with validated issuer, audience, purpose, and expiry
   */
  _generateTokens(user, { purpose = '' } = {}) {
    const resolvedPurpose = purpose || this._resolveSessionPurpose(user);
    const payload = {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
      purpose: resolvedPurpose,
      issuedAtMs: Date.now()
    };

    const accessToken = jwt.sign(payload, env.JWT_ACCESS_SECRET, {
      expiresIn: env.JWT_ACCESS_EXPIRY,
      issuer: 'nimufly-api',
      audience: 'nimufly-client',
      algorithm: 'HS256'
    });

    const refreshTokenValue = crypto.randomBytes(40).toString('hex');
    const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    return { accessToken, refreshTokenValue, refreshExpiresAt, purpose: resolvedPurpose };
  }

  /**
   * Register a new customer
   * Normalizes email, hashes password, assigns CUSTOMER role server-side,
   * generates email verification token, and issues initial authentication session.
   */
  async register({ name, email, phone, password, nationality, req = null }) {
    const cleanEmail = email.toLowerCase().trim();
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      throw ApiError.conflict('An account with this email address already exists');
    }

    // Generate single-use email verification token
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const emailVerificationTokenHash = crypto
      .createHash('sha256')
      .update(verificationToken)
      .digest('hex');
    const emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    let cleanPhone;
    if (phone && String(phone).trim()) {
      const pCheck = validatePhone(phone);
      cleanPhone = pCheck.isValid && pCheck.normalized ? pCheck.normalized : String(phone).trim();
    }

    const user = await User.create({
      name: name.trim(),
      email: cleanEmail,
      ...(cleanPhone ? { phone: cleanPhone } : {}),
      passwordHash: password,
      role: ROLES.CUSTOMER,
      nationality: nationality || 'Indian',
      isEmailVerified: false,
      isPhoneVerified: false,
      emailVerificationTokenHash,
      emailVerificationExpiresAt
    });

    // Send verification email via provider or log in simulated environment
    await emailService.sendVerificationEmail({
      user,
      verificationToken
    });

    const { accessToken, refreshTokenValue, refreshExpiresAt, purpose } = this._generateTokens(user, { purpose: 'CUSTOMER' });

    await RefreshToken.create({
      tokenHash: hashRefreshToken(refreshTokenValue),
      purpose,
      user: user._id,
      expiresAt: refreshExpiresAt,
      createdByIp: req?.ip || ''
    });

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return {
      user: user.toJSON(),
      tokens: {
        accessToken,
        refreshToken: refreshTokenValue,
        expiresIn: env.JWT_ACCESS_EXPIRY
      },
      verificationSent: true
    };
  }

  /**
   * Authenticate user (Customer or Admin) with generic error response against enumeration
   */
  async login({ email, password, expectedPurpose = '', req = null }) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail }).select('+passwordHash');
    if (!user || !user.isActive) {
      throw ApiError.unauthorized('Invalid email or password');
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      throw ApiError.unauthorized('Invalid email or password');
    }

    const sessionPurpose = this._resolveSessionPurpose(user);
    if (expectedPurpose === 'ADMIN' && sessionPurpose !== 'ADMIN') {
      throw ApiError.forbidden('Access denied: This account does not possess administrator privileges.');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const { accessToken, refreshTokenValue, refreshExpiresAt, purpose } = this._generateTokens(user, { purpose: sessionPurpose });

    await RefreshToken.create({
      tokenHash: hashRefreshToken(refreshTokenValue),
      purpose,
      user: user._id,
      expiresAt: refreshExpiresAt,
      createdByIp: req?.ip || ''
    });

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.LOGIN,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return {
      user: user.toJSON(),
      tokens: {
        accessToken,
        refreshToken: refreshTokenValue,
        expiresIn: env.JWT_ACCESS_EXPIRY
      }
    };
  }

  /**
   * Authenticate or register customer via verified Google ID Token
   * Strict security guarantees:
   * - Server-side verification with google-auth-library
   * - Never trust client-supplied email/role
   * - Enforces email_verified === true
   * - Enforces unique sub identifier
   * - Rejects admin role escalation / admin authentication
   * - Does not silently merge existing unlinked email/password accounts
   * - Uses existing dual-token and refresh-token rotation architecture
   */
  async loginWithGoogle({ idToken, req = null }) {
    // 1. Verify Google ID token cryptographically
    const googleProfile = await googleAuthService.verifyIdToken(idToken);
    const { sub: googleId, email: cleanEmail, name, givenName, familyName, picture } = googleProfile;

    // 2. Resolve account by linked Google Subject ID (sub)
    let user = await User.findOne({ googleId });

    if (user) {
      // Deactivated account check
      if (!user.isActive) {
        throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
      }

      // Administrative boundary check: Google login is strictly customer-facing
      if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
        throw ApiError.forbidden('Google sign-in is not permitted for administrative accounts.');
      }

      // Do NOT overwrite user profile without consent; update lastLoginAt and avatar if empty
      user.lastLoginAt = new Date();
      if (!user.avatar && picture) {
        user.avatar = picture;
      }
      await user.save();

      const { accessToken, refreshTokenValue, refreshExpiresAt, purpose } = this._generateTokens(user, { purpose: 'CUSTOMER' });

      await RefreshToken.create({
        tokenHash: hashRefreshToken(refreshTokenValue),
        purpose,
        user: user._id,
        expiresAt: refreshExpiresAt,
        createdByIp: req?.ip || ''
      });

      await auditService.log({
        actor: user._id,
        actorEmail: user.email,
        actorRole: user.role,
        action: AUDIT_ACTIONS.LOGIN,
        entity: AUDIT_ENTITIES.USER,
        entityId: user._id,
        req
      });

      return {
        user: user.toJSON(),
        tokens: {
          accessToken,
          refreshToken: refreshTokenValue,
          expiresIn: env.JWT_ACCESS_EXPIRY
        },
        isNewUser: false
      };
    }

    // 3. No account linked to this googleId yet. Check if an account already exists with this verified email
    const existingByEmail = await User.findOne({ email: cleanEmail }).select('+passwordHash');

    if (existingByEmail) {
      // Prevent admin account access
      if (existingByEmail.role === ROLES.ADMIN || existingByEmail.role === ROLES.SUPER_ADMIN) {
        throw ApiError.forbidden('Google sign-in is not permitted for administrative accounts.');
      }

      // If existing account already linked to another Google identity
      if (existingByEmail.googleId && existingByEmail.googleId !== googleId) {
        throw ApiError.conflict('This email address is already linked to a different Google account.');
      }

      // Passwordless phone-first account has no local password; never allow silent merge or instruct to enter non-existent password
      if (existingByEmail.authProvider === 'phone' && !existingByEmail.passwordHash) {
        const phoneLinkError = ApiError.conflict(
          'An account associated with this email was created via mobile OTP. Please sign in with your verified mobile number first to manage or link Google sign-in.'
        );
        phoneLinkError.code = 'PHONE_ACCOUNT_LINK_REQUIRED';
        phoneLinkError.data = { email: cleanEmail, requiresLinking: true, authMethod: 'phone_otp' };
        throw phoneLinkError;
      }

      // Email/password account exists without Google link:
      // SECURITY: Do NOT silently merge accounts. Require customer authentication to complete safe linking.
      const linkError = ApiError.conflict(
        'An account with this email address already exists. Please sign in with your email and password to link your Google account.'
      );
      linkError.code = 'ACCOUNT_EXISTS_LINK_REQUIRED';
      linkError.data = { email: cleanEmail, requiresLinking: true, authMethod: 'password' };
      throw linkError;
    }

    // 4. No linked account and no existing email match: Register new Customer
    try {
      user = await User.create({
        name: name || 'Customer',
        firstName: givenName || '',
        lastName: familyName || '',
        email: cleanEmail,
        googleId,
        authProvider: 'google',
        role: ROLES.CUSTOMER, // Strictly customer
        isEmailVerified: true, // Google email is verified
        emailVerifiedAt: new Date(),
        isActive: true,
        nationality: 'Indian',
        avatar: picture || '',
        lastLoginAt: new Date()
      });
    } catch (err) {
      // Handle concurrent registration race conditions safely
      if (err.code === 11000) {
        const concurrentUser = await User.findOne({ $or: [{ googleId }, { email: cleanEmail }] });
        if (concurrentUser && concurrentUser.googleId === googleId) {
          user = concurrentUser;
        } else {
          throw ApiError.conflict('An account with this email or Google account already exists.');
        }
      } else {
        throw err;
      }
    }

    const { accessToken, refreshTokenValue, refreshExpiresAt, purpose } = this._generateTokens(user, { purpose: 'CUSTOMER' });

    await RefreshToken.create({
      tokenHash: hashRefreshToken(refreshTokenValue),
      purpose,
      user: user._id,
      expiresAt: refreshExpiresAt,
      createdByIp: req?.ip || ''
    });

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return {
      user: user.toJSON(),
      tokens: {
        accessToken,
        refreshToken: refreshTokenValue,
        expiresIn: env.JWT_ACCESS_EXPIRY
      },
      isNewUser: true
    };
  }

  /**
   * Generates customer session credentials + refresh token for an already verified User
   */
  async issueSessionForUser(user, { isNewUser = false, action = AUDIT_ACTIONS.LOGIN, req = null } = {}) {
    if (!user || !user.isActive) {
      throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
    }
    if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Administrative accounts cannot be authenticated through customer sessions.');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const { accessToken, refreshTokenValue, refreshExpiresAt, purpose } = this._generateTokens(user, { purpose: 'CUSTOMER' });

    await RefreshToken.create({
      tokenHash: hashRefreshToken(refreshTokenValue),
      purpose,
      user: user._id,
      expiresAt: refreshExpiresAt,
      createdByIp: req?.ip || ''
    });

    await auditService.log({
      actor: user._id,
      actorEmail: user.email || user.phone || 'customer',
      actorRole: user.role,
      action,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return {
      user: user.toJSON(),
      tokens: {
        accessToken,
        refreshToken: refreshTokenValue,
        expiresIn: env.JWT_ACCESS_EXPIRY
      },
      isNewUser
    };
  }

  /**
   * Builds candidate normalized/legacy phone representations for matching verified accounts
   */
  _buildPhoneLookupCandidates(normalizedPhone) {
    const clean = String(normalizedPhone || '').trim();
    const candidates = new Set([clean]);
    if (clean.startsWith('+91') && clean.length === 13) {
      const ten = clean.slice(3);
      candidates.add(ten);
      candidates.add(`91${ten}`);
    }
    return Array.from(candidates).filter(Boolean);
  }

  /**
   * Finds eligible verified-phone customer account or provisions a passwordless customer account on checkout OTP
   */
  async authenticateOrRegisterPhoneCustomer({
    phone,
    purpose = 'CHECKOUT_OTP',
    applicantName = '',
    contactName = '',
    applicantEmail = '',
    isThirdPartyBooking = false,
    hostedTestSimulation = false,
    req = null
  }) {
    const phoneCheck = validatePhone(phone);
    if (!phoneCheck.isValid || !phoneCheck.normalized) {
      throw ApiError.badRequest(phoneCheck.error || 'A valid mobile number is required.');
    }

    const normalizedPhone = phoneCheck.normalized;
    const candidates = this._buildPhoneLookupCandidates(normalizedPhone);

    // Restrict login solely to accounts with an explicitly verified canonical or legacy phone number
    const verifiedMatches = await User.find({
      $or: [
        { canonicalPhone: normalizedPhone },
        { phone: { $in: candidates } }
      ],
      isPhoneVerified: true
    });

    if (verifiedMatches.length > 1) {
      throw ApiError.conflict(
        'Multiple verified accounts matched this mobile number. Please contact support for account recovery.'
      );
    }

    if (verifiedMatches.length === 1) {
      const existingUser = verifiedMatches[0];
      if (existingUser.role === ROLES.ADMIN || existingUser.role === ROLES.SUPER_ADMIN) {
        throw ApiError.forbidden('Administrative accounts cannot be authenticated via customer mobile OTP.');
      }
      if (hostedTestSimulation && !existingUser.isHostedTestAccount) {
        throw ApiError.forbidden('Hosted testing OTP simulation cannot authenticate existing non-test customer accounts.');
      }
      if (!existingUser.isActive) {
        throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
      }
      if (!existingUser.canonicalPhone) {
        existingUser.canonicalPhone = normalizedPhone;
      }
      // Reuse existing immutable account without overwriting profile fields (name, email, avatar, passwordHash, googleId)
      const session = await this.issueSessionForUser(existingUser, {
        isNewUser: false,
        action: AUDIT_ACTIONS.LOGIN,
        req
      });
      return session;
    }

    // Fail closed if the phone belongs to an admin/super-admin record
    const privilegedConflict = await User.findOne({
      phone: { $in: candidates },
      role: { $in: [ROLES.ADMIN, ROLES.SUPER_ADMIN] }
    });
    if (privilegedConflict) {
      throw ApiError.forbidden('Administrative accounts cannot be authenticated via customer mobile OTP.');
    }

    if (purpose === 'LOGIN_OTP') {
      throw ApiError.notFound(
        'No NimuFly account with this verified mobile number was found. Please apply for a visa or register first.'
      );
    }

    // Automatic registration for CHECKOUT_OTP
    let resolvedName = '';
    const candidateName = String(contactName || (!isThirdPartyBooking ? applicantName : '')).trim();
    if (candidateName) {
      const nameCheck = validateName(candidateName);
      if (nameCheck.isValid && nameCheck.normalized) {
        resolvedName = nameCheck.normalized;
      }
    }
    const hasConfirmedName = Boolean(resolvedName);
    if (!resolvedName) {
      resolvedName = 'NimuFly Customer';
    }

    let resolvedEmail;
    if (applicantEmail && String(applicantEmail).trim()) {
      const emailCheck = validateEmail(applicantEmail);
      if (emailCheck.isValid && emailCheck.normalized) {
        const emailOwner = await User.findOne({ email: emailCheck.normalized });
        // Only attach checkout email if unused; never merge or hijack another customer's email
        if (!emailOwner) {
          resolvedEmail = emailCheck.normalized;
        }
      }
    }

    const createPayload = {
      name: resolvedName,
      ...(resolvedEmail ? { email: resolvedEmail, isEmailVerified: false } : {}),
      phone: normalizedPhone,
      canonicalPhone: normalizedPhone,
      role: ROLES.CUSTOMER,
      authProvider: 'phone',
      accountOrigin: 'CHECKOUT_OTP',
      isHostedTestAccount: Boolean(hostedTestSimulation),
      isPhoneVerified: true,
      phoneVerifiedAt: new Date(),
      isActive: true,
      isProfileComplete: hasConfirmedName && Boolean(resolvedEmail),
      lastLoginAt: new Date()
    };

    let createdUser = null;
    let isNewUser = true;
    try {
      createdUser = await User.create(createPayload);
    } catch (err) {
      if (err?.code === 11000) {
        // Recover cleanly from concurrent checkout OTP creation or email collision
        const concurrentPhoneUser = await User.findOne({
          $or: [
            { canonicalPhone: normalizedPhone },
            { phone: { $in: candidates } }
          ],
          isPhoneVerified: true
        });
        if (concurrentPhoneUser) {
          if (concurrentPhoneUser.role === ROLES.ADMIN || concurrentPhoneUser.role === ROLES.SUPER_ADMIN) {
            throw ApiError.forbidden('Administrative accounts cannot be authenticated via customer mobile OTP.');
          }
          if (!concurrentPhoneUser.isActive) {
            throw ApiError.forbidden('Your account has been deactivated. Please contact customer support.');
          }
          createdUser = concurrentPhoneUser;
          isNewUser = false;
        } else if (err?.keyPattern?.email || String(err?.message || '').includes('email')) {
          const fallbackPayload = { ...createPayload };
          delete fallbackPayload.email;
          delete fallbackPayload.isEmailVerified;
          fallbackPayload.isProfileComplete = false;
          createdUser = await User.create(fallbackPayload);
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    return this.issueSessionForUser(createdUser, {
      isNewUser,
      action: isNewUser ? AUDIT_ACTIONS.CREATE : AUDIT_ACTIONS.LOGIN,
      req
    });
  }

  /**
   * Explicitly link Google account to an authenticated customer account
   */
  async linkGoogleAccount({ userId, idToken, req = null }) {
    const user = await User.findById(userId);
    if (!user || !user.isActive) {
      throw ApiError.unauthorized('User not found or deactivated');
    }

    if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Google account linking is not permitted for administrative accounts.');
    }

    const googleProfile = await googleAuthService.verifyIdToken(idToken);
    const { sub: googleId, email: googleEmail, picture } = googleProfile;
    const cleanGoogleEmail = String(googleEmail || '').toLowerCase().trim();
    if (!cleanGoogleEmail) {
      throw ApiError.badRequest('Google account did not return a verified email address.');
    }

    // Ensure this googleId is not already linked to another account
    const existingGoogleUser = await User.findOne({ googleId });
    if (existingGoogleUser && existingGoogleUser._id.toString() !== user._id.toString()) {
      throw ApiError.conflict('This Google account is already linked to another NimuFly account.');
    }

    // Ensure Google email is not claimed by another NimuFly account
    const existingEmailOwner = await User.findOne({ email: cleanGoogleEmail });
    if (existingEmailOwner && existingEmailOwner._id.toString() !== user._id.toString()) {
      throw ApiError.conflict('This email address is already registered to another NimuFly account.');
    }

    // Enforce identity match when the account already carries an email; allow attaching verified Google email for phone-first accounts without email
    if (user.email) {
      if (cleanGoogleEmail !== user.email.toLowerCase().trim()) {
        throw ApiError.badRequest(
          `Google email (${cleanGoogleEmail}) does not match your account email (${user.email}). Linking rejected.`
        );
      }
    } else {
      user.email = cleanGoogleEmail;
    }

    user.googleId = googleId;
    user.isEmailVerified = true;
    if (!user.emailVerifiedAt) {
      user.emailVerifiedAt = new Date();
    }
    if (!user.avatar && picture) {
      user.avatar = picture;
    }
    await user.save();

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return {
      linked: true,
      user: user.toJSON()
    };
  }

  /**
   * Rotate refresh token and issue new token pair
   * Implements strict atomic rotation & replay attack detection (invalidating all sessions on reuse)
   */
  async refreshToken(payload) {
    const tokenStr = typeof payload === 'string' ? payload : (payload?.refreshToken || payload?.token);
    const expectedPurpose = typeof payload === 'object' ? String(payload?.expectedPurpose || '').toUpperCase() : '';
    const req = payload?.req || null;
    if (!tokenStr) {
      throw ApiError.unauthorized('Refresh token is required');
    }

    const incomingHash = hashRefreshToken(tokenStr);
    const coalesceKey = `${expectedPurpose || 'ANY'}:${incomingHash}`;
    if (inFlightRefreshOperations.has(coalesceKey)) {
      return inFlightRefreshOperations.get(coalesceKey);
    }

    const refreshPromise = this._executeRefreshTokenRotation({
      incomingHash,
      expectedPurpose,
      req
    }).finally(() => {
      inFlightRefreshOperations.delete(coalesceKey);
    });

    inFlightRefreshOperations.set(coalesceKey, refreshPromise);
    return refreshPromise;
  }

  async _executeRefreshTokenRotation({ incomingHash, expectedPurpose, req }) {
    const replacementRefreshValue = crypto.randomBytes(40).toString('hex');
    const replacementRefreshHash = hashRefreshToken(replacementRefreshValue);
    const replacementExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const now = new Date();

    const atomicFilter = {
      tokenHash: incomingHash,
      isRevoked: false,
      expiresAt: { $gt: now }
    };
    if (expectedPurpose) {
      atomicFilter.purpose = expectedPurpose;
    }

    // 1. Atomic single-use rotation keyed strictly by cryptographic tokenHash
    const tokenDoc = await RefreshToken.findOneAndUpdate(
      atomicFilter,
      {
        $set: {
          isRevoked: true,
          replacedByTokenHash: replacementRefreshHash,
          replacedAt: now
        }
      },
      { new: false }
    );

    // 2. If atomic update failed, distinguish purpose mismatch vs replay attack vs invalid/expired token
    if (!tokenDoc) {
      const existingCheck = await RefreshToken.findOne({ tokenHash: incomingHash });
      if (existingCheck) {
        if (expectedPurpose && existingCheck.purpose && existingCheck.purpose !== expectedPurpose) {
          throw ApiError.forbidden('Refresh token belongs to a different authentication context.');
        }
        if (existingCheck.isRevoked) {
          const targetPurpose = existingCheck.purpose || expectedPurpose || 'CUSTOMER';
          await RefreshToken.updateMany(
            { user: existingCheck.user, purpose: targetPurpose },
            { $set: { isRevoked: true } }
          );
          await User.findByIdAndUpdate(existingCheck.user, {
            $set: { tokensInvalidatedAt: new Date() }
          });
          logger.warn(
            `Security alert: Revoked refresh token reused for user ${existingCheck.user} (${targetPurpose}). Active sessions invalidated.`
          );
          throw ApiError.unauthorized('Security alert: Revoked refresh token reused. All sessions have been terminated.');
        }
      }
      throw ApiError.unauthorized('Invalid or expired refresh token. Please sign in again.');
    }

    const user = await User.findById(tokenDoc.user);
    if (!user || !user.isActive) {
      throw ApiError.unauthorized('User not found or deactivated');
    }

    const effectivePurpose = tokenDoc.purpose || this._resolveSessionPurpose(user);
    if (expectedPurpose === 'CUSTOMER' && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw ApiError.forbidden('Administrative sessions must refresh via admin authentication context.');
    }
    if (expectedPurpose === 'ADMIN' && ![ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(user.role)) {
      throw ApiError.forbidden('Administrator privileges required for admin token refresh.');
    }

    const realTokens = this._generateTokens(user, { purpose: effectivePurpose });

    await RefreshToken.create({
      tokenHash: replacementRefreshHash,
      purpose: effectivePurpose,
      user: user._id,
      expiresAt: replacementExpiresAt,
      createdByIp: req?.ip || ''
    });

    return {
      user: user.toJSON(),
      tokens: {
        accessToken: realTokens.accessToken,
        refreshToken: replacementRefreshValue,
        expiresIn: env.JWT_ACCESS_EXPIRY
      }
    };
  }

  /**
   * Revoke refresh token on logout cleanly within the intended session purpose
   */
  async logout({ refreshToken: tokenStr, userId = null, purpose = '' }) {
    const tokenHash = hashRefreshToken(tokenStr);
    let resolvedUserId = userId;
    let resolvedPurpose = purpose;

    if (tokenHash) {
      // Walk any in-flight replacement chain so a concurrent refresh response cannot leave an active child token after logout
      let cursorHash = tokenHash;
      const visited = new Set();
      for (let hop = 0; hop < 10 && cursorHash && !visited.has(cursorHash); hop++) {
        visited.add(cursorHash);
        const filter = { tokenHash: cursorHash };
        if (purpose) filter.purpose = purpose;
        const matched = await RefreshToken.findOne(filter);
        if (!matched) break;
        if (!resolvedUserId && matched.user) resolvedUserId = matched.user;
        if (!resolvedPurpose && matched.purpose) resolvedPurpose = matched.purpose;
        await RefreshToken.updateOne({ _id: matched._id }, { $set: { isRevoked: true } });
        cursorHash = matched.replacedByTokenHash || '';
      }
    }
    if (resolvedUserId) {
      const userFilter = { user: resolvedUserId };
      if (resolvedPurpose) userFilter.purpose = resolvedPurpose;
      await RefreshToken.updateMany(userFilter, { $set: { isRevoked: true } });
    }
    return true;
  }

  /**
   * Verify email address with single-use cryptographic token
   */
  async verifyEmail({ token, req = null }) {
    if (!token) {
      throw ApiError.badRequest('Verification token is required');
    }

    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');

    const user = await User.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() }
    });

    if (!user) {
      throw ApiError.badRequest('Email verification token is invalid or has expired');
    }

    user.isEmailVerified = true;
    user.emailVerifiedAt = new Date();
    user.emailVerificationTokenHash = undefined;
    user.emailVerificationExpiresAt = undefined;
    await user.save();

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return { emailVerified: true, user: user.toJSON() };
  }

  /**
   * Resend email verification token (Generic response against account enumeration)
   */
  async resendVerification({ email }) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail }).select('+passwordHash');

    // Only local password-registered accounts can use email verification link resend;
    // unverified checkout emails on passwordless phone accounts must NOT trigger email takeover links
    if (user && !user.isEmailVerified && user.isActive && user.passwordHash) {
      const verificationToken = crypto.randomBytes(32).toString('hex');
      const emailVerificationTokenHash = crypto
        .createHash('sha256')
        .update(verificationToken)
        .digest('hex');
      user.emailVerificationTokenHash = emailVerificationTokenHash;
      user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await user.save();

      await emailService.sendVerificationEmail({
        user,
        verificationToken
      });
    }

    return {
      message: 'If your email is registered and unverified, a verification link has been sent.'
    };
  }

  /**
   * Initiate forgot password flow (Generic response against account enumeration)
   */
  async forgotPassword({ email }) {
    const cleanEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail }).select('+passwordHash');

    // Never allow an unverified checkout email on a passwordless phone account to open a password-reset hijack vector
    const canResetPassword = Boolean(
      user &&
      user.isActive &&
      user.email &&
      (user.passwordHash || (user.isEmailVerified && user.authProvider !== 'phone'))
    );

    if (canResetPassword) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      const passwordResetTokenHash = crypto
        .createHash('sha256')
        .update(resetToken)
        .digest('hex');

      user.passwordResetTokenHash = passwordResetTokenHash;
      user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour validity
      await user.save();

      await emailService.sendPasswordResetEmail({
        user,
        resetToken
      });
    }

    return {
      message: 'If an account exists with this email address, password reset instructions have been sent.'
    };
  }

  /**
   * Reset password with single-use cryptographic token and invalidate all previous sessions
   */
  async resetPassword({ token, newPassword, req = null }) {
    if (!token || !newPassword) {
      throw ApiError.badRequest('Token and new password are required');
    }

    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');

    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() }
    }).select('+passwordHash');

    if (!user) {
      throw ApiError.badRequest('Password reset token is invalid or has expired');
    }

    user.passwordHash = newPassword; // Pre-save hook hashes with bcryptjs
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpiresAt = undefined;
    user.tokensInvalidatedAt = new Date();
    await user.save();

    // Revoke all existing sessions for this user to ensure compromised accounts are sealed
    await RefreshToken.updateMany({ user: user._id }, { $set: { isRevoked: true } });

    await auditService.log({
      actor: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user._id,
      req
    });

    return { passwordReset: true };
  }

  /**
   * Get user profile
   */
  async getProfile(userId) {
    const user = await User.findById(userId);
    if (!user) throw ApiError.notFound('User not found');
    return user.toJSON();
  }

  /**
   * Update user profile details
   */
  async updateProfile(userId, updates, req = null) {
    const allowedUpdates = [
      'name',
      'firstName',
      'lastName',
      'phone',
      'nationality',
      'countryOfResidence',
      'passportNumber'
    ];
    const filtered = {};
    for (const key of allowedUpdates) {
      if (updates[key] !== undefined) filtered[key] = updates[key];
    }

    // Auto-sync composite name if firstName / lastName changed
    if (filtered.firstName || filtered.lastName) {
      const prev = await User.findById(userId);
      const fName = filtered.firstName !== undefined ? filtered.firstName : (prev?.firstName || '');
      const lName = filtered.lastName !== undefined ? filtered.lastName : (prev?.lastName || '');
      filtered.name = `${fName} ${lName}`.trim() || prev?.name || 'Customer';
    }

    const previous = await User.findById(userId);
    if (!previous) throw ApiError.notFound('User not found');

    // Reject attempts to overwrite a verified email directly through profile update without verification
    if (updates.email !== undefined) {
      const cleanEmailUpdate = String(updates.email || '').trim().toLowerCase();
      if (cleanEmailUpdate && cleanEmailUpdate !== String(previous.email || '').toLowerCase()) {
        if (previous.isEmailVerified || previous.googleId) {
          throw ApiError.badRequest('Verified email addresses cannot be modified directly.');
        }
        const emailCheck = validateEmail(cleanEmailUpdate);
        if (!emailCheck.isValid) {
          throw ApiError.badRequest(emailCheck.error || 'Please provide a valid email address.');
        }
        const emailOwner = await User.findOne({ email: emailCheck.normalized });
        if (emailOwner && emailOwner._id.toString() !== userId.toString()) {
          throw ApiError.conflict('This email address is already registered to another account.');
        }
        filtered.email = emailCheck.normalized;
        filtered.isEmailVerified = false;
        filtered.emailVerifiedAt = null;
      }
    }

    // Changing mobile number must invalidate prior phone verification proof and explicitly $unset canonical claim
    const unsetFields = {};
    if (filtered.phone !== undefined) {
      const rawPhone = String(filtered.phone || '').trim();
      const prevCanonical = previous.canonicalPhone || (previous.phone ? validatePhone(previous.phone).normalized : '');
      if (!rawPhone) {
        delete filtered.phone;
        unsetFields.phone = 1;
        if (previous.phone || previous.isPhoneVerified || previous.canonicalPhone) {
          filtered.isPhoneVerified = false;
          filtered.phoneVerifiedAt = null;
          unsetFields.canonicalPhone = 1;
        }
      } else {
        const phoneCheck = validatePhone(rawPhone);
        if (!phoneCheck.isValid || !phoneCheck.normalized) {
          throw ApiError.badRequest(phoneCheck.error || 'Please provide a valid mobile number.');
        }
        filtered.phone = phoneCheck.normalized;
        if (phoneCheck.normalized !== prevCanonical) {
          filtered.isPhoneVerified = false;
          filtered.phoneVerifiedAt = null;
          unsetFields.canonicalPhone = 1;
        }
      }
    }

    const updateDoc = { $set: filtered };
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }

    const updated = await User.findByIdAndUpdate(userId, updateDoc, { new: true, runValidators: true });

    await auditService.log({
      actor: userId,
      actorEmail: updated.email,
      actorRole: updated.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: userId,
      previousValues: previous.toJSON(),
      newValues: updated.toJSON(),
      req
    });

    return updated.toJSON();
  }
}

export const authService = new AuthService();
export default authService;
