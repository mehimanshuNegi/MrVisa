import mongoose from 'mongoose';

const DRAFT_STEPS = [
  'name',
  'details',
  'passport_upload',
  'passport_processing',
  'passport_back_upload',
  'passport_back_processing',
  'passport_review',
  'passport_photo',
  'travellers',
  'documents',
  'review',
  'payment'
];

const draftDocMetadataSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    originalFilename: { type: String, trim: true, default: '' },
    storageKey: { type: String, trim: true, default: '' },
    documentId: { type: String, trim: true, default: '' },
    mimeType: { type: String, trim: true, default: '' },
    fileFormat: { type: String, trim: true, default: '' },
    format: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const draftTravellerSchema = new mongoose.Schema(
  {
    id: { type: String, trim: true, required: true },
    travellerId: { type: String, trim: true, default: '' },
    firstName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    name: { type: String, trim: true, default: '' },
    dob: { type: String, trim: true, default: '' },
    gender: { type: String, trim: true, default: '' },
    nationality: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    passportNumber: { type: String, trim: true, default: '' },
    issueDate: { type: String, trim: true, default: '' },
    expiryDate: { type: String, trim: true, default: '' },
    placeOfIssue: { type: String, trim: true, default: '' },
    fatherName: { type: String, trim: true, default: '' },
    motherName: { type: String, trim: true, default: '' },
    spouseName: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
    docs: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { _id: false }
);

const applicationDraftSchema = new mongoose.Schema(
  {
    draftKey: {
      type: String,
      required: true,
      trim: true
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    guestTokenHash: {
      type: String,
      default: '',
      select: false
    },
    checkoutSessionId: {
      type: String,
      required: true,
      trim: true
    },
    uploadSessionHash: {
      type: String,
      default: '',
      select: false
    },
    visaSlug: {
      type: String,
      trim: true,
      default: ''
    },
    countrySlug: {
      type: String,
      trim: true,
      default: ''
    },
    visaId: {
      type: String,
      trim: true,
      default: ''
    },
    serviceType: {
      type: String,
      enum: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'],
      default: 'VISA'
    },
    serviceSlug: {
      type: String,
      trim: true,
      default: ''
    },
    packageId: {
      type: String,
      trim: true,
      default: ''
    },
    configVersion: {
      type: Number,
      default: null
    },
    formData: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    sensitiveDataEncrypted: {
      type: String,
      default: '',
      select: false
    },
    uploadedDocuments: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    pendingOrderRef: {
      type: String,
      trim: true,
      default: ''
    },
    currentStep: {
      type: String,
      enum: DRAFT_STEPS,
      default: 'name'
    },
    applicantFullName: {
      type: String,
      trim: true,
      default: ''
    },
    activeTravellerId: {
      type: String,
      trim: true,
      default: ''
    },
    ocrTargetTravellerId: {
      type: String,
      trim: true,
      default: ''
    },
    travellers: {
      type: [draftTravellerSchema],
      default: []
    },
    travellerOcrMap: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    sharedDocs: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    additionalInformation: {
      type: String,
      trim: true,
      default: ''
    },
    previousVisaRefusal: {
      type: Boolean,
      default: false
    },
    previousVisaRefusalReason: {
      type: String,
      trim: true,
      default: ''
    },
    revision: {
      type: Number,
      default: 1,
      min: 1
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'FINALIZED', 'INVALIDATED'],
      default: 'ACTIVE'
    },
    finalizedApplicationRef: {
      type: String,
      trim: true,
      default: ''
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true,
    autoIndex: false,
    bufferCommands: false,
    toJSON: {
      transform(_, ret) {
        delete ret.guestTokenHash;
        delete ret.uploadSessionHash;
        delete ret.sensitiveDataEncrypted;
        delete ret.__v;
        return ret;
      }
    }
  }
);

applicationDraftSchema.index({ draftKey: 1 }, { unique: true, name: 'draftKey_1' });
applicationDraftSchema.index(
  { customer: 1, visaSlug: 1, status: 1, updatedAt: -1 },
  { name: 'customer_1_visaSlug_1_status_1_updatedAt_-1' }
);
applicationDraftSchema.index(
  { guestTokenHash: 1, visaSlug: 1, status: 1 },
  {
    name: 'guestTokenHash_1_visaSlug_1_status_1',
    partialFilterExpression: { guestTokenHash: { $type: 'string', $gt: '' } }
  }
);
applicationDraftSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: 'expiresAt_1' }
);

export const ApplicationDraft = mongoose.model('ApplicationDraft', applicationDraftSchema);
export { DRAFT_STEPS, draftDocMetadataSchema };
export default ApplicationDraft;
