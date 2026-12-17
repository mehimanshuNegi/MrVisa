import { paymentService } from '../services/payment.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/apiError.js';
import { env } from '../config/environment.js';

export const createPaymentOrder = asyncHandler(async (req, res) => {
  const result = await paymentService.createPaymentOrder({
    applicationId: req.body.applicationId,
    resourceId: req.body.resourceId,
    resourceType: req.body.resourceType,
    paymentMethod: req.body.paymentMethod,
    paymentStage: req.body.paymentStage,
    customerUser: req.user || null,
    req
  });
  if (result?.noPaymentRequired) {
    return ApiResponse.success(res, result, 'No payment required for this stage');
  }
  return ApiResponse.created(res, result, 'Payment order generated successfully');
});

export const verifyPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.verifyPayment({
    orderId: req.body.orderId,
    paymentId: req.body.paymentId,
    signature: req.body.signature,
    applicationId: req.body.applicationId,
    resourceId: req.body.resourceId,
    resourceType: req.body.resourceType,
    customerUser: req.user || null,
    req
  });
  return ApiResponse.success(res, result, 'Payment verified successfully');
});

export const handleWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  if (env.NODE_ENV === 'production' && typeof req.rawBody !== 'string') {
    throw ApiError.badRequest('Raw webhook payload signature context is required.');
  }
  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body);

  const result = await paymentService.handleRazorpayWebhook({
    rawBody,
    signature,
    eventData: req.body,
    req
  });

  return ApiResponse.success(res, result, 'Webhook processed');
});

export const reconcilePayment = asyncHandler(async (req, res) => {
  const result = await paymentService.reconcilePaymentOrder({
    orderId: req.body.orderId,
    resourceId: req.body.resourceId,
    resourceType: req.body.resourceType,
    paymentStage: req.body.paymentStage,
    confirmClearIfAbsent: Boolean(req.body.confirmClearIfAbsent),
    reconciliationReason: req.body.reconciliationReason || '',
    providerEvidenceRef: req.body.providerEvidenceRef || '',
    adminUser: req.user || null,
    req
  });
  return ApiResponse.success(res, result, 'Payment gateway reconciliation completed');
});

export default {
  createPaymentOrder,
  verifyPayment,
  handleWebhook,
  reconcilePayment
};
