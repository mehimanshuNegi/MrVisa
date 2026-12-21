import Joi from 'joi';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_SERVICES,
  NOTIFICATION_DELIVERY_STATUS
} from '../constants/notifications.js';

export const updateTemplateSchema = Joi.object({
  event: Joi.string().valid(...Object.values(NOTIFICATION_EVENTS)).required(),
  serviceType: Joi.string().valid(...Object.values(NOTIFICATION_SERVICES)).default(NOTIFICATION_SERVICES.ALL),
  channel: Joi.string().valid(...Object.values(NOTIFICATION_CHANNELS)).required(),
  emailSubject: Joi.string().max(200).allow('').optional(),
  emailHeading: Joi.string().max(120).allow('').optional(),
  emailBodyHtml: Joi.string().max(12000).allow('').optional(),
  smsDraftContent: Joi.string().max(640).allow('').optional(),
  dltTemplateId: Joi.string().trim().max(64).allow('').optional(),
  dltSenderId: Joi.string().trim().max(16).allow('').optional(),
  isEnabled: Joi.boolean().optional(),
  changeNote: Joi.string().trim().max(300).allow('').optional()
}).options({ stripUnknown: true });

export const approveSmsTemplateSchema = Joi.object({
  event: Joi.string().valid(...Object.values(NOTIFICATION_EVENTS)).required(),
  serviceType: Joi.string().valid(...Object.values(NOTIFICATION_SERVICES)).default(NOTIFICATION_SERVICES.ALL),
  dltTemplateId: Joi.string().trim().min(4).max(64).required(),
  dltSenderId: Joi.string().trim().min(3).max(16).required(),
  changeNote: Joi.string().trim().max(300).allow('').optional()
}).options({ stripUnknown: true });

export const previewTemplateSchema = Joi.object({
  event: Joi.string().valid(...Object.values(NOTIFICATION_EVENTS)).required(),
  channel: Joi.string().valid(...Object.values(NOTIFICATION_CHANNELS)).required(),
  emailSubject: Joi.string().max(200).allow('').optional(),
  emailHeading: Joi.string().max(120).allow('').optional(),
  emailBodyHtml: Joi.string().max(12000).allow('').optional(),
  smsDraftContent: Joi.string().max(640).allow('').optional(),
  smsApprovedContent: Joi.string().max(640).allow('').optional()
}).options({ stripUnknown: true });

export const updateAutomationRulesSchema = Joi.object({
  deliveryMode: Joi.string().valid('SIMULATION', 'LIVE').optional(),
  automationRules: Joi.array().items(
    Joi.object({
      event: Joi.string().valid(...Object.values(NOTIFICATION_EVENTS)).required(),
      emailEnabled: Joi.boolean().required(),
      smsEnabled: Joi.boolean().required()
    })
  ).optional()
}).options({ stripUnknown: true });

export const deliveryLogsQuerySchema = Joi.object({
  event: Joi.string().valid(...Object.values(NOTIFICATION_EVENTS)).optional(),
  channel: Joi.string().valid(...Object.values(NOTIFICATION_CHANNELS)).optional(),
  status: Joi.string().valid(...Object.values(NOTIFICATION_DELIVERY_STATUS)).optional(),
  applicationRef: Joi.string().trim().max(80).allow('').optional(),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25)
}).options({ stripUnknown: true });
