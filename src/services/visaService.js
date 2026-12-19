/**
 * Visa Data Access Service
 * UI calls this service instead of importing raw data files.
 * In mock mode: resolves from mockVisas.
 * In API mode: calls Backend REST / GraphQL API endpoints via apiClient.
 */

import { mockVisas } from '../data/mockVisas.js';
import { isMockMode } from './apiConfig.js';
import { apiClient, AUTH_CONTEXTS } from './apiClient.js';
import { normalizeVisaType, normalizeCountryName } from './destinationFilter.js';
import { countryService, generateSlug } from './countryService.js';

/**
 * Normalizes raw visa data from API or Mock into a consistent frontend model
 */
export function normalizeVisa(raw) {
  if (!raw) return null;
  const countryObj = typeof raw.country === 'object' && raw.country !== null ? raw.country : null;
  const countryName =
    countryObj?.displayName ||
    countryObj?.name ||
    raw.countryName ||
    raw.displayName ||
    (typeof raw.country === 'string' ? raw.country : '') ||
    '';
  const countrySlug =
    countryObj?.slug ||
    raw.countryId ||
    (raw.country && typeof raw.country === 'string' ? raw.country.toLowerCase() : '') ||
    generateSlug(countryName) ||
    '';

  const flagUrl = raw.flagUrl || countryObj?.flagUrl || '';
  const flagEmoji = raw.flagEmoji || countryObj?.flagEmoji || '🌍';
  const countryImage = (countryObj?.image || raw.countryImage || '').trim();
  const rawImage = (raw.image || raw.imageUrl || '').trim();
  const hasCustom = raw.hasCustomImage !== undefined
    ? Boolean(raw.hasCustomImage && rawImage && rawImage !== countryImage)
    : Boolean(raw.customImage || (rawImage && countryImage && rawImage !== countryImage));
  const image = hasCustom ? (raw.customImage || rawImage) : (rawImage || countryImage || '');

  const govFee = raw.governmentFee !== undefined && raw.governmentFee !== null && !isNaN(Number(raw.governmentFee))
    ? Number(raw.governmentFee)
    : 0;
  const svcFee = raw.serviceFee !== undefined && raw.serviceFee !== null && !isNaN(Number(raw.serviceFee))
    ? Number(raw.serviceFee)
    : 0;
  const totalFeeNum = govFee + svcFee;

  let priceVal = raw.price || raw.fees;
  if (!priceVal || priceVal === '₹0' || raw.governmentFee !== undefined || raw.serviceFee !== undefined) {
    priceVal = `₹${totalFeeNum.toLocaleString('en-IN')}`;
  }

  const visaSlug = raw.slug || raw.id || raw._id || raw.visaId;

  return {
    id: visaSlug,
    _id: raw._id || raw.id,
    slug: visaSlug,
    countryId: countrySlug || visaSlug,
    country: (countryName || countrySlug).toUpperCase(),
    countryName: countryName || countrySlug,
    displayName: raw.displayName || countryName || countrySlug,
    title: raw.title || `${countryName} ${raw.visaType || 'Visa'}`,
    flagUrl,
    flagEmoji,
    image,
    countryImage,
    customImage: hasCustom ? (raw.customImage || rawImage) : '',
    hasCustomImage: hasCustom,
    visaType: raw.visaType || 'E-Visa',
    validity: raw.validity || '30 Days',
    stayPeriod: raw.stayPeriod || raw.validity || '30 Days',
    entryType: raw.entryType || 'Single Entry',
    processingTime: typeof raw.processingTime === 'string' ? raw.processingTime.trim() : '',
    governmentFee: govFee,
    serviceFee: svcFee,
    totalFee: totalFeeNum,
    price: priceVal,
    fees: priceVal,
    guaranteedDate: '',
    availability: raw.availability || 'Available',
    documentCategory: raw.documentCategory || 'Only Passport',
    documentsSummary: raw.documentsSummary || 'Passport, Photograph',
    travelPurpose: raw.travelPurpose || 'Tourism',
    shortDescription: raw.shortDescription || raw.description || '',
    description: raw.description || raw.shortDescription || '',
    documentsRequired: Array.isArray(raw.documentsRequired) && raw.documentsRequired.length > 0
      ? raw.documentsRequired
      : Array.isArray(raw.documents) && raw.documents.length > 0
      ? raw.documents
      : Array.isArray(raw.requiredDocuments)
      ? raw.requiredDocuments
      : [],
    documents: Array.isArray(raw.documents) && raw.documents.length > 0
      ? raw.documents
      : Array.isArray(raw.documentsRequired) && raw.documentsRequired.length > 0
      ? raw.documentsRequired
      : Array.isArray(raw.requiredDocuments)
      ? raw.requiredDocuments
      : [],
    faqs: Array.isArray(raw.faqs) ? raw.faqs : [],
    passportPhotoRequired: raw.passportPhotoRequired,
    photoRequirements: raw.photoRequirements || null,
    passportValidityRequiredMonths: raw.passportValidityRequiredMonths,
    minimumAge: raw.minimumAge ?? null,
    maximumAge: raw.maximumAge ?? null,
    countryCode: raw.countryCode || countryObj?.code || '',
    countryFlag: flagEmoji,
    isPopular: Boolean(raw.isPopular),
    displayOrder: raw.displayOrder || 0,
    category: raw.category || 'Standard',
    popularity: Boolean(raw.isPopular),
    status: raw.status || (raw.isActive === false ? 'INACTIVE' : 'ACTIVE'),
    isActive: raw.isActive !== undefined ? raw.isActive : raw.status === 'ACTIVE'
  };
}

