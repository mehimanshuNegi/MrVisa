import mongoose from 'mongoose';
import { DocumentationService } from '../models/DocumentationService.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import { generateSlug } from './country.service.js';
import { escapeRegex } from '../utils/sanitize.js';
import { pricingService } from './pricing.service.js';
import { publicCache } from '../utils/publicCache.js';
import {
  normalizeDocumentationField,
  validateDocumentationConfig
} from '../utils/documentationEngine.js';
import {
  PHASE7_DOCUMENTATION_TEMPLATES,
  hydrateServiceWithPhase7Template
} from '../constants/documentationTemplates.js';

function normalizeSections(sections = []) {
  if (!Array.isArray(sections)) return [];
  return sections
    .filter((s) => s && String(s.name || s.title || '').trim())
    .map((s, idx) => ({
      id: String(s.id || '').trim() || `sec_${idx + 1}`,
      name: String(s.name || s.title).trim(),
      description: String(s.description || '').trim(),
      order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx + 1
    }));
}

function formatPlainServiceOutput(raw) {
  const hydrated = hydrateServiceWithPhase7Template(raw);
  const totalFee =
    (Number(hydrated.governmentFee) || 0) +
    (Number(hydrated.serviceFee) || 0) +
    (Number(hydrated.additionalCharges) || 0);
  return {
    ...hydrated,
    id: hydrated.id || (hydrated._id ? hydrated._id.toString() : undefined),
    status: hydrated.isActive ? 'ACTIVE' : 'INACTIVE',
    totalFee,
    price: hydrated.isComingSoon ? 'Coming Soon' : `₹${totalFee.toLocaleString('en-IN')}`,
    fees: hydrated.isComingSoon ? 'Coming Soon' : `₹${totalFee.toLocaleString('en-IN')}`
  };
}

class DocumentationServicesService {
  /**
   * Fetch all documentation services with filtering, search, and pagination
   */
  async getAllServices({
    query = '',
    category = '',
    status = 'ALL',
    includeComingSoon = false,
    page = 1,
    limit = 50,
    includeDeleted = false
  } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const cleanQuery = typeof query === 'string' ? query.trim() : '';
    const cleanCat = typeof category === 'string' ? category.trim() : '';

    const runQuery = async () => {
      const filter = {};
      if (!includeDeleted) filter.isDeleted = false;

      if (status === 'ACTIVE') filter.isActive = true;
      if (status === 'INACTIVE') filter.isActive = false;

      if (cleanCat) {
        filter.category = { $regex: new RegExp(`^${escapeRegex(cleanCat)}$`, 'i') };
      }

      if (cleanQuery) {
        const q = escapeRegex(cleanQuery);
        filter.$or = [
          { title: { $regex: q, $options: 'i' } },
          { slug: { $regex: q, $options: 'i' } },
          { shortDescription: { $regex: q, $options: 'i' } },
          { description: { $regex: q, $options: 'i' } }
        ];
      }

      const skip = (cleanPage - 1) * cleanLimit;
      const [services, total] = await Promise.all([
        DocumentationService.find(filter)
          .select('-__v -configHistory')
          .sort({ displayOrder: 1, createdAt: 1 })
          .skip(skip)
          .limit(cleanLimit)
          .lean(),
        DocumentationService.countDocuments(filter)
      ]);

      let items = services.map(formatPlainServiceOutput);

      // Surface GST Registration as Coming Soon when requested alongside ACTIVE services,
      // preserving inactive status so no unconfigured checkout can happen.
      if (includeComingSoon && status === 'ACTIVE' && cleanPage === 1 && !items.some((i) => i.slug === 'gst')) {
        const gstDb = await DocumentationService.findOne({ slug: 'gst' }).select('-__v -configHistory').lean();
        const gstBase = gstDb || {
          ...PHASE7_DOCUMENTATION_TEMPLATES.gst,
          _id: 'gst',
          id: 'gst',
          governmentFee: 0,
          serviceFee: 0,
          additionalCharges: 0,
          displayOrder: 6
        };
        const matchesQuery =
          !cleanQuery ||
          /gst/i.test(gstBase.title || '') ||
          /gst/i.test(gstBase.shortDescription || '');
        if (matchesQuery) {
          items.push(
            formatPlainServiceOutput({
              ...gstBase,
              isActive: false,
              isDeleted: false,
              isComingSoon: true
            })
          );
          items.sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));
        }
      }

