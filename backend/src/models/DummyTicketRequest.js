import mongoose from 'mongoose';

const travellerSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      enum: ['Mr', 'Mrs', 'Ms', 'Master'],
      default: 'Mr',
      trim: true
    },
    firstName: {
      type: String,
      required: [true, 'Traveller first name is required'],
      trim: true
    },
    lastName: {
      type: String,
      required: [true, 'Traveller last name is required'],
      trim: true
    },
    dateOfBirth: {
      type: String,
      default: '',
      trim: true
    },
    nationality: {
      type: String,
      default: 'Indian',
      trim: true
    }
  },
  { _id: true }
);

const dummyTicketRequestSchema = new mongoose.Schema(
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
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    checkoutSessionId: {
      type: String,
      trim: true,
      default: '',
      index: true
    },
    service: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DummyTicketService',
      default: null
    },
    serviceSlug: {
      type: String,
      trim: true,
      lowercase: true,
      default: ''
    },
    serviceTitle: {
      type: String,
      default: 'Flight Reservation Assistance',
      trim: true
    },
    tripType: {
      type: String,
      enum: ['One Way', 'Return', 'Multi-City'],
      default: 'One Way',
      required: true
    },
    travellers: {
      type: [travellerSchema],
      validate: [
        (val) => Array.isArray(val) && val.length > 0,
        'At least one traveller is required'
      ]
    },
    contact: {
      dialCode: {
        type: String,
        default: '+91',
        trim: true
      },
      phone: {
        type: String,
        required: [true, 'Contact phone number is required'],
        trim: true
      },
      email: {
        type: String,
        default: '',
        trim: true,
        lowercase: true
      }
    },
    flight: {
      from: {
        type: String,
        required: [true, 'Origin departure city/airport is required'],
        trim: true
      },
      fromIata: {
        type: String,
        default: '',
        uppercase: true,
        trim: true
      },
      to: {
        type: String,
        required: [true, 'Destination arrival city/airport is required'],
        trim: true
      },
      toIata: {
        type: String,
        default: '',
        uppercase: true,
        trim: true
      },
      departureDate: {
        type: String,
        required: [true, 'Departure date is required'],
        trim: true
      },
      returnDate: {
        type: String,
        default: '',
        trim: true
      },
      segments: {
        type: [mongoose.Schema.Types.Mixed],
        default: []
      }
    },
    purpose: {
      type: String,
      default: 'Visa Application',
      trim: true
    },
    message: {
      type: String,
      default: '',
      trim: true
    },
    requiredDate: {
      type: String,
      default: '',
      trim: true
    },
    deliveryMethod: {
      type: String,
      enum: ['WhatsApp', 'Email', 'Both'],
      default: 'WhatsApp'
    },
    price: {
      type: Number,
      default: 0,
      min: 0
    },
    totalAmount: {
      type: Number,
      default: 0,
      min: 0
    },
    pricingSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    paymentStatus: {
      type: String,
      enum: ['PENDING', 'SUCCESS', 'NO_PAYMENT_REQUIRED', 'FAILED', 'REFUNDED'],
      default: 'PENDING',
      index: true
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    status: {
      type: String,
      enum: [
        'PENDING_PAYMENT',
        'New',
        'In Progress',
        'Under Review',
        'ACTION_REQUIRED',
        'Additional Information Required',
        'Processing',
        'Ready',
        'Completed',
        'COMPLETED',
        'Cancelled',
        'CANCELLED'
      ],
      default: 'PENDING_PAYMENT',
      index: true
    },
    requiredAction: {
      type: String,
      default: 'NONE',
      trim: true
    },
    adminMessage: {
      type: String,
      default: '',
      trim: true
    },
    correctionRequests: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    deliverables: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    paymentLocks: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({})
    },
    timeline: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    adminNotes: {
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
        const effectiveAmount = ret.totalAmount ?? ret.price ?? 0;
        ret.formattedPrice = `₹${Number(effectiveAmount).toLocaleString('en-IN')}`;
        ret.route = `${ret.flight?.from || ''} → ${ret.flight?.to || ''}`;
        delete ret.paymentLocks;
        delete ret.__v;
        if (!isAdmin) {
          delete ret.adminNotes;
          delete ret.checkoutSessionId;
          if (Array.isArray(ret.timeline)) {
            const SAFE_FIXED_NOTE_RE = /^(Order created, awaiting payment|Submitted \(no fee due\)|Customer submitted supporting correction document|Deliverable itinerary uploaded \()/i;
            ret.timeline = ret.timeline.map((entry) => {
              if (!entry || typeof entry !== 'object') return entry;
              const safeStatus = entry.status || 'updated';
              const hasSafeProvenance =
                entry.source === 'CUSTOMER_VISIBLE' ||
                (typeof entry.note === 'string' && SAFE_FIXED_NOTE_RE.test(entry.note.trim()));
              return {
                status: safeStatus,
                note: hasSafeProvenance ? String(entry.note || '') : `Status updated to ${safeStatus}`,
                updatedAt: entry.updatedAt || null
              };
            });
          }
        }
        return ret;
      }
    }
  }
);

dummyTicketRequestSchema.index({ createdAt: -1 });

export const DummyTicketRequest = mongoose.model('DummyTicketRequest', dummyTicketRequestSchema);
export default DummyTicketRequest;
