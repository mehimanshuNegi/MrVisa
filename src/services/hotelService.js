import { apiClient, AUTH_CONTEXTS } from './apiClient.js';

class HotelServiceApiClient {
  async getAllServices(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient('/hotel-services', { params, authContext });
    return Array.isArray(raw) ? raw : raw?.data || [];
  }

  async createService(data, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/hotel-services', {
      method: 'POST',
      body: data,
      authContext
    });
    return raw?.data || raw;
  }

  async updateService(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/hotel-services/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updates,
      authContext
    });
    return raw?.data || raw;
  }

  async deleteService(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    await apiClient(`/hotel-services/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      authContext
    });
    return true;
  }

  async quoteRequest(payload) {
    const raw = await apiClient('/hotel-services/requests/quote', {
      method: 'POST',
      body: payload
    });
    return raw?.data || raw;
  }

  async getAllRequests(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/hotel-services/requests', { params, authContext });
    return {
      items: Array.isArray(raw?.data) ? raw.data : (raw?.items || []),
      pagination: raw?.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 }
    };
  }
}

export const hotelService = new HotelServiceApiClient();
export default hotelService;
