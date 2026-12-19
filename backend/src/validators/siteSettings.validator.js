import Joi from 'joi';

export const updateBusinessInfoSchema = Joi.object({
  legalName: Joi.string().trim().min(2).max(160).required(),
  proprietorName: Joi.string().trim().max(160).allow('').optional(),
  email: Joi.string().trim().email({ tlds: { allow: false } }).required(),
  phone: Joi.string().trim().max(40).allow('').optional(),
  whatsapp: Joi.string().trim().max(40).allow('').optional(),
  address: Joi.string().trim().max(500).allow('').optional(),
  supportHours: Joi.string().trim().max(200).allow('').optional(),
  grievanceContactName: Joi.string().trim().max(160).allow('').optional(),
  grievanceEmail: Joi.string().trim().email({ tlds: { allow: false } }).allow('').optional(),
  grievancePhone: Joi.string().trim().max(40).allow('').optional(),
  grievanceAddress: Joi.string().trim().max(500).allow('').optional()
}).options({ stripUnknown: true });

const legalSectionInput = Joi.object({
  heading: Joi.string().trim().min(1).max(200).required(),
  body: Joi.string().trim().min(1).max(8000).required()
});

export const updateLegalPolicySchema = Joi.object({
  title: Joi.string().trim().min(2).max(160).required(),
  version: Joi.string().trim().min(1).max(40).required(),
  status: Joi.string().valid('DRAFT', 'PUBLISHED').default('DRAFT'),
  isApproved: Joi.boolean().optional(),
  effectiveDate: Joi.string().trim().max(120).allow('').optional(),
  notice: Joi.string().trim().max(1000).allow('').optional(),
  sections: Joi.array().items(legalSectionInput).min(1).max(30).required()
}).options({ stripUnknown: true });
