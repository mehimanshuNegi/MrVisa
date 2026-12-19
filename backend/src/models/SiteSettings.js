import mongoose from 'mongoose';

const legalSectionSchema = new mongoose.Schema(
  {
    heading: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const legalPolicyVersionSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, default: '' },
    version: { type: String, trim: true, default: '1.0' },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED'], default: 'DRAFT' },
    isApproved: { type: Boolean, default: false },
    effectiveDate: { type: String, trim: true, default: '' },
    notice: { type: String, trim: true, default: '' },
    sections: { type: [legalSectionSchema], default: [] },
    updatedAt: { type: Date, default: Date.now },
    updatedBy: { type: String, trim: true, default: '' },
    publishedAt: { type: Date, default: null },
    publishedBy: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const legalPolicyContainerSchema = new mongoose.Schema(
  {
    draft: { type: legalPolicyVersionSchema, default: () => ({ status: 'DRAFT' }) },
    published: { type: legalPolicyVersionSchema, default: null }
  },
  { _id: false }
);

const siteSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'default',
      trim: true
    },
    businessInfo: {
      legalName: { type: String, trim: true, default: 'NimuFly Enterprises' },
      proprietorName: { type: String, trim: true, default: '' },
      email: { type: String, trim: true, default: 'support@nimufly.com' },
      phone: { type: String, trim: true, default: '' },
      whatsapp: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
      supportHours: { type: String, trim: true, default: 'Mon – Sat, 9:00 AM – 7:00 PM IST' },
      grievanceContactName: { type: String, trim: true, default: '' },
      grievanceEmail: { type: String, trim: true, default: 'support@nimufly.com' },
      grievancePhone: { type: String, trim: true, default: '' },
      grievanceAddress: { type: String, trim: true, default: '' }
    },
    legalPolicies: {
      privacyPolicy: { type: legalPolicyContainerSchema, default: () => ({}) },
      termsAndConditions: { type: legalPolicyContainerSchema, default: () => ({}) },
      refundPolicy: { type: legalPolicyContainerSchema, default: () => ({}) },
      disclaimer: { type: legalPolicyContainerSchema, default: () => ({}) }
    },
    updatedBy: { type: String, trim: true, default: '' }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_, ret) => {
        ret.id = ret._id.toString();
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const SiteSettings = mongoose.model('SiteSettings', siteSettingsSchema);
export default SiteSettings;
