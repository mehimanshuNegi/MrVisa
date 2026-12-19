import { apiClient, AUTH_CONTEXTS } from './apiClient.js';
import { DEFAULT_SITE_SETTINGS } from '../constants/legalDefaults.js';

class SettingsApiClient {
  constructor() {
    this._publicCache = null;
    this._publicInFlight = null;
  }

  invalidateCache() {
    this._publicCache = null;
    this._publicInFlight = null;
  }

  async getPublicSettings({ forceRefresh = false } = {}) {
    if (!forceRefresh && this._publicCache && Date.now() - this._publicCache.at < 30000) {
      return this._publicCache.data;
    }
    if (!forceRefresh && this._publicInFlight) {
      return this._publicInFlight;
    }

    this._publicInFlight = (async () => {
      try {
        const res = await apiClient('/settings/public', { authContext: AUTH_CONTEXTS.NONE });
        const payload = res?.data || res || DEFAULT_SITE_SETTINGS;
        this._publicCache = { data: payload, at: Date.now() };
        return payload;
      } catch {
        return DEFAULT_SITE_SETTINGS;
      } finally {
        this._publicInFlight = null;
      }
    })();

    return this._publicInFlight;
  }

  async getAdminSettings(options = {}) {
    const res = await apiClient('/settings/admin', {
      authContext: options?.authContext || AUTH_CONTEXTS.ADMIN
    });
    return res?.data || res;
  }

  async updateBusinessInfo(payload, options = {}) {
    const res = await apiClient('/settings/admin/business-info', {
      method: 'PUT',
      body: payload,
      authContext: options?.authContext || AUTH_CONTEXTS.ADMIN
    });
    this.invalidateCache();
    return res?.data || res;
  }

  async updateLegalPolicy(policyKey, payload, options = {}) {
    const res = await apiClient(`/settings/admin/policies/${encodeURIComponent(policyKey)}`, {
      method: 'PUT',
      body: payload,
      authContext: options?.authContext || AUTH_CONTEXTS.ADMIN
    });
    this.invalidateCache();
    return res?.data || res;
  }
}

export const settingsService = new SettingsApiClient();
export default settingsService;
