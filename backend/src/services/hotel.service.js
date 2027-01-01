import crypto from 'crypto';
import mongoose from 'mongoose';
import { HotelService } from '../models/HotelService.js';
import { HotelRequest } from '../models/HotelRequest.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import { pricingService } from './pricing.service.js';
import { verificationService } from './verification.service.js';
import { siteSettingsService } from './siteSettings.service.js';
import { generateSlug } from './country.service.js';
import { escapeRegex } from '../utils/sanitize.js';
import { publicCache } from '../utils/publicCache.js';
import { validateName } from '../utils/nameValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validatePhone, canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES, HOTEL_REQUEST_STATUS, PAYMENT_STATUS } from '../constants/statuses.js';
import { ROLES } from '../constants/roles.js';

class HotelServicesService {
  async getAllServices({ status = 'ALL', query = '', page = 1, limit = 50 } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const cleanQuery = typeof query === 'string' ? query.trim() : '';

    const runQuery = async () => {
      const filter = { isDeleted: false };
      if (status === 'ACTIVE') filter.isActive = true;
      if (status === 'INACTIVE') filter.isActive = false;

      if (cleanQuery) {
        const q = escapeRegex(cleanQuery);
        filter.$or = [
          { title: { $regex: q, $options: 'i' } },
          { slug: { $regex: q, $options: 'i' } },
          { description: { $regex: q, $options: 'i' } }
        ];
      }

      const skip = (cleanPage - 1) * cleanLimit;
      const [items, total] = await Promise.all([
        HotelService.find(filter).select('-__v').sort({ displayOrder: 1, createdAt: 1 }).skip(skip).limit(cleanLimit).lean(),
        HotelService.countDocuments(filter)
      ]);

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

    if (!cleanQuery && status === 'ACTIVE') {
      return publicCache.getOrFetch('hotels', { status, page: cleanPage, limit: cleanLimit }, runQuery);
    }
    return runQuery();
  }

  async getServiceById(idOrSlug) {
    if (!idOrSlug) return null;
    const clean = String(idOrSlug).trim();
    if (mongoose.Types.ObjectId.isValid(clean)) {
      return HotelService.findOne({ _id: clean, isDeleted: false });
    }
    return HotelService.findOne({ slug: clean.toLowerCase(), isDeleted: false });
  }

  async createService(data, req = null) {
    const title = String(data.title || '').trim();
    if (!title) throw ApiError.badRequest('Hotel service package title is required');

    const baseSlug = data.slug ? generateSlug(data.slug) : generateSlug(title);
    let uniqueSlug = baseSlug || `hotel-${Date.now().toString(36)}`;
    let counter = 1;
    while (await HotelService.findOne({ slug: uniqueSlug })) {
      uniqueSlug = `${baseSlug}-${counter++}`;
    }

    let pricingFields = {
      price: null,
      additionalCharges: 0,
      pricingUnit: '',
      maxGuests: Number(data.maxGuests) || 6,
      maxRooms: Number(data.maxRooms) || 4,
      maxNights: Number(data.maxNights) || 30,
      currency: String(data.currency || 'INR').toUpperCase()
    };

    const wantsConfigured = Boolean(data.isConfigured) || (data.price !== undefined && data.price !== null && data.price !== '' && data.pricingUnit);
    if (wantsConfigured) {
      pricingFields = pricingService.validateAdminPricingConfig('HOTEL_SERVICE', data);
    }

    const isConfigured = Boolean(wantsConfigured && pricingFields.price !== null && pricingFields.pricingUnit);
    const isActive = isConfigured && (data.status === 'ACTIVE' || data.isActive === true);

    const service = await HotelService.create({
      title,
      slug: uniqueSlug,
      shortDescription: String(data.shortDescription || '').trim(),
      description: String(data.description || '').trim(),
      ...pricingFields,
      processingTime: String(data.processingTime || '2–4 Hours').trim(),
      limitations: String(data.limitations || '').trim(),
      features: Array.isArray(data.features) ? data.features : [],
      displayOrder: Number(data.displayOrder) || 0,
      isConfigured,
      isActive
    });

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.HOTEL_SERVICE,
      entityId: service._id,
      newValues: service.toJSON(),
      req
    });

