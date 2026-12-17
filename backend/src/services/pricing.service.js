import { ApiError } from '../utils/apiError.js';
import { PRICING_UNIT } from '../constants/statuses.js';

export const SUPPORTED_CURRENCIES = ['INR'];
export const MIN_RAZORPAY_NON_ZERO_INR = 1;
export const MAX_RAZORPAY_INR = 5000000; // ₹50,00,000 operational safety ceiling

function parseFiniteMonetary(value, fieldLabel) {
  if (value === undefined || value === null || value === '') {
    throw ApiError.badRequest(`${fieldLabel} must be explicitly configured.`);
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw ApiError.badRequest(`${fieldLabel} must be a valid finite number.`);
  }
  if (num < 0) {
    throw ApiError.badRequest(`${fieldLabel} cannot be negative.`);
  }
  if (num > MAX_RAZORPAY_INR) {
    throw ApiError.badRequest(`${fieldLabel} exceeds supported platform limit.`);
  }
  const roundedPaise = Math.round(num * 100);
  const canonical = roundedPaise / 100;
  if (Math.abs(canonical - num) > 1e-6) {
    throw ApiError.badRequest(`${fieldLabel} supports at most 2 decimal places.`);
  }
  return canonical;
}

function normalizeCurrency(rawCurrency) {
  const clean = String(rawCurrency || 'INR').trim().toUpperCase();
  if (!SUPPORTED_CURRENCIES.includes(clean)) {
    throw ApiError.badRequest(`Unsupported currency '${clean}'. Supported currencies: ${SUPPORTED_CURRENCIES.join(', ')}.`);
  }
  return clean;
}

function validatePayableAmount(totalAmount, label = 'Total amount') {
  if (totalAmount > 0 && totalAmount < MIN_RAZORPAY_NON_ZERO_INR) {
    throw ApiError.badRequest(
      `${label} (₹${totalAmount}) must be either ₹0 or at least ₹${MIN_RAZORPAY_NON_ZERO_INR} to satisfy gateway minimums.`
    );
  }
  return {
    totalAmount,
    totalAmountPaise: Math.round(totalAmount * 100)
  };
}

