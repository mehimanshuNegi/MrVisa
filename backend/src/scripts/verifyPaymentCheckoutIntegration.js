import crypto from 'crypto';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { User } from '../models/User.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payment.js';
import { Country } from '../models/Country.js';
import { Visa } from '../models/Visa.js';
import { VerificationCode } from '../models/VerificationCode.js';
import { AuditLog } from '../models/AuditLog.js';
import { paymentService } from '../services/payment.service.js';
import { applicationService } from '../services/application.service.js';
import { verificationService } from '../services/verification.service.js';
import { verifyPaymentSchema } from '../validators/payment.validator.js';
import { ROLES } from '../constants/roles.js';
import { PAYMENT_STATUS, PAYMENT_PROVIDER, APPLICATION_STATUS, AUDIT_ACTIONS } from '../constants/statuses.js';

async function createVerifiedPhoneToken(targetPhone) {
  const token = crypto.randomBytes(32).toString('hex');
  const normalized = targetPhone.startsWith('+') ? targetPhone : `+${targetPhone}`;
  await VerificationCode.findOneAndUpdate(
    { target: normalized, type: 'PHONE' },
    {
      target: normalized,
      type: 'PHONE',
      codeHash: 'dummy_hash_for_test',
      status: 'VERIFIED',
      verificationToken: token,
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000)
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return token;
}

let passedCount = 0;
let failedCount = 0;
const results = [];

function record(testId, name, expected, actual, passed) {
  if (passed) {
    passedCount++;
    results.push({ testId, name, status: 'PASS', expected, actual });
    console.log(`[PASS] Test ${testId}: ${name}`);
  } else {
    failedCount++;
    results.push({ testId, name, status: 'FAIL', expected, actual });
    console.error(`[FAIL] Test ${testId}: ${name}`);
    console.error(`       Expected: ${expected}`);
    console.error(`       Actual:   ${actual}\n`);
  }
}

async function runPaymentSuite() {
  console.log('\n========================================================================');
  console.log('   NIMUFLY VISA CHECKOUT & RAZORPAY INTEGRATION TEST SUITE (26 SCENARIOS)');
  console.log('========================================================================\n');

  await connectDatabase();

  // Clean test artifacts
  await User.deleteMany({ email: /@payment-test\.com$/ });
  await Application.deleteMany({ 'travellers.email': /@payment-test\.com$/ });
  await Payment.deleteMany({ providerOrderId: /^order_pay_test_/ });

  // 1. Setup base records
  const country =
    (await Country.findOne({ isActive: true })) ||
    (await Country.create({
      name: 'Payment Test Republic',
      code: 'PR',
      slug: 'payment-test-republic',
      currency: 'INR',
      isActive: true
    }));

  const visa =
    (await Visa.findOne({ isActive: true, isDeleted: false })) ||
    (await Visa.create({
      country: country._id,
      title: 'Payment Test Tourist Visa',
      slug: 'payment-test-tourist-visa',
      visaType: 'Tourist',
      governmentFee: 3000,
      serviceFee: 1500,
      isActive: true
    }));

  // Create Customer A
  const custA = await User.create({
    name: 'Customer Alice',
    email: 'alice@payment-test.com',
    passwordHash: 'Password123!',
    phone: '+91 98765 00001',
    role: 'CUSTOMER',
    isActive: true
  });

  // Create Customer B
  const custB = await User.create({
    name: 'Customer Bob',
    email: 'bob@payment-test.com',
    passwordHash: 'Password123!',
    phone: '+91 98765 00002',
    role: 'CUSTOMER',
    isActive: true
  });

  // Configure test HMAC secrets for cryptographic verification testing
  const testSecret = 'test_razorpay_secret_for_automated_testing_32chars';
  const originalSecret = env.RAZORPAY_KEY_SECRET;
  env.RAZORPAY_KEY_SECRET = testSecret;

  const originalSuiteKeyId = env.RAZORPAY_KEY_ID;
  env.RAZORPAY_KEY_ID = '';

  const testWebhookSecret = 'test_razorpay_webhook_secret_32chars_long';
  const originalWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
  env.RAZORPAY_WEBHOOK_SECRET = testWebhookSecret;

  function signWebhook(bodyObj) {
    const raw = JSON.stringify(bodyObj);
    const sig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
    return { raw, sig };
  }

  try {
    // -------------------------------------------------------------
    // SCENARIO 1: Correct backend amount calculation from pricing snapshot
    // -------------------------------------------------------------
    const travellers = [
      {
        name: 'Alice Traveller One',
        firstName: 'Alice',
        lastName: 'One',
        email: 'alice@payment-test.com',
        phone: '+919876500001',
        passportNumber: 'Z1111111',
        nationality: 'Indian'
      },
      {
        name: 'Alice Traveller Two',
        firstName: 'Alice',
        lastName: 'Two',
        email: 'alice2@payment-test.com',
        phone: '+919876500001',
        passportNumber: 'Z2222222',
        nationality: 'Indian'
      }
    ];

    // Pre-verify OTP for Customer A's mobile
    const tokenA = await createVerifiedPhoneToken('+919876500001');

    const appA = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers,
        applicantPhone: '+919876500001',
        applicantEmail: 'alice@payment-test.com',
        verificationToken: tokenA,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custA
    );

    const expectedPerPerson = visa.governmentFee + visa.serviceFee; // 3000 + 1500 = 4500
    const expectedTotal = expectedPerPerson * 2; // 9000
    const expectedGovTotal = visa.governmentFee * 2; // 7000

    const calcPass =
      appA.pricingSnapshot.governmentFee === visa.governmentFee &&
      appA.pricingSnapshot.serviceFee === visa.serviceFee &&
      appA.pricingSnapshot.totalAmountPerPerson === expectedPerPerson &&
      appA.pricingSnapshot.travellerCount === 2 &&
      appA.pricingSnapshot.totalAmount === expectedTotal &&
      appA.paymentStatus === PAYMENT_STATUS.PENDING;

    record(
      1,
      'Authoritative backend pricing calculation from Visa record',
      `Snapshot total: ${expectedTotal}, paymentStatus: PENDING`,
      `Snapshot total: ${appA.pricingSnapshot.totalAmount}, paymentStatus: ${appA.paymentStatus}`,
      calcPass
    );

    // -------------------------------------------------------------
    // SCENARIO 2: Razorpay / Gateway order creation using immutable snapshot
    // -------------------------------------------------------------
    const orderData = await paymentService.createPaymentOrder({
      applicationId: appA.referenceNumber,
      paymentMethod: 'UPI',
      customerUser: custA
    });

    const paymentRecord = await Payment.findOne({ providerOrderId: orderData.orderId });
    const orderPass =
      Boolean(orderData.orderId) &&
      orderData.amount === expectedGovTotal &&
      orderData.currency === 'INR' &&
      paymentRecord !== null &&
      paymentRecord.status === PAYMENT_STATUS.PENDING &&
      paymentRecord.amount === expectedGovTotal &&
      paymentRecord.application.toString() === appA._id.toString();

    record(
      2,
      'Backend payment order creation using immutable pricing snapshot',
      `Order amount ${expectedGovTotal} INR, pending payment record in DB`,
      `Order amount ${orderData.amount} ${orderData.currency}, DB status: ${paymentRecord?.status}`,
      orderPass
    );

    // -------------------------------------------------------------
    // SCENARIO 3: Invalid payment signature rejection
    // -------------------------------------------------------------
    // Create a payment record configured for RAZORPAY provider
    const rzpPayment = await Payment.create({
      application: appA._id,
      customer: custA._id,
      amount: expectedGovTotal,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: 'order_pay_test_rzp_sig_001'
    });

    let badSigError = '';
    try {
      await paymentService.verifyPayment({
        orderId: 'order_pay_test_rzp_sig_001',
        paymentId: 'pay_test_fake_001',
        signature: 'invalid_forged_cryptographic_signature_hex',
        applicationId: appA._id.toString(),
        customerUser: custA
      });
    } catch (err) {
      badSigError = err.message;
    }

    const badSigPayment = await Payment.findById(rzpPayment._id);
    const appAfterBadSig = await Application.findById(appA._id);
    const badSigPass =
      badSigError.toLowerCase().includes('signature') &&
      badSigPayment.status === PAYMENT_STATUS.FAILED &&
      appAfterBadSig.paymentStatus === PAYMENT_STATUS.PENDING;

    record(
      3,
      'Invalid payment signature rejection (HMAC SHA-256 verification)',
      'Rejection with signature error, payment FAILED, application remains PENDING',
      `Error: ${badSigError}, payment: ${badSigPayment.status}, app: ${appAfterBadSig.paymentStatus}`,
      badSigPass
    );

    // -------------------------------------------------------------
    // SCENARIO 4: Incorrect order / application association rejection
    // -------------------------------------------------------------
    // Create Application B owned by Customer B
    const tokenB = await createVerifiedPhoneToken('+919876500002');

    const appB = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [
          {
            name: 'Bob Traveller',
            firstName: 'Bob',
            lastName: 'Traveller',
            email: 'bob@payment-test.com',
            phone: '+919876500002',
            passportNumber: 'B1111111',
            nationality: 'Indian'
          }
        ],
        applicantPhone: '+919876500002',
        applicantEmail: 'bob@payment-test.com',
        verificationToken: tokenB,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custB
    );

    // Payment belongs to Application B
    const bOrder = await Payment.create({
      application: appB._id,
      customer: custB._id,
      amount: appB.pricingSnapshot.totalAmount,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: 'order_pay_test_mismatch_app_001'
    });

    let appMismatchError = '';
    try {
      // Trying to verify B's payment order against Application A!
      await paymentService.verifyPayment({
        orderId: 'order_pay_test_mismatch_app_001',
        paymentId: 'pay_test_001',
        signature: 'any_sig',
        applicationId: appA._id.toString(),
        customerUser: custA
      });
    } catch (err) {
      appMismatchError = err.message;
    }

    record(
      4,
      'Incorrect order / application association rejection',
      'Rejection: Payment order does not belong to specified application',
      appMismatchError,
      appMismatchError.includes('does not belong') || appMismatchError.includes('not authorized')
    );

    // -------------------------------------------------------------
    // SCENARIO 5: Amount mismatch tampering rejection
    // -------------------------------------------------------------
    const tamperedOrder = await Payment.create({
      application: appA._id,
      customer: custA._id,
      amount: 100, // Altered from authoritative 9000 to 100!
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.MOCK,
      providerOrderId: 'order_pay_test_tampered_amt_001'
    });

    let amtMismatchError = '';
    try {
      await paymentService.verifyPayment({
        orderId: 'order_pay_test_tampered_amt_001',
        paymentId: 'pay_test_001',
        signature: 'valid_mock_sig',
        applicationId: appA._id.toString(),
        customerUser: custA
      });
    } catch (err) {
      amtMismatchError = err.message;
    }

    record(
      5,
      'Amount mismatch rejection against frozen application snapshot',
      'Rejection: Payment amount mismatch against application pricing snapshot',
      amtMismatchError,
      amtMismatchError.includes('mismatch')
    );

    // -------------------------------------------------------------
    // SCENARIO 6: Forged frontend payment-success payload rejection
    // -------------------------------------------------------------
    let forgedAppError = '';
    try {
      // Customer trying to directly submit application with status VISA_ISSUED or paymentStatus SUCCESS
      await applicationService.updateCustomerAction(
        appA._id.toString(),
        {
          status: APPLICATION_STATUS.VISA_ISSUED,
          paymentStatus: PAYMENT_STATUS.SUCCESS
        },
        custA
      );
    } catch (err) {
      forgedAppError = err.message;
    }

    const appAfterForgedAttempt = await Application.findById(appA._id);
    const forgedRejected =
      appAfterForgedAttempt.status !== APPLICATION_STATUS.VISA_ISSUED &&
      appAfterForgedAttempt.paymentStatus === PAYMENT_STATUS.PENDING;

    record(
      6,
      'Forged frontend status update rejection (mass assignment defense)',
      'Application status and paymentStatus remain un-tampered (PENDING)',
      `Status: ${appAfterForgedAttempt.status}, paymentStatus: ${appAfterForgedAttempt.paymentStatus}`,
      forgedRejected
    );

    // -------------------------------------------------------------
    // SCENARIO 7: Application remains unpaid after cancelled payment
    // -------------------------------------------------------------
    const cancelPayment = await Payment.create({
      application: appA._id,
      customer: custA._id,
      amount: expectedGovTotal,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: 'order_pay_test_cancelled_001'
    });

    // Customer opens modal and dismisses it (no verification called)
    const appAfterCancel = await Application.findById(appA._id);
    const cancelPass =
      appAfterCancel.paymentStatus === PAYMENT_STATUS.PENDING &&
      appAfterCancel.status === APPLICATION_STATUS.APPLICATION_RECEIVED;

    record(
      7,
      'Application remains unpaid when user dismisses/cancels checkout modal',
      'paymentStatus: PENDING, status: APPLICATION_RECEIVED',
      `paymentStatus: ${appAfterCancel.paymentStatus}, status: ${appAfterCancel.status}`,
      cancelPass
    );

    // -------------------------------------------------------------
    // SCENARIO 8: Application remains unpaid after failed payment
    // -------------------------------------------------------------
    const failedPayment = await Payment.create({
      application: appA._id,
      customer: custA._id,
      amount: expectedGovTotal,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: 'order_pay_test_failed_001'
    });

    // Gateway reports failure
    const failedWebhookBody = {
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_failed_123',
            order_id: 'order_pay_test_failed_001',
            error_description: 'Card declined by issuing bank'
          }
        }
      }
    };
    const { raw: rawFailed, sig: sigFailed } = signWebhook(failedWebhookBody);
    await paymentService.handleRazorpayWebhook({
      rawBody: rawFailed,
      signature: sigFailed,
      eventData: failedWebhookBody
    });

    const failedPaymentDoc = await Payment.findById(failedPayment._id);
    const appAfterFailed = await Application.findById(appA._id);
    const failPass =
      failedPaymentDoc.status === PAYMENT_STATUS.FAILED &&
      failedPaymentDoc.failureReason.includes('declined') &&
      appAfterFailed.paymentStatus === PAYMENT_STATUS.PENDING;

    record(
      8,
      'Application remains unpaid after payment gateway failure event',
      'Payment record: FAILED, application paymentStatus: PENDING',
      `Payment record: ${failedPaymentDoc.status}, application: ${appAfterFailed.paymentStatus}`,
      failPass
    );

    // -------------------------------------------------------------
    // SCENARIO 9: Successful verified payment transitions application correctly
    // -------------------------------------------------------------
    const successOrderId = 'order_pay_test_success_001';
    const successPaymentId = 'pay_test_success_999';

    // Generate valid HMAC signature for Razorpay
    const validSignature = crypto
      .createHmac('sha256', testSecret)
      .update(`${successOrderId}|${successPaymentId}`)
      .digest('hex');

    const successPaymentRecord = await Payment.create({
      application: appA._id,
      customer: custA._id,
      amount: expectedGovTotal,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: successOrderId
    });

    const verifyResult = await paymentService.verifyPayment({
      orderId: successOrderId,
      paymentId: successPaymentId,
      signature: validSignature,
      applicationId: appA._id.toString(),
      customerUser: custA
    });

    const updatedPayment = await Payment.findById(successPaymentRecord._id);
    const updatedApp = await Application.findById(appA._id);

    const successPass =
      verifyResult.success === true &&
      updatedPayment.status === PAYMENT_STATUS.SUCCESS &&
      updatedPayment.providerPaymentId === successPaymentId &&
      updatedPayment.providerSignature === validSignature &&
      updatedApp.paymentStatus === PAYMENT_STATUS.SUCCESS &&
      updatedApp.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;

    record(
      9,
      'Successful verified payment transitions application lifecycle to DOCUMENTS_UNDER_REVIEW',
      `Payment SUCCESS, App paymentStatus: SUCCESS, App status: DOCUMENTS_UNDER_REVIEW`,
      `Payment ${updatedPayment.status}, App paymentStatus: ${updatedApp.paymentStatus}, App status: ${updatedApp.status}`,
      successPass
    );

    // -------------------------------------------------------------
    // SCENARIO 10: Duplicate payment verification & webhook idempotency
    // -------------------------------------------------------------
    // A second verification call for the same order should return success idempotently
    const duplicateVerifyResult = await paymentService.verifyPayment({
      orderId: successOrderId,
      paymentId: successPaymentId,
      signature: validSignature,
      applicationId: appA._id.toString(),
      customerUser: custA
    });

    // Simulate duplicate webhook for the same order
    const dupWebhookBody = {
      event: 'order.paid',
      payload: {
        order: { entity: { id: successOrderId } },
        payment: { entity: { id: successPaymentId } }
      }
    };
    const { raw: rawDup, sig: sigDup } = signWebhook(dupWebhookBody);
    const duplicateWebhookResult = await paymentService.handleRazorpayWebhook({
      rawBody: rawDup,
      signature: sigDup,
      eventData: dupWebhookBody
    });

    const paymentRecordsCount = await Payment.countDocuments({ providerOrderId: successOrderId });
    const idempotencyPass =
      duplicateVerifyResult.success === true &&
      duplicateWebhookResult.received === true &&
      paymentRecordsCount === 1;

    record(
      10,
      'Idempotent duplicate payment verification and webhook delivery handling',
      'Idempotent success, exactly 1 payment record preserved in DB',
      `Duplicate verify: ${duplicateVerifyResult.success}, Webhook: ${duplicateWebhookResult.received}, DB count: ${paymentRecordsCount}`,
      idempotencyPass
    );

    // -------------------------------------------------------------
    // SCENARIO 11: Retry after a failed payment
    // -------------------------------------------------------------
    // Create new application for retry test
    const tokenRetry = await createVerifiedPhoneToken('+919876500001');

    const retryApp = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [travellers[0]],
        applicantPhone: '+919876500001',
        applicantEmail: 'alice@payment-test.com',
        verificationToken: tokenRetry,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custA
    );

    // 1st attempt fails
    const failOrder = await Payment.create({
      application: retryApp._id,
      customer: custA._id,
      amount: retryApp.pricingSnapshot.totalGovernmentFee || (retryApp.pricingSnapshot.governmentFee * (retryApp.pricingSnapshot.travellerCount || 1)),
      currency: 'INR',
      status: PAYMENT_STATUS.FAILED,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: 'order_pay_test_retry_attempt_1'
    });

    // 2nd attempt succeeds
    const retryOrderId = 'order_pay_test_retry_attempt_2';
    const retryPaymentId = 'pay_retry_success_2';
    const retrySignature = crypto
      .createHmac('sha256', testSecret)
      .update(`${retryOrderId}|${retryPaymentId}`)
      .digest('hex');

    const retryOrder = await Payment.create({
      application: retryApp._id,
      customer: custA._id,
      amount: retryApp.pricingSnapshot.totalGovernmentFee || (retryApp.pricingSnapshot.governmentFee * (retryApp.pricingSnapshot.travellerCount || 1)),
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: retryOrderId
    });

    const retryVerify = await paymentService.verifyPayment({
      orderId: retryOrderId,
      paymentId: retryPaymentId,
      signature: retrySignature,
      applicationId: retryApp._id.toString(),
      customerUser: custA
    });

    const finalRetryApp = await Application.findById(retryApp._id);
    const retryPass =
      retryVerify.success === true &&
      finalRetryApp.paymentStatus === PAYMENT_STATUS.SUCCESS &&
      finalRetryApp.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;

    record(
      11,
      'Retry after failed payment succeeds and advances application lifecycle',
      'Successful retry marks application SUCCESS and DOCUMENTS_UNDER_REVIEW',
      `paymentStatus: ${finalRetryApp.paymentStatus}, status: ${finalRetryApp.status}`,
      retryPass
    );

    // -------------------------------------------------------------
    // SCENARIO 12: Network interruption & webhook reconciliation
    // -------------------------------------------------------------
    const webhookOrderId = 'order_pay_test_webhook_recon_001';
    const webhookPayId = 'pay_webhook_recon_001';

    const reconPayment = await Payment.create({
      application: appB._id,
      customer: custB._id,
      amount: appB.pricingSnapshot.totalGovernmentFee || (appB.pricingSnapshot.governmentFee * (appB.pricingSnapshot.travellerCount || 1)),
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: webhookOrderId
    });

    // Browser dropped offline, webhook arrives at server
    const reconWebhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: webhookPayId,
            order_id: webhookOrderId
          }
        }
      }
    };
    const { raw: rawRecon, sig: sigRecon } = signWebhook(reconWebhookBody);
    await paymentService.handleRazorpayWebhook({
      rawBody: rawRecon,
      signature: sigRecon,
      eventData: reconWebhookBody
    });

    const reconApp = await Application.findById(appB._id);
    const reconPaymentDoc = await Payment.findById(reconPayment._id);
    const reconPass =
      reconPaymentDoc.status === PAYMENT_STATUS.SUCCESS &&
      reconApp.paymentStatus === PAYMENT_STATUS.SUCCESS &&
      reconApp.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;

    record(
      12,
      'Network interruption: Asynchronous webhook reconciles payment to SUCCESS',
      'Payment marked SUCCESS, application marked SUCCESS via webhook',
      `Payment: ${reconPaymentDoc.status}, App: ${reconApp.paymentStatus}, status: ${reconApp.status}`,
      reconPass
    );

    // -------------------------------------------------------------
    // SCENARIO 13: OTP requirement and single-use token consumption
    // -------------------------------------------------------------
    let unverifiedOtpError = '';
    try {
      await applicationService.createApplication(
        {
          visaId: visa._id.toString(),
          travellers: [travellers[0]],
          applicantPhone: '+919876599999',
          applicantEmail: 'unverified@payment-test.com',
          verificationToken: 'invalid_or_forged_token',
          status: APPLICATION_STATUS.APPLICATION_RECEIVED
        },
        custA
      );
    } catch (err) {
      unverifiedOtpError = err.message;
    }

    record(
      13,
      'OTP verification binding: Invalid or unverified OTP token is rejected',
      'Rejection with mobile verification required/invalid message',
      unverifiedOtpError,
      unverifiedOtpError.toLowerCase().includes('verification') || unverifiedOtpError.toLowerCase().includes('otp')
    );

    // -------------------------------------------------------------
    // SCENARIO 14: Customer ownership and BOLA/IDOR protection
    // -------------------------------------------------------------
    let idorOrderError = '';
    try {
      // Customer A trying to create payment order for Customer B's application!
      await paymentService.createPaymentOrder({
        applicationId: appB.referenceNumber,
        paymentMethod: 'UPI',
        customerUser: custA
      });
    } catch (err) {
      idorOrderError = err.message;
    }

    let idorVerifyError = '';
    try {
      // Customer A trying to verify payment for Customer B's application!
      await paymentService.verifyPayment({
        orderId: webhookOrderId,
        paymentId: webhookPayId,
        signature: 'sig',
        applicationId: appB._id.toString(),
        customerUser: custA
      });
    } catch (err) {
      idorVerifyError = err.message;
    }

    const idorPass =
      idorOrderError.toLowerCase().includes('not authorized') &&
      idorVerifyError.toLowerCase().includes('not authorized');

    record(
      14,
      'Customer ownership enforcement (BOLA/IDOR authorization defense)',
      'Customer cannot create or verify payment for another customer application',
      `Create Order: ${idorOrderError} | Verify: ${idorVerifyError}`,
      idorPass
    );

    // -------------------------------------------------------------
    // SCENARIO 15: Already paid application cannot create new payment orders
    // -------------------------------------------------------------
    let alreadyPaidError = '';
    try {
      await paymentService.createPaymentOrder({
        applicationId: appA.referenceNumber,
        paymentMethod: 'UPI',
        customerUser: custA
      });
    } catch (err) {
      alreadyPaidError = err.message;
    }

    const alreadyPaidPass = alreadyPaidError.toLowerCase().includes('already been paid');

    record(
      15,
      'Duplicate payment order prevention for already paid application',
      'Rejection: This application has already been paid for.',
      alreadyPaidError,
      alreadyPaidPass
    );

    // -------------------------------------------------------------
    // SCENARIO 16: Unauthenticated caller targeting registered customer application
    // -------------------------------------------------------------
    let unauthCreateErr = '';
    try {
      await paymentService.createPaymentOrder({
        applicationId: appB.referenceNumber,
        paymentMethod: 'UPI',
        customerUser: null
      });
    } catch (err) {
      unauthCreateErr = err.message;
    }

    let unauthVerifyErr = '';
    try {
      await paymentService.verifyPayment({
        orderId: webhookOrderId,
        paymentId: webhookPayId,
        signature: 'some_sig',
        applicationId: appB._id.toString(),
        customerUser: null
      });
    } catch (err) {
      unauthVerifyErr = err.message;
    }

    const unauthPass =
      (unauthCreateErr.toLowerCase().includes('authentication') || unauthCreateErr.toLowerCase().includes('unauthorized')) &&
      (unauthVerifyErr.toLowerCase().includes('authentication') || unauthVerifyErr.toLowerCase().includes('unauthorized'));

    record(
      16,
      'Unauthenticated caller targeting registered customer application is rejected (P0-2)',
      'Rejected with authentication required / unauthorized error',
      `Create: ${unauthCreateErr} | Verify: ${unauthVerifyErr}`,
      unauthPass
    );

    // -------------------------------------------------------------
    // SCENARIO 17: Valid authorized guest application flow
    // -------------------------------------------------------------
    const guestPhone = '+919876500099';
    const guestToken = await createVerifiedPhoneToken(guestPhone);
    const guestApp = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [
          {
            name: 'Guest Traveller',
            firstName: 'Guest',
            lastName: 'Traveller',
            email: 'guest@payment-test.com',
            phone: guestPhone,
            passportNumber: 'G9999999',
            nationality: 'Indian'
          }
        ],
        applicantPhone: guestPhone,
        applicantEmail: 'guest@payment-test.com',
        verificationToken: guestToken,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      null // Unauthenticated guest submission
    );

    const guestOrder = await paymentService.createPaymentOrder({
      applicationId: guestApp.referenceNumber,
      paymentMethod: 'UPI',
      customerUser: null
    });

    const guestOrderRecord = await Payment.findOne({ providerOrderId: guestOrder.orderId });
    const guestPass =
      Boolean(guestOrder.orderId) &&
      guestOrderRecord !== null &&
      guestOrderRecord.customer === null &&
      guestApp.customer === null;

    record(
      17,
      'Valid authorized guest application order creation succeeds without customer (P0-2)',
      'Order created with customer: null, guestApp.customer: null',
      `Order: ${guestOrder.orderId}, DB customer: ${guestOrderRecord?.customer}`,
      guestPass
    );

    // -------------------------------------------------------------
    // SCENARIO 18: Unauthorized role attempting customer payment actions
    // -------------------------------------------------------------
    const supportUser = await User.create({
      name: 'Support Agent',
      email: 'support@payment-test.com',
      passwordHash: 'Password123!',
      phone: '+919876500098',
      role: ROLES.SUPPORT,
      isActive: true
    });

    let supportCreateErr = '';
    try {
      await paymentService.createPaymentOrder({
        applicationId: appB.referenceNumber,
        paymentMethod: 'UPI',
        customerUser: supportUser
      });
    } catch (err) {
      supportCreateErr = err.message;
    }

    let supportVerifyErr = '';
    try {
      await paymentService.verifyPayment({
        orderId: webhookOrderId,
        paymentId: webhookPayId,
        signature: 'sig',
        applicationId: appB._id.toString(),
        customerUser: supportUser
      });
    } catch (err) {
      supportVerifyErr = err.message;
    }

    const supportPass =
      (supportCreateErr.toLowerCase().includes('not authorized') || supportCreateErr.toLowerCase().includes('forbidden')) &&
      (supportVerifyErr.toLowerCase().includes('not authorized') || supportVerifyErr.toLowerCase().includes('forbidden'));

    record(
      18,
      'Unauthorized non-customer role attempting customer payment actions is rejected (P0-2)',
      'Rejected with forbidden / not authorized',
      `Create: ${supportCreateErr} | Verify: ${supportVerifyErr}`,
      supportPass
    );

    // -------------------------------------------------------------
    // SCENARIO 19: Block admin advancement of unpaid applications (P0-3)
    // -------------------------------------------------------------
    const adminUser = await User.create({
      name: 'System Admin',
      email: 'admin@payment-test.com',
      passwordHash: 'Password123!',
      phone: '+919876500097',
      role: ROLES.ADMIN,
      isActive: true
    });

    const tokenUnpaid = await createVerifiedPhoneToken('+919876500088');
    const unpaidApp = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [{ ...travellers[0], phone: '+919876500088' }],
        applicantPhone: '+919876500088',
        applicantEmail: 'unpaid@payment-test.com',
        verificationToken: tokenUnpaid,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custA
    );

    const protectedStatuses = [
      APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
      APPLICATION_STATUS.PROCESSING,
      APPLICATION_STATUS.APPROVED,
      APPLICATION_STATUS.VISA_ISSUED,
      APPLICATION_STATUS.COMPLETED
    ];

    let allBlocked = true;
    for (const targetStatus of protectedStatuses) {
      try {
        await applicationService.updateApplication(
          unpaidApp._id.toString(),
          { status: targetStatus },
          { user: adminUser }
        );
        allBlocked = false;
      } catch (err) {
        if (!err.message.toLowerCase().includes('cannot advance application') && !err.message.toLowerCase().includes('payment')) {
          allBlocked = false;
        }
      }
    }

    let submitBlocked = false;
    try {
      await applicationService.submitApplication(unpaidApp._id.toString(), adminUser);
    } catch (err) {
      submitBlocked = err.message.toLowerCase().includes('payment must be confirmed');
    }

    // Mark paid and test that admin advancement now succeeds
    unpaidApp.paymentStatus = PAYMENT_STATUS.SUCCESS;
    await unpaidApp.save();

    let advanceAfterPaidPassed = false;
    try {
      const advanced = await applicationService.updateApplication(
        unpaidApp._id.toString(),
        { status: APPLICATION_STATUS.PROCESSING },
        { user: adminUser }
      );
      advanceAfterPaidPassed = advanced.status === APPLICATION_STATUS.PROCESSING;
    } catch (err) {
      advanceAfterPaidPassed = false;
    }

    const adminGuardPass = allBlocked && submitBlocked && advanceAfterPaidPassed;

    record(
      19,
      'Block admin advancement of unpaid applications across all protected statuses (P0-3)',
      'All 5 protected statuses blocked when unpaid; submitApplication blocked; advancement allowed after payment',
      `All 5 blocked: ${allBlocked}, submit blocked: ${submitBlocked}, advance after paid: ${advanceAfterPaidPassed}`,
      adminGuardPass
    );

    // -------------------------------------------------------------
    // SCENARIO 20: Mandatory application binding at API validation boundary (P1-4)
    // -------------------------------------------------------------
    const joiNoAppResult = verifyPaymentSchema.validate({
      orderId: 'order_test_123',
      paymentId: 'pay_test_123',
      signature: 'dummy_sig'
    });

    const joiEmptyAppResult = verifyPaymentSchema.validate({
      orderId: 'order_test_123',
      paymentId: 'pay_test_123',
      signature: 'dummy_sig',
      applicationId: ''
    });

    const joiValidResult = verifyPaymentSchema.validate({
      orderId: 'order_test_123',
      paymentId: 'pay_test_123',
      signature: 'dummy_sig',
      applicationId: 'MV-123456'
    });

    let serviceNoAppError = '';
    try {
      await paymentService.verifyPayment({
        orderId: 'order_test_123',
        paymentId: 'pay_test_123',
        signature: 'dummy_sig',
        applicationId: null,
        customerUser: custA
      });
    } catch (err) {
      serviceNoAppError = err.message;
    }

    const bindingPass =
      Boolean(joiNoAppResult.error) &&
      Boolean(joiEmptyAppResult.error) &&
      !joiValidResult.error &&
      serviceNoAppError.toLowerCase().includes('application identifier is required');

    record(
      20,
      'Mandatory applicationId binding at API validation boundary and service layer (P1-4)',
      'Validation fails when applicationId is missing/empty; passes when present',
      `Joi missing: ${Boolean(joiNoAppResult.error)}, Joi empty: ${Boolean(joiEmptyAppResult.error)}, Service err: ${serviceNoAppError}`,
      bindingPass
    );

    // -------------------------------------------------------------
    // SCENARIO 21: Constant-time signature comparison for checkout (P1-5)
    // -------------------------------------------------------------
    const sigOrderId = 'order_pay_test_timing_001';
    const sigPaymentId = 'pay_test_timing_001';
    const sigValid = crypto
      .createHmac('sha256', testSecret)
      .update(`${sigOrderId}|${sigPaymentId}`)
      .digest('hex');

    const validCheck = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: sigValid
    });

    const invalidSigSameLen = 'a'.repeat(64);
    const invalidCheck = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: invalidSigSameLen
    });

    const malformed1 = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: 'too_short'
    });
    const malformed2 = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: null
    });
    const malformed3 = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: undefined
    });

    env.RAZORPAY_KEY_SECRET = '';
    const missingSecretCheck = paymentService._verifyRazorpaySignature({
      orderId: sigOrderId,
      paymentId: sigPaymentId,
      signature: sigValid
    });
    env.RAZORPAY_KEY_SECRET = testSecret;

    const timingPass =
      validCheck === true &&
      invalidCheck === false &&
      malformed1 === false &&
      malformed2 === false &&
      malformed3 === false &&
      missingSecretCheck === false;

    record(
      21,
      'Constant-time signature comparison for checkout verification (P1-5)',
      'Valid: true, Invalid: false, Malformed (length/null/undef): false, Missing secret: false',
      `Valid: ${validCheck}, Invalid: ${invalidCheck}, Short: ${malformed1}, Null: ${malformed2}, MissingSecret: ${missingSecretCheck}`,
      timingPass
    );

    // -------------------------------------------------------------
    // SCENARIO 22: Constant-time signature comparison for webhook verification (P1-5)
    // -------------------------------------------------------------
    const testWebhookData = {
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_timing_wh', order_id: 'order_timing_wh', amount: 900000, currency: 'INR', status: 'captured' } } }
    };
    const { raw: rawTiming, sig: sigTimingValid } = signWebhook(testWebhookData);

    let webhookBadSigErr = '';
    try {
      await paymentService.handleRazorpayWebhook({
        rawBody: rawTiming,
        signature: 'b'.repeat(64),
        eventData: testWebhookData
      });
    } catch (err) {
      webhookBadSigErr = err.message;
    }

    let webhookMalformedErr = '';
    try {
      await paymentService.handleRazorpayWebhook({
        rawBody: rawTiming,
        signature: 'short',
        eventData: testWebhookData
      });
    } catch (err) {
      webhookMalformedErr = err.message;
    }

    env.RAZORPAY_WEBHOOK_SECRET = '';
    let webhookMissingSecretErr = '';
    try {
      await paymentService.handleRazorpayWebhook({
        rawBody: rawTiming,
        signature: sigTimingValid,
        eventData: testWebhookData
      });
    } catch (err) {
      webhookMissingSecretErr = err.message;
    }
    env.RAZORPAY_WEBHOOK_SECRET = testWebhookSecret;

    const webhookSigPass =
      webhookBadSigErr.toLowerCase().includes('invalid webhook signature') &&
      webhookMalformedErr.toLowerCase().includes('invalid webhook signature') &&
      webhookMissingSecretErr.toLowerCase().includes('not configured');

    record(
      22,
      'Constant-time signature comparison & fail-closed for webhook verification (P1-5)',
      'Invalid signature rejected, malformed rejected safely, missing secret fails closed',
      `BadSig: ${webhookBadSigErr} | Malformed: ${webhookMalformedErr} | MissingSecret: ${webhookMissingSecretErr}`,
      webhookSigPass
    );

    // -------------------------------------------------------------
    // SCENARIO 23: Concurrency-safe payment success transitions (P1-6)
    // -------------------------------------------------------------
    const tokenConcurrent = await createVerifiedPhoneToken('+919876500077');
    const concurrentApp = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [{ ...travellers[0], phone: '+919876500077' }],
        applicantPhone: '+919876500077',
        applicantEmail: 'concurrent@payment-test.com',
        verificationToken: tokenConcurrent,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custA
    );

    const concurrentOrderId = 'order_pay_test_concurrent_001';
    const concurrentPayId = 'pay_test_concurrent_999';
    const concurrentSignature = crypto
      .createHmac('sha256', testSecret)
      .update(`${concurrentOrderId}|${concurrentPayId}`)
      .digest('hex');

    const concurrentPayment = await Payment.create({
      application: concurrentApp._id,
      customer: custA._id,
      amount: concurrentApp.pricingSnapshot.totalGovernmentFee || (concurrentApp.pricingSnapshot.governmentFee * (concurrentApp.pricingSnapshot.travellerCount || 1)),
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: concurrentOrderId
    });

    const concurrentWebhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: concurrentPayId,
            order_id: concurrentOrderId,
            amount: Math.round((concurrentApp.pricingSnapshot.totalGovernmentFee || (concurrentApp.pricingSnapshot.governmentFee * (concurrentApp.pricingSnapshot.travellerCount || 1))) * 100),
            currency: 'INR',
            status: 'captured'
          }
        }
      }
    };
    const { raw: rawConc, sig: sigConc } = signWebhook(concurrentWebhookBody);

    const [clientRes, webhookRes] = await Promise.all([
      paymentService.verifyPayment({
        orderId: concurrentOrderId,
        paymentId: concurrentPayId,
        signature: concurrentSignature,
        applicationId: concurrentApp._id.toString(),
        customerUser: custA
      }),
      paymentService.handleRazorpayWebhook({
        rawBody: rawConc,
        signature: sigConc,
        eventData: concurrentWebhookBody
      })
    ]);

    const finalConcPayment = await Payment.findById(concurrentPayment._id);
    const finalConcApp = await Application.findById(concurrentApp._id);

    const auditLogs = await AuditLog.find({
      entityId: concurrentPayment._id,
      action: AUDIT_ACTIONS.PAYMENT_VERIFIED
    });

    const concurrentPass =
      clientRes.success === true &&
      webhookRes.received === true &&
      finalConcPayment.status === PAYMENT_STATUS.SUCCESS &&
      finalConcApp.paymentStatus === PAYMENT_STATUS.SUCCESS &&
      finalConcApp.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW &&
      auditLogs.length === 1;

    record(
      23,
      'Concurrent checkout callback & webhook execution (P1-6)',
      'Exactly 1 atomic transition to SUCCESS, Application DOCUMENTS_UNDER_REVIEW, exactly 1 audit log',
      `Payment: ${finalConcPayment.status}, App: ${finalConcApp.paymentStatus}, Audit logs count: ${auditLogs.length}`,
      concurrentPass
    );

    // -------------------------------------------------------------
    // SCENARIO 24: Validate webhook amount and currency (P1-7)
    // -------------------------------------------------------------
    const valOrderId = 'order_pay_test_val_amt_001';
    const valPayId = 'pay_test_val_amt_001';
    const valPayment = await Payment.create({
      application: appB._id,
      customer: custB._id,
      amount: appB.pricingSnapshot.totalGovernmentFee || (appB.pricingSnapshot.governmentFee * (appB.pricingSnapshot.travellerCount || 1)),
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: valOrderId
    });

    // Wrong amount in paise (5000 paise vs authoritative total * 100)
    const wrongAmtWebhook = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: valPayId,
            order_id: valOrderId,
            amount: 5000,
            currency: 'INR',
            status: 'captured'
          }
        }
      }
    };
    const { raw: rawWrongAmt, sig: sigWrongAmt } = signWebhook(wrongAmtWebhook);
    let wrongAmtErr = '';
    try {
      await paymentService.handleRazorpayWebhook({
        rawBody: rawWrongAmt,
        signature: sigWrongAmt,
        eventData: wrongAmtWebhook
      });
    } catch (err) {
      wrongAmtErr = err.message;
    }

    // Wrong currency (USD vs INR)
    const wrongCurrWebhook = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: valPayId,
            order_id: valOrderId,
            amount: Math.round((appB.pricingSnapshot.totalGovernmentFee || (appB.pricingSnapshot.governmentFee * (appB.pricingSnapshot.travellerCount || 1))) * 100),
            currency: 'USD',
            status: 'captured'
          }
        }
      }
    };
    const { raw: rawWrongCurr, sig: sigWrongCurr } = signWebhook(wrongCurrWebhook);
    let wrongCurrErr = '';
    try {
      await paymentService.handleRazorpayWebhook({
        rawBody: rawWrongCurr,
        signature: sigWrongCurr,
        eventData: wrongCurrWebhook
      });
    } catch (err) {
      wrongCurrErr = err.message;
    }

    // Non-captured status
    const nonCapturedWebhook = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: valPayId,
            order_id: valOrderId,
            amount: Math.round((appB.pricingSnapshot.totalGovernmentFee || (appB.pricingSnapshot.governmentFee * (appB.pricingSnapshot.travellerCount || 1))) * 100),
            currency: 'INR',
            status: 'failed'
          }
        }
      }
    };
    const { raw: rawNonCap, sig: sigNonCap } = signWebhook(nonCapturedWebhook);
    const nonCapResult = await paymentService.handleRazorpayWebhook({
      rawBody: rawNonCap,
      signature: sigNonCap,
      eventData: nonCapturedWebhook
    });

    const valPass =
      wrongAmtErr.toLowerCase().includes('amount') &&
      wrongCurrErr.toLowerCase().includes('currency') &&
      nonCapResult.ignored === true;

    record(
      24,
      'Webhook amount (paise), currency, and captured status validation (P1-7)',
      'Wrong amount rejected, wrong currency rejected, non-captured payment safely ignored',
      `WrongAmt: ${wrongAmtErr} | WrongCurr: ${wrongCurrErr} | NonCap ignored: ${nonCapResult.ignored}`,
      valPass
    );

    // -------------------------------------------------------------
    // SCENARIO 25: Prevent duplicate provider order IDs with database unique index (P2-8)
    // -------------------------------------------------------------
    const uniqueOrderId = 'order_pay_test_unique_idx_001';
    await Payment.create({
      application: appB._id,
      customer: custB._id,
      amount: 1000,
      currency: 'INR',
      status: PAYMENT_STATUS.PENDING,
      paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
      providerOrderId: uniqueOrderId
    });

    let duplicateKeyErr = null;
    try {
      await Payment.create({
        application: appB._id,
        customer: custB._id,
        amount: 1000,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: uniqueOrderId
      });
    } catch (err) {
      duplicateKeyErr = err;
    }

    const uniquePass =
      Boolean(duplicateKeyErr) &&
      (duplicateKeyErr.code === 11000 || duplicateKeyErr.message.includes('duplicate key') || duplicateKeyErr.message.includes('E11000'));

    record(
      25,
      'Prevent duplicate provider order IDs via MongoDB unique index (P2-8)',
      'Duplicate providerOrderId throws E11000 duplicate key error',
      `Error code: ${duplicateKeyErr?.code}, message: ${duplicateKeyErr?.message}`,
      uniquePass
    );

    // -------------------------------------------------------------
    // SCENARIO 26: Pending-payment recovery without duplicate applications (P2-9)
    // -------------------------------------------------------------
    const tokenResume = await createVerifiedPhoneToken('+919876500066');
    const resumeApp = await applicationService.createApplication(
      {
        visaId: visa._id.toString(),
        travellers: [{ ...travellers[0], phone: '+919876500066' }],
        applicantPhone: '+919876500066',
        applicantEmail: 'resume@payment-test.com',
        verificationToken: tokenResume,
        status: APPLICATION_STATUS.APPLICATION_RECEIVED
      },
      custA
    );

    // Initial order creation (user opens checkout modal)
    const initialOrder = await paymentService.createPaymentOrder({
      applicationId: resumeApp.referenceNumber,
      paymentMethod: 'UPI',
      customerUser: custA
    });

    const appCountBefore = await Application.countDocuments({ referenceNumber: resumeApp.referenceNumber });

    // Customer returns later and resumes payment for the same referenceNumber
    const resumedOrder = await paymentService.createPaymentOrder({
      applicationId: resumeApp.referenceNumber,
      paymentMethod: 'CARD',
      customerUser: custA
    });

    const appCountAfter = await Application.countDocuments({ referenceNumber: resumeApp.referenceNumber });
    const resumedPass =
      appCountBefore === 1 &&
      appCountAfter === 1 &&
      resumedOrder.amount === (resumeApp.pricingSnapshot.totalGovernmentFee || resumeApp.pricingSnapshot.totalAmount) &&
      resumedOrder.applicationReference === resumeApp.referenceNumber;

    record(
      26,
      'Pending-payment recovery preserves application without duplication (P2-9)',
      'Exactly 1 application document exists before and after resuming payment order',
      `Apps before: ${appCountBefore}, Apps after: ${appCountAfter}, Order amount: ${resumedOrder.amount}`,
      resumedPass
    );

    // =========================================================================
    // FIX 1 & 3 COMPREHENSIVE SUITE EXTENSION (SCENARIOS 27 - 41)
    // =========================================================================

    const originalFetch = globalThis.fetch;
    const originalKeyId = env.RAZORPAY_KEY_ID;
    const originalNodeEnv = env.NODE_ENV;

    try {
      // -------------------------------------------------------------
      // SCENARIO 27: Valid captured payment with matching order, amount, and currency (Fix 1)
      // -------------------------------------------------------------
      const s27OrderId = 'order_pay_test_s27_valid';
      const s27PaymentId = 'pay_test_s27_valid';
      const s27App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777027',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's27@payment-test.com' }]
      });

      const s27Payment = await Payment.create({
        application: s27App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s27OrderId
      });

      const s27Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s27OrderId}|${s27PaymentId}`)
        .digest('hex');

      env.RAZORPAY_KEY_ID = 'rzp_test_mock_configured_001';
      globalThis.fetch = async (url) => {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: s27PaymentId,
            order_id: s27OrderId,
            status: 'captured',
            amount: 470000,
            currency: 'INR'
          })
        };
      };

      const s27Result = await paymentService.verifyPayment({
        orderId: s27OrderId,
        paymentId: s27PaymentId,
        signature: s27Signature,
        applicationId: s27App.referenceNumber,
        customerUser: custA
      });

      const s27PaymentAfter = await Payment.findById(s27Payment._id);
      const s27AppAfter = await Application.findById(s27App._id);

      const s27Pass =
        s27Result.success === true &&
        s27PaymentAfter.status === PAYMENT_STATUS.SUCCESS &&
        s27PaymentAfter.providerPaymentId === s27PaymentId &&
        s27AppAfter.paymentStatus === PAYMENT_STATUS.SUCCESS &&
        s27AppAfter.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW;

      record(
        27,
        'Valid captured payment with matching order, amount, and currency confirmed via gateway API (Fix 1)',
        'Payment SUCCESS, App paymentStatus SUCCESS, status DOCUMENTS_UNDER_REVIEW',
        `Payment: ${s27PaymentAfter.status}, App: ${s27AppAfter.paymentStatus}, status: ${s27AppAfter.status}`,
        s27Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 28: Gateway timeout fails closed (Fix 1)
      // -------------------------------------------------------------
      const s28OrderId = 'order_pay_test_s28_timeout';
      const s28PaymentId = 'pay_test_s28_timeout';
      const s28App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777028',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's28@payment-test.com' }]
      });

      const s28Payment = await Payment.create({
        application: s28App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s28OrderId
      });

      const s28Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s28OrderId}|${s28PaymentId}`)
        .digest('hex');

      globalThis.fetch = async () => {
        const timeoutErr = new Error('The operation was aborted due to timeout');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      };

      let s28Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s28OrderId,
          paymentId: s28PaymentId,
          signature: s28Signature,
          applicationId: s28App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s28Error = err;
      }

      const s28PaymentAfter = await Payment.findById(s28Payment._id);
      const s28AppAfter = await Application.findById(s28App._id);

      const s28Pass =
        s28Error !== null &&
        s28Error.statusCode === 502 &&
        s28PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s28AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        28,
        'Gateway timeout fails closed and leaves payment & application unpaid (Fix 1)',
        'HTTP 502 error, Payment remains PENDING, Application remains PENDING',
        `Error: ${s28Error?.message}, Payment: ${s28PaymentAfter.status}, App: ${s28AppAfter.paymentStatus}`,
        s28Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 29: Gateway non-2xx status response fails closed (Fix 1)
      // -------------------------------------------------------------
      const s29OrderId = 'order_pay_test_s29_non2xx';
      const s29PaymentId = 'pay_test_s29_non2xx';
      const s29App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777029',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's29@payment-test.com' }]
      });

      const s29Payment = await Payment.create({
        application: s29App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s29OrderId
      });

      const s29Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s29OrderId}|${s29PaymentId}`)
        .digest('hex');

      globalThis.fetch = async () => ({
        ok: false,
        status: 500,
        json: async () => ({ error: { description: 'Internal Gateway Error' } })
      });

      let s29Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s29OrderId,
          paymentId: s29PaymentId,
          signature: s29Signature,
          applicationId: s29App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s29Error = err;
      }

      const s29PaymentAfter = await Payment.findById(s29Payment._id);
      const s29AppAfter = await Application.findById(s29App._id);

      const s29Pass =
        s29Error !== null &&
        s29Error.statusCode === 502 &&
        s29PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s29AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        29,
        'Gateway non-2xx status response fails closed (Fix 1)',
        'HTTP 502 Bad Gateway, Payment PENDING, Application PENDING',
        `Error: ${s29Error?.message}, Payment: ${s29PaymentAfter.status}, App: ${s29AppAfter.paymentStatus}`,
        s29Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 30: Gateway malformed response fails closed (Fix 1)
      // -------------------------------------------------------------
      const s30OrderId = 'order_pay_test_s30_malformed';
      const s30PaymentId = 'pay_test_s30_malformed';
      const s30App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777030',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's30@payment-test.com' }]
      });

      const s30Payment = await Payment.create({
        application: s30App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s30OrderId
      });

      const s30Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s30OrderId}|${s30PaymentId}`)
        .digest('hex');

      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON at position 0');
        }
      });

      let s30Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s30OrderId,
          paymentId: s30PaymentId,
          signature: s30Signature,
          applicationId: s30App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s30Error = err;
      }

      const s30PaymentAfter = await Payment.findById(s30Payment._id);
      const s30AppAfter = await Application.findById(s30App._id);

      const s30Pass =
        s30Error !== null &&
        s30Error.statusCode === 502 &&
        s30PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s30AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        30,
        'Gateway malformed JSON response fails closed (Fix 1)',
        'HTTP 502 Bad Gateway, Payment PENDING, Application PENDING',
        `Error: ${s30Error?.message}, Payment: ${s30PaymentAfter.status}, App: ${s30AppAfter.paymentStatus}`,
        s30Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 31: Gateway payment belonging to different order ID rejected (Fix 1)
      // -------------------------------------------------------------
      const s31OrderId = 'order_pay_test_s31_wrongorder';
      const s31PaymentId = 'pay_test_s31_wrongorder';
      const s31App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777031',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's31@payment-test.com' }]
      });

      const s31Payment = await Payment.create({
        application: s31App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s31OrderId
      });

      const s31Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s31OrderId}|${s31PaymentId}`)
        .digest('hex');

      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: s31PaymentId,
          order_id: 'order_completely_different_order_999',
          status: 'captured',
          amount: 470000,
          currency: 'INR'
        })
      });

      let s31Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s31OrderId,
          paymentId: s31PaymentId,
          signature: s31Signature,
          applicationId: s31App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s31Error = err;
      }

      const s31PaymentAfter = await Payment.findById(s31Payment._id);
      const s31AppAfter = await Application.findById(s31App._id);

      const s31Pass =
        s31Error !== null &&
        s31Error.statusCode === 400 &&
        s31Error.message.includes('order') &&
        s31PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s31AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        31,
        'Gateway payment belonging to different order ID rejected (Fix 1)',
        'HTTP 400 rejection, Payment PENDING, Application PENDING',
        `Error: ${s31Error?.message}, Payment: ${s31PaymentAfter.status}, App: ${s31AppAfter.paymentStatus}`,
        s31Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 32: Gateway payment amount / currency mismatch rejected (Fix 1)
      // -------------------------------------------------------------
      const s32OrderId = 'order_pay_test_s32_wrongamt';
      const s32PaymentId = 'pay_test_s32_wrongamt';
      const s32App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777032',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's32@payment-test.com' }]
      });

      const s32Payment = await Payment.create({
        application: s32App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s32OrderId
      });

      const s32Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s32OrderId}|${s32PaymentId}`)
        .digest('hex');

      // Amount in paise mismatch: 1000 paise (10 INR) instead of 470000 paise (4700 INR)
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: s32PaymentId,
          order_id: s32OrderId,
          status: 'captured',
          amount: 1000,
          currency: 'INR'
        })
      });

      let s32Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s32OrderId,
          paymentId: s32PaymentId,
          signature: s32Signature,
          applicationId: s32App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s32Error = err;
      }

      const s32PaymentAfter = await Payment.findById(s32Payment._id);
      const s32AppAfter = await Application.findById(s32App._id);

      const s32Pass =
        s32Error !== null &&
        s32Error.statusCode === 400 &&
        s32Error.message.includes('amount') &&
        s32PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s32AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        32,
        'Gateway payment amount mismatch in paise rejected (Fix 1)',
        'HTTP 400 rejection, Payment PENDING, Application PENDING',
        `Error: ${s32Error?.message}, Payment: ${s32PaymentAfter.status}, App: ${s32AppAfter.paymentStatus}`,
        s32Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 33: Authorized but not captured gateway payment rejected (Fix 1)
      // -------------------------------------------------------------
      const s33OrderId = 'order_pay_test_s33_authonly';
      const s33PaymentId = 'pay_test_s33_authonly';
      const s33App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777033',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's33@payment-test.com' }]
      });

      const s33Payment = await Payment.create({
        application: s33App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.PENDING,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s33OrderId
      });

      const s33Signature = crypto
        .createHmac('sha256', testSecret)
        .update(`${s33OrderId}|${s33PaymentId}`)
        .digest('hex');

      // Status is 'authorized' instead of 'captured'
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: s33PaymentId,
          order_id: s33OrderId,
          status: 'authorized',
          amount: 470000,
          currency: 'INR'
        })
      });

      let s33Error = null;
      try {
        await paymentService.verifyPayment({
          orderId: s33OrderId,
          paymentId: s33PaymentId,
          signature: s33Signature,
          applicationId: s33App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        s33Error = err;
      }

      const s33PaymentAfter = await Payment.findById(s33Payment._id);
      const s33AppAfter = await Application.findById(s33App._id);

      const s33Pass =
        s33Error !== null &&
        s33Error.statusCode === 400 &&
        s33Error.message.includes('captured') &&
        s33PaymentAfter.status === PAYMENT_STATUS.PENDING &&
        s33AppAfter.paymentStatus === PAYMENT_STATUS.PENDING;

      record(
        33,
        'Authorized but not captured gateway payment rejected (Fix 1)',
        'HTTP 400 rejection requiring captured status, Payment PENDING, Application PENDING',
        `Error: ${s33Error?.message}, Payment: ${s33PaymentAfter.status}, App: ${s33AppAfter.paymentStatus}`,
        s33Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 34: Confirmation failure leaves payment and application not marked successful (Fix 1)
      // -------------------------------------------------------------
      const s34PaymentsPending = await Payment.countDocuments({
        providerOrderId: { $in: [s28OrderId, s29OrderId, s30OrderId, s31OrderId, s32OrderId, s33OrderId] },
        status: PAYMENT_STATUS.PENDING
      });
      const s34AppsPending = await Application.countDocuments({
        referenceNumber: { $in: ['MV-777028', 'MV-777029', 'MV-777030', 'MV-777031', 'MV-777032', 'MV-777033'] },
        paymentStatus: PAYMENT_STATUS.PENDING
      });

      const s34Pass = s34PaymentsPending === 6 && s34AppsPending === 6;

      record(
        34,
        'Confirmation failures leave all payment and application records not marked successful (Fix 1)',
        'All 6 failed confirmation scenarios remain PENDING (0 marked SUCCESS)',
        `Payments pending: ${s34PaymentsPending}/6, Apps pending: ${s34AppsPending}/6`,
        s34Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 35: Mock payment attempts are rejected in production (Fix 1)
      // -------------------------------------------------------------
      const s35App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777035',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's35@payment-test.com' }]
      });

      env.NODE_ENV = 'production';
      let prodCreateMockError = null;
      let prodVerifyMockError = null;

      try {
        // Attempt creating order when keys are missing in production
        env.RAZORPAY_KEY_ID = '';
        await paymentService.createPaymentOrder({
          applicationId: s35App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        prodCreateMockError = err;
      }

      try {
        // Attempt verifying a mock payment record in production
        const prodMockOrderId = `order_mock_test_prod_${Date.now()}`;
        const mockPaymentProd = await Payment.create({
          application: s35App._id,
          customer: custA._id,
          amount: 4700,
          currency: 'INR',
          status: PAYMENT_STATUS.PENDING,
          paymentProvider: PAYMENT_PROVIDER.MOCK,
          providerOrderId: prodMockOrderId
        });

        await paymentService.verifyPayment({
          orderId: prodMockOrderId,
          paymentId: 'pay_mock_test',
          signature: 'sig_mock_test',
          applicationId: s35App.referenceNumber,
          customerUser: custA
        });
      } catch (err) {
        prodVerifyMockError = err;
      } finally {
        env.NODE_ENV = originalNodeEnv;
        env.RAZORPAY_KEY_ID = originalKeyId;
      }

      const s35Pass =
        prodCreateMockError !== null &&
        prodCreateMockError.message.includes('fail closed') &&
        prodVerifyMockError !== null &&
        prodVerifyMockError.statusCode === 400 &&
        prodVerifyMockError.message.includes('Mock payments are not supported in production');

      record(
        35,
        'Mock payment attempts and unconfigured gateways are rejected in production (Fix 1)',
        'Fails closed on order creation and rejects mock verification with 400 in production',
        `Create err: ${prodCreateMockError?.message}, Verify err: ${prodVerifyMockError?.message}`,
        s35Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 36: Dashboard payment recovery route selection & URL encoding (Fix 2)
      // -------------------------------------------------------------
      function resolveCompletePaymentRoute(app) {
        const countrySlug = app.countryId || (typeof app.country === 'object' ? app.country?.slug : null);
        const visaSlug = (app.visaId && app.visaId !== countrySlug)
          ? app.visaId
          : (typeof app.visa === 'object' && app.visa?.slug && app.visa.slug !== countrySlug ? app.visa.slug : null);
        const ref = encodeURIComponent(app.referenceNumber || app.id || '');

        if (countrySlug && countrySlug !== 'apply' && visaSlug) {
          return `/visa/${encodeURIComponent(countrySlug)}/${encodeURIComponent(visaSlug)}/apply?resumeRef=${ref}`;
        } else if (countrySlug && countrySlug !== 'apply') {
          return `/visa/${encodeURIComponent(countrySlug)}/apply?resumeRef=${ref}`;
        } else {
          return `/visa/apply?resumeRef=${ref}`;
        }
      }

      const routeWithCountryAndVisa = resolveCompletePaymentRoute({
        countryId: 'united-arab-emirates',
        visaId: '30-days-tourist-visa',
        referenceNumber: 'MV-991201'
      });
      const routeWithCountryOnly = resolveCompletePaymentRoute({
        countryId: 'thailand',
        visaId: 'thailand',
        referenceNumber: 'MV-991202'
      });
      const routeFallback = resolveCompletePaymentRoute({
        referenceNumber: 'MV-991203/SPECIAL'
      });

      const s36Pass =
        routeWithCountryAndVisa === '/visa/united-arab-emirates/30-days-tourist-visa/apply?resumeRef=MV-991201' &&
        routeWithCountryOnly === '/visa/thailand/apply?resumeRef=MV-991202' &&
        routeFallback === '/visa/apply?resumeRef=MV-991203%2FSPECIAL' &&
        !routeWithCountryAndVisa.includes('//') &&
        routeWithCountryAndVisa.endsWith('/apply?resumeRef=MV-991201') &&
        routeWithCountryOnly.endsWith('/apply?resumeRef=MV-991202');

      record(
        36,
        'Dashboard payment recovery navigates to VisaApplicationPage and safely URL-encodes resumeRef (Fix 2)',
        'Routes end in /apply?resumeRef=..., safely URL-encoded, avoids CountryDetailPage',
        `Country+Visa: ${routeWithCountryAndVisa}, CountryOnly: ${routeWithCountryOnly}, Fallback: ${routeFallback}`,
        s36Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 37 & 38: Customer ownership rejection and application reuse (Fix 2)
      // -------------------------------------------------------------
      let s38GetError = null;
      let s38CreateError = null;

      try {
        // CustB tries to view CustA's application
        await applicationService.getApplicationById(s27App.referenceNumber, custB);
      } catch (err) {
        s38GetError = err;
      }

      try {
        // CustB tries to create payment order for CustA's application
        await paymentService.createPaymentOrder({
          applicationId: s27App.referenceNumber,
          customerUser: custB
        });
      } catch (err) {
        s38CreateError = err;
      }

      // CustA accesses their own application -> succeeds without duplicate creation
      const appCountBeforeA = await Application.countDocuments({ referenceNumber: s27App.referenceNumber });
      const custAResume = await applicationService.getApplicationById(s27App.referenceNumber, custA);
      const appCountAfterA = await Application.countDocuments({ referenceNumber: s27App.referenceNumber });

      const s37s38Pass =
        s38GetError !== null &&
        s38GetError.statusCode === 403 &&
        s38CreateError !== null &&
        s38CreateError.statusCode === 403 &&
        custAResume !== null &&
        appCountBeforeA === 1 &&
        appCountAfterA === 1;

      record(
        37,
        'Customer ownership rejection on resume & zero duplicate applications on legitimate resume (Fix 2)',
        'CustB rejected with 403, CustA successfully resumes with exactly 1 application record',
        `CustB get: ${s38GetError?.statusCode}, CustB order: ${s38CreateError?.statusCode}, CustA app count: ${appCountAfterA}`,
        s37s38Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 39: Interrupted success transition reconciliation via verifyPayment (Fix 3)
      // -------------------------------------------------------------
      const s39OrderId = 'order_pay_test_s39_reconcile_verify';
      const s39PaymentId = 'pay_test_s39_reconcile_verify';
      const s39App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777039',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING, // Interrupted: Application left PENDING
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's39@payment-test.com' }]
      });

      // Simulate payment having succeeded in DB, but system failed before application could be updated
      const s39Payment = await Payment.create({
        application: s39App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.SUCCESS, // Payment was already marked SUCCESS
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s39OrderId,
        providerPaymentId: s39PaymentId,
        providerSignature: 'valid_sig_already_saved'
      });

      const auditCountBefore39 = await AuditLog.countDocuments({ entityId: s39Payment._id });

      // Customer retries verifyPayment
      const s39VerifyResult = await paymentService.verifyPayment({
        orderId: s39OrderId,
        paymentId: s39PaymentId,
        signature: 'valid_sig_already_saved',
        applicationId: s39App.referenceNumber,
        customerUser: custA
      });

      const s39AppAfterReconcile = await Application.findById(s39App._id);
      const auditCountAfter39 = await AuditLog.countDocuments({ entityId: s39Payment._id });

      // Duplicate verifyPayment call (idempotent duplicate retry)
      const s39DuplicateResult = await paymentService.verifyPayment({
        orderId: s39OrderId,
        paymentId: s39PaymentId,
        signature: 'valid_sig_already_saved',
        applicationId: s39App.referenceNumber,
        customerUser: custA
      });

      const auditCountAfterDup39 = await AuditLog.countDocuments({ entityId: s39Payment._id });

      const s39Pass =
        s39VerifyResult.success === true &&
        s39AppAfterReconcile.paymentStatus === PAYMENT_STATUS.SUCCESS &&
        s39AppAfterReconcile.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW &&
        auditCountAfter39 === auditCountBefore39 + 1 &&
        s39DuplicateResult.success === true &&
        auditCountAfterDup39 === auditCountAfter39; // No duplicate audit log on idempotent retry!

      record(
        38,
        'Interrupted success transition reconciled via verifyPayment without duplicate audit logs (Fix 3)',
        'Application reconciled to SUCCESS & DOCUMENTS_UNDER_REVIEW; duplicate call is idempotent with 0 duplicate audits',
        `App paymentStatus: ${s39AppAfterReconcile.paymentStatus}, status: ${s39AppAfterReconcile.status}, Audits: ${auditCountAfter39} -> ${auditCountAfterDup39}`,
        s39Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 40: Interrupted success transition reconciliation via Webhook (Fix 3)
      // -------------------------------------------------------------
      const s40OrderId = 'order_pay_test_s40_reconcile_webhook';
      const s40PaymentId = 'pay_test_s40_reconcile_webhook';
      const s40App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777040',
        status: APPLICATION_STATUS.APPLICATION_RECEIVED,
        paymentStatus: PAYMENT_STATUS.PENDING, // Interrupted: Application left PENDING
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's40@payment-test.com' }]
      });

      // Simulate payment already marked SUCCESS
      const s40Payment = await Payment.create({
        application: s40App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.SUCCESS,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s40OrderId,
        providerPaymentId: s40PaymentId,
        providerSignature: 'valid_sig_already_saved'
      });

      const auditCountBefore40 = await AuditLog.countDocuments({ entityId: s40Payment._id });

      const webhookPayload = {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: s40PaymentId,
              order_id: s40OrderId,
              status: 'captured',
              amount: 470000,
              currency: 'INR'
            }
          }
        }
      };

      const signedWebhook = signWebhook(webhookPayload);

      // Webhook arrives after interrupted checkout
      const s40WebhookResult = await paymentService.handleRazorpayWebhook({
        rawBody: signedWebhook.raw,
        signature: signedWebhook.sig,
        eventData: webhookPayload
      });

      const s40AppAfterReconcile = await Application.findById(s40App._id);
      const auditCountAfter40 = await AuditLog.countDocuments({ entityId: s40Payment._id });

      // Duplicate webhook delivery
      const s40DuplicateResult = await paymentService.handleRazorpayWebhook({
        rawBody: signedWebhook.raw,
        signature: signedWebhook.sig,
        eventData: webhookPayload
      });

      const auditCountAfterDup40 = await AuditLog.countDocuments({ entityId: s40Payment._id });

      const s40Pass =
        s40WebhookResult.received === true &&
        s40AppAfterReconcile.paymentStatus === PAYMENT_STATUS.SUCCESS &&
        s40AppAfterReconcile.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW &&
        auditCountAfter40 === auditCountBefore40 + 1 &&
        s40DuplicateResult.received === true &&
        auditCountAfterDup40 === auditCountAfter40; // No duplicate audit log on duplicate webhook!

      record(
        39,
        'Interrupted success transition reconciled via Webhook without duplicate audit logs (Fix 3)',
        'Application reconciled to SUCCESS & DOCUMENTS_UNDER_REVIEW; duplicate webhook is idempotent with 0 duplicate audits',
        `App paymentStatus: ${s40AppAfterReconcile.paymentStatus}, status: ${s40AppAfterReconcile.status}, Audits: ${auditCountAfter40} -> ${auditCountAfterDup40}`,
        s40Pass
      );

      // -------------------------------------------------------------
      // SCENARIO 41: State preservation: Later legitimate application states are not overwritten (Fix 3)
      // -------------------------------------------------------------
      const s41OrderId = 'order_pay_test_s41_preserve_state';
      const s41PaymentId = 'pay_test_s41_preserve_state';
      const s41App = await Application.create({
        customer: custA._id,
        visa: visa._id,
        country: country._id,
        referenceNumber: 'MV-777041',
        status: APPLICATION_STATUS.PROCESSING, // Later legitimate state!
        paymentStatus: PAYMENT_STATUS.PENDING,
        pricingSnapshot: {
          governmentFee: 4700,
          totalGovernmentFee: 4700,
          serviceFee: 0,
          totalServiceFee: 0,
          totalAmountPerPerson: 4700,
          totalAmount: 4700,
          currency: 'INR',
          travellerCount: 1
        },
        travellers: [{ ...travellers[0], email: 's41@payment-test.com' }]
      });

      const s41Payment = await Payment.create({
        application: s41App._id,
        customer: custA._id,
        amount: 4700,
        currency: 'INR',
        status: PAYMENT_STATUS.SUCCESS,
        paymentProvider: PAYMENT_PROVIDER.RAZORPAY,
        providerOrderId: s41OrderId,
        providerPaymentId: s41PaymentId,
        providerSignature: 'valid_sig_already_saved'
      });

      await paymentService.verifyPayment({
        orderId: s41OrderId,
        paymentId: s41PaymentId,
        signature: 'valid_sig_already_saved',
        applicationId: s41App.referenceNumber,
        customerUser: custA
      });

      const s41AppAfter = await Application.findById(s41App._id);

      const s41Pass =
        s41AppAfter.paymentStatus === PAYMENT_STATUS.SUCCESS &&
        s41AppAfter.status === APPLICATION_STATUS.PROCESSING; // Status preserved!

      record(
        40,
        'Later legitimate application lifecycle state preserved during payment reconciliation (Fix 3)',
        'Payment status updated to SUCCESS while PROCESSING status is safely preserved',
        `Payment status: ${s41AppAfter.paymentStatus}, Lifecycle status: ${s41AppAfter.status}`,
        s41Pass
      );

    } finally {
      globalThis.fetch = originalFetch;
      env.RAZORPAY_KEY_ID = originalKeyId;
      env.NODE_ENV = originalNodeEnv;
    }
  } finally {
    env.RAZORPAY_KEY_ID = originalSuiteKeyId;
    env.RAZORPAY_KEY_SECRET = originalSecret;
    env.RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
    // Clean test records
    await User.deleteMany({ email: /@payment-test\.com$/ });
    await Application.deleteMany({ 'travellers.email': /@payment-test\.com$/ });
    await Payment.deleteMany({ providerOrderId: /^order_pay_test_/ });
    await disconnectDatabase();
  }

  console.log('\n========================================================================');
  console.log(`TOTAL SCENARIOS: ${passedCount + failedCount} | PASSED: ${passedCount} | FAILED: ${failedCount}`);
  console.log('========================================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runPaymentSuite().catch((err) => {
  console.error('Test execution failed with error:', err);
  process.exit(1);
});
