import { Router } from 'express';
import {
  getNotificationOverview,
  getNotificationTemplates,
  updateNotificationTemplate,
  approveSmsNotificationTemplate,
  previewNotificationTemplate,
  getNotificationAutomationRules,
  updateNotificationAutomationRules,
  getNotificationDeliveryLogs,
  retryNotificationDeliveryLog
} from '../controllers/notification.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { ROLES } from '../constants/roles.js';
import {
  updateTemplateSchema,
  approveSmsTemplateSchema,
  previewTemplateSchema,
  updateAutomationRulesSchema,
  deliveryLogsQuerySchema
} from '../validators/notification.validator.js';

const router = Router();

// Strictly restricted to authenticated privileged administrators
router.use(authenticate, authorize(ROLES.ADMIN));

router.get('/overview', getNotificationOverview);
router.get('/templates', getNotificationTemplates);
router.put('/templates', validate(updateTemplateSchema), updateNotificationTemplate);
router.post('/templates/approve-sms', validate(approveSmsTemplateSchema), approveSmsNotificationTemplate);
router.post('/templates/preview', validate(previewTemplateSchema), previewNotificationTemplate);
router.get('/automation-rules', getNotificationAutomationRules);
router.put('/automation-rules', validate(updateAutomationRulesSchema), updateNotificationAutomationRules);
router.get('/logs', validate(deliveryLogsQuerySchema, 'query'), getNotificationDeliveryLogs);
router.post('/logs/:id/retry', retryNotificationDeliveryLog);

export default router;
