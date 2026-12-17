import Joi from 'joi';
import { PAYMENT_RESOURCE_TYPE, PAYMENT_STAGE } from '../constants/statuses.js';

export const createPaymentOrderSchema = Joi.object({
  applicationId: Joi.string().trim().optional(),
  resourceId: Joi.string().trim().optional(),
  resourceType: Joi.string()
    .valid(...Object.values(PAYMENT_RESOURCE_TYPE))
    .default(PAYMENT_RESOURCE_TYPE.APPLICATION),
  paymentMethod: Joi.string().valid('UPI', 'CARD', 'NETBANKING', 'WALLET', 'OTHER').default('UPI'),
  paymentStage: Joi.string()
    .valid(...Object.values(PAYMENT_STAGE))
    .optional()
}).or('applicationId', 'resourceId').messages({
  'object.missing': 'applicationId or resourceId is required'
});

export const verifyPaymentSchema = Joi.object({
  orderId: Joi.string().trim().required().messages({
    'any.required': 'Order ID is required'
  }),
  paymentId: Joi.string().trim().required().messages({
    'any.required': 'Payment ID is required'
  }),
  signature: Joi.string().trim().allow('').optional(),
  applicationId: Joi.string().trim().optional(),
  resourceId: Joi.string().trim().optional(),
  resourceType: Joi.string().valid(...Object.values(PAYMENT_RESOURCE_TYPE)).optional()
}).or('applicationId', 'resourceId').messages({
  'object.missing': 'applicationId or resourceId is required'
});

export const reconcilePaymentSchema = Joi.object({
  orderId: Joi.string().trim().optional(),
  resourceId: Joi.string().trim().optional(),
  resourceType: Joi.string().valid(...Object.values(PAYMENT_RESOURCE_TYPE)).optional(),
  paymentStage: Joi.string().valid(...Object.values(PAYMENT_STAGE)).optional(),
  confirmClearIfAbsent: Joi.boolean().optional().default(false),
  reconciliationReason: Joi.string().trim().max(500).optional(),
  providerEvidenceRef: Joi.string().trim().max(200).optional()
}).or('orderId', 'resourceId').messages({
  'object.missing': 'orderId or resourceId is required for gateway reconciliation'
});