class PricingService {
  /**
   * Validates admin pricing payload updates across Visa, Documentation, Flight, and Hotel services.
   * Rejects missing/negative/malformed pricing rather than defaulting missing values to 0.
   */
  validateAdminPricingConfig(serviceType, payload = {}) {
    const type = String(serviceType || '').toUpperCase();
    const currency = normalizeCurrency(payload.currency || 'INR');

    if (type === 'VISA') {
      const governmentFee = parseFiniteMonetary(payload.governmentFee, 'Government fee');
      const serviceFee = parseFiniteMonetary(payload.serviceFee, 'Service fee');
      validatePayableAmount(governmentFee, 'Government fee');
      validatePayableAmount(serviceFee, 'Service fee');
      return {
        governmentFee,
        serviceFee,
        totalAmount: (Math.round(governmentFee * 100) + Math.round(serviceFee * 100)) / 100,
        currency
      };
    }

    if (type === 'DOCUMENTATION_SERVICE') {
      const governmentFee = parseFiniteMonetary(
        payload.governmentFee === undefined ? 0 : payload.governmentFee,
        'Government fee'
      );
      const serviceFee = parseFiniteMonetary(payload.serviceFee, 'Service fee');
      const additionalCharges = parseFiniteMonetary(
        payload.additionalCharges === undefined ? 0 : payload.additionalCharges,
        'Additional charges'
      );
      const pricingUnit = String(payload.pricingUnit || PRICING_UNIT.PER_ORDER).toUpperCase();
      if (![PRICING_UNIT.PER_ORDER, PRICING_UNIT.PER_PASSENGER].includes(pricingUnit)) {
        throw ApiError.badRequest(`Invalid documentation pricingUnit '${pricingUnit}'.`);
      }
      const totalAmount =
        (Math.round(governmentFee * 100) + Math.round(serviceFee * 100) + Math.round(additionalCharges * 100)) / 100;
      validatePayableAmount(totalAmount, 'Documentation service total fee');
      return {
        governmentFee,
        serviceFee,
        additionalCharges,
        pricingUnit,
        totalAmount,
        currency
      };
    }

    if (type === 'DUMMY_TICKET_SERVICE') {
      const price = parseFiniteMonetary(payload.price, 'Package price');
      const additionalCharges = parseFiniteMonetary(
        payload.additionalCharges === undefined ? 0 : payload.additionalCharges,
        'Additional charges'
      );
      const pricingUnit = String(payload.pricingUnit || '').toUpperCase();
      if (![PRICING_UNIT.PER_BOOKING, PRICING_UNIT.PER_PASSENGER].includes(pricingUnit)) {
        throw ApiError.badRequest('Flight reservation pricingUnit must be explicitly set to PER_BOOKING or PER_PASSENGER.');
      }
      const maxPassengers = Number(payload.maxPassengers ?? 9);
      const maxSegments = Number(payload.maxSegments ?? 6);
      if (!Number.isInteger(maxPassengers) || maxPassengers < 1 || maxPassengers > 20) {
        throw ApiError.badRequest('maxPassengers must be an integer between 1 and 20.');
      }
      if (!Number.isInteger(maxSegments) || maxSegments < 1 || maxSegments > 10) {
        throw ApiError.badRequest('maxSegments must be an integer between 1 and 10.');
      }
      const baseTotal = (Math.round(price * 100) + Math.round(additionalCharges * 100)) / 100;
      validatePayableAmount(baseTotal, 'Flight package price');
      return {
        price,
        additionalCharges,
        pricingUnit,
        maxPassengers,
        maxSegments,
        currency
      };
    }

    if (type === 'HOTEL_SERVICE') {
      const hasAnyPrice = payload.price !== undefined && payload.price !== null && payload.price !== '';
      if (!hasAnyPrice && !payload.pricingUnit) {
        return {
          price: null,
          pricingUnit: undefined,
          currency,
          isConfigured: false
        };
      }
      const price = parseFiniteMonetary(payload.price, 'Hotel package price');
      const pricingUnit = String(payload.pricingUnit || '').toUpperCase();
      if (![PRICING_UNIT.PER_BOOKING, PRICING_UNIT.PER_GUEST, PRICING_UNIT.PER_ROOM_NIGHT].includes(pricingUnit)) {
        throw ApiError.badRequest('Hotel pricingUnit must be PER_BOOKING, PER_GUEST, or PER_ROOM_NIGHT.');
      }
      validatePayableAmount(price, 'Hotel package price');
      return {
        price,
        pricingUnit,
        currency,
        isConfigured: true
      };
    }

    throw ApiError.badRequest(`Unsupported service type '${serviceType}' for pricing validation.`);
  }

