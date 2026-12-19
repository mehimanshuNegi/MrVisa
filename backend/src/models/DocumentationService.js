import mongoose from 'mongoose';

const requirementItemSchema = new mongoose.Schema(
  {
    fieldId: {
      type: String,
      default: '',
      trim: true
    },
    title: {
      type: String,
      required: [true, 'Requirement title is required'],
      trim: true
    },
    description: {
      type: String,
      default: '',
      trim: true
    },
    helpText: {
      type: String,
      default: '',
      trim: true
    },
    category: {
      type: String,
      default: 'Basic Information',
      trim: true
    },
    section: {
      type: String,
      default: '',
      trim: true
    },
    required: {
      type: Boolean,
      default: true
    },
    inputType: {
      type: String,
      default: 'file',
      trim: true
    },
    options: {
      type: [String],
      default: []
    },
    optionsSource: {
      type: String,
      default: '',
      trim: true
    },
    condition: {
      type: String,
      default: '',
      trim: true
    },
    acceptedFormats: {
      type: [String],
      default: ['PDF', 'JPG', 'JPEG', 'PNG']
    },
    maxSizeMb: {
      type: Number,
      default: 25
    },
    placeholder: {
      type: String,
      default: '',
      trim: true
    },
    minValue: {
      type: Number,
      default: undefined
    },
    maxValue: {
      type: Number,
      default: undefined
    },
    minLength: {
      type: Number,
      default: undefined
    },
    maxLength: {
      type: Number,
      default: undefined
    },
    minDate: {
      type: String,
      default: '',
      trim: true
    },
    defaultValue: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    },
    conditionField: {
      type: String,
      default: '',
      trim: true
    },
    conditionValue: {
      type: String,
      default: '',
      trim: true
    },
    visibilityRules: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({ logic: 'AND', rules: [] })
    },
    requiredRules: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({ logic: 'AND', rules: [] })
    },
    subFields: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    repeatableConfig: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({ itemLabel: 'Entry', minItems: 1, maxItems: 15, addButtonLabel: 'Add entry' })
    },
    isSensitive: {
      type: Boolean,
      default: false
    },
    allowMultipleFiles: {
      type: Boolean,
      default: false
    },
    displayOrder: {
      type: Number,
      default: 0
    },
    isActive: {
      type: Boolean,
      default: true
    }
  },
  { _id: true }
);

const documentationServiceSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Service title is required'],
      trim: true
    },
    slug: {
      type: String,
      required: [true, 'Service slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    category: {
      type: String,
      default: 'Visa & Immigration Documentation',
      trim: true
    },
    shortDescription: {
      type: String,
      default: '',
      trim: true
    },
    description: {
      type: String,
      default: '',
      trim: true
    },
    icon: {
      type: String,
      default: 'FileText',
      trim: true
    },
    image: {
      type: String,
      default: '',
      trim: true
    },
    features: {
      type: [String],
      default: []
    },
    // Backwards compatibility legacy string list
    requiredDocuments: {
      type: [String],
      default: []
    },
    // Data-driven structured customer checklist requirements
    requirements: {
      type: [requirementItemSchema],
      default: []
    },
    // Dynamic condition/income-type selector prompt (e.g. "What type of income do you have?")
    conditionPrompt: {
      type: String,
      default: '',
      trim: true
    },
    // Available condition choices (e.g. ["Salaried", "Business / Self-Employed", "Professionals / Freelancers", "Capital Gains & Other Income"])
    conditionOptions: {
      type: [String],
      default: []
    },
    // Deliverables header & list (e.g. "What NimuFly can prepare for you")
    deliverablesHeader: {
      type: String,
      default: 'What NimuFly prepares for you',
      trim: true
    },
    deliverables: {
      type: [String],
      default: []
    },
    processingTime: {
      type: String,
      default: '24–48 Hours',
      trim: true
    },
    sections: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    faqs: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    eligibilityNotes: {
      type: [String],
      default: []
    },
    disclaimers: {
      type: [String],
      default: []
    },
    sensitiveDataNotice: {
      type: String,
      default: '',
      trim: true
    },
    isComingSoon: {
      type: Boolean,
      default: false
    },
    configVersion: {
      type: Number,
      default: 1,
      min: 1
    },
    configPublishedAt: {
      type: Date,
      default: null
    },
    lastEditedBy: {
      type: String,
      default: '',
      trim: true
    },
    configHistory: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    governmentFee: {
      type: Number,
      default: 0,
      min: [0, 'Government fee cannot be negative']
    },
    serviceFee: {
      type: Number,
      default: 1499,
      min: [0, 'Service fee cannot be negative']
    },
    additionalCharges: {
      type: Number,
      default: 0,
      min: [0, 'Additional charges cannot be negative']
    },
    pricingUnit: {
      type: String,
      enum: ['PER_ORDER', 'PER_PASSENGER'],
      default: 'PER_ORDER'
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      trim: true
    },
    displayOrder: {
      type: Number,
      default: 0,
      index: true
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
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
        ret.status = ret.isActive ? 'ACTIVE' : 'INACTIVE';
        ret.totalFee = (ret.governmentFee || 0) + (ret.serviceFee || 0) + (ret.additionalCharges || 0);
        ret.price = `₹${ret.totalFee.toLocaleString('en-IN')}`;
        ret.fees = ret.price;
        delete ret.__v;
        return ret;
      }
    }
  }
);

documentationServiceSchema.virtual('totalFee').get(function () {
  return (this.governmentFee || 0) + (this.serviceFee || 0) + (this.additionalCharges || 0);
});

export const DocumentationService = mongoose.model('DocumentationService', documentationServiceSchema);
export default DocumentationService;
