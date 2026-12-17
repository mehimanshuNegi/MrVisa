import { apiClient, AUTH_CONTEXTS } from './apiClient.js';

class SupportServiceApiClient {
  async submitRequest(payload) {
    const raw = await apiClient('/support/requests', {
      method: 'POST',
      body: payload
    });
    return raw?.data || raw;
  }

  async getAllRequests(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/support/requests', { params, authContext });
    return {
      items: Array.isArray(raw?.data) ? raw.data : (raw?.items || []),
      pagination: raw?.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 }
    };
  }

  async updateRequest(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/support/requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: updates,
      authContext
    });
    return raw?.data || raw;
  }
}

export const supportService = new SupportServiceApiClient();
export default supportService;