  /**
   * Computes an authoritative quote & immutable pricingSnapshot from a MongoDB catalogue document.
   * Never uses hardcoded default prices for missing catalogue fields.
   */
  calculateServiceQuote({
    serviceType,
    serviceRecord,
    quantity = 1,
    passengers = 1,
    segments = 1,
    guests = 1,
    rooms = 1,
    nights = 1
  }) {
    const type = String(serviceType || '').toUpperCase();
    if (!serviceRecord || serviceRecord.isDeleted || !serviceRecord.isActive) {
      throw ApiError.badRequest('Selected service is currently unavailable or inactive.');
    }

    const currency = normalizeCurrency(serviceRecord.currency || 'INR');
    const pricingUpdatedAt = serviceRecord.updatedAt
      ? new Date(serviceRecord.updatedAt).toISOString()
      : new Date().toISOString();

    if (type === 'DOCUMENTATION_SERVICE') {
      if (serviceRecord.serviceFee === undefined || serviceRecord.serviceFee === null || !Number.isFinite(Number(serviceRecord.serviceFee))) {
        throw ApiError.badRequest('Documentation service fee is missing or misconfigured.');
      }
      if (serviceRecord.governmentFee === undefined || serviceRecord.governmentFee === null || !Number.isFinite(Number(serviceRecord.governmentFee))) {
        throw ApiError.badRequest('Documentation government fee configuration is invalid.');
      }
      const govFee = parseFiniteMonetary(serviceRecord.governmentFee, 'Government fee');
      const svcFee = parseFiniteMonetary(serviceRecord.serviceFee, 'Service fee');
      const addCharges = parseFiniteMonetary(
        serviceRecord.additionalCharges === undefined ? 0 : serviceRecord.additionalCharges,
        'Additional charges'
      );
      const pricingUnit = String(serviceRecord.pricingUnit || PRICING_UNIT.PER_ORDER).toUpperCase();
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
        throw ApiError.badRequest('Quantity must be an integer between 1 and 20.');
      }
      const multiplier = pricingUnit === PRICING_UNIT.PER_PASSENGER ? qty : 1;

      const totalGovFee = Math.round(govFee * 100 * multiplier) / 100;
      const totalSvcFee = Math.round(svcFee * 100 * multiplier) / 100;
      const totalAdditional = Math.round(addCharges * 100 * multiplier) / 100;
      const totalAmount =
        (Math.round(totalGovFee * 100) + Math.round(totalSvcFee * 100) + Math.round(totalAdditional * 100)) / 100;
      const { totalAmountPaise } = validatePayableAmount(totalAmount, 'Documentation order total');

      return {
        serviceId: serviceRecord._id ? serviceRecord._id.toString() : String(serviceRecord.id || ''),
        serviceName: serviceRecord.title || serviceRecord.name,
        packageId: serviceRecord.slug || '',
        pricingUnit,
        quantity: multiplier,
        currency,
        governmentFee: totalGovFee,
        serviceFee: totalSvcFee,
        additionalCharges: totalAdditional,
        unitGovernmentFee: govFee,
        unitServiceFee: svcFee,
        totalAmount,
        totalAmountPaise,
        pricingUpdatedAt,
        createdAt: new Date().toISOString()
      };
    }

    if (type === 'DUMMY_TICKET_SERVICE') {
      if (serviceRecord.price === undefined || serviceRecord.price === null || !Number.isFinite(Number(serviceRecord.price))) {
        throw ApiError.badRequest('Flight reservation package price is not configured.');
      }
      const pricingUnit = String(serviceRecord.pricingUnit || '').toUpperCase();
      if (![PRICING_UNIT.PER_BOOKING, PRICING_UNIT.PER_PASSENGER].includes(pricingUnit)) {
        throw ApiError.badRequest(
          'Flight package pricing unit is not configured by an administrator. Please configure PER_BOOKING or PER_PASSENGER in Admin Portal before checkout.'
        );
      }

      const pax = Number(passengers);
      const segs = Number(segments);
      const maxPax = Number(serviceRecord.maxPassengers || 9);
      const maxSegs = Number(serviceRecord.maxSegments || 6);
      if (!Number.isInteger(pax) || pax < 1 || pax > maxPax) {
        throw ApiError.badRequest(`Passenger count must be between 1 and ${maxPax} for this package.`);
      }
      if (!Number.isInteger(segs) || segs < 1 || segs > maxSegs) {
        throw ApiError.badRequest(`Flight segment count must be between 1 and ${maxSegs} for this package.`);
      }

      const basePrice = parseFiniteMonetary(serviceRecord.price, 'Package price');
      const addCharges = parseFiniteMonetary(
        serviceRecord.additionalCharges === undefined ? 0 : serviceRecord.additionalCharges,
        'Additional charges'
      );
      const multiplier = pricingUnit === PRICING_UNIT.PER_PASSENGER ? pax : 1;

      const totalSvcFee = Math.round(basePrice * 100 * multiplier) / 100;
      const totalAdditional = Math.round(addCharges * 100 * multiplier) / 100;
      const totalAmount = (Math.round(totalSvcFee * 100) + Math.round(totalAdditional * 100)) / 100;
      const { totalAmountPaise } = validatePayableAmount(totalAmount, 'Flight reservation total');

      return {
        serviceId: serviceRecord._id ? serviceRecord._id.toString() : String(serviceRecord.id || ''),
        serviceName: serviceRecord.title || serviceRecord.name,
        packageId: serviceRecord.slug || '',
        pricingUnit,
        quantity: multiplier,
        passengerCount: pax,
        segmentCount: segs,
        currency,
        governmentFee: 0,
        serviceFee: totalSvcFee,
        additionalCharges: totalAdditional,
        unitPrice: basePrice,
        totalAmount,
        totalAmountPaise,
        pricingUpdatedAt,
        createdAt: new Date().toISOString()
      };
    }

