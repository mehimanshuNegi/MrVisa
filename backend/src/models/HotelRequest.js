import mongoose from 'mongoose';
import { HOTEL_REQUEST_STATUS, PAYMENT_STATUS } from '../constants/statuses.js';

const hotelRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true
    },
    referenceNumber: {
      type: String,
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
    service: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HotelService',
      required: true
    },
    serviceTitle: {
      type: String,
      required: true,
      trim: true
    },
    destinationCity: {
      type: String,
      required: [true, 'Destination city is required'],
      trim: true
    },
    checkInDate: {
      type: String,
      required: [true, 'Check-in date is required'],
      trim: true
    },
    checkOutDate: {
      type: String,
      required: [true, 'Check-out date is required'],
      trim: true
    },
    guests: {
      type: Number,
      required: true,
      min: 1
    },
    rooms: {
      type: Number,
      required: true,
      min: 1
    },
    guestNames: {
      type: [String],
      default: []
    },
    accommodationPreferences: {
      type: String,
      default: '',
      trim: true
    },
    contact: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true },
      email: { type: String, default: '', trim: true, lowercase: true }
    },
    notes: {
      type: String,
      default: '',
      trim: true
    },
    pricingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    paymentStatus: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.PENDING,
      index: true
    },
    status: {
      type: String,
      enum: Object.values(HOTEL_REQUEST_STATUS),
      default: HOTEL_REQUEST_STATUS.PENDING_PAYMENT,
      index: true
    },
    deliverables: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    paymentLocks: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({})
    },
    adminNotes: {
      type: String,
      default: '',
      trim: true
    },
    checkoutSessionId: {
      type: String,
      default: '',
      trim: true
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
      transform: (_, ret, options = {}) => {
        const isAdmin = options?.isAdmin === true || options?.role === 'ADMIN' || options?.role === 'SUPER_ADMIN';
        ret.id = ret._id.toString();
        ret.referenceNumber = ret.referenceNumber || ret.requestId;
        delete ret.paymentLocks;
        delete ret.__v;
        if (!isAdmin) {
          delete ret.adminNotes;
          delete ret.checkoutSessionId;
        }
        return ret;
      }
    }
  }
);

export const HotelRequest = mongoose.model('HotelRequest', hotelRequestSchema);
export default HotelRequest;
