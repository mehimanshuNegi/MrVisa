import mongoose from 'mongoose';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_SERVICES,
  NOTIFICATION_DELIVERY_STATUS
} from '../constants/notifications.js';

const notificationLogSchema = new mongoose.Schema(
  {
    idempotencyKey: {
      type: String,
      required: true,
      trim: true
    },
    event: {
      type: String,
      enum: Object.values(NOTIFICATION_EVENTS),
      required: true
    },
    serviceType: {
      type: String,
      enum: Object.values(NOTIFICATION_SERVICES),
      default: NOTIFICATION_SERVICES.VISA
    },
    channel: {
      type: String,
      enum: Object.values(NOTIFICATION_CHANNELS),
      required: true
    },
    resourceType: { type: String, trim: true, default: '' },
    resourceId: { type: String, trim: true, default: '' },
    applicationRef: { type: String, trim: true, default: '' },
    recipientMasked: { type: String, trim: true, default: '' },
    provider: { type: String, trim: true, default: 'SIMULATION' },
    templateVersion: { type: Number, default: 1 },
    dltTemplateIdUsed: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: Object.values(NOTIFICATION_DELIVERY_STATUS),
      default: NOTIFICATION_DELIVERY_STATUS.PENDING
    },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 3, min: 1 },
    lastAttemptAt: { type: Date, default: null },
    nextRetryAt: { type: Date, default: null },
    processingLockedUntil: { type: Date, default: null },
    workerId: { type: String, trim: true, default: '' },
    deliveryModeSnapshot: {
      type: String,
      enum: ['SIMULATION', 'LIVE'],
      default: 'SIMULATION'
    },
    providerMessageId: { type: String, trim: true, default: '' },
    failureReason: { type: String, trim: true, default: '' },
    isRetryable: { type: Boolean, default: false },
    // Strictly sanitized allowlisted vars only (no OTP, passport, financial, or private URLs)
    safePayload: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({})
    }
  },
  {
    timestamps: true,
    autoIndex: false,
    bufferCommands: false,
    toJSON: {
      transform(_, ret) {
        ret.id = ret._id?.toString();
        delete ret.__v;
        return ret;
      }
    }
  }
);

// Index specifications documented for separate Atlas migration approval:
notificationLogSchema.index({ idempotencyKey: 1 }, { unique: true, name: 'idempotencyKey_1' });
notificationLogSchema.index({ createdAt: -1 }, { name: 'createdAt_-1' });
notificationLogSchema.index({ applicationRef: 1, createdAt: -1 }, { name: 'applicationRef_1_createdAt_-1' });
notificationLogSchema.index({ status: 1, isRetryable: 1 }, { name: 'status_1_isRetryable_1' });
notificationLogSchema.index(
  { status: 1, isRetryable: 1, nextRetryAt: 1, processingLockedUntil: 1 },
  { name: 'retry_queue_poll_idx' }
);

export const NotificationLog = mongoose.model('NotificationLog', notificationLogSchema);
export default NotificationLog;
