import mongoose from 'mongoose';

const requestedDocumentSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null
    },
    requirementKey: {
      type: String,
      trim: true,
      default: ''
    },
    correctionRequestId: {
      type: String,
      trim: true,
      default: ''
    },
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
      enum: ['PENDING', 'VERIFIED', 'NEEDS_REUPLOAD', 'REJECTED'],
      default: 'PENDING'
    },
    isSuperseded: {
      type: Boolean,
      default: false
    },
    supersededBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null
    },
    uploadedAt: {
      type: Date,
      default: Date.now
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
    detailsMasked: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    sensitiveDetailsEncrypted: {
      type: String,
      default: '',
      select: false
    },
    documents: {
      type: [requestedDocumentSchema],
      default: []
    },
    requirementsSnapshot: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    configVersionSnapshot: {
      type: Number,
      default: 1
    },
    sectionsSnapshot: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    legalConsent: {
      type: mongoose.Schema.Types.Mixed,
      default: null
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
      transform: (_, ret, options = {}) => {
        const isAdmin = options?.isAdmin === true || options?.role === 'ADMIN' || options?.role === 'SUPER_ADMIN';
        ret.id = ret._id.toString();
        ret.referenceNumber = ret.referenceNumber || ret.requestId;
        delete ret.paymentLocks;
        delete ret.sensitiveDetailsEncrypted;
        delete ret.__v;
        if (!isAdmin) {
          delete ret.adminNotes;
          delete ret.checkoutSessionId;
          delete ret.detailsForStaff;
          if (ret.detailsMasked && typeof ret.detailsMasked === 'object' && Object.keys(ret.detailsMasked).length > 0) {
            ret.details = ret.detailsMasked;
          }
          if (Array.isArray(ret.documents)) {
            ret.documents = ret.documents.map((d) => {
              if (!d || typeof d !== 'object') return d;
              const copy = { ...d };
              delete copy.storageKey;
              return copy;
            });
          }
          if (Array.isArray(ret.timeline)) {
            const SAFE_FIXED_NOTE_RE = /^(Order created, awaiting payment|Submitted \(no fee due\)|Customer (submitted|uploaded) |Deliverable PDF uploaded \()/i;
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

documentationRequestSchema.index(
  { customer: 1, checkoutSessionId: 1 },
  {
    unique: true,
    name: 'customer_1_checkoutSessionId_1',
    partialFilterExpression: {
      checkoutSessionId: { $type: 'string', $gt: '' },
      isDeleted: false
    }
  }
);

export const DocumentationRequest = mongoose.model('DocumentationRequest', documentationRequestSchema);
export default DocumentationRequest;
