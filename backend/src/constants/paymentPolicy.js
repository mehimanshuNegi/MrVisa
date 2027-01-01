import {
  PAYMENT_STATUS,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE
} from './statuses.js';
import { ApiError } from '../utils/apiError.js';

function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function getResourceLinkField(resourceType) {
  if (resourceType === PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST) return 'documentationRequest';
  if (resourceType === PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST) return 'dummyTicketRequest';
  if (resourceType === PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST) return 'hotelRequest';
  return 'application';
}

export function resolveDefaultStage(resourceType, stage) {
  if (stage) return String(stage).toUpperCase();
  if (!resourceType || resourceType === PAYMENT_RESOURCE_TYPE.APPLICATION) {
    return PAYMENT_STAGE.GOVERNMENT_FEE;
  }
  return PAYMENT_STAGE.FULL_ORDER;
}

/**
 * Computes authoritative payable amount for a resource & payment stage from its immutable pricingSnapshot.
 * Fails closed on missing snapshots, null/undefined values, NaN, negative amounts, or invalid counts.
 * NEVER coerces missing pricing values to 0.
 */
export function getAuthoritativeStageAmount(resourceType, resourceDoc, stage = '') {
  const cleanType = String(resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
  const effectiveStage = resolveDefaultStage(cleanType, stage);

  if (!resourceDoc || !isPlainObject(resourceDoc.pricingSnapshot)) {
    return {
      valid: false,
      amount: null,
      amountPaise: null,
      currency: 'INR',
      stage: effectiveStage,
      reason: 'Authoritative pricing snapshot is missing.'
    };
  }

  const snapshot = resourceDoc.pricingSnapshot;
  const currency = String(snapshot.currency || 'INR').trim().toUpperCase() || 'INR';

  if (cleanType === PAYMENT_RESOURCE_TYPE.APPLICATION) {
    const rawTravellerCount = snapshot.travellerCount ?? resourceDoc.travellers?.length;
    const travellerCount = Number(rawTravellerCount);
    if (!Number.isInteger(travellerCount) || travellerCount < 1) {
      return {
        valid: false,
        amount: null,
        amountPaise: null,
        currency,
        stage: effectiveStage,
        reason: 'Valid authoritative traveller count is missing from pricing snapshot.'
      };
    }

    let amount = null;
    if (effectiveStage === PAYMENT_STAGE.GOVERNMENT_FEE) {
      if (typeof snapshot.totalGovernmentFee === 'number' && Number.isFinite(snapshot.totalGovernmentFee)) {
        amount = snapshot.totalGovernmentFee;
      } else if (typeof snapshot.governmentFee === 'number' && Number.isFinite(snapshot.governmentFee)) {
        amount = Math.round(snapshot.governmentFee * travellerCount);
      }
    } else if (effectiveStage === PAYMENT_STAGE.SERVICE_FEE) {
      if (typeof snapshot.totalServiceFee === 'number' && Number.isFinite(snapshot.totalServiceFee)) {
        amount = snapshot.totalServiceFee;
      } else if (typeof snapshot.serviceFee === 'number' && Number.isFinite(snapshot.serviceFee)) {
        amount = Math.round(snapshot.serviceFee * travellerCount);
      }
    } else if (effectiveStage === PAYMENT_STAGE.FULL_ORDER) {
      if (typeof snapshot.totalAmount === 'number' && Number.isFinite(snapshot.totalAmount)) {
        amount = snapshot.totalAmount;
      }
    } else {
      return {
        valid: false,
        amount: null,
        amountPaise: null,
        currency,
        stage: effectiveStage,
        reason: `Unsupported payment stage '${effectiveStage}'.`
      };
    }

    if (amount === null || !Number.isFinite(amount) || amount < 0) {
      return {
        valid: false,
        amount: null,
        amountPaise: null,
        currency,
        stage: effectiveStage,
        reason: `Authoritative pricing field for stage '${effectiveStage}' is missing or invalid.`
      };
    }

    return {
      valid: true,
      amount,
      amountPaise: Math.round(amount * 100),
      currency,
      stage: effectiveStage,
      travellerCount,
      reason: ''
    };
  }

  // Non-visa service resources (DOCUMENTATION_REQUEST, DUMMY_TICKET_REQUEST, HOTEL_REQUEST)
  if (typeof snapshot.totalAmount !== 'number' || !Number.isFinite(snapshot.totalAmount) || snapshot.totalAmount < 0) {
    return {
      valid: false,
      amount: null,
      amountPaise: null,
      currency,
      stage: effectiveStage,
      reason: 'Authoritative total payable amount is missing or invalid on pricing snapshot.'
    };
  }

  return {
    valid: true,
    amount: snapshot.totalAmount,
    amountPaise:
      typeof snapshot.totalAmountPaise === 'number' && Number.isFinite(snapshot.totalAmountPaise)
        ? snapshot.totalAmountPaise
        : Math.round(snapshot.totalAmount * 100),
    currency,
    stage: effectiveStage,
    reason: ''
  };
}

/**
 * Validates that a Payment DB record authentically corresponds to the target resource, customer,
 * stage, currency, provider order identity, and authoritative amount.
 */
export function doesPaymentRecordMatchResource(paymentRecord, resourceType, resourceDoc, effectiveStage, expectedPaise, expectedCurrency = 'INR') {
  if (!paymentRecord || !resourceDoc) return false;
  if (paymentRecord.status !== PAYMENT_STATUS.SUCCESS) return false;

  const pType = String(paymentRecord.resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
  if (pType !== resourceType) return false;

  const linkField = getResourceLinkField(resourceType);
  const pLink = paymentRecord[linkField]?._id
    ? paymentRecord[linkField]._id.toString()
    : paymentRecord[linkField]?.toString();
  const rId = resourceDoc._id ? resourceDoc._id.toString() : resourceDoc.id?.toString();
  if (!pLink || !rId || pLink !== rId) return false;

  // Enforce customer ownership consistency when resource specifies a customer
  const rCust = resourceDoc.customer?._id
    ? resourceDoc.customer._id.toString()
    : (resourceDoc.customer?.toString() || resourceDoc.user?._id?.toString() || resourceDoc.user?.toString() || '');
  if (rCust) {
    const pCust = paymentRecord.customer?._id
      ? paymentRecord.customer._id.toString()
      : (paymentRecord.customer?.toString() || '');
    if (!pCust || pCust !== rCust) return false;
  }

  if (String(paymentRecord.paymentStage || '').toUpperCase() !== effectiveStage) return false;

  const cleanExpectedCurrency = String(expectedCurrency || 'INR').trim().toUpperCase() || 'INR';
  const pCurrency = String(paymentRecord.currency || 'INR').trim().toUpperCase() || 'INR';
  if (pCurrency !== cleanExpectedCurrency) return false;

  const pAmount = Number(paymentRecord.amount);
  if (!Number.isFinite(pAmount) || pAmount < 0) return false;
  if (Math.round(pAmount * 100) !== expectedPaise) return false;
  if (typeof paymentRecord.amountPaise === 'number' && Number.isFinite(paymentRecord.amountPaise) && paymentRecord.amountPaise !== expectedPaise) {
    return false;
  }

  // Require trusted provider order reference when payment amount > 0
  if (expectedPaise > 0) {
    const orderId = String(paymentRecord.providerOrderId || '').trim();
    if (!orderId) return false;
    const provider = String(paymentRecord.paymentProvider || 'RAZORPAY').toUpperCase();
    // In production, historical MOCK or synthetic test orders can NEVER satisfy commercial fulfillment checks.
    if (process.env.NODE_ENV === 'production') {
      if (provider === 'MOCK' || orderId.startsWith('order_mock_') || paymentRecord.metadata?.isTestPayment === true) {
        return false;
      }
    }
    const lockOrderId = resourceDoc.paymentLocks?.[effectiveStage]?.orderId;
    if (lockOrderId && String(lockOrderId).trim() !== orderId) {
      return false;
    }
    if (provider === 'RAZORPAY' && !String(paymentRecord.providerPaymentId || '').trim()) {
      return false;
    }
  }

  return true;
}

/**
 * Centralized payment satisfaction evaluator used across visa applications, documentation, flight & hotel services.
 * Strictly requires EITHER:
 *  1) Stage paymentStatus === SUCCESS (plus matching Payment record when provided/verified), OR
 *  2) Stage paymentStatus === NO_PAYMENT_REQUIRED AND valid immutable pricingSnapshot confirming exact amount === 0.
 * Bare amount === 0 WITHOUT NO_PAYMENT_REQUIRED is strictly denied.
 */
export function evaluatePaymentSatisfaction({
  resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
  resourceDoc,
  stage = '',
  paymentRecord = undefined
} = {}) {
  const cleanType = String(resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
  const effectiveStage = resolveDefaultStage(cleanType, stage);

  if (!resourceDoc) {
    return {
      satisfied: false,
      mode: 'MISSING_RESOURCE',
      stage: effectiveStage,
      authoritativeAmount: null,
      authoritativeAmountPaise: null,
      reason: 'Order record not found.'
    };
  }

  const auth = getAuthoritativeStageAmount(cleanType, resourceDoc, effectiveStage);
  if (!auth.valid) {
    return {
      satisfied: false,
      mode: 'INVALID_SNAPSHOT',
      stage: effectiveStage,
      authoritativeAmount: null,
      authoritativeAmountPaise: null,
      reason: auth.reason
    };
  }

  let stageStatus = '';
  if (cleanType === PAYMENT_RESOURCE_TYPE.APPLICATION) {
    if (effectiveStage === PAYMENT_STAGE.SERVICE_FEE) {
      stageStatus = resourceDoc.servicePaymentStatus;
    } else if (effectiveStage === PAYMENT_STAGE.GOVERNMENT_FEE) {
      stageStatus = resourceDoc.governmentPaymentStatus || resourceDoc.paymentStatus;
    } else {
      stageStatus = resourceDoc.paymentStatus;
    }
  } else {
    stageStatus = resourceDoc.paymentStatus;
  }

  if (stageStatus === PAYMENT_STATUS.SUCCESS) {
    if (paymentRecord !== undefined && !doesPaymentRecordMatchResource(paymentRecord, cleanType, resourceDoc, effectiveStage, auth.amountPaise, auth.currency)) {
      return {
        satisfied: false,
        mode: 'UNVERIFIED_PAYMENT_RECORD',
        stage: effectiveStage,
        authoritativeAmount: auth.amount,
        authoritativeAmountPaise: auth.amountPaise,
        currency: auth.currency,
        reason: 'Payment status is marked PAID but matching gateway/verified Payment record check failed.'
      };
    }

    return {
      satisfied: true,
      mode: 'PAID',
      stage: effectiveStage,
      authoritativeAmount: auth.amount,
      authoritativeAmountPaise: auth.amountPaise,
      currency: auth.currency,
      reason: ''
    };
  }

  if (stageStatus === PAYMENT_STATUS.NO_PAYMENT_REQUIRED) {
    if (auth.amount !== 0) {
      return {
        satisfied: false,
        mode: 'ZERO_FEE_MISMATCH',
        stage: effectiveStage,
        authoritativeAmount: auth.amount,
        authoritativeAmountPaise: auth.amountPaise,
        reason: 'Zero-fee exemption cannot be applied when authoritative payable amount is non-zero.'
      };
    }

    return {
      satisfied: true,
      mode: 'NO_PAYMENT_REQUIRED',
      stage: effectiveStage,
      authoritativeAmount: 0,
      authoritativeAmountPaise: 0,
      reason: ''
    };
  }

  return {
    satisfied: false,
    mode: stageStatus === PAYMENT_STATUS.REFUNDED ? 'REFUNDED' : 'PAYMENT_REQUIRED',
    stage: effectiveStage,
    authoritativeAmount: auth.amount,
    authoritativeAmountPaise: auth.amountPaise,
    reason: 'Confirmed payment or valid authoritative zero-fee status (NO_PAYMENT_REQUIRED) is required.'
  };
}

/**
 * Throws ApiError if payment satisfaction policy fails.
 */
export function assertPaymentSatisfied({
  resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
  resourceDoc,
  stage = '',
  paymentRecord = undefined,
  statusCode = 400,
  message = ''
} = {}) {
  const result = evaluatePaymentSatisfaction({ resourceType, resourceDoc, stage, paymentRecord });
  if (!result.satisfied) {
    const finalMsg = message || result.reason;
    if (statusCode === 403) {
      throw ApiError.forbidden(finalMsg);
    }
    throw ApiError.badRequest(finalMsg);
  }
  return result;
}

/**
 * Database-backed satisfaction verification requiring an actual confirmed Payment document whenever mode === 'PAID'.
 */
export async function verifyPaymentSatisfactionWithRecord({
  PaymentModel,
  resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
  resourceDoc,
  stage = ''
} = {}) {
  const cleanType = String(resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
  const effectiveStage = resolveDefaultStage(cleanType, stage);

  const initial = evaluatePaymentSatisfaction({ resourceType: cleanType, resourceDoc, stage: effectiveStage });
  if (!initial.satisfied) return initial;

  if (initial.mode === 'NO_PAYMENT_REQUIRED') {
    return initial;
  }

  if (!PaymentModel || typeof PaymentModel.findOne !== 'function' || !resourceDoc?._id) {
    return initial;
  }

  const linkField = getResourceLinkField(cleanType);
  const matchingPayment = await PaymentModel.findOne({
    resourceType: cleanType,
    [linkField]: resourceDoc._id,
    paymentStage: effectiveStage,
    status: PAYMENT_STATUS.SUCCESS
  });

  if (!matchingPayment) {
    // Also check legacy Visa Payment records lacking explicit resourceType field
    if (cleanType === PAYMENT_RESOURCE_TYPE.APPLICATION) {
      const legacyPayment = await PaymentModel.findOne({
        application: resourceDoc._id,
        paymentStage: effectiveStage,
        status: PAYMENT_STATUS.SUCCESS
      });
      if (legacyPayment && doesPaymentRecordMatchResource(legacyPayment, cleanType, resourceDoc, effectiveStage, initial.authoritativeAmountPaise, initial.currency)) {
        return { ...initial, paymentRecord: legacyPayment };
      }
    }
    return {
      satisfied: false,
      mode: 'MISSING_PAYMENT_RECORD',
      stage: effectiveStage,
      authoritativeAmount: initial.authoritativeAmount,
      authoritativeAmountPaise: initial.authoritativeAmountPaise,
      reason: 'Order payment status is inconsistent with confirmed Payment records.'
    };
  }

  if (!doesPaymentRecordMatchResource(matchingPayment, cleanType, resourceDoc, effectiveStage, initial.authoritativeAmountPaise, initial.currency)) {
    return {
      satisfied: false,
      mode: 'PAYMENT_RECORD_MISMATCH',
      stage: effectiveStage,
      authoritativeAmount: initial.authoritativeAmount,
      authoritativeAmountPaise: initial.authoritativeAmountPaise,
      reason: 'Confirmed Payment record does not match order customer, resource, stage, currency, provider order, or pricing snapshot.'
    };
  }

  return { ...initial, paymentRecord: matchingPayment };
}

/**
 * Throws ApiError if persisted DB-backed payment evidence verification fails.
 */
export async function assertPaymentSatisfiedWithRecord({
  PaymentModel,
  resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
  resourceDoc,
  stage = '',
  statusCode = 400,
  message = ''
} = {}) {
  const result = await verifyPaymentSatisfactionWithRecord({
    PaymentModel,
    resourceType,
    resourceDoc,
    stage
  });
  if (!result.satisfied) {
    const finalMsg = message || result.reason;
    if (statusCode === 403) {
      throw ApiError.forbidden(finalMsg);
    }
    throw ApiError.badRequest(finalMsg);
  }
  return result;
}
