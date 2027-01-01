import { Router } from 'express';
import {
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
} from '../controllers/auth.controller.js';
import { authenticate, optionalAuthenticate } from '../middleware/auth.middleware.js';
import { authLimiter, refreshLimiter, otpLimiter } from '../middleware/rateLimiter.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
  refreshTokenSchema,
  updateProfileSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  sendOtpSchema,
  verifyOtpSchema,
  verificationStatusSchema,
  changeEmailSchema
} from '../validators/auth.validator.js';

const router = Router();

// 1. Customer & Isolated Admin Authentication
router.post('/register', authLimiter, validate(registerSchema), register);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/admin/login', authLimiter, validate(loginSchema), adminLogin);
router.post('/google', authLimiter, validate(googleAuthSchema), googleAuth);
router.post('/google/link', authLimiter, authenticate, validate(googleAuthSchema), linkGoogle);
router.post('/refresh', refreshLimiter, validate(refreshTokenSchema), refreshToken);
router.post('/admin/refresh', refreshLimiter, validate(refreshTokenSchema), adminRefreshToken);
router.post('/logout', optionalAuthenticate, logout);
router.post('/admin/logout', optionalAuthenticate, adminLogout);

// 2. Customer Profile
router.get('/me', authenticate, getMe);
router.patch('/me', authenticate, validate(updateProfileSchema), updateMe);
router.put('/me', authenticate, validate(updateProfileSchema), updateMe);
router.post('/email/change', authLimiter, authenticate, validate(changeEmailSchema), changeEmail);

// 3. Email Verification
router.post('/verify-email', authLimiter, validate(verifyEmailSchema), verifyEmail);
router.post('/resend-verification', authLimiter, validate(resendVerificationSchema), resendVerification);

// 4. Password Recovery & Reset
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), resetPassword);

// 5. Real-Time Email Verification (Protected OTP Pipeline)
router.post('/verification/send-otp', otpLimiter, optionalAuthenticate, validate(sendOtpSchema), sendVerificationOtp);
router.post('/verification/verify-otp', otpLimiter, optionalAuthenticate, validate(verifyOtpSchema), verifyOtp);
router.post('/verification/status', otpLimiter, validate(verificationStatusSchema), checkVerificationStatus);

// Aliases for profile routes
router.get('/profile', authenticate, getMe);
router.patch('/profile', authenticate, validate(updateProfileSchema), updateMe);
router.put('/profile', authenticate, validate(updateProfileSchema), updateMe);

export default router;
