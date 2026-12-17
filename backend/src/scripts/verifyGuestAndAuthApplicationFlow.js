import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { createApp } from '../app.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { User } from '../models/User.js';
import { Application } from '../models/Application.js';
import { Visa } from '../models/Visa.js';
import { Country } from '../models/Country.js';
import { VerificationCode } from '../models/VerificationCode.js';
import { ROLES } from '../constants/roles.js';

let server = null;
let baseUrl = '';

async function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    server = app.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

function stopServer() {
  if (server) {
    server.close();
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

function generateAccessToken(user) {
  return jwt.sign(
    { id: user._id.toString(), role: user.role, email: user.email },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '1h', issuer: 'nimufly-api', audience: 'nimufly-client' }
  );
}

async function runGuestAndAuthSuite() {
  console.log('\n========================================================================');
  console.log('   NIMUFLY GUEST & AUTHENTICATED APPLICATION FLOW VERIFICATION SUITE   ');
  console.log('========================================================================\n');

  await connectDatabase();
  await startServer();

  let passed = 0;
  let failed = 0;

  function assert(name, condition, details = '') {
    if (condition) {
      console.log(`[PASS] ${name}`);
      passed++;
    } else {
      console.error(`[FAIL] ${name} ${details ? `(${details})` : ''}`);
      failed++;
    }
  }

  try {
    // 0. Ensure a destination country and visa exist
    let country = await Country.findOne({ name: 'United Arab Emirates' }) || await Country.findOne({ isDeleted: false });
    if (!country) {
      country = await Country.create({
        name: 'Test Destination Country',
        displayName: 'Test Country',
        slug: `test-country-${Date.now()}`,
        code: 'TC',
        flagEmoji: '✈️',
        isActive: true,
        isDeleted: false
      });
    }

    let visa = await Visa.findOne({ country: country._id, isDeleted: false });
    if (!visa) {
      visa = await Visa.create({
        title: 'Test Tourist Visa',
        displayName: 'Test Tourist Visa',
        slug: `test-tourist-visa-${Date.now()}`,
        country: country._id,
        visaType: 'Tourist',
        pricing: { embassyFee: 3500, serviceFee: 1200 },
        stayPeriod: '30 Days',
        validity: '60 Days',
        entryType: 'Single Entry',
        processingTime: '2-3 Days',
        isActive: true,
        isDeleted: false
      });
    }

    // 1. Create two test customers
    const custOwner = await User.create({
      name: 'Owner Customer',
      email: 'owner@guest-auth-test.com',
      passwordHash: 'Password123!',
      phone: '+919999900001',
      role: ROLES.CUSTOMER,
      isActive: true
    });

    const custOther = await User.create({
      name: 'Other Customer',
      email: 'other@guest-auth-test.com',
      passwordHash: 'Password123!',
      phone: '+919999900002',
      role: ROLES.CUSTOMER,
      isActive: true
    });

    const ownerToken = generateAccessToken(custOwner);
    const otherToken = generateAccessToken(custOther);

    // -------------------------------------------------------------
    // TEST 1: Guest Application Creation without JWT
    // -------------------------------------------------------------
    const guestPhone = '+919876543211';
    const guestVerificationToken = await createVerifiedPhoneToken(guestPhone);

    const guestCreateRes = await fetch(`${baseUrl}/api/v1/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visaId: visa._id.toString(),
        applicantName: 'Guest Applicant',
        applicantEmail: 'guest@guest-auth-test.com',
        applicantPhone: guestPhone,
        verificationToken: guestVerificationToken,
        travellers: [
          {
            name: 'Guest Applicant',
            firstName: 'Guest',
            lastName: 'Applicant',
            email: 'guest@guest-auth-test.com',
            phone: guestPhone,
            passportNumber: 'Z1111111',
            nationality: 'Indian'
          }
        ]
      })
    });

    const guestCreateData = await guestCreateRes.json();
    const guestRef = guestCreateData.data?.referenceNumber;
    assert(
      'Guest application creation succeeds without Authorization header (HTTP 201)',
      guestCreateRes.status === 201 && Boolean(guestRef) && guestCreateData.data.customer === null,
      `Status: ${guestCreateRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 2: Guest Application Details without JWT
    // -------------------------------------------------------------
    const guestGetRes = await fetch(`${baseUrl}/api/v1/applications/${guestRef}`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    const guestGetData = await guestGetRes.json();
    assert(
      'Guest application details retrieved successfully without Authorization header (HTTP 200)',
      guestGetRes.status === 200 && guestGetData.data?.referenceNumber === guestRef,
      `Status: ${guestGetRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 3: Guest Application Status without JWT
    // -------------------------------------------------------------
    const guestStatusRes = await fetch(`${baseUrl}/api/v1/applications/${guestRef}/status`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    const guestStatusData = await guestStatusRes.json();
    assert(
      'Guest application status retrieved successfully without Authorization header (HTTP 200)',
      guestStatusRes.status === 200 && guestStatusData.data?.referenceNumber === guestRef,
      `Status: ${guestStatusRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 4: Guest Application Payment Order Creation without JWT
    // -------------------------------------------------------------
    const guestOrderRes = await fetch(`${baseUrl}/api/v1/payments/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        applicationId: guestRef,
        paymentMethod: 'UPI'
      })
    });
    const guestOrderData = await guestOrderRes.json();
    assert(
      'Guest application payment order created successfully without Authorization header (HTTP 201)',
      guestOrderRes.status === 201 && Boolean(guestOrderData.data?.orderId),
      `Status: ${guestOrderRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 5: Customer-Owned Application Creation with JWT
    // -------------------------------------------------------------
    const customerPhone = '+919999900001';
    const customerVerificationToken = await createVerifiedPhoneToken(customerPhone);

    const custCreateRes = await fetch(`${baseUrl}/api/v1/applications`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`
      },
      body: JSON.stringify({
        visaId: visa._id.toString(),
        applicantName: 'Owner Customer',
        applicantEmail: 'owner@guest-auth-test.com',
        applicantPhone: customerPhone,
        verificationToken: customerVerificationToken,
        travellers: [
          {
            name: 'Owner Customer',
            firstName: 'Owner',
            lastName: 'Customer',
            email: 'owner@guest-auth-test.com',
            phone: customerPhone,
            passportNumber: 'Z2222222',
            nationality: 'Indian'
          }
        ]
      })
    });

    const custCreateData = await custCreateRes.json();
    const custRef = custCreateData.data?.referenceNumber;
    assert(
      'Authenticated customer application creation succeeds with Bearer token (HTTP 201)',
      custCreateRes.status === 201 && Boolean(custRef),
      `Status: ${custCreateRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 6: Customer-Owned Application Details with Owner JWT
    // -------------------------------------------------------------
    const custOwnerGetRes = await fetch(`${baseUrl}/api/v1/applications/${custRef}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${ownerToken}`
      }
    });
    const custOwnerGetData = await custOwnerGetRes.json();
    assert(
      'Customer-owned application retrieved successfully by owner (HTTP 200)',
      custOwnerGetRes.status === 200 && custOwnerGetData.data?.referenceNumber === custRef,
      `Status: ${custOwnerGetRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 7: Customer-Owned Application Details by Unauthenticated Caller Rejected (HTTP 401)
    // -------------------------------------------------------------
    const custNoAuthGetRes = await fetch(`${baseUrl}/api/v1/applications/${custRef}`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    const custNoAuthGetData = await custNoAuthGetRes.json();
    assert(
      'Customer-owned application access rejected for unauthenticated request (HTTP 401)',
      custNoAuthGetRes.status === 401 && custNoAuthGetData.success === false,
      `Status: ${custNoAuthGetRes.status}, Message: ${custNoAuthGetData.message}`
    );

    // -------------------------------------------------------------
    // TEST 8: Customer-Owned Application Details by Different Customer Rejected (HTTP 403)
    // -------------------------------------------------------------
    const custOtherGetRes = await fetch(`${baseUrl}/api/v1/applications/${custRef}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${otherToken}`
      }
    });
    const custOtherGetData = await custOtherGetRes.json();
    assert(
      'Customer-owned application access rejected for different customer (HTTP 403)',
      custOtherGetRes.status === 403 && custOtherGetData.success === false,
      `Status: ${custOtherGetRes.status}, Message: ${custOtherGetData.message}`
    );

    // -------------------------------------------------------------
    // TEST 9: Customer-Owned Application Status without JWT Rejected (HTTP 401)
    // -------------------------------------------------------------
    const custNoAuthStatusRes = await fetch(`${baseUrl}/api/v1/applications/${custRef}/status`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    const custNoAuthStatusData = await custNoAuthStatusRes.json();
    assert(
      'Customer-owned application status rejected for unauthenticated request (HTTP 401)',
      custNoAuthStatusRes.status === 401 && custNoAuthStatusData.success === false,
      `Status: ${custNoAuthStatusRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 10: Customer-Owned Application Payment Order without JWT Rejected (HTTP 401)
    // -------------------------------------------------------------
    const custNoAuthOrderRes = await fetch(`${baseUrl}/api/v1/payments/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        applicationId: custRef,
        paymentMethod: 'UPI'
      })
    });
    const custNoAuthOrderData = await custNoAuthOrderRes.json();
    assert(
      'Customer-owned application payment order creation rejected without authentication (HTTP 401)',
      custNoAuthOrderRes.status === 401 && custNoAuthOrderData.success === false,
      `Status: ${custNoAuthOrderRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 11: Customer-Owned Application Payment Order by Owner (HTTP 201)
    // -------------------------------------------------------------
    const custOwnerOrderRes = await fetch(`${baseUrl}/api/v1/payments/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`
      },
      body: JSON.stringify({
        applicationId: custRef,
        paymentMethod: 'UPI'
      })
    });
    const custOwnerOrderData = await custOwnerOrderRes.json();
    assert(
      'Customer-owned application payment order creation succeeds for owner (HTTP 201)',
      custOwnerOrderRes.status === 201 && Boolean(custOwnerOrderData.data?.orderId),
      `Status: ${custOwnerOrderRes.status}`
    );

    // -------------------------------------------------------------
    // TEST 12: Generic /api/create-order does not mark application paid
    // -------------------------------------------------------------
    const genericRes = await fetch(`${baseUrl}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 50000,
        currency: 'INR',
        receipt: custRef
      })
    });
    const appRecord = await Application.findOne({ referenceNumber: custRef });
    assert(
      'Generic /api/create-order does NOT bypass visa payment flow or mark application paid',
      genericRes.status === 200 && appRecord.paymentStatus === 'PENDING',
      `App paymentStatus: ${appRecord?.paymentStatus}`
    );

  } finally {
    stopServer();
    await User.deleteMany({ email: /@guest-auth-test\.com$/ });
    await Application.deleteMany({ 'travellers.email': /@guest-auth-test\.com$/ });
    await disconnectDatabase();
  }

  console.log('\n========================================================================');
  console.log(`TOTAL TESTS: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
  console.log('========================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runGuestAndAuthSuite().catch((err) => {
  console.error('Test run failed:', err);
  process.exit(1);
});
