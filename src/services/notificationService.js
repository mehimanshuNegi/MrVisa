import { apiClient, AUTH_CONTEXTS } from './apiClient.js';

class NotificationServiceApi {
  async getOverview() {
    const res = await apiClient('/admin/notifications/overview', {
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async getTemplates() {
    const res = await apiClient('/admin/notifications/templates', {
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async updateTemplate(payload) {
    const res = await apiClient('/admin/notifications/templates', {
      method: 'PUT',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async approveSmsTemplate(payload) {
    const res = await apiClient('/admin/notifications/templates/approve-sms', {
      method: 'POST',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async previewTemplate(payload) {
    const res = await apiClient('/admin/notifications/templates/preview', {
      method: 'POST',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async getAutomationRules() {
    const res = await apiClient('/admin/notifications/automation-rules', {
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async updateAutomationRules(payload) {
    const res = await apiClient('/admin/notifications/automation-rules', {
      method: 'PUT',
      body: payload,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async getDeliveryLogs(params = {}) {
    const res = await apiClient('/admin/notifications/logs', {
      params,
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return {
      items: Array.isArray(res?.data) ? res.data : (res?.data?.items || []),
      pagination: res?.pagination || res?.data?.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 }
    };
  }

  async retryDeliveryLog(logId) {
    const res = await apiClient(`/admin/notifications/logs/${encodeURIComponent(logId)}/retry`, {
      method: 'POST',
      authContext: AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }
}

export const notificationService = new NotificationServiceApi();
export default notificationService;
