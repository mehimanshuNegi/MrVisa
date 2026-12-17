import { Router } from 'express';
import {
  createPaymentOrder,
  verifyPayment,
  handleWebhook,
  reconcilePayment
} from '../controllers/payment.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { requireHostedTestAccessIfEnabled } from '../middleware/hostedTesting.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { paymentLimiter } from '../middleware/rateLimiter.middleware.js';
import {
  createPaymentOrderSchema,
  verifyPaymentSchema,
  reconcilePaymentSchema
} from '../validators/payment.validator.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

// Create payment order from backend pricing (Authenticated & Rate limited)
router.post('/initialize', paymentLimiter, authenticate, requireHostedTestAccessIfEnabled, validate(createPaymentOrderSchema), createPaymentOrder);
router.post('/create-order', paymentLimiter, authenticate, requireHostedTestAccessIfEnabled, validate(createPaymentOrderSchema), createPaymentOrder);

// Verify payment signature / complete transaction (Authenticated & Rate limited)
router.post('/verify', paymentLimiter, authenticate, requireHostedTestAccessIfEnabled, validate(verifyPaymentSchema), verifyPayment);

// Admin controlled gateway reconciliation for uncertain/pending orders
router.post('/reconcile', paymentLimiter, authenticate, authorize(ROLES.ADMIN), validate(reconcilePaymentSchema), reconcilePayment);

// Razorpay asynchronous webhook endpoint (Direct delivery, no client rate limiting)
router.post('/webhook', handleWebhook);

export default router;
