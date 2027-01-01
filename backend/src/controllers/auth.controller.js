import { authService } from '../services/auth.service.js';
import { verificationService } from '../services/verification.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/environment.js';

/**
 * Production Cookie Options Helper
 * In production (cross-site Vercel frontend <-> Render backend), requires sameSite: 'none' and secure: true.
 * In development, sameSite: 'lax' and secure: false allows localhost cookie storage.
 */
const CUSTOMER_REFRESH_COOKIE = 'refreshToken';
const ADMIN_REFRESH_COOKIE = 'adminRefreshToken';

function sanitizeAuthResponse(result) {
  if (!result || typeof result !== 'object') return result;
  const copy = { ...result };
  if (copy.tokens && typeof copy.tokens === 'object') {
    const { refreshToken: _omitted, ...safeTokens } = copy.tokens;
    copy.tokens = safeTokens;
  }
  return copy;
}

function getCookieOptions() {
  const isProd = env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    path: '/api/v1/auth'
  };
}

function getClearCookieOptions() {
  const { maxAge, ...clearOpts } = getCookieOptions();
  return clearOpts;
}

export const register = asyncHandler(async (req, res) => {
  const result = await authService.register({
    ...req.body,
    req
  });

  if (result.tokens?.refreshToken) {
    res.cookie(CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }

  return ApiResponse.created(res, sanitizeAuthResponse(result), 'Registration successful');
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.login({
    email: req.body.email,
    password: req.body.password,
    req
  });

  const isAdminRole = result.user?.role === 'ADMIN' || result.user?.role === 'SUPER_ADMIN';
  if (result.tokens?.refreshToken) {
    res.cookie(
      isAdminRole ? ADMIN_REFRESH_COOKIE : CUSTOMER_REFRESH_COOKIE,
      result.tokens.refreshToken,
      getCookieOptions()
    );
  }

  return ApiResponse.success(res, sanitizeAuthResponse(result), 'Login successful');
});

export const adminLogin = asyncHandler(async (req, res) => {
  const result = await authService.login({
    email: req.body.email,
    password: req.body.password,
    expectedPurpose: 'ADMIN',
    req
  });

  if (result.tokens?.refreshToken) {
    res.cookie(ADMIN_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }

  return ApiResponse.success(res, sanitizeAuthResponse(result), 'Administrator login successful');
});

export const googleAuth = asyncHandler(async (req, res) => {
  const token = req.body.idToken || req.body.credential;
  const result = await authService.loginWithGoogle({
    idToken: token,
    req
  });

  if (result.tokens?.refreshToken) {
    res.cookie(CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }

  const message = result.isNewUser
    ? 'Customer account created and authenticated via Google'
    : 'Google authentication successful';

  return ApiResponse.success(res, sanitizeAuthResponse(result), message);
});

export const linkGoogle = asyncHandler(async (req, res) => {
  const token = req.body.idToken || req.body.credential;
  const result = await authService.linkGoogleAccount({
    userId: req.user._id,
    idToken: token,
    req
  });

  return ApiResponse.success(res, result, 'Google account successfully linked');
});

export const refreshToken = asyncHandler(async (req, res) => {
  const token = req.cookies?.[CUSTOMER_REFRESH_COOKIE] || req.body?.refreshToken;

  const result = await authService.refreshToken({
    refreshToken: token,
    expectedPurpose: 'CUSTOMER',
    req
  });

  if (result.tokens?.refreshToken) {
    res.cookie(CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }

  return ApiResponse.success(res, sanitizeAuthResponse(result), 'Token refreshed successfully');
});

export const adminRefreshToken = asyncHandler(async (req, res) => {
  const token = req.cookies?.[ADMIN_REFRESH_COOKIE] || req.body?.refreshToken;

  const result = await authService.refreshToken({
    refreshToken: token,
    expectedPurpose: 'ADMIN',
    req
  });

  if (result.tokens?.refreshToken) {
    res.cookie(ADMIN_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }

  return ApiResponse.success(res, sanitizeAuthResponse(result), 'Administrator token refreshed successfully');
});

export const logout = asyncHandler(async (req, res) => {
  const token = req.cookies?.[CUSTOMER_REFRESH_COOKIE] || req.body?.refreshToken;

  await authService.logout({
    refreshToken: token,
    userId: req.user && req.user.role === 'CUSTOMER' ? req.user._id : null,
    purpose: 'CUSTOMER'
  });

  res.clearCookie(CUSTOMER_REFRESH_COOKIE, getClearCookieOptions());

  return ApiResponse.success(res, { loggedOut: true }, 'Logged out successfully');
});

export const adminLogout = asyncHandler(async (req, res) => {
  const token = req.cookies?.[ADMIN_REFRESH_COOKIE] || req.body?.refreshToken;

  await authService.logout({
    refreshToken: token,
    userId: req.user && (req.user.role === 'ADMIN' || req.user.role === 'SUPER_ADMIN') ? req.user._id : null,
    purpose: 'ADMIN'
  });

  res.clearCookie(ADMIN_REFRESH_COOKIE, getClearCookieOptions());

  return ApiResponse.success(res, { loggedOut: true }, 'Administrator logged out successfully');
});

export const getMe = asyncHandler(async (req, res) => {
  const profile = await authService.getProfile(req.user._id);
  return ApiResponse.success(res, profile, 'User profile retrieved');
});

export const updateMe = asyncHandler(async (req, res) => {
  const profile = await authService.updateProfile(req.user._id, req.body, req);
  return ApiResponse.success(res, profile, 'Profile updated successfully');
});

export const verifyEmail = asyncHandler(async (req, res) => {
  const result = await authService.verifyEmail({
    token: req.body.token,
    req
  });
  return ApiResponse.success(res, result, 'Email verified successfully');
});

export const resendVerification = asyncHandler(async (req, res) => {
  const result = await authService.resendVerification({
    email: req.body.email
  });
  return ApiResponse.success(res, result, result.message);
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const result = await authService.forgotPassword({
    email: req.body.email
  });
  return ApiResponse.success(res, result, result.message);
});

export const resetPassword = asyncHandler(async (req, res) => {
  const result = await authService.resetPassword({
    token: req.body.token,
    newPassword: req.body.newPassword,
    req
  });
  // Clear any existing session cookie
  res.clearCookie('refreshToken', getClearCookieOptions());
  return ApiResponse.success(res, result, 'Password reset successfully');
});

export const changeEmail = asyncHandler(async (req, res) => {
  const result = await authService.changeEmail({
    userId: req.user._id,
    newEmail: req.body.newEmail,
    verificationToken: req.body.verificationToken,
    password: req.body.password,
    currentEmailVerificationToken: req.body.currentEmailVerificationToken,
    googleIdToken: req.body.googleIdToken,
    req
  });
  if (result.tokens?.refreshToken) {
    res.cookie(CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, getCookieOptions());
  }
  return ApiResponse.success(res, sanitizeAuthResponse(result), 'Email address updated and verified successfully');
});

export const sendVerificationOtp = asyncHandler(async (req, res) => {
  const { target, type, purpose, checkoutSessionId, serviceType } = req.body;
  const result = await verificationService.sendOtp({
    target,
    type,
    purpose,
    checkoutSessionId,
    serviceType,
    currentUser: req.user || null
  });
  return ApiResponse.success(res, result, result.message);
});

export const verifyOtp = asyncHandler(async (req, res) => {
  const {
    target,
    type,
    code,
    purpose,
    checkoutSessionId,
    serviceType,
    applicantName,
    contactName,
    applicantPhone,
    applicantEmail,
    isThirdPartyBooking
  } = req.body;

  const result = await verificationService.verifyOtp({
    target,
    type,
    code,
    purpose,
    checkoutSessionId,
    serviceType,
    applicantName,
    contactName,
    applicantPhone,
    applicantEmail,
    isThirdPartyBooking,
    currentUser: req.user || null,
    req
  });

  if (result.session?.tokens?.refreshToken) {
    res.cookie('refreshToken', result.session.tokens.refreshToken, getCookieOptions());
  }

  const responsePayload = {
    success: result.success,
    isVerified: result.isVerified,
    target: result.target,
    type: result.type,
    purpose: result.purpose,
    serviceType: result.serviceType || '',
    verificationToken: result.verificationToken
  };

  if (result.session) {
    responsePayload.user = result.session.user;
    responsePayload.isNewUser = Boolean(result.session.isNewUser);
    responsePayload.sessionEstablished = true;
    if (result.session.tokens?.accessToken) {
      responsePayload.tokens = {
        accessToken: result.session.tokens.accessToken,
        expiresIn: result.session.tokens.expiresIn
      };
    }
  }

  return ApiResponse.success(res, responsePayload, result.message);
});

export const checkVerificationStatus = asyncHandler(async (req, res) => {
  const { target, type, verificationToken } = req.body;
  const result = await verificationService.checkVerificationStatus({
    target,
    type,
    verificationToken
  });
  return ApiResponse.success(res, result, 'Verification status retrieved');
});

export default {
  register,
  login,
  adminLogin,
  googleAuth,
  linkGoogle,
  refreshToken,
  adminRefreshToken,
  logout,
  adminLogout,
  getMe,
  updateMe,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  sendVerificationOtp,
  verifyOtp,
  checkVerificationStatus,
  changeEmail
};
