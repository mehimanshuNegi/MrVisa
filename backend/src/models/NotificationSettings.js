import mongoose from 'mongoose';
import { NOTIFICATION_EVENTS } from '../constants/notifications.js';

const automationRuleSchema = new mongoose.Schema(
  {
    event: {
      type: String,
      enum: Object.values(NOTIFICATION_EVENTS),
      required: true
    },
    emailEnabled: { type: Boolean, default: true },
    smsEnabled: { type: Boolean, default: false }
  },
  { _id: false }
);

const notificationSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      trim: true
    },
    deliveryMode: {
      type: String,
      enum: ['SIMULATION', 'LIVE'],
      default: 'SIMULATION'
    },
    automationRules: {
      type: [automationRuleSchema],
      default: []
    },
    updatedBy: {
      type: String,
      default: ''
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

// Index specification documented for separate Atlas migration approval:
notificationSettingsSchema.index({ key: 1 }, { unique: true, name: 'key_1' });

export const NotificationSettings = mongoose.model('NotificationSettings', notificationSettingsSchema);
export default NotificationSettings;