const STORAGE_KEY = 'mrvisa_visas';

class VisaService {
  constructor() {
    this._publicVisasCache = null;
    this._publicVisasFetchedAt = 0;
    this._publicVisasPromise = null;
  }

  invalidatePublicCache() {
    this._publicVisasCache = null;
    this._publicVisasFetchedAt = 0;
    this._publicVisasPromise = null;
  }

  /**
   * Helper to load stored visas from localStorage in mock mode
   */
  _getStoredVisas() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch (e) {
      console.warn('Failed to read stored visas:', e);
      return null;
    }
  }

  /**
   * Helper to persist visas to localStorage in mock mode
   */
  _setStoredVisas(visas) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(visas));
    } catch (e) {
      console.warn('Failed to persist visas:', e);
    }
  }

  /**
   * Fetch all visa offerings (both active and inactive for admin, or filtered)
   */
  async getAllVisas(options = {}) {
    if (isMockMode()) {
      const stored = this._getStoredVisas();
      const list = stored || mockVisas;
      return list.map(normalizeVisa);
    }
    const authContext = options?.authContext || AUTH_CONTEXTS.CUSTOMER;
    if (authContext === AUTH_CONTEXTS.ADMIN || options?.forceRefresh) {
      const rawList = await apiClient('/visas', { authContext });
      const items = Array.isArray(rawList) ? rawList : rawList.data || [];
      return items.map(normalizeVisa);
    }

    const now = Date.now();
    if (this._publicVisasCache && now - this._publicVisasFetchedAt < 15000) {
      return this._publicVisasCache;
    }
    if (this._publicVisasPromise) {
      return this._publicVisasPromise;
    }

    this._publicVisasPromise = (async () => {
      try {
        const rawList = await apiClient('/visas', { authContext: AUTH_CONTEXTS.CUSTOMER });
        const items = Array.isArray(rawList) ? rawList : rawList.data || [];
        const normalized = items.map(normalizeVisa);
        this._publicVisasCache = normalized;
        this._publicVisasFetchedAt = Date.now();
        return normalized;
      } finally {
        this._publicVisasPromise = null;
      }
    })();

    return this._publicVisasPromise;
  }

  /**
   * Fetch a specific visa by its unique ID or country slug
   */
  async getVisaById(id) {
    if (!id) return null;
    const cleanId = id.trim().toLowerCase();

    if (isMockMode()) {
      const all = await this.getAllVisas();
      const found = all.find(
        (v) =>
          v.id.toLowerCase() === cleanId ||
          v.countryId?.toLowerCase() === cleanId ||
          v.displayName?.toLowerCase() === cleanId ||
          v.country?.toLowerCase() === cleanId
      );
      return found ? normalizeVisa(found) : null;
    }

    try {
      const raw = await apiClient(`/visas/${encodeURIComponent(cleanId)}`);
      return normalizeVisa(raw.data || raw);
    } catch (err) {
      if (err?.status === 404) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Fetch visas for a specific destination country
   */
  async getVisasByCountry(countryId) {
    if (!countryId) return [];
    const cleanId = String(countryId).trim();

    if (isMockMode()) {
      const all = await this.getAllVisas();
      const lower = cleanId.toLowerCase();
      return all.filter(
        (v) =>
          v.countryId?.toLowerCase() === lower ||
          v.id.toLowerCase() === lower ||
          v.displayName?.toLowerCase() === lower
      );
    }

    try {
      const rawList = await apiClient(`/countries/${encodeURIComponent(cleanId)}/visas`);
      const items = Array.isArray(rawList) ? rawList : rawList.data || [];
      return items.map(normalizeVisa);
    } catch (err) {
      if (err?.status === 404) return [];
      throw err;
    }
  }

  /**
   * Update an existing visa (Admin & Customer Shared Data)
   */
  async updateVisa(id, updates, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    if (isMockMode()) {
      const all = await this.getAllVisas();
      const idx = all.findIndex((v) => v.id.toLowerCase() === id.toLowerCase());
      if (idx === -1) throw new Error(`Visa ${id} not found`);

      // Merge and normalize
      const updated = normalizeVisa({ ...all[idx], ...updates });
      all[idx] = updated;
      this._setStoredVisas(all);
      return updated;
    }

    const raw = await apiClient(`/visas/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updates,
      authContext
    });
    this.invalidatePublicCache();
    return normalizeVisa(raw.data || raw);
  }

  /**
   * Create a new visa offering with automatic slug generation, country linking, and validation
   */
  async createVisa(visaData, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    const countryName = String(visaData.countryName || visaData.displayName || '').trim();
    const countryId = String(visaData.countryId || generateSlug(countryName)).trim().toLowerCase();
    const visaType = String(visaData.visaType || 'Tourist Visa').trim();
    const stayPeriod = String(visaData.stayPeriod || visaData.validity || '30 Days').trim();
    const priceVal = String(visaData.price || visaData.fees || '₹0').trim();
    const formattedPrice = priceVal.startsWith('₹') ? priceVal : `₹${priceVal}`;

    const baseSlug = generateSlug(`${countryId}-${stayPeriod}-${visaType}`) || `${countryId}-${generateSlug(visaType)}`;

    if (isMockMode()) {
      const all = await this.getAllVisas();
      let uniqueId = visaData.id ? generateSlug(visaData.id) : baseSlug;
      let counter = 1;
      while (all.some((v) => v.id.toLowerCase() === uniqueId.toLowerCase())) {
        uniqueId = `${baseSlug}-${counter++}`;
      }

      // Fetch country metadata if available to auto-fill flag and name
      let flagEmoji = visaData.flagEmoji || '🌍';
      let flagUrl = visaData.flagUrl || '';
      try {
        const country = await countryService.getCountryById(countryId);
        if (country) {
          if (!flagEmoji || flagEmoji === '🌍') flagEmoji = country.flagEmoji || '🌍';
          if (!flagUrl) flagUrl = country.flagUrl || '';
        }
      } catch (e) {
        // ignore
      }

      const normalized = normalizeVisa({
        ...visaData,
        id: uniqueId,
        countryId,
        country: countryName.toUpperCase() || countryId.toUpperCase(),
        countryName: countryName || countryId,
        displayName: countryName || countryId,
        visaType,
        stayPeriod,
        validity: visaData.validity || '90 Days',
        entryType: visaData.entryType || 'Single Entry',
        processingTime: visaData.processingTime || '3–5 Days',
        price: formattedPrice,
        fees: formattedPrice,
        image: visaData.image || 'https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=1000&q=85',
        flagEmoji,
        flagUrl,
        travelPurpose: visaData.travelPurpose || 'Tourism',
        documentCategory: visaData.documentCategory || 'Only Passport',
        documentsSummary: visaData.documentsSummary || 'Passport, Photograph',
        shortDescription: visaData.shortDescription || visaData.description || `Explore ${countryName} with fast online ${visaType} processing.`,
        description: visaData.description || visaData.shortDescription || `Explore ${countryName} with fast online ${visaType} processing.`,
        documentsRequired: Array.isArray(visaData.documentsRequired) && visaData.documentsRequired.length > 0
          ? visaData.documentsRequired
          : Array.isArray(visaData.documents) && visaData.documents.length > 0
          ? visaData.documents
          : ['Passport Front & Back Scan', 'Passport Size Photo'],
        documents: Array.isArray(visaData.documents) && visaData.documents.length > 0
          ? visaData.documents
          : Array.isArray(visaData.documentsRequired) && visaData.documentsRequired.length > 0
          ? visaData.documentsRequired
          : ['Passport Front & Back Scan', 'Passport Size Photo'],
        faqs: Array.isArray(visaData.faqs) ? visaData.faqs : [],
        status: visaData.status || 'ACTIVE'
      });

      const updatedList = [normalized, ...all.filter((v) => v.id !== normalized.id)];
      this._setStoredVisas(updatedList);

      // Link to country record in countryService
      try {
        const country = await countryService.getCountryById(countryId);
        if (country) {
          const currentVisas = Array.isArray(country.visas) ? country.visas : [];
          if (!currentVisas.includes(uniqueId)) {
            await countryService.updateCountry(country.id, {
              visas: [...currentVisas, uniqueId]
            });
          }
        }
      } catch (err) {
        console.warn('Failed to link visa to country:', err);
      }

      return normalized;
    }

    const raw = await apiClient('/visas', {
      method: 'POST',
      body: visaData,
      authContext
    });
    this.invalidatePublicCache();
    return normalizeVisa(raw.data || raw);
  }

  /**
   * Toggle a visa's active status
   */
  async toggleVisaStatus(id, options = {}) {
    const visa = await this.getVisaById(id);
    if (!visa) throw new Error(`Visa ${id} not found`);
    const newStatus = visa.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    return this.updateVisa(id, { status: newStatus }, options);
  }

  /**
   * Deactivate a visa (mark status as INACTIVE)
   */
  async deactivateVisa(id, options = {}) {
    return this.updateVisa(id, { status: 'INACTIVE' }, options);
  }

  /**
   * Delete / Soft-delete a visa
   */
  async deleteVisa(id, options = {}) {
    const authContext = options?.authContext || AUTH_CONTEXTS.ADMIN;
    if (isMockMode()) {
      const all = await this.getAllVisas();
      // Soft-delete to preserve historic customer application references
      const updated = all.map((v) => (v.id === id ? { ...v, status: 'INACTIVE' } : v));
      this._setStoredVisas(updated);
      return true;
    }
    await apiClient(`/visas/${encodeURIComponent(id)}`, { method: 'DELETE', authContext });
    this.invalidatePublicCache();
    return true;
  }

  /**
   * Filter and search visas with query parameters
   */
  async searchVisas({ query = '', country = 'Any Country', visaType = 'All Visa Types', documentCategory = 'Any Documents' } = {}) {
    if (isMockMode()) {
      const all = await this.getAllVisas();
      const cleanQuery = query.trim().toLowerCase();

      return all.filter((v) => {
        // 1. Text search
        const matchesSearch =
          !cleanQuery ||
          v.displayName.toLowerCase().includes(cleanQuery) ||
          v.country.toLowerCase().includes(cleanQuery);

        // 2. Country filter
        const filterCountry = normalizeCountryName(country);
        const matchesCountry =
          filterCountry === 'all' ||
          (v.displayName && v.displayName.toLowerCase() === filterCountry) ||
          (v.countryName && v.countryName.toLowerCase() === filterCountry) ||
          (v.countryId && v.countryId.toLowerCase() === filterCountry) ||
          (v.country && v.country.toLowerCase() === filterCountry);

        // 3. Visa type filter (Exact data-driven comparison)
        const filterType = normalizeVisaType(visaType);
        const itemType = normalizeVisaType(v.visaType);
        const matchesType = filterType === 'all' || itemType === filterType;

        // 4. Document requirement filter
        const matchesDoc =
          documentCategory === 'Any Documents' ||
          (v.documentCategory &&
            v.documentCategory.toLowerCase() === documentCategory.toLowerCase());

        return matchesSearch && matchesCountry && matchesType && matchesDoc;
      });
    }

    const rawList = await apiClient('/visas/search', {
      params: { query, country, visaType, documentCategory }
    });
    const items = Array.isArray(rawList) ? rawList : rawList.data || [];
    return items.map(normalizeVisa);
  }

  /**
   * Get supported visa types for filters
   */
  getVisaTypes() {
    return ['E-Visa'];
  }

  /**
   * Get detailed visa type options with count badges
   */
  getVisaTypeOptions() {
    return [
      { label: 'E-Visa', count: 'Online', value: 'E-Visa' }
    ];
  }

  /**
   * Get detailed document filter options with count badges
   */
  getDocumentOptions() {
    return [
      { label: 'Any Documents', count: 147, value: 'Any Documents' },
      { label: 'Only Passport', count: 44, value: 'Only Passport' },
      { label: 'Passport & Bank Statements', count: 15, value: 'Passport & Bank Statements' },
      { label: 'Passport, Bank Statements & Income Tax Return', count: 43, value: 'Passport, Bank Statements & Income Tax Return' },
      { label: 'With US/UK/Schengen visa', count: 4, value: 'With US/UK/Schengen visa' }
    ];
  }
}

export const visaService = new VisaService();
export default visaService;