      return {
        items,
        pagination: {
          page: cleanPage,
          limit: cleanLimit,
          total,
          totalPages: Math.ceil(total / cleanLimit) || 1
        }
      };
    };

    if (!includeDeleted && !cleanQuery && !cleanCat && status === 'ACTIVE') {
      return publicCache.getOrFetch(
        'documentation',
        { status, includeComingSoon: Boolean(includeComingSoon), page: cleanPage, limit: cleanLimit },
        runQuery
      );
    }
    return runQuery();
  }

  /**
   * Find raw Mongoose documentation service document by ID or slug (for updates/mutations)
   */
  async getServiceById(idOrSlug) {
    if (!idOrSlug) return null;
    let clean = String(idOrSlug).trim();
    try {
      clean = decodeURIComponent(clean);
    } catch {
      // ignore
    }

    let query;
    if (mongoose.Types.ObjectId.isValid(clean)) {
      query = { _id: clean, isDeleted: false };
    } else {
      const safeClean = escapeRegex(clean);
      query = {
        $or: [{ slug: clean.toLowerCase() }, { title: { $regex: `^${safeClean}$`, $options: 'i' } }],
        isDeleted: false
      };
    }

    return DocumentationService.findOne(query);
  }

  /**
   * Find hydrated read-safe service payload by ID or slug (for Customer UI & Preview)
   */
  async getHydratedServiceById(idOrSlug) {
    const clean = String(idOrSlug || '').trim().toLowerCase();
    const doc = await this.getServiceById(idOrSlug);
    if (doc) {
      return formatPlainServiceOutput(doc);
    }
    if (clean === 'gst') {
      const gstRaw = await DocumentationService.findOne({ slug: 'gst' }).select('-__v').lean();
      if (gstRaw) {
        return formatPlainServiceOutput({
          ...gstRaw,
          isActive: false,
          isComingSoon: true
        });
      }
      return formatPlainServiceOutput({
        ...PHASE7_DOCUMENTATION_TEMPLATES.gst,
        id: 'gst',
        governmentFee: 0,
        serviceFee: 0,
        additionalCharges: 0,
        isActive: false,
        isComingSoon: true
      });
    }
    return null;
  }

  /**
   * Create a new documentation service offering
   */
  async createService(data, req = null) {
    const title = String(data.title || '').trim();
    if (!title) throw ApiError.badRequest('Service title is required');

    const baseSlug = data.slug ? generateSlug(data.slug) : generateSlug(title);
    let uniqueSlug = baseSlug || `service-${Date.now().toString(36)}`;
    let counter = 1;
    while (await DocumentationService.findOne({ slug: uniqueSlug })) {
      uniqueSlug = `${baseSlug}-${counter++}`;
    }

    let rawSvcFee = data.serviceFee;
    if (rawSvcFee === undefined && data.price !== undefined) {
      const parsedPrice = Number(String(data.price).replace(/[^0-9.]/g, ''));
      rawSvcFee = Number.isNaN(parsedPrice) ? undefined : parsedPrice;
    }

    const validatedPricing = pricingService.validateAdminPricingConfig('DOCUMENTATION_SERVICE', {
      governmentFee: data.governmentFee ?? 0,
      serviceFee: rawSvcFee,
      additionalCharges: data.additionalCharges ?? 0,
      pricingUnit: data.pricingUnit || 'PER_ORDER',
      currency: data.currency || 'INR'
    });

    const normalizedSections = normalizeSections(data.sections || []);
    const incomingReqs = Array.isArray(data.requirements) ? data.requirements : [];
    const configValidation = validateDocumentationConfig({
      requirements: incomingReqs,
      sections: normalizedSections
    });
    if (!configValidation.isValid) {
      throw ApiError.badRequest(configValidation.errors.join(' '));
    }

    const normalizedReqs = configValidation.normalizedRequirements.map((r) => {
      const cleanItem = { ...r };
      delete cleanItem._id;
      delete cleanItem.id;
      return cleanItem;
    });

    const editor = req?.user?.email || 'Admin';
    const initialVersion = normalizedReqs.length > 0 || data.publishConfig ? 2 : 1;

    const service = await DocumentationService.create({
      title,
      slug: uniqueSlug,
      category: data.category || 'Business & Tax Compliance',
      shortDescription: data.shortDescription || '',
      description: data.description || '',
      icon: data.icon || 'FileText',
      image: data.image || '',
      features: Array.isArray(data.features) ? data.features : [],
      requiredDocuments:
        normalizedReqs.length > 0
          ? normalizedReqs.map((r) => r.title).filter(Boolean)
          : Array.isArray(data.requiredDocuments)
            ? data.requiredDocuments
            : [],
      requirements: normalizedReqs,
      sections: normalizedSections,
      faqs: Array.isArray(data.faqs) ? data.faqs : [],
      eligibilityNotes: Array.isArray(data.eligibilityNotes) ? data.eligibilityNotes.map((s) => String(s).trim()).filter(Boolean) : [],
      disclaimers: Array.isArray(data.disclaimers) ? data.disclaimers.map((s) => String(s).trim()).filter(Boolean) : [],
      sensitiveDataNotice: String(data.sensitiveDataNotice || '').trim(),
      isComingSoon: Boolean(data.isComingSoon),
      configVersion: initialVersion,
      configPublishedAt: new Date(),
      lastEditedBy: editor,
      configHistory: [
        {
          version: initialVersion,
          updatedAt: new Date(),
          updatedBy: editor,
          summary: 'Initial service configuration created',
          fieldCount: normalizedReqs.length
        }
      ],
      conditionPrompt: data.conditionPrompt || '',
      conditionOptions: Array.isArray(data.conditionOptions) ? data.conditionOptions : [],
      deliverablesHeader: data.deliverablesHeader || 'What NimuFly prepares for you',
      deliverables: Array.isArray(data.deliverables) ? data.deliverables : [],
      processingTime: data.processingTime || '2–4 Business Days',
      governmentFee: validatedPricing.governmentFee,
      serviceFee: validatedPricing.serviceFee,
      additionalCharges: validatedPricing.additionalCharges,
      pricingUnit: validatedPricing.pricingUnit,
      currency: validatedPricing.currency,
      displayOrder: Number(data.displayOrder) || 0,
      isActive: data.isComingSoon ? false : data.status === 'INACTIVE' ? false : data.isActive !== false
    });

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.DOCUMENTATION_SERVICE,
      entityId: service._id,
      newValues: service.toJSON(),
      req
    });

    publicCache.invalidateNamespace('documentation');
    return service;
  }

  /**
   * Update an existing documentation service with config validation, historical field protection, and versioning
   */
  async updateService(id, updates, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Documentation service '${id}' not found`);

    const previous = service.toJSON();

    if (updates.slug) {
      const newSlug = generateSlug(updates.slug);
      if (newSlug && newSlug !== service.slug) {
        if (['cover-letter', 'travel-itinerary', 'gst', 'itr', 'import-export', 'msme'].includes(service.slug)) {
          throw ApiError.conflict(`Core service slug '${service.slug}' cannot be changed to preserve historical orders.`);
        }
        const existing = await DocumentationService.findOne({ slug: newSlug, _id: { $ne: service._id } });
        if (existing) {
          throw ApiError.conflict(`A documentation service with slug '${newSlug}' already exists`);
        }
        service.slug = newSlug;
      }
    }

    if (updates.title) service.title = updates.title.trim();
    if (updates.category !== undefined) service.category = updates.category.trim();
    if (updates.shortDescription !== undefined) service.shortDescription = updates.shortDescription.trim();
    if (updates.description !== undefined) service.description = updates.description.trim();
    if (updates.icon !== undefined) service.icon = updates.icon.trim();
    if (updates.image !== undefined) service.image = updates.image.trim();
    if (updates.processingTime !== undefined) service.processingTime = updates.processingTime.trim();
    if (updates.currency) service.currency = updates.currency.trim().toUpperCase();
    if (updates.displayOrder !== undefined) service.displayOrder = Number(updates.displayOrder);
    if (updates.sensitiveDataNotice !== undefined) service.sensitiveDataNotice = String(updates.sensitiveDataNotice || '').trim();
    if (updates.isComingSoon !== undefined) service.isComingSoon = Boolean(updates.isComingSoon);

    if (Array.isArray(updates.features)) {
      service.features = updates.features.map((f) => String(f).trim()).filter(Boolean);
    }
    if (Array.isArray(updates.faqs)) {
      service.faqs = updates.faqs
        .filter((f) => f && String(f.question || '').trim() && String(f.answer || '').trim())
        .map((f) => ({ question: String(f.question).trim(), answer: String(f.answer).trim() }));
    }
    if (Array.isArray(updates.eligibilityNotes)) {
      service.eligibilityNotes = updates.eligibilityNotes.map((s) => String(s).trim()).filter(Boolean);
    }
    if (Array.isArray(updates.disclaimers)) {
      service.disclaimers = updates.disclaimers.map((s) => String(s).trim()).filter(Boolean);
    }
    if (Array.isArray(updates.sections)) {
      service.sections = normalizeSections(updates.sections);
    }

    let configChanged = false;
    if (Array.isArray(updates.requirements)) {
      const validation = validateDocumentationConfig({
        requirements: updates.requirements,
        sections: service.sections
      });
      if (!validation.isValid) {
        throw ApiError.badRequest(validation.errors.join(' '));
      }

      // Historical request protection: do not permanently delete fields referenced by submitted requests
      const existingReqs = Array.isArray(service.requirements) ? service.requirements.map(normalizeDocumentationField) : [];
      const nextFieldIds = new Set(validation.normalizedRequirements.map((r) => r.fieldId));
      const droppedReqs = existingReqs.filter((r) => !nextFieldIds.has(r.fieldId));

      let preservedLegacyFields = [];
      if (droppedReqs.length > 0 && typeof DocumentationRequest.find === 'function') {
        const historical = await DocumentationRequest.find({
          $or: [{ service: service._id }, { serviceSlug: service.slug }],
          isDeleted: false
        })
          .select('requirementsSnapshot details documents.documentType')
          .limit(300)
          .lean()
          .catch(() => []);

        const referencedKeys = new Set();
        for (const h of historical || []) {
          for (const snap of h.requirementsSnapshot || []) {
            if (snap?.fieldId) referencedKeys.add(String(snap.fieldId).toLowerCase());
            if (snap?.title) referencedKeys.add(String(snap.title).toLowerCase());
          }
          if (h.details && typeof h.details === 'object') {
            for (const dk of Object.keys(h.details)) {
              referencedKeys.add(String(dk).toLowerCase());
            }
          }
          for (const doc of h.documents || []) {
            if (doc?.documentType) referencedKeys.add(String(doc.documentType).toLowerCase());
          }
        }
        preservedLegacyFields = droppedReqs
          .filter(
            (r) =>
              referencedKeys.has(r.fieldId.toLowerCase()) ||
              referencedKeys.has(r.title.toLowerCase())
          )
          .map((r) => ({ ...r, isActive: false, required: false }));
      }

      const finalReqs = [...validation.normalizedRequirements, ...preservedLegacyFields].map((r) => {
        const item = { ...r };
        if (!mongoose.Types.ObjectId.isValid(item._id)) {
          delete item._id;
        }
        delete item.id;
        return item;
      });

      service.requirements = finalReqs;
      service.requiredDocuments = finalReqs.filter((r) => r.isActive !== false).map((r) => r.title).filter(Boolean);
      configChanged = true;
    } else if (Array.isArray(updates.requiredDocuments)) {
      service.requiredDocuments = updates.requiredDocuments.map((d) => String(d).trim()).filter(Boolean);
    }

    if (updates.conditionPrompt !== undefined) {
      service.conditionPrompt = String(updates.conditionPrompt || '').trim();
    }
    if (Array.isArray(updates.conditionOptions)) {
      service.conditionOptions = updates.conditionOptions.map((o) => String(o).trim()).filter(Boolean);
    }
    if (updates.deliverablesHeader !== undefined) {
      service.deliverablesHeader = String(updates.deliverablesHeader || '').trim();
    }
    if (Array.isArray(updates.deliverables)) {
      service.deliverables = updates.deliverables.map((d) => String(d).trim()).filter(Boolean);
    }

    let priceChanged = false;
    if (
      updates.governmentFee !== undefined ||
      updates.serviceFee !== undefined ||
      updates.price !== undefined ||
      updates.additionalCharges !== undefined ||
      updates.pricingUnit !== undefined ||
      updates.currency !== undefined
    ) {
      let nextSvc = updates.serviceFee;
      if (nextSvc === undefined && updates.price !== undefined) {
        const parsed = Number(String(updates.price).replace(/[^0-9.]/g, ''));
        nextSvc = Number.isNaN(parsed) ? undefined : parsed;
      }
      if (nextSvc === undefined) nextSvc = service.serviceFee;

      const validatedPricing = pricingService.validateAdminPricingConfig('DOCUMENTATION_SERVICE', {
        governmentFee: updates.governmentFee !== undefined ? updates.governmentFee : (service.governmentFee ?? 0),
        serviceFee: nextSvc,
        additionalCharges: updates.additionalCharges !== undefined ? updates.additionalCharges : (service.additionalCharges ?? 0),
        pricingUnit: updates.pricingUnit !== undefined ? updates.pricingUnit : (service.pricingUnit || 'PER_ORDER'),
        currency: updates.currency !== undefined ? updates.currency : (service.currency || 'INR')
      });

      if (
        service.governmentFee !== validatedPricing.governmentFee ||
        service.serviceFee !== validatedPricing.serviceFee ||
        (service.additionalCharges || 0) !== validatedPricing.additionalCharges ||
        (service.pricingUnit || 'PER_ORDER') !== validatedPricing.pricingUnit ||
        (service.currency || 'INR') !== validatedPricing.currency
      ) {
        priceChanged = true;
      }

      service.governmentFee = validatedPricing.governmentFee;
      service.serviceFee = validatedPricing.serviceFee;
      service.additionalCharges = validatedPricing.additionalCharges;
      service.pricingUnit = validatedPricing.pricingUnit;
      service.currency = validatedPricing.currency;
    }

    if (updates.status !== undefined) {
      service.isActive = updates.status === 'ACTIVE';
    } else if (updates.isActive !== undefined) {
      service.isActive = Boolean(updates.isActive);
    }

    if (service.isComingSoon || (service.slug === 'gst' && (!Array.isArray(service.requirements) || service.requirements.length === 0))) {
      service.isActive = false;
    }

    const shouldBumpVersion = configChanged || priceChanged || Boolean(updates.publishConfig);
    if (shouldBumpVersion) {
      const nextVer = Math.max(2, Number(service.configVersion || 1) + 1);
      const editor = req?.user?.email || 'Admin';
      service.configVersion = nextVer;
      service.configPublishedAt = new Date();
      service.lastEditedBy = editor;
      const history = Array.isArray(service.configHistory) ? service.configHistory : [];
      history.unshift({
        version: nextVer,
        updatedAt: new Date(),
        updatedBy: editor,
        summary: String(updates.changeSummary || (priceChanged && !configChanged ? 'Updated pricing configuration' : 'Updated service requirements/configuration')).trim(),
        fieldCount: Array.isArray(service.requirements) ? service.requirements.filter((r) => r.isActive !== false).length : 0
      });
      service.configHistory = history.slice(0, 20);
    }

    await service.save();
    publicCache.invalidateNamespace('documentation');

    await auditService.log({
      action: priceChanged ? AUDIT_ACTIONS.PRICE_UPDATE : AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.DOCUMENTATION_SERVICE,
      entityId: service._id,
      previousValues: previous,
      newValues: service.toJSON(),
      req
    });

    return service;
  }

  /**
   * Toggle active/inactive status
   */
  async toggleServiceStatus(id, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Documentation service '${id}' not found`);
    return this.updateService(id, { isActive: !service.isActive }, req);
  }

  /**
   * Soft-delete documentation service
   */
  async deleteService(id, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Documentation service '${id}' not found`);

    service.isDeleted = true;
    service.isActive = false;
    await service.save();
    publicCache.invalidateNamespace('documentation');

    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.DOCUMENTATION_SERVICE,
      entityId: service._id,
      req
    });

    return true;
  }
}

export const documentationService = new DocumentationServicesService();
export default documentationService;
