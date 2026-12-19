import mongoose from 'mongoose';
import {
  APPLICATION_STATUS,
  REQUIRED_ACTION,
  PAYMENT_STATUS,
  CORRECTION_REQUEST_STATUS,
  CORRECTION_TARGET_TYPE,
  ISSUANCE_OUTCOME
} from '../constants/statuses.js';

const travellerSchema = new mongoose.Schema(
  {
    travellerId: {
      type: String,
      required: true,
      default: () => `trav_${Math.random().toString(36).substr(2, 9)}`
    },
    firstName: {
      type: String,
      trim: true,
      default: ''
    },
    lastName: {
      type: String,
      trim: true,
      default: ''
    },
    name: {
      type: String,
      trim: true,
      required: true
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: ''
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    passportNumber: {
      type: String,
      trim: true,
      default: ''
    },
    placeOfIssue: {
      type: String,
      trim: true,
      default: ''
    },
    issueDate: {
      type: String,
      trim: true,
      default: ''
    },
    expiryDate: {
      type: String,
      trim: true,
      default: ''
    },
    nationality: {
      type: String,
      trim: true,
      default: 'Indian'
    },
    dob: {
      type: String,
      trim: true,
      default: ''
    },
    gender: {
      type: String,
      trim: true,
      default: 'Male'
    },
    fatherName: {
      type: String,
      trim: true,
      default: ''
    },
    motherName: {
      type: String,
      trim: true,
      default: ''
    },
    spouseName: {
      type: String,
      trim: true,
      default: ''
    },
    address: {
      type: String,
      trim: true,
      default: ''
    },
    fileNumber: {
      type: String,
      trim: true,
      default: ''
    },
    issuanceStatus: {
      type: String,
      enum: Object.values(ISSUANCE_OUTCOME),
      default: ISSUANCE_OUTCOME.PENDING
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: ''
    }
  },
  { _id: false }
);

const travellerVisaIssuanceSchema = new mongoose.Schema(
  {
    travellerId: { type: String, required: true, trim: true },
    outcome: {
      type: String,
      enum: Object.values(ISSUANCE_OUTCOME),
      default: ISSUANCE_OUTCOME.ISSUED
    },
    visaNumber: { type: String, trim: true, default: '' },
    issueDate: { type: String, trim: true, default: '' },
    expiryDate: { type: String, trim: true, default: '' },
    validity: { type: String, trim: true, default: '' },
    entryType: { type: String, trim: true, default: '' },
    remarks: { type: String, trim: true, default: '' },
    documentId: { type: String, trim: true, default: '' },
    issuedAt: { type: Date }
  },
  { _id: false }
);

const correctionRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, trim: true },
    targetType: {
      type: String,
      enum: Object.values(CORRECTION_TARGET_TYPE),
      default: CORRECTION_TARGET_TYPE.DOCUMENT_REPLACEMENT
    },
    travellerId: { type: String, trim: true, default: '' },
    documentId: { type: String, trim: true, default: '' },
    requirementKey: { type: String, trim: true, default: '' },
    documentType: { type: String, trim: true, default: '' },
    reason: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: Object.values(CORRECTION_REQUEST_STATUS),
      default: CORRECTION_REQUEST_STATUS.OPEN
    },
    customerNote: { type: String, trim: true, default: '' },
    replacementDocumentId: { type: String, trim: true, default: '' },
    createdAt: { type: Date, default: Date.now },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    submittedAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { _id: false }
);

const pricingSnapshotSchema = new mongoose.Schema(
  {
    governmentFee: {
      type: Number,
      required: true,
      min: 0
    },
    serviceFee: {
      type: Number,
      required: true,
      min: 0
    },
    totalAmountPerPerson: {
      type: Number,
      required: true,
      min: 0
    },
    travellerCount: {
      type: Number,
      required: true,
      min: 1
    },
    totalGovernmentFee: {
      type: Number,
      default: 0,
      min: 0
    },
    totalServiceFee: {
      type: Number,
      default: 0,
      min: 0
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
    }
  },
  { _id: false }
);

const timelineEventSchema = new mongoose.Schema(
  {
    stage: {
      type: String,
      required: true
    },
    completed: {
      type: Boolean,
      default: false
    },
    current: {
      type: Boolean,
      default: false
    },
    timestamp: {
      type: String,
      default: () => new Date().toISOString()
    },
    note: {
      type: String
    }
  },
  { _id: false }
);

