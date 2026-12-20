import mongoose from 'mongoose';
import { DOCUMENT_STATUS, DOCUMENT_CATEGORY } from '../constants/statuses.js';

const reviewHistoryEntrySchema = new mongoose.Schema(
  {
    status: { type: String, trim: true, required: true },
    reason: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const documentSchema = new mongoose.Schema(
  {
    application: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Application',
      index: true
    },
    serviceType: {
      type: String,
      enum: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL'],
      default: 'VISA',
      index: true
    },
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      index: true
    },
    documentationRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DocumentationRequest',
      default: null,
      index: true
    },
    dummyTicketRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DummyTicketRequest',
      default: null,
      index: true
    },
    hotelRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HotelRequest',
      default: null,
      index: true
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true
    },
    travellerId: {
      type: String,
      default: ''
    },
    applicableTravellerIds: {
      type: [String],
      default: []
    },
    documentCategory: {
      type: String,
      enum: Object.values(DOCUMENT_CATEGORY),
      default: DOCUMENT_CATEGORY.TRAVELLER,
      index: true
    },
    requirementKey: {
      type: String,
      trim: true,
      default: ''
    },
    documentType: {
      type: String,
      required: [true, 'Document type is required'],
      trim: true,
      index: true
    },
    name: {
      type: String,
      required: [true, 'Document name is required'],
      trim: true
    },
    originalFilename: {
      type: String,
      trim: true
    },
    storageKey: {
      type: String,
      required: [true, 'Storage key reference is required'],
      unique: true
    },
    mimeType: {
      type: String,
      default: ''
    },
    fileSize: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: Object.values(DOCUMENT_STATUS),
      default: DOCUMENT_STATUS.PENDING,
      index: true
    },
    note: {
      type: String,
      default: '',
      trim: true
    },
    rejectionReason: {
      type: String,
      default: '',
      trim: true
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    verifiedAt: {
      type: Date
    },
    supersedesDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null
    },
    supersededBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null
    },
    correctionRequestId: {
      type: String,
      trim: true,
      default: ''
    },
    reviewHistory: {
      type: [reviewHistoryEntrySchema],
      default: []
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    stagingSessionHash: {
      type: String,
      default: '',
      index: true
    },
    checkoutSessionId: {
      type: String,
      default: '',
      trim: true
    },
    stagingExpiresAt: {
      type: Date,
      default: null
    },
    cleanupReservedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_, ret) => {
        ret.id = ret._id.toString();
        ret.documentId = ret._id.toString();
        ret.verificationStatus = ret.status;

        // Dynamic format and MIME type resolution from storageKey, originalFilename, and mimeType
        const storageKey = String(ret.storageKey || '');
        const origName = String(ret.originalFilename || ret.name || '');
        const keyMatch = storageKey.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
        const nameMatch = origName.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
        const detectedExt = (keyMatch ? keyMatch[1] : (nameMatch ? nameMatch[1] : '')).toUpperCase();

        if (detectedExt === 'JPG' || detectedExt === 'JPEG') {
          ret.format = 'JPG';
          ret.fileFormat = 'JPG';
          ret.mimeType = 'image/jpeg';
        } else if (detectedExt === 'PNG') {
          ret.format = 'PNG';
          ret.fileFormat = 'PNG';
          ret.mimeType = 'image/png';
        } else if (detectedExt === 'WEBP') {
          ret.format = 'WEBP';
          ret.fileFormat = 'WEBP';
          ret.mimeType = 'image/webp';
        } else if (detectedExt === 'PDF') {
          ret.format = 'PDF';
          ret.fileFormat = 'PDF';
          ret.mimeType = 'application/pdf';
        } else if (detectedExt === 'DOC' || detectedExt === 'DOCX') {
          ret.format = detectedExt;
          ret.fileFormat = detectedExt;
          ret.mimeType = detectedExt === 'DOCX'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/msword';
        } else if (ret.mimeType) {
          const m = String(ret.mimeType).toLowerCase();
          if (m.includes('png')) { ret.format = 'PNG'; ret.fileFormat = 'PNG'; }
          else if (m.includes('webp')) { ret.format = 'WEBP'; ret.fileFormat = 'WEBP'; }
          else if (m.includes('jpeg') || m.includes('jpg')) { ret.format = 'JPG'; ret.fileFormat = 'JPG'; }
          else if (m.includes('pdf')) { ret.format = 'PDF'; ret.fileFormat = 'PDF'; }
          else { ret.format = detectedExt || ''; ret.fileFormat = ret.format; }
        } else {
          ret.format = detectedExt || '';
          ret.fileFormat = ret.format;
        }

        delete ret.stagingSessionHash;
        delete ret.checkoutSessionId;
        delete ret.stagingExpiresAt;
        delete ret.__v;
        return ret;
      }
    }
  }
);

documentSchema.index({ stagingSessionHash: 1, checkoutSessionId: 1, application: 1, isDeleted: 1 });

export const Document = mongoose.model('Document', documentSchema);
export default Document;
