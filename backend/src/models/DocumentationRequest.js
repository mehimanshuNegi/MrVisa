import mongoose from 'mongoose';

const requestedDocumentSchema = new mongoose.Schema(
  {
    documentType: {
      type: String,
      required: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    originalFilename: {
      type: String,
      trim: true
    },
    storageKey: {
      type: String,
      required: true,
      trim: true
    },
    mimeType: {
      type: String,
      default: 'application/pdf'
    },
    fileSize: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: ['PENDING', 'VERIFIED', 'REJECTED'],
      default: 'PENDING'
    }
  },
  { _id: true }
);

const documentationRequestSchema = new mongoose.Schema(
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
      ref: 'DocumentationService',
      default: null,
      index: true
    },
    serviceTitle: {
      type: String,
      required: true,
      trim: true
    },
    serviceSlug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true
    },
    applicant: {
      name: {
        type: String,
        required: [true, 'Applicant name is required'],
        trim: true
      },
      email: {
        type: String,
        default: '',
        trim: true,
        lowercase: true
      },
      phone: {
        type: String,
        required: [true, 'Applicant phone is required'],
        trim: true
      }
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    documents: {
      type: [requestedDocumentSchema],
      default: []
    },
    requirementsSnapshot: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    price: {
      type: Number,
      default: 0,
      min: 0
    },
    governmentFee: {
      type: Number,
      default: 0,
      min: 0
    },
    serviceFee: {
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
        'PENDING',
        'IN_REVIEW',
        'ACTION_REQUIRED',
        'ADDITIONAL_INFORMATION_REQUIRED',
        'PROCESSING',
        'COMPLETED',
        'REJECTED',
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
      transform: (_, ret) => {
        ret.id = ret._id.toString();
        ret.referenceNumber = ret.referenceNumber || ret.requestId;
        delete ret.paymentLocks;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const DocumentationRequest = mongoose.model('DocumentationRequest', documentationRequestSchema);
export default DocumentationRequest;
