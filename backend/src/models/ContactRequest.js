import mongoose from 'mongoose';
import { CONTACT_STATUS } from '../constants/statuses.js';

const contactRequestSchema = new mongoose.Schema(
  {
    referenceNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true
    },
    phone: {
      type: String,
      default: '',
      trim: true
    },
    subject: {
      type: String,
      default: 'General Inquiry',
      trim: true
    },
    serviceCategory: {
      type: String,
      default: 'VISA',
      trim: true
    },
    country: {
      type: String,
      default: '',
      trim: true
    },
    applicationReference: {
      type: String,
      default: '',
      uppercase: true,
      trim: true
    },
    message: {
      type: String,
      required: [true, 'Message is required'],
      trim: true
    },
    status: {
      type: String,
      enum: Object.values(CONTACT_STATUS),
      default: CONTACT_STATUS.OPEN,
      index: true
    },
    adminNotes: {
      type: String,
      default: '',
      trim: true
    },
    emailNotificationStatus: {
      type: String,
      enum: ['SENT', 'UNAVAILABLE', 'FAILED'],
      default: 'UNAVAILABLE'
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_, ret) => {
        ret.id = ret._id.toString();
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const ContactRequest = mongoose.model('ContactRequest', contactRequestSchema);
export default ContactRequest;