const applicationSchema = new mongoose.Schema(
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
      index: true
    },
    checkoutSessionId: {
      type: String,
      default: '',
      trim: true,
      index: true
    },
    visa: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Visa',
      required: [true, 'Visa reference is required'],
      index: true
    },
    country: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Country',
      required: [true, 'Country reference is required'],
      index: true
    },
    // Permanent pricing snapshot created at submission time
    pricingSnapshot: {
      type: pricingSnapshotSchema,
      required: true
    },
    travellers: {
      type: [travellerSchema],
      required: true,
      validate: [(val) => val.length > 0 && val.length <= 8, 'Application must include between 1 and 8 travellers']
    },
    status: {
      type: String,
      enum: Object.values(APPLICATION_STATUS),
      default: APPLICATION_STATUS.APPLICATION_RECEIVED,
      index: true
    },
    requiredAction: {
      type: String,
      enum: Object.values(REQUIRED_ACTION),
      default: REQUIRED_ACTION.NONE,
      index: true
    },
    paymentStatus: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.PENDING,
      index: true
    },
    governmentPaymentStatus: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.PENDING,
      index: true
    },
    servicePaymentStatus: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.PENDING,
      index: true
    },
    adminMessage: {
      type: String,
      default: 'Application received and securely registered with consulate queue.',
      trim: true
    },
    adminNotes: {
      type: String,
      default: '',
      trim: true
    },
    expectedCompletionDate: {
      type: String,
      default: ''
    },
    visaDetails: {
      docNumber: { type: String, default: '' },
      issueDate: { type: String, default: '' },
      expiryDate: { type: String, default: '' },
      validUntil: { type: String, default: '' },
      validity: { type: String, default: '' },
      entryType: { type: String, default: '' },
      remarks: { type: String, default: '' },
      issuedAt: { type: Date },
      issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      downloadUrl: { type: String, default: '' },
      issuances: { type: [travellerVisaIssuanceSchema], default: [] }
    },
    correctionRequests: {
      type: [correctionRequestSchema],
      default: []
    },
    paymentLocks: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    timeline: {
      type: [timelineEventSchema],
      default: () => [
        { stage: 'Application Submitted', completed: true, current: false, timestamp: new Date().toISOString() },
        { stage: 'Documents Verified', completed: false, current: true, timestamp: '' },
        { stage: 'Application Processing', completed: false, current: false, timestamp: '' },
        { stage: 'Visa Issued', completed: false, current: false, timestamp: '' }
      ]
    },
    additionalInformation: {
      type: String,
      default: '',
      trim: true
    },
    previousVisaRefusal: {
      type: Boolean,
      default: false
    },
    previousVisaRefusalCountry: {
      type: String,
      default: '',
      trim: true
    },
    previousVisaRefusalReason: {
      type: String,
      default: '',
      trim: true
    },
    passportOcr: {
      processed: {
        type: Boolean,
        default: false
      },
      processedAt: {
        type: Date
      },
      sourceDocumentId: {
        type: String,
        default: ''
      },
      frontDocumentId: {
        type: String,
        default: ''
      },
      frontStorageKey: {
        type: String,
        default: ''
      },
      backDocumentId: {
        type: String,
        default: ''
      },
      backStorageKey: {
        type: String,
        default: ''
      },
      photoDocumentId: {
        type: String,
        default: ''
      },
      photoStorageKey: {
        type: String,
        default: ''
      },
      photoValidationResult: {
        type: mongoose.Schema.Types.Mixed,
        default: null
      },
      fieldsConfirmed: {
        type: Boolean,
        default: false
      },
      consistencyChecked: {
        type: Boolean,
        default: false
      },
      extractedData: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
      }
    },
    passportPhoto: {
      documentId: { type: String, default: '' },
      storageKey: { type: String, default: '' },
      originalFilename: { type: String, default: '' },
      fileSize: { type: Number, default: 0 },
      mimeType: { type: String, default: '' },
      validationResult: { type: mongoose.Schema.Types.Mixed, default: null }
    },
    feedback: {
      rating: {
        type: Number,
        min: 1,
        max: 5
      },
      comment: {
        type: String,
        default: '',
        trim: true
      },
      submittedAt: {
        type: Date
      }
    },
    legalConsent: {
      type: mongoose.Schema.Types.Mixed,
      default: null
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
      transform: (doc, ret, options = {}) => {
        ret.id = ret.referenceNumber;
        ret.applicationId = ret.referenceNumber;
        ret.amountPaid = `₹${(ret.pricingSnapshot?.totalAmount || 0).toLocaleString('en-IN')}`;
        ret.amount = ret.amountPaid;
        ret.travellerCount = ret.travellers?.length || ret.pricingSnapshot?.travellerCount || 1;
        ret.submittedDate = doc.createdAt
          ? new Date(doc.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          : '';
        ret.submittedAt = doc.createdAt ? doc.createdAt.toISOString() : '';
        delete ret.paymentLocks;
        delete ret.__v;
        if (options?.role !== 'ADMIN' && !options?.isAdmin) {
          delete ret.adminNotes;
        }
        return ret;
      }
    }
  }
);

// Compound indexes for optimal customer dashboard, admin queue, and checkout idempotency
applicationSchema.index({ customer: 1, createdAt: -1 });
applicationSchema.index({ status: 1, createdAt: -1 });
applicationSchema.index(
  { customer: 1, checkoutSessionId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      checkoutSessionId: { $type: 'string', $gt: '' },
      isDeleted: false
    }
  }
);

// Virtual for attached documents
applicationSchema.virtual('documents', {
  ref: 'Document',
  localField: '_id',
  foreignField: 'application'
});

export const Application = mongoose.model('Application', applicationSchema);
export default Application;
