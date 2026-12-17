import rateLimit from 'express-rate-limit';
import { env } from '../config/environment.js';

export const standardLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP. Please try again later.',
    errors: []
  }
});

// Stricter limiter for sensitive auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 30, // 30 attempts per 15 mins
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again after 15 minutes.',
    errors: []
  }
});

// Dedicated limiter for refresh token rotation
export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 60, // 60 refresh requests per 15 mins
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many token refresh attempts. Please try again after 15 minutes.',
    errors: []
  }
});

// Dedicated limiter for guest application claim to prevent reference enumeration
export const claimLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 15, // 15 claim attempts per 15 mins
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many claim attempts. Please try again after 15 minutes.',
    errors: []
  }
});

// Dedicated limiter for payment initialization and verification
export const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 40, // 40 payment actions per 15 mins
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many payment requests from this IP. Please try again after 15 minutes.',
    errors: []
  }
});

// Stricter limiter for OTP dispatch & verification
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 20, // 20 OTP actions per 15 mins per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many OTP requests. Please wait before trying again.',
    errors: []
  }
});

// Dedicated limiter for document & passport OCR uploads to protect memory & R2
export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 45, // 45 uploads per 15 mins per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many document uploads from this IP. Please try again later.',
    errors: []
  }
});

// Dedicated limiter for private hosted testing unlock endpoint
export const hostedTestUnlockLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 10, // 10 attempts per 15 mins per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many testing access attempts. Please wait 15 minutes before trying again.',
    errors: []
  }
});

export default { standardLimiter, authLimiter, refreshLimiter, claimLimiter, paymentLimiter, otpLimiter, uploadLimiter, hostedTestUnlockLimiter };
