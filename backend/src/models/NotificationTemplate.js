import mongoose from 'mongoose';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_SERVICES,
  DLT_APPROVAL_STATUS
} from '../constants/notifications.js';

const templateVersionEntrySchema = new mongoose.Schema(
  {
    version: { type: Number, required: true },
    emailSubject: { type: String, default: '' },
    emailHeading: { type: String, default: '' },
    emailBodyHtml: { type: String, default: '' },
    smsDraftContent: { type: String, default: '' },
    smsApprovedContent: { type: String, default: '' },
    dltTemplateId: { type: String, default: '' },
    dltSenderId: { type: String, default: '' },
    dltApprovalStatus: { type: String, default: DLT_APPROVAL_STATUS.DRAFT },
    updatedBy: { type: String, default: '' },
    changeNote: { type: String, default: '' },
    savedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const notificationTemplateSchema = new mongoose.Schema(
  {
    event: {
      type: String,
      enum: Object.values(NOTIFICATION_EVENTS),
      required: true
    },
    serviceType: {
      type: String,
      enum: Object.values(NOTIFICATION_SERVICES),
      default: NOTIFICATION_SERVICES.ALL
    },
    channel: {
      type: String,
      enum: Object.values(NOTIFICATION_CHANNELS),
      required: true
    },
    emailSubject: { type: String, trim: true, default: '' },
    emailHeading: { type: String, trim: true, default: '' },
    emailBodyHtml: { type: String, default: '' },
    smsDraftContent: { type: String, trim: true, default: '' },
    smsApprovedContent: { type: String, trim: true, default: '' },
    dltTemplateId: { type: String, trim: true, default: '' },
    dltSenderId: { type: String, trim: true, default: '' },
    dltApprovalStatus: {
      type: String,
      enum: Object.values(DLT_APPROVAL_STATUS),
      default: DLT_APPROVAL_STATUS.DRAFT
    },
    isEnabled: { type: Boolean, default: true },
    version: { type: Number, default: 1, min: 1 },
    versionHistory: { type: [templateVersionEntrySchema], default: [] },
    updatedBy: { type: String, default: '' }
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
notificationTemplateSchema.index(
  { event: 1, serviceType: 1, channel: 1 },
  { unique: true, name: 'event_1_serviceType_1_channel_1' }
);

export const NotificationTemplate = mongoose.model('NotificationTemplate', notificationTemplateSchema);
export default NotificationTemplate;