    publicCache.invalidateNamespace('hotels');
    return service;
  }

  async updateService(id, updates, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Hotel service package '${id}' not found`);
    const previous = service.toJSON();

    if (updates.title) service.title = String(updates.title).trim();
    if (updates.shortDescription !== undefined) service.shortDescription = String(updates.shortDescription || '').trim();
    if (updates.description !== undefined) service.description = String(updates.description || '').trim();
    if (updates.processingTime !== undefined) service.processingTime = String(updates.processingTime || '').trim();
    if (updates.limitations !== undefined) service.limitations = String(updates.limitations || '').trim();
    if (Array.isArray(updates.features)) service.features = updates.features.map((f) => String(f).trim()).filter(Boolean);
    if (updates.displayOrder !== undefined) service.displayOrder = Number(updates.displayOrder) || 0;

    let priceChanged = false;
    const isConfiguringPricing =
      updates.isConfigured === true ||
      updates.price !== undefined ||
      updates.additionalCharges !== undefined ||
      updates.pricingUnit !== undefined;

    if (isConfiguringPricing) {
      const validated = pricingService.validateAdminPricingConfig('HOTEL_SERVICE', {
        price: updates.price !== undefined ? updates.price : service.price,
        additionalCharges: updates.additionalCharges !== undefined ? updates.additionalCharges : (service.additionalCharges ?? 0),
        pricingUnit: updates.pricingUnit !== undefined ? updates.pricingUnit : service.pricingUnit,
        maxGuests: updates.maxGuests !== undefined ? updates.maxGuests : (service.maxGuests ?? 6),
        maxRooms: updates.maxRooms !== undefined ? updates.maxRooms : (service.maxRooms ?? 4),
        maxNights: updates.maxNights !== undefined ? updates.maxNights : (service.maxNights ?? 30),
        currency: updates.currency !== undefined ? updates.currency : (service.currency || 'INR')
      });

      if (
        service.price !== validated.price ||
        service.pricingUnit !== validated.pricingUnit ||
        (service.additionalCharges || 0) !== validated.additionalCharges
      ) {
        priceChanged = true;
      }

      service.price = validated.price;
      service.additionalCharges = validated.additionalCharges;
      service.pricingUnit = validated.pricingUnit;
      service.maxGuests = validated.maxGuests;
      service.maxRooms = validated.maxRooms;
      service.maxNights = validated.maxNights;
      service.currency = validated.currency;
      service.isConfigured = true;
    }

    if (updates.isConfigured === false) {
      service.isConfigured = false;
      service.isActive = false;
    }

    if (updates.status !== undefined || updates.isActive !== undefined) {
      const targetActive = updates.status !== undefined ? updates.status === 'ACTIVE' : Boolean(updates.isActive);
      if (targetActive && !service.isConfigured) {
        throw ApiError.badRequest('Cannot activate an unconfigured hotel reservation package. Configure price and pricing unit first.');
      }
      service.isActive = targetActive;
    }

    await service.save();
    publicCache.invalidateNamespace('hotels');

    await auditService.log({
      action: priceChanged ? AUDIT_ACTIONS.PRICE_UPDATE : AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.HOTEL_SERVICE,
      entityId: service._id,
      previousValues: previous,
      newValues: service.toJSON(),
      req
    });

    return service;
  }

  async deleteService(id, req = null) {
    const service = await this.getServiceById(id);
    if (!service) throw ApiError.notFound(`Hotel service package '${id}' not found`);
    service.isDeleted = true;
    service.isActive = false;
    await service.save();
    publicCache.invalidateNamespace('hotels');
    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.HOTEL_SERVICE,
      entityId: service._id,
      req
    });
    return true;
  }

  async quoteRequest({ serviceId, serviceSlug, slug, guests = 1, rooms = 1, nights = 1 }) {
    const service = await this.getServiceById(serviceId || serviceSlug || slug);
    if (!service || service.isDeleted) {
      throw ApiError.notFound('Hotel reservation package not found.');
    }
    if (!service.isConfigured || !service.isActive) {
      throw ApiError.badRequest('Hotel reservation checkout is unavailable until configured and activated by an administrator.');
    }
    const quote = pricingService.calculateServiceQuote({
      serviceType: 'HOTEL_SERVICE',
      serviceRecord: service,
      guests,
      rooms,
      nights
    });
    return { serviceId: service._id, serviceTitle: service.title, quote };
  }

  async createRequest(data, user = null, req = null) {
    if (!user) throw ApiError.unauthorized('Customer verification required.');
    if (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('Administrative accounts cannot submit customer hotel orders.');
    }

    const checkoutSessionId = String(data.checkoutSessionId || req?.headers?.['x-checkout-session-id'] || '').trim();
    if (!checkoutSessionId) throw ApiError.badRequest('Checkout session context is required.');

    const existing = await HotelRequest.findOne({ customer: user._id, checkoutSessionId, isDeleted: false });
    if (existing) return existing;

    const service = await this.getServiceById(data.serviceId || data.serviceSlug || data.slug);
    if (!service || service.isDeleted) throw ApiError.notFound('Hotel reservation package not found.');
    if (!service.isConfigured || !service.isActive) {
      throw ApiError.badRequest('Hotel reservation checkout is unavailable because this package has not been enabled by an administrator.');
    }

    const checkIn = String(data.stay?.checkInDate || '').trim();
    const checkOut = String(data.stay?.checkOutDate || '').trim();
    const city = String(data.stay?.city || '').trim();
    if (!city || !checkIn || !checkOut || checkOut <= checkIn) {
      throw ApiError.badRequest('Destination city, check-in date, and valid check-out date are required.');
    }

    const nights = Math.max(1, Math.ceil((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / (24 * 60 * 60 * 1000)));
    const guests = Math.max(1, Number(data.stay?.guests) || 1);
    const rooms = Math.max(1, Number(data.stay?.rooms) || 1);

    const quote = pricingService.calculateServiceQuote({
      serviceType: 'HOTEL_SERVICE',
      serviceRecord: service,
      guests,
      rooms,
      nights
    });
    pricingService.assertQuoteMatchesClientReview({
      quote,
      expectedTotalAmount: data.expectedTotalAmount,
      expectedPricingUpdatedAt: data.expectedPricingUpdatedAt
    });

    const leadCheck = validateName(data.contact?.leadGuestName);
    if (!leadCheck.isValid) throw ApiError.badRequest(leadCheck.error || 'Valid lead guest name is required.');
    const phoneCheck = validatePhone(data.contact?.phone);
    if (!phoneCheck.isValid) throw ApiError.badRequest(phoneCheck.error || 'Valid mobile number is required.');
    const canonicalPhone = canonicalizeVerifiedPhone(phoneCheck.normalized || data.contact?.phone);
    let normalizedEmail = '';
    if (data.contact?.email && String(data.contact.email).trim()) {
      const emailCheck = validateEmail(data.contact.email);
      if (!emailCheck.isValid) throw ApiError.badRequest(emailCheck.error);
      normalizedEmail = emailCheck.normalized;
    }

    await siteSettingsService.assertCommercialLegalReadiness();

    const checkoutEmail = String(normalizedEmail || user?.email || '').trim().toLowerCase();
    if (!checkoutEmail) throw ApiError.badRequest('A verified email address is required for checkout.');
    if (user?.email && String(user.email).trim().toLowerCase() !== checkoutEmail) {
      throw ApiError.badRequest('Checkout verification email must match your signed-in account email address.');
    }
    const otpLock = await verificationService.acquireVerificationTokenLock({
      target: checkoutEmail,
      type: 'EMAIL',
      verificationToken: data.verificationToken,
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId,
      serviceType: 'HOTEL'
    });
    if (!otpLock) throw ApiError.badRequest('Email verification is invalid, expired, or bound to another session.');

    const isZeroFee = quote.totalAmount === 0;
    const year = new Date().getFullYear();
    const referenceNumber = `HTL-${year}-${crypto.randomInt(10000, 99999)}`;

    let order = null;
    try {
      await verificationService.assertLockOwnership(otpLock);

      order = await HotelRequest.create({
        referenceNumber,
        customer: user._id,
        checkoutSessionId,
        service: service._id,
        serviceTitle: service.title,
        serviceSlug: service.slug,
        contact: { leadGuestName: leadCheck.normalized, phone: canonicalPhone, email: normalizedEmail },
        stay: {
          city,
          country: String(data.stay?.country || '').trim(),
          checkInDate: checkIn,
          checkOutDate: checkOut,
          nights,
          rooms,
          guests,
          specialRequests: String(data.stay?.specialRequests || '').trim()
        },
        totalAmount: quote.totalAmount,
        pricingSnapshot: quote,
        currency: quote.currency,
        paymentStatus: isZeroFee ? PAYMENT_STATUS.NO_PAYMENT_REQUIRED : PAYMENT_STATUS.PENDING,
        status: isZeroFee ? HOTEL_REQUEST_STATUS.IN_REVIEW : HOTEL_REQUEST_STATUS.PENDING_PAYMENT
      });

      await verificationService.assertLockOwnership(otpLock);
      const committed = await verificationService.commitVerificationTokenLock({ lockRecord: otpLock });
      if (!committed) {
        throw ApiError.conflict('Verification lock could not be finalized; please retry cleanly.');
      }
      return order;
    } catch (err) {
      if (order?._id) {
        await HotelRequest.findByIdAndUpdate(order._id, { $set: { isDeleted: true } }).catch(() => {});
      }
      await verificationService.releaseVerificationTokenLock(otpLock).catch(() => {});
      throw err;
    }
  }

  async getMyRequests(userId, { page = 1, limit = 25 } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    const filter = { customer: userId, isDeleted: false };
    const [items, total] = await Promise.all([
      HotelRequest.find(filter).sort({ createdAt: -1 }).skip((cleanPage - 1) * cleanLimit).limit(cleanLimit),
      HotelRequest.countDocuments(filter)
    ]);
    return { items, pagination: { page: cleanPage, limit: cleanLimit, total, totalPages: Math.ceil(total / cleanLimit) || 1 } };
  }

  async getAllRequests({ status = 'ALL', page = 1, limit = 50 } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const filter = { isDeleted: false };
    if (status && status !== 'ALL') filter.status = status;
    const [items, total] = await Promise.all([
      HotelRequest.find(filter).sort({ createdAt: -1 }).skip((cleanPage - 1) * cleanLimit).limit(cleanLimit),
      HotelRequest.countDocuments(filter)
    ]);
    return { items, pagination: { page: cleanPage, limit: cleanLimit, total, totalPages: Math.ceil(total / cleanLimit) || 1 } };
  }
}

export const hotelService = new HotelServicesService();
export default hotelService;
