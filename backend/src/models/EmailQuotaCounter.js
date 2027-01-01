import mongoose from 'mongoose';

const emailQuotaCounterSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true
    },
    period: {
      type: String,
      enum: ['DAY', 'MONTH'],
      required: true
    },
    totalSent: {
      type: Number,
      default: 0,
      min: 0
    },
    authSent: {
      type: Number,
      default: 0,
      min: 0
    },
    notificationSent: {
      type: Number,
      default: 0,
      min: 0
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    collection: 'emailquotacounters',
    timestamps: true,
    autoIndex: false,
    autoCreate: false
  }
);

// Explicit index metadata matching upgradeEmailFirstProdTransition.js
emailQuotaCounterSchema.index({ key: 1 }, { name: 'key_1', unique: true });
emailQuotaCounterSchema.index({ expiresAt: 1 }, { name: 'expiresAt_1', expireAfterSeconds: 0 });

export const EmailQuotaCounter = mongoose.model('EmailQuotaCounter', emailQuotaCounterSchema);
export default EmailQuotaCounter;