    if (type === 'HOTEL_SERVICE') {
      if (serviceRecord.isConfigured !== true || serviceRecord.price === undefined || serviceRecord.price === null || !serviceRecord.pricingUnit) {
        throw ApiError.badRequest('Hotel reservation pricing and fulfillment are not yet configured for checkout.');
      }
      const g = Number(guests);
      const r = Number(rooms);
      const n = Number(nights);
      if (!Number.isInteger(g) || g < 1 || g > (serviceRecord.maxGuests || 6)) {
        throw ApiError.badRequest(`Guest count must be between 1 and ${serviceRecord.maxGuests || 6}.`);
      }
      if (!Number.isInteger(r) || r < 1 || r > (serviceRecord.maxRooms || 3)) {
        throw ApiError.badRequest(`Room count must be between 1 and ${serviceRecord.maxRooms || 3}.`);
      }
      if (!Number.isInteger(n) || n < 1 || n > (serviceRecord.maxNights || 30)) {
        throw ApiError.badRequest(`Stay duration must be between 1 and ${serviceRecord.maxNights || 30} night(s).`);
      }

      const unitPrice = parseFiniteMonetary(serviceRecord.price, 'Hotel package price');
      const pricingUnit = String(serviceRecord.pricingUnit).toUpperCase();
      let multiplier = 1;
      if (pricingUnit === PRICING_UNIT.PER_GUEST) multiplier = g;
      else if (pricingUnit === PRICING_UNIT.PER_ROOM_NIGHT) multiplier = r * n;

      const totalAmount = Math.round(unitPrice * 100 * multiplier) / 100;
      const { totalAmountPaise } = validatePayableAmount(totalAmount, 'Hotel reservation total');

      return {
        serviceId: serviceRecord._id ? serviceRecord._id.toString() : String(serviceRecord.id || ''),
        serviceName: serviceRecord.title || serviceRecord.name,
        packageId: serviceRecord.slug || '',
        pricingUnit,
        quantity: multiplier,
        currency,
        governmentFee: 0,
        serviceFee: totalAmount,
        additionalCharges: 0,
        unitPrice,
        totalAmount,
        totalAmountPaise,
        pricingUpdatedAt,
        createdAt: new Date().toISOString()
      };
    }

    throw ApiError.badRequest(`Unsupported serviceType '${serviceType}'.`);
  }

  /**
   * Detects mid-checkout price changes so customers are never charged a higher/different price silently.
   */
  assertQuoteMatchesClientReview({ quote, expectedTotalAmount = undefined, expectedPricingUpdatedAt = '' }) {
    if (expectedTotalAmount !== undefined && expectedTotalAmount !== null && expectedTotalAmount !== '') {
      const expectedNum = Number(expectedTotalAmount);
      if (Number.isFinite(expectedNum) && Math.round(expectedNum * 100) !== quote.totalAmountPaise) {
        const err = ApiError.conflict(
          `Service price has changed from ₹${expectedNum.toLocaleString('en-IN')} to ₹${quote.totalAmount.toLocaleString('en-IN')}. Please review and confirm the revised amount before proceeding.`
        );
        err.errors = [{ code: 'PRICE_CHANGED', quote }];
        throw err;
      }
    }
    if (expectedPricingUpdatedAt && quote.pricingUpdatedAt && String(expectedPricingUpdatedAt) !== String(quote.pricingUpdatedAt)) {
      const err = ApiError.conflict(
        'Service pricing configuration was updated while preparing your order. Please review the updated quote and confirm.'
      );
      err.errors = [{ code: 'PRICE_CHANGED', quote }];
      throw err;
    }
  }
}

export const pricingService = new PricingService();
export default pricingService;
