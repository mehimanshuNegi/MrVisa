import crypto from 'crypto';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { User } from '../models/User.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payment.js';
import { Country } from '../models/Country.js';
import { Visa } from '../models/Visa.js';
import { Document } from '../models/Document.js';
import { VerificationCode } from '../models/VerificationCode.js';
import { paymentService } from '../services/payment.service.js';
import { applicationService } from '../services/application.service.js';
import { documentService } from '../services/document.service.js';
import { ROLES } from '../constants/roles.js';
import { PAYMENT_STATUS, PAYMENT_PROVIDER, PAYMENT_STAGE, APPLICATION_STATUS, REQUIRED_ACTION } from '../constants/statuses.js';

let passedCount = 0;
let failedCount = 0;

function assertTest(name, condition, extraInfo = '') {
  if (condition) {
    passedCount++;
    console.log(`[PASS] ${name}`);
  } else {
    failedCount++;
    console.error(`[FAIL] ${name} ${extraInfo}`);
  }
}

async function createVerifiedPhoneToken(targetPhone) {
  const token = crypto.randomBytes(32).toString('hex');
  const normalized = targetPhone.startsWith('+') ? targetPhone : `+${targetPhone}`;
  await VerificationCode.findOneAndUpdate(
    { target: normalized, type: 'PHONE' },
    {
      target: normalized,
      type: 'PHONE',
      codeHash: 'dummy_hash',
      status: 'VERIFIED',
      verificationToken: token,
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000)
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return token;
}

async function runTwoStagePaymentModelTests() {
  console.log('\n========================================================================');
  console.log('   NIMUFLY TWO-STAGE VISA PAYMENT MODEL VERIFICATION SUITE');
  console.log('========================================================================\n');

  await connectDatabase();

  const runId = Date.now();
  const testEmail = `cust_twostage_${runId}@nimufly.com`;
  const adminEmail = `admin_twostage_${runId}@nimufly.com`;
  const testPhone = `+9198765${String(runId).slice(-5)}`;

  let customerUser = null;
  let adminUser = null;
  let testCountry = null;
  let testVisa = null;
  let originalWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;

  try {
    // Setup test users
    customerUser = await User.create({
      name: 'TwoStage Test Customer',
      email: testEmail,
      phone: testPhone,
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      isEmailVerified: true
    });

    adminUser = await User.create({
      name: 'TwoStage Test Admin',
      email: adminEmail,
      phone: `+9198766${String(runId).slice(-5)}`,
      password: 'Password@123',
      role: ROLES.ADMIN,
      isEmailVerified: true
    });

    // Create test country & visa with separate government and service fees
    // Government fee: ₹3,000 per person
    // Service fee: ₹1,500 per person
    testCountry = await Country.create({
      name: `TestLand ${runId}`,
      slug: `testland-${runId}`,
      code: `T${String(runId).slice(-2)}`,
      flagEmoji: '🛂'
    });

    testVisa = await Visa.create({
      country: testCountry._id,
      title: 'Test Tourist Visa',
      slug: `test-tourist-visa-${runId}`,
      visaType: 'Tourist Visa',
      governmentFee: 3000,
      serviceFee: 1500,
      processingTime: '3-5 business days',
      validity: '30 days',
      entryType: 'Single Entry'
    });

    const phoneToken = await createVerifiedPhoneToken(testPhone);

    // ---------------------------------------------------------------------------------
    // TEST 1: PRICING SNAPSHOT SEPARATES GOVERNMENT AND SERVICE FEES FOR TRAVELLERS
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 1: Authoritative Backend Pricing Separation ---');
    const travellers = [
      {
        firstName: 'Rahul',
        lastName: 'Sharma',
        name: 'Rahul Sharma',
        email: testEmail,
        phone: testPhone,
        passportNumber: 'A1234567',
        placeOfIssue: 'Delhi',
        issueDate: '2020-01-01',
        expiryDate: '2029-12-01',
        nationality: 'Indian',
        dob: '1990-05-15',
        gender: 'Male'
      },
      {
        firstName: 'Pooja',
        lastName: 'Sharma',
        name: 'Pooja Sharma',
        email: 'pooja@test.com',
        phone: testPhone,
        passportNumber: 'B7654321',
        placeOfIssue: 'Delhi',
        issueDate: '2021-02-01',
        expiryDate: '2030-12-01',
        nationality: 'Indian',
        dob: '1992-08-20',
        gender: 'Female'
      }
    ];

    const appData = {
      countryId: testCountry.slug,
      visaId: testVisa._id.toString(),
      travellers,
      verificationToken: phoneToken
    };

    const application = await applicationService.createApplication(appData, customerUser);

    assertTest(
      'Application created with separate pricing fields in snapshot',
      application.pricingSnapshot.governmentFee === 3000 &&
      application.pricingSnapshot.serviceFee === 1500 &&
      application.pricingSnapshot.totalGovernmentFee === 6000 &&
      application.pricingSnapshot.totalServiceFee === 3000 &&
      application.pricingSnapshot.totalAmount === 9000 &&
      application.pricingSnapshot.travellerCount === 2,
      `governmentFee: ${application.pricingSnapshot.governmentFee}, totalGov: ${application.pricingSnapshot.totalGovernmentFee}, totalSrv: ${application.pricingSnapshot.totalServiceFee}`
    );

    assertTest(
      'Application initial status has governmentPaymentStatus PENDING and servicePaymentStatus PENDING',
      application.governmentPaymentStatus === PAYMENT_STATUS.PENDING &&
      application.servicePaymentStatus === PAYMENT_STATUS.PENDING,
      `gov: ${application.governmentPaymentStatus}, srv: ${application.servicePaymentStatus}`
    );

    // ---------------------------------------------------------------------------------
    // TEST 2: PAYMENT 1 ONLY COLLECTS GOVERNMENT FEE
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 2: Payment 1 (Government Fee) Order Creation ---');
    const govOrder = await paymentService.createPaymentOrder({
      applicationId: application._id.toString(),
      paymentStage: PAYMENT_STAGE.GOVERNMENT_FEE,
      customerUser
    });

    assertTest(
      'Stage 1 order charges ONLY government fee (₹6000 for 2 travellers, not ₹9000)',
      govOrder.amount === 6000 && govOrder.paymentStage === PAYMENT_STAGE.GOVERNMENT_FEE,
      `Amount: ${govOrder.amount}, Stage: ${govOrder.paymentStage}`
    );

    const govPaymentRecord = await Payment.findOne({ providerOrderId: govOrder.orderId });
    assertTest(
      'Stage 1 payment record persists paymentStage as GOVERNMENT_FEE and status PENDING',
      govPaymentRecord &&
      govPaymentRecord.paymentStage === PAYMENT_STAGE.GOVERNMENT_FEE &&
      govPaymentRecord.amount === 6000 &&
      govPaymentRecord.status === PAYMENT_STATUS.PENDING,
      `paymentStage: ${govPaymentRecord?.paymentStage}, amount: ${govPaymentRecord?.amount}`
    );

    // ---------------------------------------------------------------------------------
    // TEST 3: PREVENT UNPAID APPLICATION FROM ENTERING PAID PROCESSING QUEUE
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 3: Admin Safeguard for Unpaid Applications ---');
    let advanceErrorCaught = false;
    try {
      await applicationService.updateApplication(
        application._id.toString(),
        { status: APPLICATION_STATUS.PROCESSING },
        adminUser
      );
    } catch (err) {
      advanceErrorCaught = true;
    }
    assertTest(
      'Admin cannot advance unpaid application to PROCESSING queue',
      advanceErrorCaught === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 4: PREMATURE SERVICE FEE ATTEMPT BEFORE VISA_ISSUED MUST BE REJECTED
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 4: Premature Service Fee Attempt Rejection ---');
    let prematureServiceFeeBlocked = false;
    try {
      await paymentService.createPaymentOrder({
        applicationId: application._id.toString(),
        paymentStage: PAYMENT_STAGE.SERVICE_FEE,
        customerUser
      });
    } catch (err) {
      prematureServiceFeeBlocked = true;
    }
    assertTest(
      'Premature Stage 2 Service fee order before visa issuance is strictly blocked',
      prematureServiceFeeBlocked === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 5: VERIFY STAGE 1 GOVERNMENT FEE PAYMENT
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 5: Verification of Stage 1 Government Fee ---');
    const payGovId = `pay_mock_gov_${runId}`;
    const sigGov = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${govOrder.orderId}|${payGovId}`)
      .digest('hex');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/payments/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: payGovId,
            order_id: govOrder.orderId,
            status: 'captured',
            amount: 600000, // 6000 INR in paise
            currency: 'INR'
          })
        };
      }
      return originalFetch(url, opts);
    };

    const verifyGovResult = await paymentService.verifyPayment({
      orderId: govOrder.orderId,
      paymentId: payGovId,
      signature: sigGov,
      applicationId: application._id.toString(),
      customerUser
    });

    assertTest(
      'Stage 1 verification succeeds',
      verifyGovResult.success === true
    );

    const appAfterGovPay = await Application.findById(application._id);
    assertTest(
      'Application governmentPaymentStatus is SUCCESS and status advanced to DOCUMENTS_UNDER_REVIEW',
      appAfterGovPay.governmentPaymentStatus === PAYMENT_STATUS.SUCCESS &&
      appAfterGovPay.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
      `govStatus: ${appAfterGovPay.governmentPaymentStatus}, status: ${appAfterGovPay.status}`
    );

    assertTest(
      'Application servicePaymentStatus remains PENDING (not accidentally treated as paid)',
      appAfterGovPay.servicePaymentStatus === PAYMENT_STATUS.PENDING,
      `servicePaymentStatus: ${appAfterGovPay.servicePaymentStatus}`
    );

    // ---------------------------------------------------------------------------------
    // TEST 6: DUPLICATE GOVERNMENT FEE ORDER IS REJECTED
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 6: Duplicate Government Fee Attempt Rejection ---');
    let duplicateGovBlocked = false;
    try {
      await paymentService.createPaymentOrder({
        applicationId: application._id.toString(),
        paymentStage: PAYMENT_STAGE.GOVERNMENT_FEE,
        customerUser
      });
    } catch (err) {
      duplicateGovBlocked = true;
    }
    assertTest(
      'Duplicate Stage 1 Government Fee checkout is rejected with 400',
      duplicateGovBlocked === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 7: SERVICE FEE STILL BLOCKED WHILE UNDER REVIEW / PROCESSING
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 7: Service Fee Still Blocked During Processing ---');
    await applicationService.updateApplication(
      application._id.toString(),
      { status: APPLICATION_STATUS.PROCESSING },
      adminUser
    );

    let srvFeeDuringProcessingBlocked = false;
    try {
      await paymentService.createPaymentOrder({
        applicationId: application._id.toString(),
        paymentStage: PAYMENT_STAGE.SERVICE_FEE,
        customerUser
      });
    } catch (err) {
      srvFeeDuringProcessingBlocked = true;
    }
    assertTest(
      'Service fee order creation is still blocked while status is PROCESSING',
      srvFeeDuringProcessingBlocked === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 8: ADMIN MARKS VISA_ISSUED -> REQUIRED ACTION SET TO PAY_SERVICE_FEE
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 8: Admin Marks VISA_ISSUED & Visa Download Gating ---');
    await applicationService.updateApplication(
      application._id.toString(),
      {
        status: APPLICATION_STATUS.VISA_ISSUED,
        visaDetails: {
          docNumber: `VIS-TL-${runId}`,
          validUntil: '2026-12-31',
          entryType: 'Single Entry',
          downloadUrl: 'https://storage.nimufly.test/visa-doc-granted.pdf'
        }
      },
      adminUser
    );

    const appIssued = await Application.findById(application._id);
    assertTest(
      'When admin issues visa, requiredAction is set to PAY_SERVICE_FEE',
      appIssued.status === APPLICATION_STATUS.VISA_ISSUED &&
      appIssued.requiredAction === REQUIRED_ACTION.PAY_SERVICE_FEE,
      `status: ${appIssued.status}, requiredAction: ${appIssued.requiredAction}`
    );

    // Check document download gate
    // Create an issued visa document in DB
    const visaDoc = await Document.create({
      application: application._id,
      name: 'Approved Visa Certificate',
      originalFilename: 'visa_certificate.pdf',
      documentType: 'VISA',
      storageKey: `visas/TL_${runId}.pdf`,
      fileSize: 10240,
      mimeType: 'application/pdf',
      uploadedBy: adminUser._id
    });

    let docDownloadGated = false;
    try {
      await documentService.getDocumentSignedUrl(visaDoc._id.toString(), customerUser);
    } catch (err) {
      if (err.statusCode === 403) {
        docDownloadGated = true;
      }
    }
    assertTest(
      'Customer download of issued visa document is blocked with 403 Forbidden until service fee is paid',
      docDownloadGated === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 9: PAYMENT 2 (SERVICE FEE) ORDER CREATION & VERIFICATION
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 9: Payment 2 (Service Fee) Creation & Verification ---');
    const srvOrder = await paymentService.createPaymentOrder({
      applicationId: application._id.toString(),
      paymentStage: PAYMENT_STAGE.SERVICE_FEE,
      customerUser
    });

    assertTest(
      'Stage 2 order charges ONLY service fee (₹3000 for 2 travellers)',
      srvOrder.amount === 3000 && srvOrder.paymentStage === PAYMENT_STAGE.SERVICE_FEE,
      `Amount: ${srvOrder.amount}, Stage: ${srvOrder.paymentStage}`
    );

    const srvPaymentRecord = await Payment.findOne({ providerOrderId: srvOrder.orderId });
    assertTest(
      'Stage 2 payment record is created separately with paymentStage SERVICE_FEE',
      srvPaymentRecord &&
      srvPaymentRecord.paymentStage === PAYMENT_STAGE.SERVICE_FEE &&
      srvPaymentRecord.amount === 3000,
      `paymentStage: ${srvPaymentRecord?.paymentStage}, amount: ${srvPaymentRecord?.amount}`
    );

    // Verify Stage 2 payment
    const paySrvId = `pay_mock_srv_${runId}`;
    const sigSrv = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${srvOrder.orderId}|${paySrvId}`)
      .digest('hex');

    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/payments/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: paySrvId,
            order_id: srvOrder.orderId,
            status: 'captured',
            amount: 300000, // 3000 INR in paise
            currency: 'INR'
          })
        };
      }
      return originalFetch(url, opts);
    };

    const verifySrvResult = await paymentService.verifyPayment({
      orderId: srvOrder.orderId,
      paymentId: paySrvId,
      signature: sigSrv,
      applicationId: application._id.toString(),
      customerUser
    });

    assertTest(
      'Stage 2 payment verification succeeds',
      verifySrvResult.success === true
    );

    const appAfterSrvPay = await Application.findById(application._id);
    assertTest(
      'Application servicePaymentStatus updated to SUCCESS and requiredAction updated to VIEW_VISA',
      appAfterSrvPay.servicePaymentStatus === PAYMENT_STATUS.SUCCESS &&
      appAfterSrvPay.requiredAction === REQUIRED_ACTION.VIEW_VISA,
      `servicePaymentStatus: ${appAfterSrvPay.servicePaymentStatus}, requiredAction: ${appAfterSrvPay.requiredAction}`
    );

    // Check document download gate is now UNLOCKED
    const unlockedDoc = await documentService.getDocumentSignedUrl(visaDoc._id.toString(), customerUser);
    assertTest(
      'Customer can now download verified visa after service fee payment is verified',
      Boolean(unlockedDoc && unlockedDoc.signedUrl)
    );

    // ---------------------------------------------------------------------------------
    // TEST 10: DUPLICATE SERVICE FEE PAYMENT IS REJECTED
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 10: Duplicate Service Fee Attempt Rejection ---');
    let duplicateSrvBlocked = false;
    try {
      await paymentService.createPaymentOrder({
        applicationId: application._id.toString(),
        paymentStage: PAYMENT_STAGE.SERVICE_FEE,
        customerUser
      });
    } catch (err) {
      duplicateSrvBlocked = true;
    }
    assertTest(
      'Duplicate Stage 2 Service fee order is rejected with 400',
      duplicateSrvBlocked === true
    );

    // ---------------------------------------------------------------------------------
    // TEST 11: WEBHOOK RECONCILIATION FOR BOTH PAYMENT STAGES
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 11: Webhook Reconciliation for Both Payment Stages ---');
    // Create a new application for webhook testing
    const webhookToken = await createVerifiedPhoneToken(testPhone);
    const webhookApp = await applicationService.createApplication({
      countryId: testCountry.slug,
      visaId: testVisa._id.toString(),
      travellers: [travellers[0]],
      verificationToken: webhookToken
    }, customerUser);

    // Create Stage 1 order
    const whGovOrder = await paymentService.createPaymentOrder({
      applicationId: webhookApp._id.toString(),
      paymentStage: PAYMENT_STAGE.GOVERNMENT_FEE,
      customerUser
    });

    // Webhook for Stage 1
    const whGovPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_wh_gov_${runId}`,
            order_id: whGovOrder.orderId,
            status: 'captured',
            amount: 3000 * 100, // paise
            currency: 'INR'
          }
        }
      }
    };

    env.RAZORPAY_WEBHOOK_SECRET = 'test_valid_webhook_secret_123';
    const whSecret = env.RAZORPAY_WEBHOOK_SECRET;
    const whGovRawBody = JSON.stringify(whGovPayload);
    const whGovSig = crypto.createHmac('sha256', whSecret).update(whGovRawBody).digest('hex');

    await paymentService.handleRazorpayWebhook({
      rawBody: whGovRawBody,
      signature: whGovSig,
      eventData: whGovPayload
    });

    const whAppAfterGov = await Application.findById(webhookApp._id);
    assertTest(
      'Webhook successfully reconciles Stage 1 Government Fee and marks governmentPaymentStatus SUCCESS',
      whAppAfterGov.governmentPaymentStatus === PAYMENT_STATUS.SUCCESS &&
      whAppAfterGov.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
      `govStatus: ${whAppAfterGov.governmentPaymentStatus}, status: ${whAppAfterGov.status}`
    );

    // Advance to VISA_ISSUED
    await applicationService.updateApplication(
      webhookApp._id.toString(),
      { status: APPLICATION_STATUS.VISA_ISSUED },
      adminUser
    );

    // Create Stage 2 order
    const whSrvOrder = await paymentService.createPaymentOrder({
      applicationId: webhookApp._id.toString(),
      paymentStage: PAYMENT_STAGE.SERVICE_FEE,
      customerUser
    });

    // Webhook for Stage 2
    const whSrvPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_wh_srv_${runId}`,
            order_id: whSrvOrder.orderId,
            status: 'captured',
            amount: 1500 * 100, // paise
            currency: 'INR'
          }
        }
      }
    };

    const whSrvRawBody = JSON.stringify(whSrvPayload);
    const whSrvSig = crypto.createHmac('sha256', whSecret).update(whSrvRawBody).digest('hex');

    await paymentService.handleRazorpayWebhook({
      rawBody: whSrvRawBody,
      signature: whSrvSig,
      eventData: whSrvPayload
    });

    const whAppAfterSrv = await Application.findById(webhookApp._id);
    assertTest(
      'Webhook successfully reconciles Stage 2 Service Fee and marks servicePaymentStatus SUCCESS and requiredAction VIEW_VISA',
      whAppAfterSrv.servicePaymentStatus === PAYMENT_STATUS.SUCCESS &&
      whAppAfterSrv.requiredAction === REQUIRED_ACTION.VIEW_VISA,
      `servicePaymentStatus: ${whAppAfterSrv.servicePaymentStatus}, requiredAction: ${whAppAfterSrv.requiredAction}`
    );

    // ---------------------------------------------------------------------------------
    // TEST 12: AUDITABLE RECORDS OF BOTH PAYMENTS
    // ---------------------------------------------------------------------------------
    console.log('\n--- Scenario 12: Auditable Records for Both Payments ---');
    const allPaymentsForApp = await Payment.find({ application: application._id }).sort({ createdAt: 1 });
    assertTest(
      'System preserves distinct auditable payment records for both stages',
      allPaymentsForApp.length === 2 &&
      allPaymentsForApp[0].paymentStage === PAYMENT_STAGE.GOVERNMENT_FEE &&
      allPaymentsForApp[0].amount === 6000 &&
      allPaymentsForApp[0].status === PAYMENT_STATUS.SUCCESS &&
      allPaymentsForApp[1].paymentStage === PAYMENT_STAGE.SERVICE_FEE &&
      allPaymentsForApp[1].amount === 3000 &&
      allPaymentsForApp[1].status === PAYMENT_STATUS.SUCCESS,
      `Count: ${allPaymentsForApp.length}`
    );

  } catch (error) {
    console.error('Fatal error during test run:', error);
    failedCount++;
  } finally {
    // Cleanup test data
    try {
      if (testVisa) await Visa.deleteOne({ _id: testVisa._id });
      if (testCountry) await Country.deleteOne({ _id: testCountry._id });
      if (customerUser) await User.deleteOne({ _id: customerUser._id });
      if (adminUser) await User.deleteOne({ _id: adminUser._id });
      await Application.deleteMany({ 'pricingSnapshot.governmentFee': 3000 });
      await Payment.deleteMany({ amount: { $in: [6000, 3000, 1500] } });
      await Document.deleteMany({ originalFilename: 'visa_certificate.pdf' });
    } catch (cleanErr) {
      console.warn('Cleanup error:', cleanErr?.message);
    }
    env.RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
    await disconnectDatabase();
  }

  console.log('\n========================================================================');
  console.log(`   TEST RUN COMPLETE: ${passedCount} PASSED, ${failedCount} FAILED`);
  console.log('========================================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runTwoStagePaymentModelTests();
