import crypto from 'crypto';
import mongoose from 'mongoose';
import { Payment } from '../models/Payment.js';
import { Application } from '../models/Application.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { DummyTicketRequest } from '../models/DummyTicketRequest.js';
import { HotelRequest } from '../models/HotelRequest.js';
import { Document } from '../models/Document.js';
import { Visa } from '../models/Visa.js';
import { ApiError } from '../utils/apiError.js';
import { env } from '../config/environment.js';
import {
  PAYMENT_STATUS,
  PAYMENT_PROVIDER,
  PAYMENT_STAGE,
  PAYMENT_RESOURCE_TYPE,
  REQUIRED_ACTION,
  APPLICATION_STATUS,
  DOCUMENTATION_STATUS,
  DUMMY_TICKET_STATUS,
  HOTEL_REQUEST_STATUS,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES
} from '../constants/statuses.js';
import { ROLES } from '../constants/roles.js';
import { auditService } from './audit.service.js';
import { evaluateVisaIssuanceAccess } from '../utils/sanitize.js';
import { logger } from '../utils/logger.js';
import { getAuthoritativeStageAmount, verifyPaymentSatisfactionWithRecord } from '../constants/paymentPolicy.js';
import { notificationService } from './notification.service.js';
import { NOTIFICATION_EVENTS } from '../constants/notifications.js';

const ORDER_LOCK_STALE_MS = 30 * 1000;
const UNCERTAIN_ORDER_RETRY_COOLDOWN_MS = 20 * 1000;

class PaymentService {
  /**
   * Constant-time buffer comparison to prevent timing attacks on cryptographic HMAC digests
   */
  _safeTimingCompare(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    if (!a || !b) return false;
    try {
      const bufA = Buffer.from(a, 'utf8');
      const bufB = Buffer.from(b, 'utf8');
      if (bufA.length !== bufB.length) return false;
      return crypto.timingSafeEqual(bufA, bufB);
    } catch {
      return false;
    }
  }

  _getServiceResourceConfig(resourceType) {
    const clean = String(resourceType || '').toUpperCase();
    if (clean === PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST) {
      return {
        resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
        Model: DocumentationRequest,
        linkField: 'documentationRequest',
        nextStatus: DOCUMENTATION_STATUS.IN_REVIEW,
        pendingStatuses: ['PENDING', DOCUMENTATION_STATUS.PENDING_PAYMENT],
        prefix: 'DOC',
        label: 'Documentation order'
      };
    }
    if (clean === PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST) {
      return {
        resourceType: PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST,
        Model: DummyTicketRequest,
        linkField: 'dummyTicketRequest',
        nextStatus: DUMMY_TICKET_STATUS.IN_PROGRESS,
        pendingStatuses: ['New', DUMMY_TICKET_STATUS.PENDING_PAYMENT],
        prefix: 'FLT',
        label: 'Flight reservation order'
      };
    }
    if (clean === PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST) {
      return {
        resourceType: PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST,
        Model: HotelRequest,
        linkField: 'hotelRequest',
        nextStatus: HOTEL_REQUEST_STATUS.IN_REVIEW,
        pendingStatuses: [HOTEL_REQUEST_STATUS.PENDING_PAYMENT],
        prefix: 'HTL',
        label: 'Hotel reservation order'
      };
    }
    return null;
  }

  _isRazorpayConfigured() {
    return (
      Boolean(env.RAZORPAY_KEY_ID) &&
      Boolean(env.RAZORPAY_KEY_SECRET) &&
      !env.RAZORPAY_KEY_ID.includes('REPLACE_WITH_') &&
      !env.RAZORPAY_KEY_SECRET.includes('REPLACE_WITH_') &&
      (env.RAZORPAY_KEY_ID.startsWith('rzp_test_') || env.RAZORPAY_KEY_ID.startsWith('rzp_live_'))
    );
  }

  _isRazorpayLiveConfigured() {
    return (
      Boolean(env.RAZORPAY_KEY_ID) &&
      Boolean(env.RAZORPAY_KEY_SECRET) &&
      Boolean(env.RAZORPAY_WEBHOOK_SECRET) &&
      !env.RAZORPAY_KEY_ID.includes('REPLACE_WITH_') &&
      !env.RAZORPAY_KEY_SECRET.includes('REPLACE_WITH_') &&
      !env.RAZORPAY_WEBHOOK_SECRET.includes('REPLACE_WITH_') &&
      env.RAZORPAY_KEY_ID.startsWith('rzp_live_')
    );
  }

  _assertProductionLivePaymentsReady() {
    if (env.NODE_ENV === 'production' && !this._isRazorpayLiveConfigured()) {
      throw ApiError.serviceUnavailable(
        'Online payment is temporarily unavailable. Please try again shortly or contact support@nimufly.com.'
      );
    }
  }

  async _findResourceDoc(Model, idOrRef) {
    if (!idOrRef) return null;
    if (mongoose.Types.ObjectId.isValid(idOrRef)) {
      const byId = await Model.findById(idOrRef);
      if (byId) return byId;
    }
    return Model.findOne({ referenceNumber: String(idOrRef).trim().toUpperCase() });
  }

