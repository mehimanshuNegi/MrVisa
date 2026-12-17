import mongoose from 'mongoose';
import { DummyTicketService } from '../models/DummyTicketService.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import { generateSlug } from './country.service.js';
import { escapeRegex } from '../utils/sanitize.js';
import { pricingService } from './pricing.service.js';
import { publicCache } from '../utils/publicCache.js';

class DummyTicketServicesService {
  /**
   * Fetch all dummy ticket packages/services
   */
  async getAllServices({
    query = '',
    status = 'ALL',
    page = 1,
    limit = 50,
    includeDeleted = false
  } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const cleanQuery = typeof query === 'string' ? query.trim() : '';

    const runQuery = async () => {
      const filter = {};
      if (!includeDeleted) filter.isDeleted = false;

      if (status === 'ACTIVE') filter.isActive = true;
      if (status === 'INACTIVE') filter.isActive = false;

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
        DummyTicketService.find(filter)
          .select('-__v')
          .sort({ displayOrder: 1, createdAt: 1 })
          .skip(skip)
          .limit(cleanLimit)
          .lean(),
        DummyTicketService.countDocuments(filter)
      ]);

      return {
        items: services,
        pagination: {
          page: cleanPage,
          limit: cleanLimit,
          total,
          totalPages: Math.ceil(total / cleanLimit) || 1
        }
      };
    };

    if (!includeDeleted && !cleanQuery && status === 'ACTIVE') {
      return publicCache.getOrFetch('dummyTickets', { status, page: cleanPage, limit: cleanLimit }, runQuery);
    }
    return runQuery();
  }

  /**
   * Find dummy ticket service by ID or slug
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
        $or: [
          { slug: clean.toLowerCase() },
          { title: { $regex: `^${safeClean}$`, $options: 'i' } }
        ],
        isDeleted: false
      };
    }

    return DummyTicketService.findOne(query);
  }

  /**
   * Create a new dummy ticket service offering
   */
  async createService(data, req = null) {
    const title = String(data.title || '').trim();
    if (!title) throw ApiError.badRequest('Service title is required');

    const baseSlug = data.slug ? generateSlug(data.slug) : generateSlug(title);
    let uniqueSlug = baseSlug || `dummy-ticket-${Date.now().toString(36)}`;
    let counter = 1;
    while (await DummyTicketService.findOne({ slug: uniqueSlug })) {
      uniqueSlug = `${baseSlug}-${counter++}`;
    }

    let parsedPrice = data.price;
    if (typeof parsedPrice === 'string') {
      const cleaned = parsedPrice.replace(/[^0-9.]/g, '');
      parsedPrice = cleaned ? Number(cleaned) : undefined;
    }

    const validatedPricing = pricingService.validateAdminPricingConfig('DUMMY_TICKET_SERVICE', {
      price: parsedPrice,
      additionalCharges: data.additionalCharges ?? 0,
      pricingUnit: data.pricingUnit,
      maxPassengers: data.maxPassengers ?? 9,
      maxSegments: data.maxSegments ?? 6,
      currency: data.currency || 'INR'
    });

    const service = await DummyTicketService.create({
      title,
      slug: uniqueSlug,
      shortDescription: data.shortDescription || '',
      description: data.description || '',
      price: validatedPricing.price,
      additionalCharges: validatedPricing.additionalCharges,
      pricingUnit: validatedPricing.pricingUnit,
      maxPassengers: validatedPricing.maxPassengers,
      maxSegments: validatedPricing.maxSegments,
      supportedItineraryTypes: Array.isArray(data.supportedItineraryTypes) && data.supportedItineraryTypes.length > 0
        ? data.supportedItineraryTypes
        : ['One Way', 'Return', 'Multi-City'],
      limitations: String(data.limitations || '').trim(),
      currency: validatedPricing.currency,
      type: data.type || 'Round Trip / Onward Reservation',
      deliveryTime: data.deliveryTime || '10–30 Minutes',
      validity: data.validity || 'Subject to itinerary & airline window',
      icon: data.icon || 'Plane',
      features: Array.isArray(data.features) && data.features.length > 0
        ? data.features
        : [
            'Formatted flight itinerary for visa submissions',
            'Onward, return, and multi-city itinerary options',
            'Booking reference details included in PDF delivery',
            'Delivered digitally to customer account & notifications'
          ],
      displayOrder: Number(data.displayOrder) || 0,
      isActive: data.status === 'INACTIVE' ? false : data.isActive !== false
    });

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_SERVICE,
      entityId: service._id,
      newValues: service.toJSON(),
      req
    });

    publicCache.invalidateNamespace('dummyTickets');
    return service;
  }

  /**
   * Update an existing dummy ticket service
   */
  async updateService(id, updates, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Dummy ticket service '${id}' not found`);

    const previous = service.toJSON();

    if (updates.slug) {
      const newSlug = generateSlug(updates.slug);
      if (newSlug && newSlug !== service.slug) {
        const existing = await DummyTicketService.findOne({ slug: newSlug, _id: { $ne: service._id } });
        if (existing) {
          throw ApiError.conflict(`A dummy ticket service with slug '${newSlug}' already exists`);
        }
        service.slug = newSlug;
      }
    }

    if (updates.title) service.title = updates.title.trim();
    if (updates.shortDescription !== undefined) service.shortDescription = updates.shortDescription.trim();
    if (updates.description !== undefined) service.description = updates.description.trim();
    if (updates.type !== undefined) service.type = updates.type.trim();
    if (updates.deliveryTime !== undefined) service.deliveryTime = updates.deliveryTime.trim();
    if (updates.validity !== undefined) service.validity = updates.validity.trim();
    if (updates.icon !== undefined) service.icon = updates.icon.trim();
    if (updates.currency) service.currency = updates.currency.trim().toUpperCase();
    if (updates.displayOrder !== undefined) service.displayOrder = Number(updates.displayOrder);

    if (Array.isArray(updates.features)) {
      service.features = updates.features.map(f => String(f).trim()).filter(Boolean);
    }
    if (Array.isArray(updates.supportedItineraryTypes)) {
      service.supportedItineraryTypes = updates.supportedItineraryTypes;
    }
    if (updates.limitations !== undefined) {
      service.limitations = String(updates.limitations || '').trim();
    }

    let priceChanged = false;
    if (
      updates.price !== undefined ||
      updates.additionalCharges !== undefined ||
      updates.pricingUnit !== undefined ||
      updates.maxPassengers !== undefined ||
      updates.maxSegments !== undefined ||
      updates.currency !== undefined
    ) {
      let nextPrice = updates.price;
      if (typeof nextPrice === 'string') {
        const cleaned = nextPrice.replace(/[^0-9.]/g, '');
        nextPrice = cleaned ? Number(cleaned) : undefined;
      }
      if (nextPrice === undefined) nextPrice = service.price;

      const validatedPricing = pricingService.validateAdminPricingConfig('DUMMY_TICKET_SERVICE', {
        price: nextPrice,
        additionalCharges: updates.additionalCharges !== undefined ? updates.additionalCharges : (service.additionalCharges ?? 0),
        pricingUnit: updates.pricingUnit !== undefined ? updates.pricingUnit : service.pricingUnit,
        maxPassengers: updates.maxPassengers !== undefined ? updates.maxPassengers : (service.maxPassengers ?? 9),
        maxSegments: updates.maxSegments !== undefined ? updates.maxSegments : (service.maxSegments ?? 6),
        currency: updates.currency !== undefined ? updates.currency : (service.currency || 'INR')
      });

      if (
        service.price !== validatedPricing.price ||
        (service.additionalCharges || 0) !== validatedPricing.additionalCharges ||
        service.pricingUnit !== validatedPricing.pricingUnit ||
        (service.currency || 'INR') !== validatedPricing.currency
      ) {
        priceChanged = true;
      }

      service.price = validatedPricing.price;
      service.additionalCharges = validatedPricing.additionalCharges;
      service.pricingUnit = validatedPricing.pricingUnit;
      service.maxPassengers = validatedPricing.maxPassengers;
      service.maxSegments = validatedPricing.maxSegments;
      service.currency = validatedPricing.currency;
    }

    if (updates.status !== undefined) {
      service.isActive = updates.status === 'ACTIVE';
    } else if (updates.isActive !== undefined) {
      service.isActive = Boolean(updates.isActive);
    }

    await service.save();
    publicCache.invalidateNamespace('dummyTickets');

    await auditService.log({
      action: priceChanged ? AUDIT_ACTIONS.PRICE_UPDATE : AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_SERVICE,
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
    if (!service) throw ApiError.notFound(`Dummy ticket service '${id}' not found`);
    return this.updateService(id, { isActive: !service.isActive }, req);
  }

  /**
   * Soft-delete dummy ticket service
   */
  async deleteService(id, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Dummy ticket service '${id}' not found`);

    service.isDeleted = true;
    service.isActive = false;
    await service.save();
    publicCache.invalidateNamespace('dummyTickets');

    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.DUMMY_TICKET_SERVICE,
      entityId: service._id,
      req
    });

    return true;
  }
}

export const dummyTicketService = new DummyTicketServicesService();
export default dummyTicketService;
