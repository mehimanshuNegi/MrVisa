/**
 * Documentation Services Client Data Access Service
 * Communicates with backend REST API endpoints via apiClient.
 */

import { apiClient, AUTH_CONTEXTS } from './apiClient.js';
import { getUploadSessionToken } from './documentService.js';
import { hydrateServiceWithPhase7Template } from '../constants/documentationTemplates.js';

class DocumentationServiceApiClient {
  constructor() {
    this._publicCache = new Map();
    this._inFlight = new Map();
  }

  invalidateCache() {
    this._publicCache.clear();
    this._inFlight.clear();
  }

  async getAllServices(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    if (authContext === AUTH_CONTEXTS.ADMIN || options?.forceRefresh) {
      const raw = await apiClient('/documentation-services', { params, authContext });
      return Array.isArray(raw) ? raw : raw?.data || [];
    }

    const cacheKey = JSON.stringify(params || {});
    const cached = this._publicCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 15000) {
      return cached.data;
    }
    if (this._inFlight.has(cacheKey)) {
      return this._inFlight.get(cacheKey);
    }

    const promise = (async () => {
      try {
        const raw = await apiClient('/documentation-services', { params, authContext: AUTH_CONTEXTS.CUSTOMER });
        const list = (Array.isArray(raw) ? raw : raw?.data || []).map(hydrateServiceWithPhase7Template);
        this._publicCache.set(cacheKey, { data: list, at: Date.now() });
        return list;
      } finally {
        this._inFlight.delete(cacheKey);
      }
    })();

    this._inFlight.set(cacheKey, promise);
    return promise;
  }

  async getServiceBySlug(slugOrId) {
    if (!slugOrId) return null;
    const clean = String(slugOrId).trim().toLowerCase();
    try {
      const raw = await apiClient(`/documentation-services/${encodeURIComponent(clean)}`);
      const item = raw?.data || raw;
      return item ? hydrateServiceWithPhase7Template(item) : null;
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  async quoteRequest(payload) {
    const raw = await apiClient('/documentation-services/requests/quote', {
      method: 'POST',
      body: payload
    });
    return raw?.data || raw;
  }

  async submitRequest(requestData) {
    const checkoutSessionId = requestData?.checkoutSessionId || '';
    const uploadSessionToken = getUploadSessionToken(checkoutSessionId);
    const headers = {};
    if (checkoutSessionId) headers['x-checkout-session-id'] = checkoutSessionId;
    if (uploadSessionToken) headers['x-upload-session-token'] = uploadSessionToken;

    const raw = await apiClient('/documentation-services/requests', {
      method: 'POST',
      body: requestData,
      headers
    });
    return raw?.data || raw;
  }

  async getMyRequests(params = {}) {
    const raw = await apiClient('/documentation-services/requests/my', { params });
    return Array.isArray(raw) ? raw : raw?.data || [];
  }

  async getAllRequests(params = {}, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/documentation-services/requests', { params, authContext });
    return {
      items: Array.isArray(raw?.data) ? raw.data : (raw?.items || []),
      pagination: raw?.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 }
    };
  }

  async getRequestById(id, options = {}) {
    if (!id) return null;
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}`, { authContext });
    return raw?.data || raw;
  }

  async getRequestDocuments(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}/documents`, { authContext });
    return Array.isArray(raw?.data) ? raw.data : raw?.data || [];
  }

  async updateRequestStatus(id, payload, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: payload,
      authContext
    });
    return raw?.data || raw;
  }

  async requestCorrections(id, payload, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}/corrections`, {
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
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}/corrections`, {
      method: 'POST',
      body: payload,
      headers
    });
    return raw?.data || raw;
  }

  async uploadDeliverablePdf(id, formData, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/documentation-services/requests/${encodeURIComponent(id)}/deliverable`, {
      method: 'POST',
      body: formData,
      authContext
    });
    return raw?.data || raw;
  }

  async createService(serviceData, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient('/documentation-services', {
      method: 'POST',
      body: serviceData,
      authContext
    });
    this.invalidateCache();
    return raw?.data || raw;
  }

  async updateService(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/documentation-services/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updates,
      authContext
    });
    this.invalidateCache();
    return raw?.data || raw;
  }

  async toggleServiceStatus(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const raw = await apiClient(`/documentation-services/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      authContext
    });
    this.invalidateCache();
    return raw?.data || raw;
  }

  async deleteService(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    await apiClient(`/documentation-services/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      authContext
    });
    this.invalidateCache();
    return true;
  }
}

export const documentationService = new DocumentationServiceApiClient();
export default documentationService;
