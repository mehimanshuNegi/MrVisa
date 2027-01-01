import Joi from 'joi';
import { validateName } from '../utils/nameValidator.js';
import { validateEmail } from '../utils/emailValidator.js';

const nameValidatorCustom = (value, helpers) => {
  const result = validateName(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

const emailValidatorCustom = (value, helpers) => {
  if (!value) return value;
  const result = validateEmail(value);
  if (!result.isValid) {
    return helpers.message(result.error);
  }
  return result.normalized;
};

export const registerSchema = Joi.object({
  name: Joi.string().trim().custom(nameValidatorCustom).required().messages({
    'string.empty': 'Full name cannot be empty',
    'any.required': 'Name is required'
  }),
  email: Joi.string().trim().custom(emailValidatorCustom).required().messages({
    'any.required': 'Email is required'
  }),
  phone: Joi.string().trim().allow('').optional(),
  password: Joi.string().min(8).max(128).required().messages({
    'string.min': 'Password must be at least 8 characters long',
    'string.max': 'Password cannot exceed 128 characters',
    'any.required': 'Password is required'
  }),
  confirmPassword: Joi.string().valid(Joi.ref('password')).optional().messages({
    'any.only': 'Passwords do not match'
  }),
  verificationToken: Joi.string().trim().required().messages({
    'any.required': 'Please verify your email address with the 6-digit code before creating an account.',
    'string.empty': 'Please verify your email address with the 6-digit code before creating an account.'
  }),
  nationality: Joi.string().trim().default('Indian')
  // Note: 'role' is intentionally omitted to prevent role escalation on registration
}).options({ stripUnknown: true });

export const loginSchema = Joi.object({
  email: Joi.string().trim().custom(emailValidatorCustom).required().messages({
    'any.required': 'Email is required'
  }),
  password: Joi.string().required().messages({
    'any.required': 'Password is required'
  })
});

export const googleAuthSchema = Joi.object({
  idToken: Joi.string().trim().optional(),
  credential: Joi.string().trim().optional()
}).or('idToken', 'credential').messages({
  'object.missing': 'Google ID token (idToken or credential) is required'
});

export const refreshTokenSchema = Joi.object({
  refreshToken: Joi.string().allow('').optional()
});

export const updateProfileSchema = Joi.object({
  name: Joi.string().trim().custom(nameValidatorCustom).optional(),
  firstName: Joi.string().trim().custom(nameValidatorCustom).allow('').optional(),
  lastName: Joi.string().trim().custom(nameValidatorCustom).allow('').optional(),
  email: Joi.string().email().lowercase().trim().optional(),
  phone: Joi.string().trim().allow('').optional(),
  nationality: Joi.string().trim().allow('').optional(),
  countryOfResidence: Joi.string().trim().allow('').optional(),
  passportNumber: Joi.string().trim().allow('').uppercase().optional()
}).options({ stripUnknown: true });

export const verifyEmailSchema = Joi.object({
  token: Joi.string().trim().required().messages({
    'any.required': 'Verification token is required',
    'string.empty': 'Verification token cannot be empty'
  })
});

export const resendVerificationSchema = Joi.object({
  email: Joi.string().email().lowercase().trim().required().messages({
    'string.email': 'Please provide a valid email address',
    'any.required': 'Email is required'
  })
});

export const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().lowercase().trim().required().messages({
    'string.email': 'Please provide a valid email address',
    'any.required': 'Email is required'
  })
});

export const resetPasswordSchema = Joi.object({
  token: Joi.string().trim().required().messages({
    'any.required': 'Reset token is required',
    'string.empty': 'Reset token cannot be empty'
  }),
  newPassword: Joi.string().min(8).max(128).required().messages({
    'string.min': 'New password must be at least 8 characters long',
    'any.required': 'New password is required'
  }),
  confirmPassword: Joi.string().valid(Joi.ref('newPassword')).optional().messages({
    'any.only': 'Passwords do not match'
  })
}).options({ stripUnknown: true });

export const sendOtpSchema = Joi.object({
  target: Joi.string().trim().required().messages({
    'any.required': 'Email address is required'
  }),
  type: Joi.string().trim().uppercase().valid('EMAIL', 'PHONE').default('EMAIL'),
  purpose: Joi.string()
    .trim()
    .uppercase()
    .valid('GENERAL', 'REGISTER_OTP', 'LOGIN_OTP', 'CHECKOUT_OTP', 'EMAIL_CHANGE_OTP', 'EMAIL_CHANGE_CURRENT_OTP', 'PROFILE_VERIFY', 'CLAIM_OTP')
    .default('GENERAL'),
  checkoutSessionId: Joi.string().trim().max(128).allow('').optional(),
  serviceType: Joi.string().trim().uppercase().valid('', 'VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL').default('').optional()
}).options({ stripUnknown: true });

export const verifyOtpSchema = Joi.object({
  target: Joi.string().trim().required(),
  type: Joi.string().trim().uppercase().valid('EMAIL', 'PHONE').default('EMAIL'),
  code: Joi.string().trim().pattern(/^\d{6}$/).required().messages({
    'string.pattern.base': 'Verification code must be a 6-digit number'
  }),
  purpose: Joi.string()
    .trim()
    .uppercase()
    .valid('GENERAL', 'REGISTER_OTP', 'LOGIN_OTP', 'CHECKOUT_OTP', 'EMAIL_CHANGE_OTP', 'EMAIL_CHANGE_CURRENT_OTP', 'PROFILE_VERIFY', 'CLAIM_OTP')
    .default('GENERAL'),
  checkoutSessionId: Joi.string().trim().max(128).allow('').optional(),
  serviceType: Joi.string().trim().uppercase().valid('', 'VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL').default('').optional(),
  applicantName: Joi.string().trim().max(100).allow('').optional(),
  contactName: Joi.string().trim().max(100).allow('').optional(),
  applicantPhone: Joi.string().trim().max(32).allow('').optional(),
  applicantEmail: Joi.string().trim().max(150).allow('').optional(),
  isThirdPartyBooking: Joi.boolean().optional()
}).options({ stripUnknown: true });

export const verificationStatusSchema = Joi.object({
  target: Joi.string().trim().required(),
  type: Joi.string().trim().uppercase().valid('EMAIL', 'PHONE').default('EMAIL'),
  verificationToken: Joi.string().trim().required()
}).options({ stripUnknown: true });

export const changeEmailSchema = Joi.object({
  newEmail: Joi.string().trim().custom(emailValidatorCustom).required().messages({
    'any.required': 'New email address is required'
  }),
  verificationToken: Joi.string().trim().required().messages({
    'any.required': 'Please verify your new email address with the 6-digit code first.'
  }),
  password: Joi.string().allow('').optional(),
  currentEmailVerificationToken: Joi.string().trim().allow('').optional(),
  googleIdToken: Joi.string().trim().allow('').optional()
}).options({ stripUnknown: true });

export default {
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
};
