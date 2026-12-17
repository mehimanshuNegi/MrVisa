/**
 * Destination Country Data Access Service
 */

import { mockCountries, searchCountriesList } from '../data/mockCountries.js';
import { isMockMode } from './apiConfig.js';
import { apiClient, AUTH_CONTEXTS } from './apiClient.js';

/**
 * Robust URL-friendly slug generator with safe fallback
 */
export function generateSlug(text) {
  if (!text) return '';
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Derives a regional flag emoji from a 2-letter ISO country code
 */
export function getFlagEmojiFromCode(code) {
  if (!code || typeof code !== 'string') return '';
  const clean = code.trim().toUpperCase();
  if (clean.length !== 2) return '';
  const codePoints = clean.split('').map((c) => 127397 + c.charCodeAt(0));
  try {
    return String.fromCodePoint(...codePoints);
  } catch (e) {
    return '';
  }
}

/**
 * Normalizes raw country data from API or Mock
 */
export function normalizeCountry(raw) {
  if (!raw) return null;
  const code = (raw.code || '').trim().toUpperCase();
  const slug = raw.slug || generateSlug(raw.name || raw.displayName || raw.id || code);
  const flagEmoji = raw.flagEmoji || raw.flag || getFlagEmojiFromCode(code) || '🌍';
  const flagUrl = raw.flagUrl || (code.length === 2 ? `https://flagcdn.com/w80/${code.toLowerCase()}.png` : '');

  return {
    id: slug || raw.id || raw.countryId || code.toLowerCase(),
    _id: raw._id || raw.id,
    aliasId: raw.aliasId || slug || raw.id || code.toLowerCase(),
    slug,
    name: raw.name || raw.displayName || raw.country || '',
    displayName: raw.displayName || raw.name || '',
    code,
    flag: flagEmoji,
    flagEmoji,
    flagUrl,
    image: raw.image || raw.imageUrl || '',
    description: raw.description || '',
    visas: Array.isArray(raw.visas) ? raw.visas.map((v) => (typeof v === 'object' && v !== null ? (v.slug || v.id || v._id) : v)) : [],
    status: raw.status || (raw.isActive === false ? 'INACTIVE' : 'ACTIVE'),
    isActive: raw.isActive !== undefined ? raw.isActive : raw.status === 'ACTIVE'
  };
}

const STORAGE_KEY = 'mrvisa_countries';

class CountryService {
  constructor() {
    this._cachedCountries = null;
    this._publicFetchPromise = null;
    this._publicFetchedAt = 0;
  }

  invalidatePublicCache() {
    this._cachedCountries = null;
    this._publicFetchPromise = null;
    this._publicFetchedAt = 0;
  }

  /**
   * Helper to load stored countries from localStorage in mock mode
   */
  _getStoredCountries() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch (e) {
      console.warn('Failed to read stored countries:', e);
      return null;
    }
  }

  /**
   * Helper to persist countries to localStorage in mock mode
   */
  _setStoredCountries(countries) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(countries));
    } catch (e) {
      console.warn('Failed to persist countries:', e);
    }
  }

  /**
   * Get all destination countries (both active and inactive for admin)
   */
  async getAllCountries(options = {}) {
    if (isMockMode()) {
      const stored = this._getStoredCountries();
      const list = stored || mockCountries;
      const normalized = list.map(normalizeCountry);
      this._cachedCountries = normalized;
      return normalized;
    }
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    if (authContext === AUTH_CONTEXTS.ADMIN || options?.forceRefresh) {
      const rawList = await apiClient('/countries', { authContext });
      const items = Array.isArray(rawList) ? rawList : rawList.data || [];
      return items.map(normalizeCountry);
    }

    const now = Date.now();
    if (this._cachedCountries && now - this._publicFetchedAt < 15000) {
      return this._cachedCountries;
    }
    if (this._publicFetchPromise) {
      return this._publicFetchPromise;
    }

    this._publicFetchPromise = (async () => {
      try {
        const rawList = await apiClient('/countries', { authContext: AUTH_CONTEXTS.CUSTOMER });
        const items = Array.isArray(rawList) ? rawList : rawList.data || [];
        const normalized = items.map(normalizeCountry);
        this._cachedCountries = normalized;
        this._publicFetchedAt = Date.now();
        return normalized;
      } finally {
        this._publicFetchPromise = null;
      }
    })();

    return this._publicFetchPromise;
  }

  /**
   * Get a country by its ID, slug, or code
   */
  async getCountryById(id) {
    if (!id) return null;
    const cleanId = id.trim().toLowerCase();

    if (isMockMode()) {
      const all = await this.getAllCountries();
      const found = all.find(
        (c) =>
          c.id.toLowerCase() === cleanId ||
          c.aliasId?.toLowerCase() === cleanId ||
          c.name.toLowerCase() === cleanId ||
          c.code?.toLowerCase() === cleanId
      );
      return found ? normalizeCountry(found) : null;
    }

    try {
      const raw = await apiClient(`/countries/${encodeURIComponent(cleanId)}`);
      return normalizeCountry(raw.data || raw);
    } catch (err) {
      if (err?.status === 404) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Update an existing country (Admin & Customer Shared Data)
   */
  async updateCountry(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    if (isMockMode()) {
      const all = await this.getAllCountries();
      const idx = all.findIndex(
        (c) => c.id.toLowerCase() === id.toLowerCase() || c.code?.toLowerCase() === id.toLowerCase()
      );
      if (idx === -1) throw new Error(`Country ${id} not found`);

      const updated = normalizeCountry({ ...all[idx], ...updates });
      all[idx] = updated;
      this._setStoredCountries(all);
      return updated;
    }

    const raw = await apiClient(`/countries/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updates,
      authContext
    });
    this.invalidatePublicCache();
    return normalizeCountry(raw.data || raw);
  }

  /**
   * Create a new country with automatic slug generation and collision handling
   */
  async createCountry(countryData, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const name = String(countryData.name || '').trim();
    const code = String(countryData.code || '').trim().toUpperCase();
    const baseSlug = generateSlug(name) || code.toLowerCase() || `country-${Date.now().toString(36)}`;
    const flagEmoji = countryData.flagEmoji?.trim() || getFlagEmojiFromCode(code) || '🌍';
    const flagUrl = countryData.flagUrl || (code.length === 2 ? `https://flagcdn.com/w80/${code.toLowerCase()}.png` : '');
    const defaultImage = countryData.image || 'https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=1000&q=85';

    if (isMockMode()) {
      const all = await this.getAllCountries();
      let uniqueId = countryData.id ? generateSlug(countryData.id) : baseSlug;
      let counter = 1;
      while (all.some((c) => c.id.toLowerCase() === uniqueId.toLowerCase())) {
        uniqueId = `${baseSlug}-${counter++}`;
      }

      const normalized = normalizeCountry({
        ...countryData,
        id: uniqueId,
        aliasId: uniqueId,
        name,
        displayName: name,
        code,
        flagEmoji,
        flagUrl,
        image: defaultImage,
        description: countryData.description?.trim() || `Explore visa offerings for ${name}.`,
        visas: Array.isArray(countryData.visas) ? countryData.visas : [],
        status: countryData.status || 'ACTIVE'
      });

      const updatedList = [normalized, ...all];
      this._setStoredCountries(updatedList);
      return normalized;
    }

    const raw = await apiClient('/countries', {
      method: 'POST',
      body: countryData,
      authContext
    });
    this.invalidatePublicCache();
    return normalizeCountry(raw.data || raw);
  }

  /**
   * Toggle a country's active status
   */
  async toggleCountryStatus(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const country = await this.getCountryById(id, { authContext });
    if (!country) throw new Error(`Country ${id} not found`);
    const newStatus = country.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    return this.updateCountry(id, { status: newStatus }, { ...options, authContext });
  }

  /**
   * Deactivate a country (mark status as INACTIVE)
   */
  async deactivateCountry(id, options = {}) {
    return this.updateCountry(id, { status: 'INACTIVE' }, options);
  }

  /**
   * Delete / Soft-delete a country
   */
  async deleteCountry(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    if (isMockMode()) {
      const all = await this.getAllCountries();
      // Soft-delete to preserve historic customer application references
      const updatedList = all.map((c) => (c.id === id ? { ...c, status: 'INACTIVE' } : c));
      this._setStoredCountries(updatedList);
      return true;
    }
    await apiClient(`/countries/${encodeURIComponent(id)}`, { method: 'DELETE', authContext });
    this.invalidatePublicCache();
    return true;
  }

  /**
   * Get formatted list for search dropdowns
   */
  getSearchCountries() {
    const list = this._cachedCountries && this._cachedCountries.length > 0 ? this._cachedCountries : this._getStoredCountries();
    if (list && list.length > 0) {
      return ['Any Country', ...list.filter((c) => c.status === 'ACTIVE' || c.isActive !== false).map((c) => c.displayName || c.name)];
    }
    return isMockMode() ? [...searchCountriesList] : ['Any Country'];
  }
}

export const countryService = new CountryService();
export default countryService;
