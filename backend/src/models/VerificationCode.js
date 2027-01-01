import mongoose from 'mongoose';

const verificationCodeSchema = new mongoose.Schema(
  {
    target: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    type: {
      type: String,
      required: true,
      enum: ['EMAIL', 'PHONE'],
      index: true
    },
    codeHash: {
      type: String,
      required: true
    },
    verificationToken: {
      type: String,
      default: '',
      index: true
    },
    status: {
      type: String,
      enum: ['PENDING', 'VERIFIED', 'FINALIZING', 'EXPIRED', 'MAX_ATTEMPTS', 'CONSUMED'],
      default: 'PENDING'
    },
    attempts: {
      type: Number,
      default: 0
    },
    lastSentAt: {
      type: Date,
      default: Date.now
    },
    windowStartedAt: {
      type: Date,
      default: Date.now
    },
    sendCountInWindow: {
      type: Number,
      default: 0
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: '2h' } // Automatically purge after 2 hours
    },
    verifiedAt: {
      type: Date,
      default: null
    },
    finalizingAt: {
      type: Date,
      default: null
    },
    finalizingOwnerToken: {
      type: String,
      default: ''
    },
    purpose: {
      type: String,
      enum: ['GENERAL', 'REGISTER_OTP', 'LOGIN_OTP', 'CHECKOUT_OTP', 'EMAIL_CHANGE_OTP', 'EMAIL_CHANGE_CURRENT_OTP', 'PROFILE_VERIFY', 'CLAIM_OTP'],
      default: 'GENERAL',
      index: true
    },
    serviceType: {
      type: String,
      enum: ['', 'VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'],
      default: ''
    },
    checkoutSessionId: {
      type: String,
      default: '',
      trim: true
    },
    hostedTestSimulated: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

verificationCodeSchema.index({ target: 1, type: 1, lastSentAt: -1 });
verificationCodeSchema.index(
  { target: 1, type: 1, purpose: 1, serviceType: 1, checkoutSessionId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] }
    }
  }
);

export const VerificationCode = mongoose.model('VerificationCode', verificationCodeSchema);
export default VerificationCode;
