/**
 * Dummy Ticket / Flight Reservation Client Data Access Service
 * Communicates with backend REST API endpoints via apiClient.
 */

import { apiClient, AUTH_CONTEXTS } from './apiClient.js';
import { getUploadSessionToken } from './documentService.js';

class DummyTicketServiceApiClient {
  async quoteRequest(payload) {
    const raw = await apiClient('/dummy-tickets/requests/quote', {
      method: 'POST',
      body: payload
    });
    return raw?.data || raw;
  }

  async submitRequest(data) {
    const checkoutSessionId = data?.checkoutSessionId || '';
    const uploadSessionToken = getUploadSessionToken(checkoutSessionId);
    const headers = {};
    if (checkoutSessionId) headers['x-checkout-session-id'] = checkoutSessionId;
    if (uploadSessionToken) headers['x-upload-session-token'] = uploadSessionToken;

    const raw = await apiClient('/dummy-tickets/requests', {
      method: 'POST',
      body: data,
      headers
    });
    return raw?.data || raw;
  }

  async getMyRequests(params = {}) {
    const raw = await apiClient('/dummy-tickets/requests/my', { params });
    return Array.isArray(raw) ? raw : raw?.data || [];
  }

  async getAllRequests(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/dummy-tickets/requests', { params, authContext });
    const items = Array.isArray(raw?.data) ? raw.data : (raw?.data?.items || raw?.items || []);
    return {
      items,
      pagination: raw?.pagination || raw?.data?.pagination || { page: 1, limit: 50, total: items.length, totalPages: 1 }
    };
  }

  async getRequestById(id, options = {}) {
    if (!id) return null;
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}`, { authContext });
    return raw?.data || raw;
  }

  async getRequestDocuments(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}/documents`, { authContext });
    return Array.isArray(raw?.data) ? raw.data : raw?.data || [];
  }

  async updateRequestStatus(id, { status, adminNotes, adminMessage }, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: { status, adminNotes, adminMessage },
      authContext
    });
    return raw?.data || raw;
  }

  async requestCorrections(id, payload, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}/corrections`, {
      method: 'PATCH',
      body: payload,
      authContext
    });
    return raw?.data || raw;
  }

  async submitCorrection(id, payload) {
    const checkoutSessionId = payload?.checkoutSessionId || '';
    const uploadSessionToken = getUploadSessionToken(checkoutSessionId);
    const headers = {};
    if (uploadSessionToken) headers['x-upload-session-token'] = uploadSessionToken;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}/corrections`, {
      method: 'POST',
      body: payload,
      headers
    });
    return raw?.data || raw;
  }

  async uploadDeliverablePdf(id, formData, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}/deliverable`, {
      method: 'POST',
      body: formData,
      authContext
    });
    return raw?.data || raw;
  }

  async deleteRequest(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    await apiClient(`/dummy-tickets/requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      authContext
    });
    return true;
  }

  async getAllServices(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient('/dummy-tickets', { params, authContext });
    return Array.isArray(raw) ? raw : raw?.data || [];
  }

  async getServiceBySlug(slugOrId) {
    if (!slugOrId) return null;
    const clean = String(slugOrId).trim().toLowerCase();
    try {
      const raw = await apiClient(`/dummy-tickets/${encodeURIComponent(clean)}`);
      return raw?.data || raw;
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  async createService(data, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/dummy-tickets', {
      method: 'POST',
      body: data,
      authContext
    });
    return raw?.data || raw;
  }

  async updateService(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/dummy-tickets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updates,
      authContext
    });
    return raw?.data || raw;
  }

  async toggleServiceStatus(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/dummy-tickets/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      authContext
    });
    return raw?.data || raw;
  }

  async deleteService(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    await apiClient(`/dummy-tickets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      authContext
    });
    return true;
  }
}

export const dummyTicketService = new DummyTicketServiceApiClient();
export default dummyTicketService;
