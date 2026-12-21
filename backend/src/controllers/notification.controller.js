import { notificationService } from '../services/notification.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getNotificationOverview = asyncHandler(async (_req, res) => {
  const data = await notificationService.getOverview();
  return ApiResponse.success(res, data, 'Notification overview retrieved');
});

export const getNotificationTemplates = asyncHandler(async (_req, res) => {
  const data = await notificationService.getTemplates();
  return ApiResponse.success(res, data, 'Notification templates retrieved');
});

export const updateNotificationTemplate = asyncHandler(async (req, res) => {
  const updated = await notificationService.updateTemplate(req.body, req.user, req);
  return ApiResponse.success(res, updated, 'Notification template saved cleanly');
});

export const approveSmsNotificationTemplate = asyncHandler(async (req, res) => {
  const approved = await notificationService.approveSmsTemplate(req.body, req.user, req);
  return ApiResponse.success(res, approved, 'SMS DLT template marked as approved');
});

export const previewNotificationTemplate = asyncHandler(async (req, res) => {
  const preview = notificationService.previewTemplate(req.body);
  return ApiResponse.success(res, preview, 'Template preview rendered safely');
});

export const getNotificationAutomationRules = asyncHandler(async (_req, res) => {
  const data = await notificationService.getAutomationRules();
  return ApiResponse.success(res, data, 'Notification automation rules retrieved');
});

export const updateNotificationAutomationRules = asyncHandler(async (req, res) => {
  const updated = await notificationService.updateAutomationRules(req.body, req.user, req);
  return ApiResponse.success(res, updated, 'Notification automation rules saved cleanly');
});

export const getNotificationDeliveryLogs = asyncHandler(async (req, res) => {
  const result = await notificationService.getDeliveryLogs(req.query);
  return ApiResponse.paginated(res, result.items, result.pagination, 'Notification delivery logs retrieved');
});

export const retryNotificationDeliveryLog = asyncHandler(async (req, res) => {
  const result = await notificationService.retryDeliveryLog(req.params.id, req.user, req);
  return ApiResponse.success(res, result, 'Notification retry attempted');
});