  async _createServicePaymentOrder({ resourceType, resourceId, paymentMethod = 'UPI', customerUser = null }) {
    const cfg = this._getServiceResourceConfig(resourceType);
    if (!cfg) {
      throw ApiError.badRequest(`Unsupported resource type: ${resourceType}`);
    }

    const record = await this._findResourceDoc(cfg.Model, resourceId);
    if (!record || record.isDeleted) {
      throw ApiError.notFound(`${cfg.label} not found`);
    }

    if (!customerUser) {
      throw ApiError.unauthorized(`Authentication required to create payment for this ${cfg.label.toLowerCase()}`);
    }
    const isAdmin = customerUser.role === ROLES.ADMIN || customerUser.role === ROLES.SUPER_ADMIN;
    if (customerUser.role !== ROLES.CUSTOMER && !isAdmin) {
      throw ApiError.forbidden(`You are not authorized to create payment for this ${cfg.label.toLowerCase()}`);
    }

    const ownerRef = record.customer || record.user;
    const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
    if (!isAdmin && (!ownerId || ownerId !== customerUser._id.toString())) {
      throw ApiError.forbidden(`You are not authorized to create payment for this ${cfg.label.toLowerCase()}`);
    }

    if (record.status === 'CANCELLED' || record.status === 'Cancelled' || record.status === 'REJECTED') {
      throw ApiError.badRequest(`Cancelled or rejected ${cfg.label.toLowerCase()}s cannot initiate payment.`);
    }

    const authAmount = getAuthoritativeStageAmount(cfg.resourceType, record, PAYMENT_STAGE.FULL_ORDER);
    if (!authAmount.valid) {
      throw ApiError.badRequest(authAmount.reason || `Authoritative pricing snapshot is missing on this ${cfg.label.toLowerCase()}.`);
    }

    const payableAmount = authAmount.amount;
    const amountPaise = authAmount.amountPaise;
    const currency = authAmount.currency;
    const stage = PAYMENT_STAGE.FULL_ORDER;

    if (amountPaise > 0 && amountPaise < 100) {
      throw ApiError.badRequest('Minimum online payment amount is ₹1 (100 paise).');
    }

    if (record.paymentStatus === PAYMENT_STATUS.SUCCESS || record.paymentStatus === PAYMENT_STATUS.NO_PAYMENT_REQUIRED) {
      throw ApiError.badRequest(`Payment has already been satisfied for this ${cfg.label.toLowerCase()}.`);
    }

    if (payableAmount === 0) {
      await cfg.Model.findByIdAndUpdate(record._id, {
        $set: {
          paymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
          status: cfg.pendingStatuses.includes(record.status) ? cfg.nextStatus : record.status
        }
      });
      return {
        noPaymentRequired: true,
        orderId: null,
        amount: 0,
        currency,
        paymentStage: stage,
        resourceType: cfg.resourceType,
        status: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
        resourceReference: record.referenceNumber || record._id.toString(),
        applicationReference: record.referenceNumber || record._id.toString()
      };
    }

    const snapshot = record.pricingSnapshot;
    this._assertProductionLivePaymentsReady();
    const isRazorpayConfigured = this._isRazorpayConfigured();
    const expectedProvider = isRazorpayConfigured ? PAYMENT_PROVIDER.RAZORPAY : PAYMENT_PROVIDER.MOCK;
    const activeCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const findReusableOrder = () =>
      Payment.findOne({
        resourceType: cfg.resourceType,
        [cfg.linkField]: record._id,
        paymentStage: stage,
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: expectedProvider,
        amount: payableAmount,
        currency,
        createdAt: { $gt: activeCutoff }
      }).sort({ createdAt: -1 });

    const existingPendingOrder = await findReusableOrder();
    if (existingPendingOrder?.providerOrderId) {
      return {
        orderId: existingPendingOrder.providerOrderId,
        order_id: existingPendingOrder.providerOrderId,
        amount: payableAmount,
        amountPaise,
        currency,
        keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
        provider: expectedProvider,
        paymentStage: stage,
        resourceType: cfg.resourceType,
        resourceReference: record.referenceNumber || record._id.toString(),
        applicationReference: record.referenceNumber || record._id.toString(),
        reused: true
      };
    }

    const lockPath = 'paymentLocks.FULL_ORDER';
    const stageLock = record.paymentLocks?.FULL_ORDER;
    if (stageLock?.uncertainAt) {
      const elapsed = Date.now() - new Date(stageLock.uncertainAt).getTime();
      if (elapsed < UNCERTAIN_ORDER_RETRY_COOLDOWN_MS) {
        throw ApiError.serviceUnavailable(
          'A recent payment gateway request timed out and its final order status is being confirmed. Please wait a few seconds and retry safely.'
        );
      }
      if (isRazorpayConfigured && stageLock.uncertainReceipt) {
        const reconciled = await this._reconcileUncertainReceiptOrder({
          Model: cfg.Model,
          record,
          lockPath,
          receipt: stageLock.uncertainReceipt,
          resourceType: cfg.resourceType,
          linkField: cfg.linkField,
          stage,
          payableAmount,
          amountPaise,
          currency,
          customerUser,
          paymentMethod,
          snapshot,
          ownerRef,
          prefix: cfg.prefix
        });
        if (reconciled) {
          return reconciled;
        }
      } else if (stageLock.uncertainPendingReconciliation) {
        throw ApiError.serviceUnavailable(
          'This payment attempt requires administrator reconciliation before initiating a new order.'
        );
      }
    }

    const now = new Date();
    const lockStaleCutoff = new Date(now.getTime() - ORDER_LOCK_STALE_MS);
    const lockId = crypto.randomBytes(12).toString('hex');

    const lockedRecord = await cfg.Model.findOneAndUpdate(
      {
        _id: record._id,
        $or: [
          { [`${lockPath}.lockedAt`]: null },
          { [`${lockPath}.lockedAt`]: { $exists: false } },
          { [`${lockPath}.lockedAt`]: { $lte: lockStaleCutoff } }
        ]
      },
      {
        $set: {
          [`${lockPath}.lockId`]: lockId,
          [`${lockPath}.lockedAt`]: now,
          [`${lockPath}.lastError`]: ''
        }
      },
      { new: true }
    );

    if (!lockedRecord) {
      const winnerPending = await findReusableOrder();
      if (winnerPending?.providerOrderId) {
        return {
          orderId: winnerPending.providerOrderId,
          amount: payableAmount,
          amountPaise,
          currency,
          keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
          provider: expectedProvider,
          paymentStage: stage,
          resourceType: cfg.resourceType,
          resourceReference: record.referenceNumber || record._id.toString(),
          applicationReference: record.referenceNumber || record._id.toString(),
          reused: true
        };
      }
      throw ApiError.conflict('Payment order initialization is already in progress. Please wait a moment and retry.');
    }

    let uncertainTimeout = false;
    let attemptReceipt = '';
    try {
      const postLockExisting = await findReusableOrder();
      if (postLockExisting?.providerOrderId) {
        return {
          orderId: postLockExisting.providerOrderId,
          amount: payableAmount,
          amountPaise,
          currency,
          keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
          provider: expectedProvider,
          paymentStage: stage,
          resourceType: cfg.resourceType,
          resourceReference: record.referenceNumber || record._id.toString(),
          applicationReference: record.referenceNumber || record._id.toString(),
          reused: true
        };
      }

      if (isRazorpayConfigured) {
        try {
          const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
          const ref = record.referenceNumber || record._id.toString().slice(-10).toUpperCase();
          attemptReceipt = `${ref}_${cfg.prefix}_${Math.floor(now.getTime() / 60000)}`.substring(0, 40);
          const receipt = attemptReceipt;

          const response = await fetch('https://api.razorpay.com/v1/orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: authHeader
            },
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({
              amount: amountPaise,
              currency,
              receipt,
              notes: {
                resourceType: cfg.resourceType,
                resourceId: record._id.toString(),
                referenceNumber: ref,
                paymentStage: stage
              }
            })
          });

          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            logger.error('Razorpay service order creation failed:', errData);
            if (response.status === 401) {
              throw ApiError.badGateway(errData.error?.description || 'Payment gateway authentication failed on server. Please contact support.');
            }
            throw new Error(errData.error?.description || 'Razorpay order creation failed');
          }

          const razorpayOrder = await response.json();

          await Payment.create({
            resourceType: cfg.resourceType,
            [cfg.linkField]: record._id,
            customer: customerUser?._id || ownerRef || null,
            paymentStage: stage,
            amount: payableAmount,
            amountPaise,
            currency,
            pricingSnapshot: snapshot,
            status: PAYMENT_STATUS.PENDING,
            paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
            providerOrderId: razorpayOrder.id,
            paymentMethod,
            metadata: {
              resourceType: cfg.resourceType,
              stage,
              serviceSlug: snapshot.packageId || snapshot.serviceName || ''
            }
          });

          return {
            orderId: razorpayOrder.id,
            order_id: razorpayOrder.id,
            amount: payableAmount,
            amountPaise,
            currency,
            keyId: env.RAZORPAY_KEY_ID,
            provider: PAYMENT_PROVIDER.RAZORPAY,
            paymentStage: stage,
            resourceType: cfg.resourceType,
            resourceReference: record.referenceNumber || record._id.toString(),
            applicationReference: record.referenceNumber || record._id.toString()
          };
        } catch (err) {
          if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout|aborted|fetch failed/i.test(String(err?.message || ''))) {
            uncertainTimeout = true;
          }
          logger.error('Failed to initialize Razorpay service order:', { error: err.message, uncertainTimeout });
          if (uncertainTimeout) {
            throw ApiError.badGateway('Payment gateway request timed out before confirmation. Please retry in a few seconds.');
          }
          if (err instanceof ApiError) {
            throw err;
          }
          throw ApiError.internal(`Payment gateway initialization failed: ${err.message}`);
        }
      }

      if (env.NODE_ENV === 'production') {
        throw ApiError.internal('Payment gateway credentials missing in production. Payments fail closed.');
      }

      const mockOrderId = `order_mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await Payment.create({
        resourceType: cfg.resourceType,
        [cfg.linkField]: record._id,
        customer: customerUser?._id || ownerRef || null,
        paymentStage: stage,
        amount: payableAmount,
        amountPaise,
        currency,
        pricingSnapshot: snapshot,
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.MOCK,
        providerOrderId: mockOrderId,
        paymentMethod,
        metadata: {
          resourceType: cfg.resourceType,
          stage,
          serviceSlug: snapshot.packageId || snapshot.serviceName || ''
        }
      });

      return {
        orderId: mockOrderId,
        amount: payableAmount,
        amountPaise,
        currency,
        keyId: 'mock_key_nimufly_dev',
        provider: PAYMENT_PROVIDER.MOCK,
        paymentStage: stage,
        resourceType: cfg.resourceType,
        resourceReference: record.referenceNumber || record._id.toString(),
        applicationReference: record.referenceNumber || record._id.toString()
      };
    } finally {
      try {
        await cfg.Model.findOneAndUpdate(
          { _id: record._id, [`${lockPath}.lockId`]: lockId },
          {
            $set: {
              [`${lockPath}.lockedAt`]: null,
              [`${lockPath}.lockId`]: '',
              ...(uncertainTimeout
                ? {
                    [`${lockPath}.uncertainAt`]: new Date(),
                    [`${lockPath}.uncertainReceipt`]: attemptReceipt,
                    [`${lockPath}.uncertainPendingReconciliation`]: true
                  }
                : {
                    [`${lockPath}.uncertainAt`]: null,
                    [`${lockPath}.uncertainReceipt`]: '',
                    [`${lockPath}.uncertainPendingReconciliation`]: false
                  })
            }
          }
        );
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  async _reconcileUncertainReceiptOrder({
    Model,
    record,
    lockPath,
    receipt,
    resourceType,
    linkField,
    stage,
    payableAmount,
    amountPaise,
    currency,
    customerUser = null,
    paymentMethod = 'UPI',
    snapshot = null,
    ownerRef = null
  }) {
    if (!receipt || !this._isRazorpayConfigured()) return null;

    let ordersData = null;
    try {
      const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const resp = await fetch(
        `https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(receipt)}&count=20`,
        {
          method: 'GET',
          headers: { Authorization: authHeader },
          signal: AbortSignal.timeout(5000)
        }
      );
      if (!resp.ok) {
        throw ApiError.serviceUnavailable(
          'Pending gateway order reconciliation failed temporarily. Please retry in a few seconds or contact support.'
        );
      }
      ordersData = await resp.json();
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw ApiError.serviceUnavailable(
        'Payment gateway reconciliation check timed out. Retrying without confirmation is blocked to prevent duplicate charges.'
      );
    }

    const items = Array.isArray(ordersData?.items) ? ordersData.items : [];
    if (items.length >= 20) {
      await Model.findByIdAndUpdate(record._id, {
        $set: { [`${lockPath}.uncertainPendingReconciliation`]: true }
      });
      throw ApiError.serviceUnavailable(
        'Gateway receipt lookup returned too many records to guarantee completeness. Pending administrator reconciliation required.'
      );
    }
    const matchingOrders = items.filter(
      (ord) =>
        ord &&
        ord.id &&
        ord.receipt === receipt &&
        Number(ord.amount) === amountPaise &&
        String(ord.currency || 'INR').toUpperCase() === currency
    );

    if (matchingOrders.length > 1) {
      await Model.findByIdAndUpdate(record._id, {
        $set: { [`${lockPath}.uncertainPendingReconciliation`]: true }
      });
      throw ApiError.conflict(
        'Multiple gateway orders matched the timed-out receipt. Automatic order selection is blocked; please resolve via administrator payment reconciliation.'
      );
    }

    const matchedOrder = matchingOrders[0] || null;
    if (matchedOrder) {
      let existing = await Payment.findOne({ providerOrderId: matchedOrder.id });
      if (!existing) {
        existing = await Payment.create({
          resourceType,
          [linkField]: record._id,
          customer: customerUser?._id || ownerRef || null,
          paymentStage: stage,
          amount: payableAmount,
          amountPaise,
          currency,
          ...(snapshot ? { pricingSnapshot: snapshot } : {}),
          status: PAYMENT_STATUS.PENDING,
          paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
          providerOrderId: matchedOrder.id,
          paymentMethod,
          metadata: {
            resourceType,
            stage,
            recoveredFromTimeout: true,
            receipt
          }
        });
      }

      await Model.findByIdAndUpdate(record._id, {
        $set: {
          [`${lockPath}.uncertainAt`]: null,
          [`${lockPath}.uncertainReceipt`]: '',
          [`${lockPath}.uncertainPendingReconciliation`]: false
        }
      });

      const ref = record.referenceNumber || record._id.toString();
      return {
        orderId: existing.providerOrderId,
        amount: payableAmount,
        amountPaise,
        currency,
        keyId: env.RAZORPAY_KEY_ID,
        provider: PAYMENT_PROVIDER.RAZORPAY,
        paymentStage: stage,
        resourceType,
        resourceReference: ref,
        applicationReference: ref,
        reused: true,
        recoveredFromTimeout: true
      };
    }

    // Fail CLOSED when receipt lookup returns 0 matches: Razorpay receipt indexing can lag, so blindly
    // creating another order risks double charging. Hold pending reconciliation for admin / safe retry.
    await Model.findByIdAndUpdate(record._id, {
      $set: {
        [`${lockPath}.uncertainPendingReconciliation`]: true
      }
    });
    throw ApiError.serviceUnavailable(
      'Payment gateway order confirmation could not be verified after the timeout. Automatic duplicate order creation is blocked; please retry confirmation later or contact administrator reconciliation.'
    );
  }

  /**
   * Initializes a payment order for an application or service request
   * NEVER trusts amounts from frontend; always fetches backend-verified pricing from immutable pricingSnapshot
   */
  async createPaymentOrder({
    applicationId,
    resourceId = '',
    resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
    paymentMethod = 'UPI',
    paymentStage = PAYMENT_STAGE.GOVERNMENT_FEE,
    customerUser = null,
    req: _req = null
  }) {
    const cleanResourceType = String(resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
    if (cleanResourceType !== PAYMENT_RESOURCE_TYPE.APPLICATION) {
      return this._createServicePaymentOrder({
        resourceType: cleanResourceType,
        resourceId: resourceId || applicationId,
        paymentMethod,
        customerUser
      });
    }

    const stage = (paymentStage || PAYMENT_STAGE.GOVERNMENT_FEE).toUpperCase();
    if (![PAYMENT_STAGE.GOVERNMENT_FEE, PAYMENT_STAGE.SERVICE_FEE].includes(stage)) {
      throw ApiError.badRequest(`Invalid payment stage: ${paymentStage}`);
    }

    const targetAppId = applicationId || resourceId;
    let application = null;
    if (mongoose.Types.ObjectId.isValid(targetAppId)) {
      application = await Application.findById(targetAppId);
    }
    if (!application) {
      application = await Application.findOne({ referenceNumber: String(targetAppId).toUpperCase() });
    }
    if (!application || application.isDeleted) throw ApiError.notFound('Application not found');

    if (application.status === APPLICATION_STATUS.CANCELLED || application.status === APPLICATION_STATUS.REJECTED) {
      throw ApiError.badRequest(`Payment cannot be initiated for a '${application.status.toLowerCase()}' application.`);
    }

    // Strict authenticated customer ownership authorization (rejects anonymous & unclaimed guest apps)
    if (!customerUser) {
      throw ApiError.unauthorized('Authentication required to create payment for this application');
    }
    const isAdmin = customerUser.role === ROLES.ADMIN || customerUser.role === ROLES.SUPER_ADMIN;
    if (customerUser.role !== ROLES.CUSTOMER && !isAdmin) {
      throw ApiError.forbidden('You are not authorized to create payment for this application');
    }

    const ownerId = application.customer?._id
      ? application.customer._id.toString()
      : application.customer?.toString();

    if (!isAdmin && (!ownerId || ownerId !== customerUser._id.toString())) {
      throw ApiError.forbidden('You are not authorized to create payment for this application');
    }

    if (application.status === APPLICATION_STATUS.DRAFT) {
      throw ApiError.badRequest('Application must complete OTP verification and final submission before initiating payment.');
    }

    // Determine payable amount from authoritative immutable pricingSnapshot (never coerce missing pricing to 0)
    const govAuth = getAuthoritativeStageAmount(PAYMENT_RESOURCE_TYPE.APPLICATION, application, PAYMENT_STAGE.GOVERNMENT_FEE);
    const srvAuth = getAuthoritativeStageAmount(PAYMENT_RESOURCE_TYPE.APPLICATION, application, PAYMENT_STAGE.SERVICE_FEE);
    const snapshot = application.pricingSnapshot;
    const travellerCount = govAuth.travellerCount || srvAuth.travellerCount || Number(snapshot?.travellerCount || application.travellers?.length || 1);
    const govFeePerPerson = snapshot?.governmentFee;
    const srvFeePerPerson = snapshot?.serviceFee;
    const totalGovFee = govAuth.valid ? govAuth.amount : null;
    const totalSrvFee = srvAuth.valid ? srvAuth.amount : null;

    let payableAmount = null;
    const currency = govAuth.currency || srvAuth.currency || snapshot?.currency || 'INR';

    if (stage === PAYMENT_STAGE.GOVERNMENT_FEE) {
      if (!govAuth.valid || totalGovFee === null || totalGovFee < 0) {
        throw ApiError.badRequest(govAuth.reason || 'Government fee pricing is missing or invalid on this application.');
      }
      if (totalGovFee === 0) {
        await Application.findByIdAndUpdate(application._id, {
          $set: {
            governmentPaymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
            paymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
            ...(totalSrvFee === 0 ? { servicePaymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED } : {}),
            status: application.status === APPLICATION_STATUS.APPLICATION_RECEIVED
              ? APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW
              : application.status
          }
        });
        return {
          noPaymentRequired: true,
          orderId: null,
          amount: 0,
          currency,
          paymentStage: stage,
          status: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
          applicationReference: application.referenceNumber
        };
      }
      const isGovAlreadyPaid = (await verifyPaymentSatisfactionWithRecord({
        PaymentModel: Payment,
        resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
        resourceDoc: application,
        stage: PAYMENT_STAGE.GOVERNMENT_FEE
      })).satisfied;
      if (isGovAlreadyPaid) {
        throw ApiError.badRequest('Government / Embassy fee has already been satisfied for this application.');
      }

      // Ensure required documents are attached before initiating Stage 1 payment
      if (application.visa) {
        let visa = null;
        try {
          visa = await Visa.findById(application.visa);
        } catch {
          visa = null;
        }
        if (visa && Array.isArray(visa.requiredDocuments) && visa.requiredDocuments.length > 0) {
          const attachedCount = await Document.countDocuments({ application: application._id, isDeleted: false });
          if (attachedCount === 0) {
            throw ApiError.badRequest('Required documents must be attached before initiating government fee payment.');
          }
        }
      }

      payableAmount = totalGovFee;
    } else if (stage === PAYMENT_STAGE.SERVICE_FEE) {
      if (!srvAuth.valid || totalSrvFee === null || totalSrvFee < 0) {
        throw ApiError.badRequest(srvAuth.reason || 'Service fee pricing is missing or invalid on this application.');
      }
      const isGovSatisfied = (await verifyPaymentSatisfactionWithRecord({
        PaymentModel: Payment,
        resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
        resourceDoc: application,
        stage: PAYMENT_STAGE.GOVERNMENT_FEE
      })).satisfied;
      if (!isGovSatisfied) {
        throw ApiError.badRequest('Government / Embassy fee must be verified before NimuFly service fee can be collected.');
      }
      const issuanceCheck = evaluateVisaIssuanceAccess(application);
      if (!issuanceCheck.isActuallyIssued) {
        throw ApiError.badRequest('NimuFly service fee payment is strictly unavailable until the visa has been officially issued.');
      }
      if (totalSrvFee === 0) {
        await Application.findByIdAndUpdate(application._id, {
          $set: {
            servicePaymentStatus: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
            requiredAction: REQUIRED_ACTION.VIEW_VISA
          }
        });
        return {
          noPaymentRequired: true,
          orderId: null,
          amount: 0,
          currency,
          paymentStage: stage,
          status: PAYMENT_STATUS.NO_PAYMENT_REQUIRED,
          applicationReference: application.referenceNumber
        };
      }

      if (application.servicePaymentStatus === PAYMENT_STATUS.SUCCESS || application.servicePaymentStatus === PAYMENT_STATUS.NO_PAYMENT_REQUIRED) {
        throw ApiError.badRequest('NimuFly service fee has already been satisfied for this application.');
      }

      payableAmount = totalSrvFee;
    }

    if (payableAmount === null || payableAmount <= 0) {
      throw ApiError.badRequest('Payable amount must be greater than zero.');
    }

    const amountPaise = Math.round(Number(payableAmount) * 100);
    if (amountPaise > 0 && amountPaise < 100) {
      throw ApiError.badRequest('Minimum online payment amount is ₹1 (100 paise).');
    }

    this._assertProductionLivePaymentsReady();

    const isRazorpayConfigured =
      Boolean(env.RAZORPAY_KEY_ID) &&
      Boolean(env.RAZORPAY_KEY_SECRET) &&
      !env.RAZORPAY_KEY_ID.includes('REPLACE_WITH_') &&
      !env.RAZORPAY_KEY_SECRET.includes('REPLACE_WITH_') &&
      (env.RAZORPAY_KEY_ID.startsWith('rzp_test_') || env.RAZORPAY_KEY_ID.startsWith('rzp_live_'));

    const expectedProvider = isRazorpayConfigured ? PAYMENT_PROVIDER.RAZORPAY : PAYMENT_PROVIDER.MOCK;

    // 0. Idempotent reuse of recent active PENDING order for same application + stage + payable amount
    const activeCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const findReusableOrder = () =>
      Payment.findOne({
        application: application._id,
        paymentStage: stage,
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: expectedProvider,
        amount: payableAmount,
        currency,
        createdAt: { $gt: activeCutoff }
      }).sort({ createdAt: -1 });

    const existingPendingOrder = await findReusableOrder();
    if (existingPendingOrder?.providerOrderId) {
      return {
        orderId: existingPendingOrder.providerOrderId,
        order_id: existingPendingOrder.providerOrderId,
        amount: payableAmount,
        amountPaise,
        currency,
        keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
        provider: expectedProvider,
        paymentStage: stage,
        applicationReference: application.referenceNumber,
        reused: true
      };
    }

    // Guard against uncertain recent timeout state so retries do not blindly spawn duplicate provider orders
    const lockPath = `paymentLocks.${stage}`;
    const stageLock = application.paymentLocks?.[stage];
    if (stageLock?.uncertainAt) {
      const elapsed = Date.now() - new Date(stageLock.uncertainAt).getTime();
      if (elapsed < UNCERTAIN_ORDER_RETRY_COOLDOWN_MS) {
        throw ApiError.serviceUnavailable(
          'A recent payment gateway request timed out and its final order status is being confirmed. Please wait a few seconds and retry safely.'
        );
      }
      if (isRazorpayConfigured && stageLock.uncertainReceipt) {
        const reconciled = await this._reconcileUncertainReceiptOrder({
          Model: Application,
          record: application,
          lockPath,
          receipt: stageLock.uncertainReceipt,
          resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
          linkField: 'application',
          stage,
          payableAmount,
          amountPaise,
          currency,
          customerUser,
          paymentMethod,
          ownerRef: application.customer
        });
        if (reconciled) {
          return reconciled;
        }
      } else if (stageLock.uncertainPendingReconciliation) {
        throw ApiError.serviceUnavailable(
          'This payment attempt requires administrator reconciliation before initiating a new order.'
        );
      }
    }

    // Acquire atomic stage initialization lock on Application to prevent concurrent double-click duplicate orders
    const now = new Date();
    const lockStaleCutoff = new Date(now.getTime() - ORDER_LOCK_STALE_MS);
    const lockId = crypto.randomBytes(12).toString('hex');

    const lockedApp = await Application.findOneAndUpdate(
      {
        _id: application._id,
        $or: [
          { [`${lockPath}.lockedAt`]: null },
          { [`${lockPath}.lockedAt`]: { $exists: false } },
          { [`${lockPath}.lockedAt`]: { $lte: lockStaleCutoff } }
        ]
      },
      {
        $set: {
          [`${lockPath}.lockId`]: lockId,
          [`${lockPath}.lockedAt`]: now,
          [`${lockPath}.lastError`]: ''
        }
      },
      { new: true }
    );

    if (!lockedApp) {
      const winnerPending = await findReusableOrder();
      if (winnerPending?.providerOrderId) {
        return {
          orderId: winnerPending.providerOrderId,
          amount: payableAmount,
          amountPaise,
          currency,
          keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
          provider: expectedProvider,
          paymentStage: stage,
          applicationReference: application.referenceNumber,
          reused: true
        };
      }
      throw ApiError.conflict('Payment order initialization is already in progress for this application. Please wait a moment and retry.');
    }

    let uncertainTimeout = false;
    let attemptReceipt = '';
    try {
      // Double-check after acquiring lock in case another caller finished just prior
      const postLockExisting = await findReusableOrder();
      if (postLockExisting?.providerOrderId) {
        return {
          orderId: postLockExisting.providerOrderId,
          amount: payableAmount,
          amountPaise,
          currency,
          keyId: isRazorpayConfigured ? env.RAZORPAY_KEY_ID : 'mock_key_nimufly_dev',
          provider: expectedProvider,
          paymentStage: stage,
          applicationReference: application.referenceNumber,
          reused: true
        };
      }

      // 1. If Razorpay keys are configured, create real Razorpay Order
      if (isRazorpayConfigured) {
        try {
          const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
          const stagePrefix = stage === PAYMENT_STAGE.GOVERNMENT_FEE ? 'GOV' : 'SRV';
          attemptReceipt = `${application.referenceNumber}_${stagePrefix}_${Math.floor(now.getTime() / 60000)}`.substring(0, 40);
          const receipt = attemptReceipt;

          const response = await fetch('https://api.razorpay.com/v1/orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: authHeader
            },
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({
              amount: amountPaise, // integer minor units (paise)
              currency,
              receipt,
              notes: {
                applicationId: application._id.toString(),
                referenceNumber: application.referenceNumber,
                paymentStage: stage
              }
            })
          });

          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            logger.error('Razorpay order creation failed:', errData);
            if (response.status === 401) {
              throw ApiError.badGateway(errData.error?.description || 'Payment gateway authentication failed on server. Please contact support.');
            }
            throw new Error(errData.error?.description || 'Razorpay order creation failed');
          }

          const razorpayOrder = await response.json();

          await Payment.create({
            application: application._id,
            customer: customerUser?._id || application.customer || null,
            paymentStage: stage,
            amount: payableAmount,
            amountPaise,
            currency,
            status: PAYMENT_STATUS.PENDING,
            paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
            providerOrderId: razorpayOrder.id,
            paymentMethod,
            metadata: {
              stage,
              travellerCount,
              perPersonFee: stage === PAYMENT_STAGE.GOVERNMENT_FEE ? Number(govFeePerPerson || 0) : Number(srvFeePerPerson || 0)
            }
          });

          return {
            orderId: razorpayOrder.id,
            order_id: razorpayOrder.id,
            amount: payableAmount,
            amountPaise,
            currency,
            keyId: env.RAZORPAY_KEY_ID,
            provider: PAYMENT_PROVIDER.RAZORPAY,
            paymentStage: stage,
            applicationReference: application.referenceNumber
          };
        } catch (err) {
          if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout|aborted|fetch failed/i.test(String(err?.message || ''))) {
            uncertainTimeout = true;
          }
          logger.error('Failed to initialize Razorpay order:', { error: err.message, uncertainTimeout });
          if (uncertainTimeout) {
            throw ApiError.badGateway('Payment gateway request timed out before confirmation. Please retry in a few seconds.');
          }
          if (err instanceof ApiError) {
            throw err;
          }
          throw ApiError.internal(`Payment gateway initialization failed: ${err.message}`);
        }
      }

      // In production, real gateway credentials must be present. NEVER silently fall back to mock in production.
      if (env.NODE_ENV === 'production') {
        throw ApiError.internal('Payment gateway credentials missing in production. Payments fail closed.');
      }

      // 2. Verified Mock Payment Order strictly for development / sandbox
      const mockOrderId = `order_mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await Payment.create({
        application: application._id,
        customer: customerUser?._id || application.customer || null,
        paymentStage: stage,
        amount: payableAmount,
        amountPaise,
        currency,
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.MOCK,
        providerOrderId: mockOrderId,
        paymentMethod,
        metadata: {
          stage,
          travellerCount,
          perPersonFee: stage === PAYMENT_STAGE.GOVERNMENT_FEE ? Number(govFeePerPerson || 0) : Number(srvFeePerPerson || 0)
        }
      });

      return {
        orderId: mockOrderId,
        amount: payableAmount,
        amountPaise,
        currency,
        keyId: 'mock_key_nimufly_dev',
        provider: PAYMENT_PROVIDER.MOCK,
        paymentStage: stage,
        applicationReference: application.referenceNumber
      };
    } finally {
      try {
        await Application.findOneAndUpdate(
          { _id: application._id, [`${lockPath}.lockId`]: lockId },
          {
            $set: {
              [`${lockPath}.lockedAt`]: null,
              [`${lockPath}.lockId`]: '',
              ...(uncertainTimeout
                ? {
                    [`${lockPath}.uncertainAt`]: new Date(),
                    [`${lockPath}.uncertainReceipt`]: attemptReceipt,
                    [`${lockPath}.uncertainPendingReconciliation`]: true
                  }
                : {
                    [`${lockPath}.uncertainAt`]: null,
                    [`${lockPath}.uncertainReceipt`]: '',
                    [`${lockPath}.uncertainPendingReconciliation`]: false
                  })
            }
          }
        );
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  /**
   * Verifies Razorpay payment signature
   * Fails closed if missing secret or invalid signature; uses constant-time comparison
   */
  _verifyRazorpaySignature({ orderId, paymentId, signature }) {
    if (!env.RAZORPAY_KEY_SECRET || env.RAZORPAY_KEY_SECRET.includes('REPLACE_WITH_')) {
      logger.error('Payment gateway secret is missing or unconfigured on server. Fails closed.');
      return false;
    }
    if (!signature || typeof signature !== 'string') return false;
    const body = `${orderId}|${paymentId}`;
    const expectedSignature = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest('hex');

    return this._safeTimingCompare(expectedSignature, signature);
  }

  async _verifyServicePayment({ payment, orderId, paymentId, signature, resourceId, customerUser = null, req = null }) {
    const cfg = this._getServiceResourceConfig(payment.resourceType);
    if (!cfg) {
      throw ApiError.badRequest(`Unsupported payment resource type: ${payment.resourceType}`);
    }

    const record = await cfg.Model.findById(payment[cfg.linkField]);
    if (!record || record.isDeleted) {
      throw ApiError.notFound(`${cfg.label} associated with payment record not found`);
    }

    const recIdStr = record._id.toString().toUpperCase();
    const recRefStr = String(record.referenceNumber || '').toUpperCase();
    const targetStr = String(resourceId || '').trim().toUpperCase();
    if (!targetStr || (recIdStr !== targetStr && recRefStr !== targetStr)) {
      throw ApiError.badRequest(`Payment order does not belong to the specified ${cfg.label.toLowerCase()}`);
    }

    if (!customerUser) {
      throw ApiError.unauthorized(`Authentication required to verify payment for this ${cfg.label.toLowerCase()}`);
    }
    const isAdmin = customerUser.role === ROLES.ADMIN || customerUser.role === ROLES.SUPER_ADMIN;
    const ownerRef = record.customer || record.user;
    const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
    if (!isAdmin && (customerUser.role !== ROLES.CUSTOMER || !ownerId || ownerId !== customerUser._id.toString())) {
      throw ApiError.forbidden(`You are not authorized to verify payment for this ${cfg.label.toLowerCase()}`);
    }

    const expectedAmount = record.pricingSnapshot?.totalAmount;
    if (expectedAmount === undefined || expectedAmount === null || Math.round(Number(payment.amount) * 100) !== Math.round(Number(expectedAmount) * 100)) {
      throw ApiError.badRequest(`Payment amount mismatch against ${cfg.label.toLowerCase()} pricing snapshot`);
    }

    const reconcileServiceRecord = async () => {
      if (record.paymentStatus !== PAYMENT_STATUS.SUCCESS) {
        const updated = await cfg.Model.findOneAndUpdate(
          { _id: record._id, paymentStatus: { $ne: PAYMENT_STATUS.SUCCESS } },
          {
            $set: {
              paymentStatus: PAYMENT_STATUS.SUCCESS,
              status: cfg.pendingStatuses.includes(record.status) ? cfg.nextStatus : record.status
            }
          },
          { new: true }
        );
        return updated || (await cfg.Model.findById(record._id));
      }
      return record;
    };

    if (payment.status === PAYMENT_STATUS.SUCCESS) {
      const currentRecord = await reconcileServiceRecord();
      if (!currentRecord || currentRecord.paymentStatus !== PAYMENT_STATUS.SUCCESS) {
        throw ApiError.internal(`Payment confirmed but failed to update ${cfg.label.toLowerCase()} state. Please contact support.`);
      }
      return {
        success: true,
        message: 'Payment already processed and verified',
        payment,
        order: {
          referenceNumber: currentRecord.referenceNumber || currentRecord._id.toString(),
          status: currentRecord.status,
          paymentStatus: currentRecord.paymentStatus
        }
      };
    }

    if (env.NODE_ENV === 'production' && (payment.paymentProvider === PAYMENT_PROVIDER.MOCK || String(orderId).startsWith('order_mock_'))) {
      throw ApiError.badRequest('Mock payments are not supported in production');
    }
    if (env.NODE_ENV === 'production' && !this._isRazorpayLiveConfigured()) {
      throw ApiError.serviceUnavailable(
        'Online payment verification is unavailable until live payment processing is enabled. Please contact support@nimufly.com.'
      );
    }

    if (payment.paymentProvider === PAYMENT_PROVIDER.RAZORPAY) {
      const isValid = this._verifyRazorpaySignature({ orderId, paymentId, signature });
      if (!isValid) {
        payment.status = PAYMENT_STATUS.FAILED;
        payment.failureReason = 'Invalid cryptographic signature from gateway';
        await payment.save();
        throw ApiError.badRequest('Invalid payment signature');
      }

      const isRazorpayConfigured = this._isRazorpayConfigured();
      if (env.NODE_ENV === 'production' && !isRazorpayConfigured) {
        throw ApiError.internal('Payment gateway credentials missing or unconfigured in production. Payments fail closed.');
      }

      if (env.NODE_ENV === 'production' || isRazorpayConfigured) {
        let rzpPayment = null;
        try {
          const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
          const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
            method: 'GET',
            headers: { Authorization: authHeader },
            signal: AbortSignal.timeout(5000)
          });
          if (!resp.ok) {
            throw ApiError.badGateway('Payment gateway status verification failed. Payment confirmation not established.');
          }
          rzpPayment = await resp.json();
        } catch (fetchErr) {
          if (fetchErr instanceof ApiError) throw fetchErr;
          throw ApiError.badGateway('Payment confirmation could not be obtained from gateway due to timeout or network issue. Payment left unpaid for retry.');
        }

        if (!rzpPayment || typeof rzpPayment !== 'object') {
          throw ApiError.badGateway('Empty or invalid response from payment gateway');
        }
        if (!rzpPayment.order_id || rzpPayment.order_id !== orderId) {
          throw ApiError.badRequest('Gateway payment does not belong to specified order');
        }
        if (rzpPayment.status !== 'captured') {
          throw ApiError.badRequest(`Payment status is ${rzpPayment.status || 'unconfirmed'}; requires 'captured'`);
        }
        const expectedAmountPaise = Math.round(payment.amount * 100);
        if (rzpPayment.amount === undefined || rzpPayment.amount === null || Number(rzpPayment.amount) !== expectedAmountPaise) {
          throw ApiError.badRequest('Payment amount mismatch against gateway payment record');
        }
        const expectedCurrency = (payment.currency || 'INR').toUpperCase();
        if (!rzpPayment.currency || String(rzpPayment.currency).toUpperCase() !== expectedCurrency) {
          throw ApiError.badRequest('Payment currency mismatch against gateway payment record');
        }
      }
    } else if (payment.paymentProvider === PAYMENT_PROVIDER.MOCK) {
      if (env.NODE_ENV === 'production') {
        throw ApiError.badRequest('Mock payments are not supported in production');
      }
      if (!signature || signature.toLowerCase().includes('fake') || signature.toLowerCase().includes('invalid')) {
        payment.status = PAYMENT_STATUS.FAILED;
        payment.failureReason = 'Invalid payment signature';
        await payment.save();
        throw ApiError.badRequest('Invalid payment signature');
      }
    } else {
      throw ApiError.badRequest(`Unsupported payment provider: ${payment.paymentProvider}`);
    }

    const updatedPayment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $ne: PAYMENT_STATUS.SUCCESS } },
      {
        $set: {
          status: PAYMENT_STATUS.SUCCESS,
          providerPaymentId: paymentId,
          providerSignature: signature
        }
      },
      { new: true }
    );
    const isFirstTime = Boolean(updatedPayment);
    const effectivePayment = updatedPayment || (await Payment.findById(payment._id));
    const currentRecord = await reconcileServiceRecord();

    if (!currentRecord || currentRecord.paymentStatus !== PAYMENT_STATUS.SUCCESS) {
      throw ApiError.internal(`Payment confirmed but failed to update ${cfg.label.toLowerCase()} state. Please contact support.`);
    }

    if (isFirstTime) {
      await auditService.log({
        action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
        entity: AUDIT_ENTITIES.PAYMENT,
        entityId: effectivePayment._id,
        newValues: {
          resourceType: cfg.resourceType,
          resourceId: currentRecord._id,
          orderId,
          paymentId,
          amount: effectivePayment.amount,
          status: 'SUCCESS'
        },
        req
      });

      const serviceType = cfg.resourceType === PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST
        ? 'DOCUMENTATION'
        : cfg.resourceType === PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST
          ? 'DUMMY_TICKET'
          : 'HOTEL';
      const isCommercialLivePayment =
        effectivePayment.paymentProvider === PAYMENT_PROVIDER.RAZORPAY &&
        !String(orderId || '').startsWith('order_mock_') &&
        (env.NODE_ENV !== 'production' || this._isRazorpayLiveConfigured()) &&
        !customerUser?.isHostedTestAccount;
      if (serviceType !== 'HOTEL' && isCommercialLivePayment) {
        notificationService.dispatchEventSafely({
          event: NOTIFICATION_EVENTS.PAYMENT_SUCCESSFUL,
          serviceType,
          resourceType: cfg.resourceType,
          resourceId: String(currentRecord._id),
          applicationRef: currentRecord.referenceNumber || currentRecord.requestId || String(currentRecord._id),
          recipientEmail: currentRecord.applicant?.email || currentRecord.contact?.email || '',
          recipientPhone: currentRecord.applicant?.phone || currentRecord.contact?.phone || '',
          variables: {
            customerName: currentRecord.applicant?.name || currentRecord.travellers?.[0]?.firstName || 'Traveller',
            applicationId: currentRecord.referenceNumber || currentRecord.requestId || '',
            serviceName: currentRecord.serviceTitle || cfg.label,
            destination: currentRecord.serviceTitle || cfg.label,
            applicationStatus: currentRecord.status
          },
          contextKey: `pay:${String(effectivePayment._id)}`
        });
      }
    }

    return {
      success: true,
      message: isFirstTime ? 'Payment verified and credited successfully' : 'Payment already processed and verified',
      payment: effectivePayment,
      order: {
        referenceNumber: currentRecord.referenceNumber || currentRecord._id.toString(),
        status: currentRecord.status,
        paymentStatus: currentRecord.paymentStatus
      }
    };
  }

  /**
   * Confirms and verifies payment completion
   * Enforces mandatory application/order binding, ownership, amount check, and concurrency-safe transition
   */
  async verifyPayment({ orderId, paymentId, signature, applicationId, resourceId = '', resourceType = '', customerUser = null, req = null }) {
    const targetId = applicationId || resourceId;
    if (!targetId || typeof targetId !== 'string') {
      throw ApiError.badRequest('Order or application identifier is required for payment verification');
    }

    const payment = await Payment.findOne({ providerOrderId: orderId });
    if (!payment) throw ApiError.notFound(`Payment record for order '${orderId}' not found`);

    const pResourceType = payment.resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION;
    if (resourceType && String(resourceType).toUpperCase() !== pResourceType) {
      throw ApiError.badRequest('Payment order resource type does not match verification request');
    }

    if (pResourceType !== PAYMENT_RESOURCE_TYPE.APPLICATION) {
      return this._verifyServicePayment({
        payment,
        orderId,
        paymentId,
        signature,
        resourceId: targetId,
        customerUser,
        req
      });
    }

    const application = await Application.findById(payment.application);
    if (!application || application.isDeleted) throw ApiError.notFound('Application associated with payment record not found');

    if (application.status === APPLICATION_STATUS.CANCELLED || application.status === APPLICATION_STATUS.REJECTED) {
      throw ApiError.badRequest(`Payment verification cannot proceed for a '${application.status.toLowerCase()}' application.`);
    }

    // 1. Mandatory application binding check
    const appIdStr = application._id.toString().toUpperCase();
    const refNum = application.referenceNumber.toUpperCase();
    const targetStr = String(targetId).trim().toUpperCase();

    if (appIdStr !== targetStr && refNum !== targetStr) {
      throw ApiError.badRequest('Payment order does not belong to the specified application');
    }

    // 2. Strict authenticated ownership check (rejects anonymous & unclaimed guest apps)
    if (!customerUser) {
      throw ApiError.unauthorized('Authentication required to verify payment for this application');
    }
    const isAdmin = customerUser.role === ROLES.ADMIN || customerUser.role === ROLES.SUPER_ADMIN;
    const ownerId = application.customer?._id
      ? application.customer._id.toString()
      : application.customer?.toString();

    if (!isAdmin && (customerUser.role !== ROLES.CUSTOMER || !ownerId || ownerId !== customerUser._id.toString())) {
      throw ApiError.forbidden('You are not authorized to verify payment for this application');
    }

    if (application.status === APPLICATION_STATUS.DRAFT) {
      throw ApiError.badRequest('Draft applications cannot be settled without completed OTP submission.');
    }

    // 3. Amount integrity check against authoritative immutable pricing snapshot (fail closed on missing/invalid)
    const isServiceFeeStage = payment.paymentStage === PAYMENT_STAGE.SERVICE_FEE;
    if (isServiceFeeStage && !evaluateVisaIssuanceAccess(application).isActuallyIssued) {
      throw ApiError.badRequest('Service fee verification cannot proceed before actual visa issuance.');
    }

    const stageAuth = getAuthoritativeStageAmount(
      PAYMENT_RESOURCE_TYPE.APPLICATION,
      application,
      payment.paymentStage || PAYMENT_STAGE.GOVERNMENT_FEE
    );
    if (!stageAuth.valid) {
      throw ApiError.badRequest(stageAuth.reason || 'Authoritative pricing snapshot is missing or invalid on this application.');
    }
    const expectedAmount = stageAuth.amount;

    if (expectedAmount === undefined || expectedAmount === null || Math.round(Number(payment.amount) * 100) !== stageAuth.amountPaise) {
      throw ApiError.badRequest('Payment amount mismatch against application pricing snapshot');
    }

    // FIX 3: Reconcile interrupted success transitions
    // If a payment is already marked successful, do not immediately return before checking whether its associated application has also reached the correct paid state.
    if (payment.status === PAYMENT_STATUS.SUCCESS) {
      if (isServiceFeeStage) {
        if (application.servicePaymentStatus !== PAYMENT_STATUS.SUCCESS) {
          const reconciledApp = await Application.findOneAndUpdate(
            {
              _id: application._id,
              servicePaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
            },
            {
              $set: {
                servicePaymentStatus: PAYMENT_STATUS.SUCCESS,
                requiredAction: REQUIRED_ACTION.VIEW_VISA
              }
            },
            { new: true }
          );

          const currentApp = reconciledApp || (await Application.findById(application._id));
          if (!currentApp || currentApp.servicePaymentStatus !== PAYMENT_STATUS.SUCCESS) {
            throw ApiError.internal('Service fee confirmed but failed to update application state. Please contact support.');
          }

          await auditService.log({
            action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
            entity: AUDIT_ENTITIES.PAYMENT,
            entityId: payment._id,
            newValues: {
              orderId,
              paymentId: payment.providerPaymentId || paymentId,
              amount: payment.amount,
              stage: PAYMENT_STAGE.SERVICE_FEE,
              status: 'SUCCESS',
              reconciled: true
            },
            req
          });
        }
      } else {
        if (application.governmentPaymentStatus !== PAYMENT_STATUS.SUCCESS) {
          const reconciledApp = await Application.findOneAndUpdate(
            {
              _id: application._id,
              governmentPaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
            },
            {
              $set: {
                governmentPaymentStatus: PAYMENT_STATUS.SUCCESS,
                paymentStatus: PAYMENT_STATUS.SUCCESS,
                status: (application.status === APPLICATION_STATUS.APPLICATION_RECEIVED || application.status === APPLICATION_STATUS.DRAFT)
                  ? APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW
                  : application.status
              }
            },
            { new: true }
          );

          const currentApp = reconciledApp || (await Application.findById(application._id));
          if (!currentApp || currentApp.governmentPaymentStatus !== PAYMENT_STATUS.SUCCESS) {
            throw ApiError.internal('Payment confirmed but failed to update application state. Please contact support.');
          }

          await auditService.log({
            action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
            entity: AUDIT_ENTITIES.PAYMENT,
            entityId: payment._id,
            newValues: {
              orderId,
              paymentId: payment.providerPaymentId || paymentId,
              amount: payment.amount,
              stage: PAYMENT_STAGE.GOVERNMENT_FEE,
              status: 'SUCCESS',
              reconciled: true
            },
            req
          });
        }
      }
      return { success: true, message: 'Payment already processed and verified', payment };
    }

    // Accidental or malicious mock-provider use in production is strictly impossible
    if (env.NODE_ENV === 'production' && (payment.paymentProvider === PAYMENT_PROVIDER.MOCK || String(orderId).startsWith('order_mock_'))) {
      throw ApiError.badRequest('Mock payments are not supported in production');
    }
    if (env.NODE_ENV === 'production' && !this._isRazorpayLiveConfigured()) {
      throw ApiError.serviceUnavailable(
        'Online payment verification is unavailable until live payment processing is enabled. Please contact support@nimufly.com.'
      );
    }

    // 4. Verify signature & Gateway direct status confirmation (Fix 1)
    if (payment.paymentProvider === PAYMENT_PROVIDER.RAZORPAY) {
      const isValid = this._verifyRazorpaySignature({ orderId, paymentId, signature });
      if (!isValid) {
        payment.status = PAYMENT_STATUS.FAILED;
        payment.failureReason = 'Invalid cryptographic signature from gateway';
        await payment.save();
        throw ApiError.badRequest('Invalid payment signature');
      }

      const isRazorpayConfigured =
        Boolean(env.RAZORPAY_KEY_ID) &&
        Boolean(env.RAZORPAY_KEY_SECRET) &&
        !env.RAZORPAY_KEY_ID.includes('REPLACE_WITH_') &&
        !env.RAZORPAY_KEY_SECRET.includes('REPLACE_WITH_') &&
        (env.RAZORPAY_KEY_ID.startsWith('rzp_test_') || env.RAZORPAY_KEY_ID.startsWith('rzp_live_'));

      if (env.NODE_ENV === 'production' && !isRazorpayConfigured) {
        throw ApiError.internal('Payment gateway credentials missing or unconfigured in production. Payments fail closed.');
      }

      if (env.NODE_ENV === 'production' || isRazorpayConfigured) {
        let rzpPayment = null;
        try {
          const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
          const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
            method: 'GET',
            headers: { Authorization: authHeader },
            signal: AbortSignal.timeout(5000)
          });

          if (!resp.ok) {
            logger.error(`Razorpay direct payment confirmation returned non-2xx status: ${resp.status}`);
            throw ApiError.badGateway('Payment gateway status verification failed. Payment confirmation not established.');
          }

          try {
            rzpPayment = await resp.json();
          } catch {
            logger.error('Razorpay direct payment confirmation returned malformed JSON');
            throw ApiError.badGateway('Malformed response from payment gateway. Payment confirmation not established.');
          }
        } catch (fetchErr) {
          if (fetchErr instanceof ApiError) {
            throw fetchErr;
          }
          logger.error('Direct gateway payment status check error:', { error: fetchErr.name || 'NetworkError' });
          throw ApiError.badGateway('Payment confirmation could not be obtained from gateway due to timeout or network issue. Payment left unpaid for retry.');
        }

        if (!rzpPayment || typeof rzpPayment !== 'object') {
          throw ApiError.badGateway('Empty or invalid response from payment gateway');
        }

        // Validate order ID binding
        if (!rzpPayment.order_id || rzpPayment.order_id !== orderId) {
          logger.error('Gateway payment order_id mismatch');
          throw ApiError.badRequest('Gateway payment does not belong to specified order');
        }

        // Validate captured status: authorized is NOT equivalent to captured
        if (rzpPayment.status !== 'captured') {
          logger.warn(`Gateway payment status is '${rzpPayment.status}' instead of 'captured'`);
          throw ApiError.badRequest(`Payment status is ${rzpPayment.status || 'unconfirmed'}; requires 'captured'`);
        }

        // Validate amount in paise
        const expectedAmountPaise = Math.round(payment.amount * 100);
        if (rzpPayment.amount === undefined || rzpPayment.amount === null || Number(rzpPayment.amount) !== expectedAmountPaise) {
          logger.error('Gateway payment amount mismatch against authoritative order');
          throw ApiError.badRequest('Payment amount mismatch against gateway payment record');
        }

        // Validate currency
        const expectedCurrency = (payment.currency || 'INR').toUpperCase();
        if (!rzpPayment.currency || String(rzpPayment.currency).toUpperCase() !== expectedCurrency) {
          logger.error('Gateway payment currency mismatch against authoritative order');
          throw ApiError.badRequest('Payment currency mismatch against gateway payment record');
        }
      }
    } else if (payment.paymentProvider === PAYMENT_PROVIDER.MOCK) {
      if (env.NODE_ENV === 'production') {
        throw ApiError.badRequest('Mock payments are not supported in production');
      }
      // In development, detect intentional fake or malformed signature test
      if (!signature || signature.toLowerCase().includes('fake') || signature.toLowerCase().includes('invalid')) {
        payment.status = PAYMENT_STATUS.FAILED;
        payment.failureReason = 'Invalid payment signature';
        await payment.save();
        throw ApiError.badRequest('Invalid payment signature');
      }
    } else {
      throw ApiError.badRequest(`Unsupported payment provider: ${payment.paymentProvider}`);
    }

    // 5. Atomic conditional database transition to prevent duplicate/concurrent processing
    const updatedPayment = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $ne: PAYMENT_STATUS.SUCCESS }
      },
      {
        $set: {
          status: PAYMENT_STATUS.SUCCESS,
          providerPaymentId: paymentId,
          providerSignature: signature
        }
      },
      { new: true }
    );

    const isFirstTimePaymentSuccess = Boolean(updatedPayment);
    const effectivePayment = updatedPayment || (await Payment.findById(payment._id));

    // 6. Update Application payment status & advance lifecycle stage atomically
    let reconciledApp = null;
    if (isServiceFeeStage) {
      reconciledApp = await Application.findOneAndUpdate(
        {
          _id: application._id,
          servicePaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
        },
        {
          $set: {
            servicePaymentStatus: PAYMENT_STATUS.SUCCESS,
            requiredAction: REQUIRED_ACTION.VIEW_VISA
          }
        },
        { new: true }
      );
    } else {
      reconciledApp = await Application.findOneAndUpdate(
        {
          _id: application._id,
          governmentPaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
        },
        {
          $set: {
            governmentPaymentStatus: PAYMENT_STATUS.SUCCESS,
            paymentStatus: PAYMENT_STATUS.SUCCESS,
            status: (application.status === APPLICATION_STATUS.APPLICATION_RECEIVED || application.status === APPLICATION_STATUS.DRAFT)
              ? APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW
              : application.status
          }
        },
        { new: true }
      );
    }

    const currentApp = reconciledApp || (await Application.findById(application._id));
    const targetStatus = isServiceFeeStage ? currentApp?.servicePaymentStatus : currentApp?.governmentPaymentStatus;
    if (!currentApp || targetStatus !== PAYMENT_STATUS.SUCCESS) {
      throw ApiError.internal('Payment confirmed but failed to update application state. Please contact support.');
    }

    if (isFirstTimePaymentSuccess || reconciledApp) {
      await auditService.log({
        action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
        entity: AUDIT_ENTITIES.PAYMENT,
        entityId: effectivePayment._id,
        newValues: {
          orderId,
          paymentId,
          amount: effectivePayment.amount,
          stage: payment.paymentStage,
          status: 'SUCCESS',
          reconciled: !isFirstTimePaymentSuccess && Boolean(reconciledApp)
        },
        req
      });

      const isCommercialLiveVisaPayment =
        isFirstTimePaymentSuccess &&
        effectivePayment.paymentProvider === PAYMENT_PROVIDER.RAZORPAY &&
        !String(orderId || '').startsWith('order_mock_') &&
        (env.NODE_ENV !== 'production' || this._isRazorpayLiveConfigured()) &&
        !customerUser?.isHostedTestAccount;
      if (isCommercialLiveVisaPayment) {
        notificationService.dispatchEventSafely({
          event: NOTIFICATION_EVENTS.PAYMENT_SUCCESSFUL,
          serviceType: 'VISA',
          resourceType: 'APPLICATION',
          resourceId: String(currentApp._id),
          applicationRef: currentApp.referenceNumber,
          recipientEmail: currentApp.applicantEmail || '',
          recipientPhone: currentApp.applicantPhone || '',
          variables: {
            customerName: currentApp.applicantName || 'Traveller',
            applicationId: currentApp.referenceNumber,
            serviceName: 'Visa Application',
            destination: currentApp.countryId || 'Destination',
            applicationStatus: currentApp.status
          },
          contextKey: `pay:${payment.paymentStage}:${String(effectivePayment._id)}`
        });
      }
    }

    return {
      success: true,
      message: isFirstTimePaymentSuccess
        ? 'Payment verified and credited successfully'
        : 'Payment already processed and verified',
      payment: effectivePayment,
      application: {
        referenceNumber: currentApp.referenceNumber,
        status: currentApp.status,
        governmentPaymentStatus: currentApp.governmentPaymentStatus,
        servicePaymentStatus: currentApp.servicePaymentStatus
      }
    };
  }

  /**
   * Webhook handler for asynchronous payment gateway notifications (Razorpay Webhooks)
   */
  async handleRazorpayWebhook({ rawBody, signature, eventData, req = null }) {
    if (!env.RAZORPAY_WEBHOOK_SECRET || env.RAZORPAY_WEBHOOK_SECRET.includes('REPLACE_WITH_')) {
      logger.error('CRITICAL: Razorpay webhook secret is missing or unconfigured on server. Fails closed.');
      throw ApiError.internal('Payment webhook secret is not configured on server');
    }

    if (!signature || typeof signature !== 'string') {
      throw ApiError.badRequest('Missing or invalid webhook signature header');
    }

    const expectedSignature = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody || '')
      .digest('hex');

    if (!this._safeTimingCompare(expectedSignature, signature)) {
      logger.warn('Razorpay webhook HMAC signature mismatch rejected');
      throw ApiError.badRequest('Invalid webhook signature');
    }

    const webhookEventId = String(req?.headers?.['x-razorpay-event-id'] || '').trim();
    const event = eventData?.event;
    logger.info(`Processing verified Razorpay Webhook Event: ${event}`);

    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = eventData.payload?.payment?.entity;
      const orderEntity = eventData.payload?.order?.entity;
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const paymentId = paymentEntity?.id;

      if (!orderId) {
        logger.warn('Webhook event missing order_id in payload');
        return { received: true };
      }

      const payment = await Payment.findOne({ providerOrderId: orderId });
      if (!payment) {
        logger.warn(`Payment not found for webhook order ID: ${orderId}`);
        return { received: true };
      }

      if (
        env.NODE_ENV === 'production' &&
        (!this._isRazorpayLiveConfigured() ||
          payment.paymentProvider === PAYMENT_PROVIDER.MOCK ||
          String(orderId).startsWith('order_mock_'))
      ) {
        logger.warn(`Ignoring webhook for non-live/mock payment order in production: ${orderId}`);
        return { received: true, ignored: true, reason: 'Live Razorpay processing not active or mock order ignored' };
      }

      if (webhookEventId && Array.isArray(payment.metadata?.processedWebhookEventIds) && payment.metadata.processedWebhookEventIds.includes(webhookEventId)) {
        logger.info(`Ignoring duplicate webhook event delivery: ${webhookEventId}`);
        return { received: true, duplicateWebhookEvent: true };
      }

      if (payment.status === PAYMENT_STATUS.REFUNDED) {
        logger.warn(`Ignoring late capture webhook for already refunded order: ${orderId}`);
        return { received: true, ignored: true, reason: 'Payment refunded' };
      }

      const pResourceType = payment.resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION;
      const notes = orderEntity?.notes || paymentEntity?.notes || {};
      if (notes.resourceType && String(notes.resourceType).toUpperCase() !== pResourceType) {
        throw ApiError.badRequest('Webhook order notes resourceType mismatch');
      }

      const serviceCfg = pResourceType !== PAYMENT_RESOURCE_TYPE.APPLICATION
        ? this._getServiceResourceConfig(pResourceType)
        : null;

      let application = null;
      let serviceRecord = null;

      if (serviceCfg) {
        serviceRecord = await serviceCfg.Model.findById(payment[serviceCfg.linkField]);
        if (!serviceRecord || serviceRecord.isDeleted) {
          logger.warn(`${serviceCfg.label} not found or deleted for webhook payment: ${payment._id}`);
          return { received: true };
        }
        if (serviceRecord.status === 'CANCELLED' || serviceRecord.status === 'Cancelled' || serviceRecord.status === 'REJECTED') {
          logger.warn(`Out-of-order capture webhook ignored for cancelled/rejected service order ${serviceRecord._id}`);
          return { received: true, ignored: true, reason: 'Order cancelled or rejected' };
        }
      } else {
        application = await Application.findById(payment.application);
        if (!application || application.isDeleted) {
          logger.warn(`Application not found or deleted for webhook payment: ${payment._id}`);
          return { received: true };
        }
        if (application.status === APPLICATION_STATUS.CANCELLED || application.status === APPLICATION_STATUS.REJECTED) {
          logger.warn(`Out-of-order capture webhook ignored for cancelled/rejected application ${application._id}`);
          return { received: true, ignored: true, reason: 'Application cancelled or rejected' };
        }
      }

      // Check captured status: authorized without capture is rejected; for order.paid without paymentEntity verify order.status === 'paid'
      if (paymentEntity?.status && paymentEntity.status !== 'captured') {
        logger.warn(`Webhook payment status '${paymentEntity.status}' is not captured`);
        return { received: true, ignored: true, reason: 'Payment not captured' };
      }
      if (!paymentEntity && orderEntity?.status && orderEntity.status !== 'paid') {
        logger.warn(`Webhook order.paid status '${orderEntity.status}' is not paid`);
        return { received: true, ignored: true, reason: 'Order not paid' };
      }

      // Validate amount and currency against immutable resource snapshot + Payment record
      const targetDoc = serviceRecord || application;
      const stageAuth = getAuthoritativeStageAmount(pResourceType, targetDoc, payment.paymentStage);
      const expectedAmountPaise = stageAuth.valid ? stageAuth.amountPaise : Math.round(payment.amount * 100);
      const expectedCurrency = (stageAuth.valid ? stageAuth.currency : (payment.currency || 'INR')).toUpperCase();

      if (Math.round(Number(payment.amount) * 100) !== expectedAmountPaise) {
        logger.error(`Webhook payment snapshot mismatch: expected ${expectedAmountPaise} paise, stored payment ${payment.amount}`);
        throw ApiError.badRequest('Webhook payment record amount mismatches authoritative pricing snapshot');
      }

      const observedAmount = paymentEntity?.amount ?? orderEntity?.amount_paid ?? orderEntity?.amount;
      if (observedAmount !== undefined && observedAmount !== null) {
        if (Number(observedAmount) !== expectedAmountPaise) {
          logger.error(`Webhook amount mismatch: expected ${expectedAmountPaise} paise, got ${observedAmount}`);
          throw ApiError.badRequest('Webhook payment amount does not match expected order amount');
        }
      }

      const observedCurrency = paymentEntity?.currency ?? orderEntity?.currency;
      if (observedCurrency) {
        if (String(observedCurrency).toUpperCase() !== expectedCurrency) {
          logger.error(`Webhook currency mismatch: expected ${expectedCurrency}, got ${observedCurrency}`);
          throw ApiError.badRequest('Webhook payment currency does not match expected order currency');
        }
      }

      // Atomic conditional update on payment + webhook event idempotency tracking
      const updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          status: { $nin: [PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.REFUNDED] },
          ...(webhookEventId ? { 'metadata.processedWebhookEventIds': { $ne: webhookEventId } } : {})
        },
        {
          $set: {
            status: PAYMENT_STATUS.SUCCESS,
            providerPaymentId: paymentId || payment.providerPaymentId,
            providerSignature: `webhook_${signature ? signature.substring(0, 16) : 'verified'}`
          },
          ...(webhookEventId ? { $addToSet: { 'metadata.processedWebhookEventIds': webhookEventId } } : {})
        },
        { new: true }
      );
      if (!updatedPayment && webhookEventId) {
        await Payment.updateOne(
          { _id: payment._id },
          { $addToSet: { 'metadata.processedWebhookEventIds': webhookEventId } }
        );
      }

      const isFirstTimePaymentSuccess = Boolean(updatedPayment);
      const effectivePayment = updatedPayment || (await Payment.findById(payment._id));

      if (serviceCfg) {
        let reconciledRecord = null;
        if (serviceRecord.paymentStatus !== PAYMENT_STATUS.SUCCESS) {
          reconciledRecord = await serviceCfg.Model.findOneAndUpdate(
            { _id: serviceRecord._id, paymentStatus: { $ne: PAYMENT_STATUS.SUCCESS } },
            {
              $set: {
                paymentStatus: PAYMENT_STATUS.SUCCESS,
                status: serviceCfg.pendingStatuses.includes(serviceRecord.status) ? serviceCfg.nextStatus : serviceRecord.status
              }
            },
            { new: true }
          );
        }
        const currentRec = reconciledRecord || (await serviceCfg.Model.findById(serviceRecord._id));
        if (!currentRec || currentRec.paymentStatus !== PAYMENT_STATUS.SUCCESS) {
          throw ApiError.internal(`Webhook received but failed to update ${serviceCfg.label.toLowerCase()} payment status`);
        }
        if (isFirstTimePaymentSuccess || reconciledRecord) {
          await auditService.log({
            action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
            entity: AUDIT_ENTITIES.PAYMENT,
            entityId: effectivePayment._id,
            newValues: {
              resourceType: serviceCfg.resourceType,
              resourceId: currentRec._id,
              orderId,
              paymentId: effectivePayment.providerPaymentId || paymentId,
              amount: effectivePayment.amount,
              stage: payment.paymentStage,
              status: 'SUCCESS',
              method: 'WEBHOOK',
              reconciled: !isFirstTimePaymentSuccess && Boolean(reconciledRecord)
            },
            req
          });
        }
        return { received: true };
      }

      // FIX 3: Reconcile interrupted success transitions in webhook path
      // Even if payment was already marked SUCCESS, check if application needs reconciliation
      const isServiceFeeStage = payment.paymentStage === PAYMENT_STAGE.SERVICE_FEE;
      let reconciledApp = null;
      if (isServiceFeeStage) {
        reconciledApp = await Application.findOneAndUpdate(
          {
            _id: application._id,
            servicePaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
          },
          {
            $set: {
              servicePaymentStatus: PAYMENT_STATUS.SUCCESS,
              requiredAction: REQUIRED_ACTION.VIEW_VISA
            }
          },
          { new: true }
        );
      } else {
        reconciledApp = await Application.findOneAndUpdate(
          {
            _id: application._id,
            governmentPaymentStatus: { $ne: PAYMENT_STATUS.SUCCESS }
          },
          {
            $set: {
              governmentPaymentStatus: PAYMENT_STATUS.SUCCESS,
              paymentStatus: PAYMENT_STATUS.SUCCESS,
              status: (application.status === APPLICATION_STATUS.APPLICATION_RECEIVED || application.status === APPLICATION_STATUS.DRAFT)
                ? APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW
                : application.status,
              ...(application.status === APPLICATION_STATUS.APPLICATION_RECEIVED
                ? { adminMessage: 'Government fee confirmed. Documents queued for review.' }
                : {})
            }
          },
          { new: true }
        );
      }

      const currentApp = reconciledApp || (await Application.findById(application._id));
      const targetStatus = isServiceFeeStage ? currentApp?.servicePaymentStatus : currentApp?.governmentPaymentStatus;
      if (!currentApp || targetStatus !== PAYMENT_STATUS.SUCCESS) {
        throw ApiError.internal('Webhook received but failed to update application payment status');
      }

      if (isFirstTimePaymentSuccess || reconciledApp) {
        await auditService.log({
          action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
          entity: AUDIT_ENTITIES.PAYMENT,
          entityId: effectivePayment._id,
          newValues: {
            orderId,
            paymentId: effectivePayment.providerPaymentId || paymentId,
            amount: effectivePayment.amount,
            stage: payment.paymentStage,
            status: 'SUCCESS',
            method: 'WEBHOOK',
            reconciled: !isFirstTimePaymentSuccess && Boolean(reconciledApp)
          },
          req
        });
        logger.info(`Successfully credited ${payment.paymentStage} payment for application ${application.referenceNumber} via verified webhook`);
      } else {
        logger.info(`Webhook event for order ${orderId} already processed (idempotent)`);
      }
    } else if (event === 'payment.failed') {
      const paymentEntity = eventData.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      if (orderId) {
        await Payment.findOneAndUpdate(
          {
            providerOrderId: orderId,
            status: { $nin: [PAYMENT_STATUS.SUCCESS, PAYMENT_STATUS.REFUNDED] },
            ...(webhookEventId ? { 'metadata.processedWebhookEventIds': { $ne: webhookEventId } } : {})
          },
          {
            $set: {
              status: PAYMENT_STATUS.FAILED,
              failureReason: paymentEntity?.error_description || 'Payment failed at gateway'
            },
            ...(webhookEventId ? { $addToSet: { 'metadata.processedWebhookEventIds': webhookEventId } } : {})
          },
          { new: true }
        );
      }
    }

    return { received: true };
  }

  /**
   * Controlled administrative reconciliation of an uncertain or pending payment order directly against Razorpay.
   * NEVER marks payment SUCCESS without gateway confirmation of 'captured' state + exact amount/currency match.
   */
  async reconcilePaymentOrder({
    orderId = '',
    resourceId = '',
    resourceType = PAYMENT_RESOURCE_TYPE.APPLICATION,
    paymentStage = '',
    confirmClearIfAbsent = false,
    reconciliationReason = '',
    providerEvidenceRef = '',
    adminUser = null,
    req = null
  }) {
    if (!adminUser || (adminUser.role !== ROLES.ADMIN && adminUser.role !== ROLES.SUPER_ADMIN)) {
      throw ApiError.forbidden('Only authorized administrators can run payment gateway reconciliation.');
    }

    if ((orderId || resourceId) && (env.NODE_ENV === 'production' ? !this._isRazorpayLiveConfigured() : !this._isRazorpayConfigured())) {
      throw ApiError.serviceUnavailable(
        env.NODE_ENV === 'production'
          ? 'Payment gateway reconciliation requires active Razorpay Live credentials in production.'
          : 'Gateway reconciliation requires configured Razorpay credentials.'
      );
    }

    const cleanType = String(resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION).toUpperCase();
    const stage = cleanType === PAYMENT_RESOURCE_TYPE.APPLICATION
      ? String(paymentStage || PAYMENT_STAGE.GOVERNMENT_FEE).toUpperCase()
      : PAYMENT_STAGE.FULL_ORDER;

    if (resourceId && cleanType !== PAYMENT_RESOURCE_TYPE.APPLICATION && paymentStage && String(paymentStage).toUpperCase() !== PAYMENT_STAGE.FULL_ORDER) {
      throw ApiError.badRequest(`Invalid payment stage '${paymentStage}' for resource type '${cleanType}'.`);
    }

    const modelMap = {
      [PAYMENT_RESOURCE_TYPE.APPLICATION]: { Model: Application, linkField: 'application' },
      [PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST]: { Model: DocumentationRequest, linkField: 'documentationRequest' },
      [PAYMENT_RESOURCE_TYPE.DUMMY_TICKET_REQUEST]: { Model: DummyTicketRequest, linkField: 'dummyTicketRequest' },
      [PAYMENT_RESOURCE_TYPE.HOTEL_REQUEST]: { Model: HotelRequest, linkField: 'hotelRequest' }
    };
    const modelCfg = modelMap[cleanType];
    if (resourceId && !modelCfg) {
      throw ApiError.badRequest(`Unsupported resource type '${cleanType}'.`);
    }

    const authHeader = 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
    let resolvedOrderId = typeof orderId === 'string' ? orderId.trim() : '';
    let targetRecord = null;
    let recoveredOrderBinding = false;
    let discoveredRemoteOrder = null;

    const loadTargetRecord = async () => {
      if (targetRecord || !resourceId || !modelCfg) return targetRecord;
      const found = mongoose.Types.ObjectId.isValid(resourceId)
        ? await modelCfg.Model.findById(resourceId)
        : await modelCfg.Model.findOne({ referenceNumber: String(resourceId).toUpperCase() });
      if (!found || found.isDeleted) {
        throw ApiError.notFound('Target order record not found for reconciliation.');
      }
      targetRecord = found;
      return targetRecord;
    };

    const ensurePositiveOrderPaymentBinding = async (remoteOrder, reasonSuffix = 'POSITIVE_ORDER_BOUND') => {
      const rec = await loadTargetRecord();
      if (!rec) return null;

      const authPricing = getAuthoritativeStageAmount(cleanType, rec, stage);
      if (!authPricing.valid) {
        throw ApiError.conflict(authPricing.reason || 'Authoritative pricing snapshot is invalid for reconciliation.');
      }

      const remoteCurrency = String(remoteOrder?.currency || 'INR').trim().toUpperCase();
      if (Number(remoteOrder?.amount) !== authPricing.amountPaise || remoteCurrency !== authPricing.currency) {
        throw ApiError.conflict('Discovered Razorpay order amount or currency mismatches authoritative order snapshot; reconciliation rejected.');
      }

      const lockPath = `paymentLocks.${stage}`;
      const stageLock = rec.paymentLocks?.[stage];
      const uncertainReceipt = String(stageLock?.uncertainReceipt || '').trim();
      const remoteReceipt = String(remoteOrder?.receipt || '').trim();
      const remoteNotes = remoteOrder?.notes && typeof remoteOrder.notes === 'object' ? remoteOrder.notes : {};

      if (remoteNotes.applicationId && String(remoteNotes.applicationId) !== rec._id.toString()) {
        throw ApiError.conflict('Gateway order metadata belongs to a different application.');
      }
      if (remoteNotes.resourceId && String(remoteNotes.resourceId) !== rec._id.toString()) {
        throw ApiError.conflict('Gateway order metadata belongs to a different order record.');
      }
      if (remoteReceipt && uncertainReceipt && remoteReceipt !== uncertainReceipt && rec.referenceNumber && !remoteReceipt.startsWith(`${rec.referenceNumber}_`)) {
        throw ApiError.conflict('Gateway order receipt does not match this resource reconciliation context.');
      }

      let boundPayment = await Payment.findOne({ providerOrderId: remoteOrder.id });
      if (!boundPayment) {
        try {
          boundPayment = await Payment.create({
            resourceType: cleanType,
            [modelCfg.linkField]: rec._id,
            customer: rec.customer || null,
            paymentStage: stage,
            amount: authPricing.amount,
            amountPaise: authPricing.amountPaise,
            currency: authPricing.currency,
            pricingSnapshot: rec.pricingSnapshot || null,
            status: PAYMENT_STATUS.PENDING,
            paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
            providerOrderId: remoteOrder.id,
            paymentMethod: 'UPI',
            metadata: {
              resourceType: cleanType,
              stage,
              recoveredFromTimeout: true,
              recoveredByAdminReconciliation: true,
              receipt: remoteReceipt || uncertainReceipt || undefined
            }
          });
        } catch (createErr) {
          if (createErr?.code === 11000) {
            boundPayment = await Payment.findOne({ providerOrderId: remoteOrder.id });
          } else {
            throw createErr;
          }
        }
        recoveredOrderBinding = true;
      }

      if (stageLock?.uncertainAt || stageLock?.uncertainReceipt || stageLock?.uncertainPendingReconciliation) {
        await modelCfg.Model.findByIdAndUpdate(rec._id, {
          $set: {
            [`${lockPath}.uncertainAt`]: null,
            [`${lockPath}.uncertainReceipt`]: '',
            [`${lockPath}.uncertainPendingReconciliation`]: false
          },
          $push: {
            [`${lockPath}.uncertainHistory`]: {
              receipt: remoteReceipt || uncertainReceipt || remoteOrder.id,
              uncertainAt: stageLock.uncertainAt || new Date(),
              action: reasonSuffix,
              adminId: adminUser._id,
              adminEmail: adminUser.email || '',
              reason: String(reconciliationReason || `Positive gateway order '${remoteOrder.id}' bound for reuse`).trim(),
              providerEvidenceRef: remoteOrder.id,
              clearedAt: new Date()
            }
          }
        });
      }

      return boundPayment;
    };

    // Support admin reconciliation & positive recovery from a resource's uncertain timeout receipt
    if (!resolvedOrderId && resourceId) {
      const record = await loadTargetRecord();
      const stageLock = record.paymentLocks?.[stage];
      const receipt = String(stageLock?.uncertainReceipt || '').trim();
      if (!receipt) {
        throw ApiError.badRequest('No pending uncertain receipt found on this resource stage; provide orderId to reconcile.');
      }

      const now = new Date();
      const staleReconcileCutoff = new Date(now.getTime() - 30000);
      const lockPath = `paymentLocks.${stage}`;
      const acquiredMutex = await modelCfg.Model.findOneAndUpdate(
        {
          _id: record._id,
          [`${lockPath}.uncertainReceipt`]: receipt,
          $or: [
            { [`${lockPath}.reconcilingAt`]: null },
            { [`${lockPath}.reconcilingAt`]: { $exists: false } },
            { [`${lockPath}.reconcilingAt`]: { $lte: staleReconcileCutoff } }
          ]
        },
        {
          $set: {
            [`${lockPath}.reconcilingAt`]: now,
            [`${lockPath}.reconcilingByAdmin`]: adminUser._id
          }
        },
        { new: true }
      );
      if (!acquiredMutex) {
        throw ApiError.conflict('Another reconciliation or retry is currently running for this order stage.');
      }

      try {
        const rResp = await fetch(`https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(receipt)}&count=100`, {
          method: 'GET',
          headers: { Authorization: authHeader },
          signal: AbortSignal.timeout(5000)
        });
        if (!rResp.ok) {
          throw ApiError.badGateway('Unable to retrieve receipt orders from Razorpay gateway.');
        }
        const rData = await rResp.json();
        const rawItems = Array.isArray(rData?.items) ? rData.items : [];
        if (rawItems.length >= 100) {
          throw ApiError.conflict('Gateway receipt lookup returned truncated pagination (100+ items); manual dashboard verification required.');
        }
        const matching = rawItems.filter((o) => o && o.id && o.receipt === receipt);

        if (matching.length === 0) {
          if (confirmClearIfAbsent) {
            const cleanReason = String(reconciliationReason || '').trim();
            const cleanEvidence = String(providerEvidenceRef || '').trim();
            if (cleanReason.length < 10 || cleanEvidence.length < 6) {
              throw ApiError.badRequest(
                'Reconciliation confirmation requires documented reconciliationReason (>=10 chars) and trusted providerEvidenceRef (>=6 chars).'
              );
            }

            // Never clear uncertain locks on empty receipt search or elapsed cooldown:
            // Razorpay receipt indexing lag and long order lifetimes mean absence cannot be proven safely.
            await modelCfg.Model.findByIdAndUpdate(record._id, {
              $set: {
                [`${lockPath}.uncertainPendingReconciliation`]: true
              },
              $push: {
                [`${lockPath}.uncertainHistory`]: {
                  receipt,
                  uncertainAt: stageLock.uncertainAt || now,
                  action: 'ABSENCE_CHECK_RETAINED',
                  adminId: adminUser._id,
                  adminEmail: adminUser.email || '',
                  reason: cleanReason,
                  providerEvidenceRef: cleanEvidence,
                  clearedAt: new Date()
                }
              }
            });

            await auditService.log({
              actor: adminUser._id,
              actorEmail: adminUser.email || 'admin',
              actorRole: adminUser.role,
              action: AUDIT_ACTIONS.UPDATE,
              entity: AUDIT_ENTITIES.PAYMENT,
              entityId: record._id,
              newValues: {
                resourceType: cleanType,
                stage,
                receipt,
                action: 'ABSENCE_CHECK_RETAINED',
                reconciliationReason: cleanReason,
                providerEvidenceRef: cleanEvidence
              },
              req
            });

            const err = ApiError.conflict(
              'Cannot clear uncertain order on zero receipt matches or cooldown alone: Razorpay order absence is unprovable and an uncaptured gateway order may still be payable. Reconcile using the positive Razorpay orderId instead.'
            );
            err.code = 'UNCERTAIN_ABSENCE_UNPROVABLE';
            throw err;
          }
          return {
            reconciled: false,
            clearedUncertainLock: false,
            receipt,
            matchingOrdersCount: 0,
            message: 'No Razorpay order found for uncertain receipt yet. Order remains safely pending reconciliation.'
          };
        }

        if (matching.length > 1) {
          return {
            reconciled: false,
            receipt,
            matchingOrdersCount: matching.length,
            candidateOrderIds: matching.map((o) => o.id),
            message: 'Multiple Razorpay orders matched receipt. Inspect candidateOrderIds and pass the valid orderId explicitly.'
          };
        }

        const matchedOrder = matching[0];
        const authPricing = getAuthoritativeStageAmount(cleanType, record, stage);
        if (!authPricing.valid) {
          throw ApiError.conflict(authPricing.reason || 'Authoritative pricing snapshot is invalid for reconciliation.');
        }
        const matchedCurrency = String(matchedOrder.currency || 'INR').trim().toUpperCase();
        if (Number(matchedOrder.amount) !== authPricing.amountPaise || matchedCurrency !== authPricing.currency) {
          throw ApiError.conflict('Discovered Razorpay order amount or currency mismatches authoritative order snapshot; reconciliation rejected.');
        }

        discoveredRemoteOrder = matchedOrder;
        resolvedOrderId = matchedOrder.id;
      } finally {
        await modelCfg.Model.findByIdAndUpdate(record._id, {
          $set: { [`${lockPath}.reconcilingAt`]: null }
        }).catch(() => {});
      }
    }

    if (!resolvedOrderId) {
      throw ApiError.badRequest('orderId or resourceId is required for gateway reconciliation.');
    }

    let payment = await Payment.findOne({ providerOrderId: resolvedOrderId });

    if (!payment && discoveredRemoteOrder && resourceId) {
      payment = await ensurePositiveOrderPaymentBinding(discoveredRemoteOrder, 'POSITIVE_RECEIPT_BOUND');
    }

    if (!payment && resourceId) {
      const ordResp = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(resolvedOrderId)}`, {
        method: 'GET',
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(5000)
      });
      if (ordResp.status === 404) {
        throw ApiError.notFound(`Razorpay order '${resolvedOrderId}' does not exist at gateway.`);
      }
      if (!ordResp.ok) {
        throw ApiError.badGateway('Unable to retrieve order details from Razorpay gateway.');
      }
      const remoteOrder = await ordResp.json();
      if (!remoteOrder || remoteOrder.id !== resolvedOrderId) {
        throw ApiError.badGateway('Gateway returned invalid order metadata during positive reconciliation.');
      }
      payment = await ensurePositiveOrderPaymentBinding(remoteOrder, 'POSITIVE_ORDER_BOUND');
    }

    if (!payment) {
      throw ApiError.notFound(`Payment record for order '${resolvedOrderId}' not found.`);
    }

    if (payment.paymentProvider !== PAYMENT_PROVIDER.RAZORPAY || !this._isRazorpayConfigured()) {
      throw ApiError.badRequest('Gateway reconciliation requires a configured Razorpay payment order.');
    }

    const resp = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(resolvedOrderId)}/payments`, {
      method: 'GET',
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(5000)
    });
    if (!resp.ok) {
      throw ApiError.badGateway('Unable to retrieve order payment status from Razorpay gateway.');
    }
    const payload = await resp.json();
    const paymentsList = Array.isArray(payload?.items) ? payload.items : [];
    const expectedPaise = Math.round(Number(payment.amount) * 100);
    const expectedCurrency = (payment.currency || 'INR').toUpperCase();

    const captured = paymentsList.find(
      (p) =>
        p &&
        p.order_id === resolvedOrderId &&
        p.status === 'captured' &&
        Number(p.amount) === expectedPaise &&
        String(p.currency || 'INR').toUpperCase() === expectedCurrency
    );

    if (!captured) {
      return {
        reconciled: false,
        recoveredOrderBinding,
        reusedOrderId: resolvedOrderId,
        clearedUncertainLock: false,
        status: payment.status,
        orderId: resolvedOrderId,
        message: recoveredOrderBinding
          ? 'Recovered positive gateway order binding; subsequent retries will reuse this orderId cleanly. No captured gateway payment found yet.'
          : 'No captured gateway payment matching expected amount and currency was found for this order.'
      };
    }

    const targetId =
      payment.application?.toString() ||
      payment.documentationRequest?.toString() ||
      payment.dummyTicketRequest?.toString() ||
      payment.hotelRequest?.toString();

    const sig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${resolvedOrderId}|${captured.id}`)
      .digest('hex');

    const verified = await this.verifyPayment({
      orderId: resolvedOrderId,
      paymentId: captured.id,
      signature: sig,
      resourceId: targetId,
      resourceType: payment.resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION,
      customerUser: adminUser,
      req
    });

    if (targetId && modelCfg) {
      const pType = payment.resourceType || PAYMENT_RESOURCE_TYPE.APPLICATION;
      const pCfg = modelMap[pType];
      if (pCfg) {
        const pStage = payment.paymentStage || stage;
        await pCfg.Model.findByIdAndUpdate(targetId, {
          $set: {
            [`paymentLocks.${pStage}.uncertainAt`]: null,
            [`paymentLocks.${pStage}.uncertainReceipt`]: '',
            [`paymentLocks.${pStage}.uncertainPendingReconciliation`]: false
          }
        }).catch(() => {});
      }
    }

    return {
      reconciled: true,
      recoveredOrderBinding,
      reusedOrderId: resolvedOrderId,
      ...verified
    };
  }
}

export const paymentService = new PaymentService();
export default paymentService;
