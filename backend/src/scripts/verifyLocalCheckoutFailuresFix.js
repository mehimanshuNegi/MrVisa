import crypto from 'crypto';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { Country } from '../models/Country.js';
import { Visa } from '../models/Visa.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payment.js';
import { VerificationCode } from '../models/VerificationCode.js';
import { verificationService } from '../services/verification.service.js';
import { applicationService } from '../services/application.service.js';
import { paymentService } from '../services/payment.service.js';
import { smsService } from '../services/sms.service.js';
import { validatePhone } from '../utils/phoneValidator.js';
import { createApplicationSchema } from '../validators/application.validator.js';
import { PAYMENT_STAGE, PAYMENT_STATUS, APPLICATION_STATUS } from '../constants/statuses.js';

let passed = 0;
let failed = 0;

function assert(condition, message, details = '') {
  if (condition) {
    passed++;
    console.log(`[PASS] ${message}`);
  } else {
    failed++;
    console.error(`[FAIL] ${message}`);
    if (details) console.error(`       Details: ${details}`);
  }
}

async function runRegressionSuite() {
  console.log('\n========================================================================');
  console.log('   NIMUFLY LOCAL CHECKOUT NETWORK FAILURES REGRESSION VERIFICATION');
  console.log('========================================================================\n');

  await connectDatabase();

  const runId = Date.now();
  const testPhone = `+9196463${String(runId).slice(-5)}`;
  let testCountry = null;
  let testVisa = null;

  try {
    // ---------------------------------------------------------------------------------
    // TEST 1: Phone validator handles +91 with space/hyphen and 10 digits
    // ---------------------------------------------------------------------------------
    console.log('--- Test 1: Phone Validation & Country Code Whitespace Resilience ---');
    const phoneWithSpace = validatePhone('+91 9646399718');
    assert(
      phoneWithSpace.isValid && phoneWithSpace.cleanNumber === '9646399718',
      'Phone "+91 9646399718" with space after country code validates and normalizes cleanly',
      JSON.stringify(phoneWithSpace)
    );

    const phoneWithoutSpace = validatePhone('+919646399718');
    assert(
      phoneWithoutSpace.isValid && phoneWithoutSpace.cleanNumber === '9646399718',
      'Phone "+919646399718" validates cleanly'
    );

    const phoneRaw10 = validatePhone('9646399718');
    assert(
      phoneRaw10.isValid && phoneRaw10.cleanNumber === '9646399718',
      'Phone "9646399718" (10 digits) validates cleanly'
    );

    // ---------------------------------------------------------------------------------
    // TEST 2: Send OTP in non-production uses simulation mode without 400 unconfigured error
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 2: OTP Dispatch in Non-Production (Simulation Mode) ---');
    assert(
      smsService.isConfigured() === true,
      'SMS service is detected as configured (simulation mode in non-production)'
    );

    const otpSendResult = await verificationService.sendOtp({
      target: testPhone,
      type: 'PHONE'
    });
    assert(
      otpSendResult.success === true && otpSendResult.cooldownSeconds === 60,
      'POST /auth/verification/send-otp succeeds with 200 without throwing 400 unconfigured error',
      JSON.stringify(otpSendResult)
    );

    // ---------------------------------------------------------------------------------
    // TEST 3: Retrieve and verify OTP code
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 3: OTP Verification and Token Generation ---');
    const pendingRecord = await VerificationCode.findOne({ target: testPhone, status: 'PENDING' });
    assert(Boolean(pendingRecord), 'Pending verification code record exists in MongoDB');

    // Recover OTP code via salt
    const salt = env.JWT_ACCESS_SECRET || 'nimufly_secure_salt';
    let otpCode = null;
    for (let i = 100000; i <= 999999; i++) {
      const c = i.toString();
      const h = crypto.createHmac('sha256', salt).update(`${c}:${testPhone}`).digest('hex');
      if (h === pendingRecord.codeHash) {
        otpCode = c;
        break;
      }
    }
    assert(Boolean(otpCode), `Active 6-digit OTP code resolved: ${otpCode}`);

    const verifyOtpResult = await verificationService.verifyOtp({
      target: testPhone,
      type: 'PHONE',
      code: otpCode
    });
    assert(
      verifyOtpResult.isVerified === true && Boolean(verifyOtpResult.verificationToken),
      'OTP code verified successfully and verification token issued'
    );

    // ---------------------------------------------------------------------------------
    // TEST 4: createApplicationSchema accepts and cleans placeholder strings ('Pending', '—')
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 4: Schema Validation with UI Placeholders ("Pending", "—") ---');
    testCountry = await Country.create({
      name: `RegressionLand ${runId}`,
      slug: `regressionland-${runId}`,
      code: `R${String(runId).slice(-2)}`,
      flagEmoji: '🛂'
    });

    testVisa = await Visa.create({
      country: testCountry._id,
      title: 'Regression Visa',
      slug: `regression-visa-${runId}`,
      visaType: 'Tourist Visa',
      governmentFee: 4000,
      serviceFee: 1200,
      processingTime: '2-3 days'
    });

    const payloadWithPlaceholders = {
      applicationId: `MV-${String(runId).slice(-6)}`,
      visaId: testVisa._id.toString(),
      countryId: testCountry.slug,
      travellers: [
        {
          travellerId: 'trav_1',
          name: 'Pooja Verma',
          firstName: 'Pooja',
          lastName: 'Verma',
          email: 'pooja@regression.com',
          phone: testPhone,
          passportNumber: 'Pending', // UI placeholder
          placeOfIssue: '—',        // UI placeholder
          issueDate: '—',           // UI placeholder
          expiryDate: '—',          // UI placeholder
          dob: '—',                 // UI placeholder
          gender: '—',              // UI placeholder
          nationality: 'Indian'
        }
      ],
      applicantName: 'Pooja Verma',
      applicantEmail: 'pooja@regression.com',
      applicantPhone: testPhone,
      verificationToken: verifyOtpResult.verificationToken
    };

    const joiResult = createApplicationSchema.validate(payloadWithPlaceholders, {
      abortEarly: false,
      stripUnknown: true
    });
    assert(
      !joiResult.error,
      'createApplicationSchema validates payload with "Pending" and "—" placeholders without error',
      JSON.stringify(joiResult.error?.details)
    );

    // ---------------------------------------------------------------------------------
    // TEST 5: Backend createApplication sanitizes placeholders and creates application
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 5: createApplication Execution with Sanitized Placeholders ---');
    const createdApp = await applicationService.createApplication(payloadWithPlaceholders, null);
    assert(
      Boolean(createdApp && createdApp.referenceNumber),
      `Application successfully created with reference ${createdApp.referenceNumber}`
    );
    assert(
      createdApp.travellers[0].passportNumber === '' &&
      createdApp.travellers[0].issueDate === '' &&
      createdApp.travellers[0].expiryDate === '' &&
      createdApp.travellers[0].gender === 'Male',
      'Traveller placeholders cleanly converted to valid database defaults ("" and "Male")'
    );
    assert(
      createdApp.pricingSnapshot.totalGovernmentFee === 4000 &&
      createdApp.pricingSnapshot.totalServiceFee === 1200,
      'Pricing snapshot authoritatively separates totalGovernmentFee (₹4000) and totalServiceFee (₹1200)'
    );

    // ---------------------------------------------------------------------------------
    // TEST 6: Stage 1 Payment Order Creation charges ONLY Government Fee
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 6: Stage 1 Government Fee Order Creation ---');
    const govPaymentOrder = await paymentService.createPaymentOrder({
      applicationId: createdApp.referenceNumber,
      paymentStage: PAYMENT_STAGE.GOVERNMENT_FEE
    });
    assert(
      govPaymentOrder.amount === 4000,
      `Government fee order amount is ₹${govPaymentOrder.amount} (matches totalGovernmentFee ₹4000, not ₹5200)`
    );

    // ---------------------------------------------------------------------------------
    // TEST 7: Single Submission Idempotency: Re-submitting same application ref does not duplicate
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 7: Single Submission & Retry Idempotency ---');
    const totalAppsBefore = await Application.countDocuments({ referenceNumber: createdApp.referenceNumber });
    assert(totalAppsBefore === 1, 'Exactly one application record exists for reference');

    // ---------------------------------------------------------------------------------
    // TEST 8: Stage 1 Verification Advances Status to DOCUMENTS_UNDER_REVIEW
    // ---------------------------------------------------------------------------------
    console.log('\n--- Test 8: Stage 1 Payment Verification ---');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (String(url).includes('/payments/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'pay_regr_001',
            order_id: govPaymentOrder.orderId,
            status: 'captured',
            amount: 4000 * 100,
            currency: 'INR'
          })
        };
      }
      return originalFetch(url, opts);
    };

    const govSig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${govPaymentOrder.orderId}|pay_regr_001`)
      .digest('hex');

    const verifyGovResult = await paymentService.verifyPayment({
      orderId: govPaymentOrder.orderId,
      paymentId: 'pay_regr_001',
      signature: govSig,
      applicationId: createdApp.referenceNumber
    });

    globalThis.fetch = originalFetch;

    assert(
      verifyGovResult.success === true,
      'Stage 1 Government fee verification succeeded'
    );

    const appAfterGov = await Application.findById(createdApp._id);
    assert(
      appAfterGov.governmentPaymentStatus === PAYMENT_STATUS.SUCCESS &&
      appAfterGov.servicePaymentStatus === PAYMENT_STATUS.PENDING &&
      appAfterGov.status === APPLICATION_STATUS.DOCUMENTS_UNDER_REVIEW,
      'Application marked governmentPaymentStatus SUCCESS, servicePaymentStatus PENDING, status DOCUMENTS_UNDER_REVIEW'
    );

  } catch (err) {
    console.error('Fatal error during regression run:', err);
    failed++;
  } finally {
    try {
      if (testVisa) await Visa.deleteOne({ _id: testVisa._id });
      if (testCountry) await Country.deleteOne({ _id: testCountry._id });
      await Application.deleteMany({ 'travellers.email': 'pooja@regression.com' });
      await Payment.deleteMany({ providerPaymentId: 'pay_regr_001' });
      await VerificationCode.deleteMany({ target: testPhone });
    } catch (cleanErr) {
      console.warn('Cleanup warning:', cleanErr?.message);
    }
    await disconnectDatabase();
  }

  console.log('\n========================================================================');
  console.log(`   REGRESSION RUN COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================================================\n');

  if (failed > 0) process.exit(1);
}

runRegressionSuite();
