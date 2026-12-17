import crypto from 'crypto';
import { createApp } from '../app.js';
import { env } from '../config/environment.js';

let server = null;
let baseUrl = '';

async function startTestServer() {
  const app = createApp();
  return new Promise((resolve) => {
    server = app.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

function stopTestServer() {
  if (server) {
    server.close();
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('   RAZORPAY STANDARD WEB CHECKOUT VERIFICATION SUITE   ');
  console.log('======================================================\n');

  await startTestServer();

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
    // 1. Minimum amount validation: amount < 100 rejected with 400
    const resLow = await fetch(`${baseUrl}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50, currency: 'INR' })
    });
    const lowData = await resLow.json();
    assert(
      'Create order rejects amount < 100 paise with HTTP 400',
      resLow.status === 400 && lowData.success === false,
      `Status: ${resLow.status}`
    );

    // 2. Missing amount rejected with 400
    const resNoAmt = await fetch(`${baseUrl}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currency: 'INR' })
    });
    assert(
      'Create order rejects missing amount with HTTP 400',
      resNoAmt.status === 400,
      `Status: ${resNoAmt.status}`
    );

    // 3. Successful order creation with real test credentials (amount >= 100 paise)
    const resOrder = await fetch(`${baseUrl}/api/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 50000, // 500.00 INR
        currency: 'INR',
        receipt: `test_receipt_${Date.now()}`
      })
    });
    const orderData = await resOrder.json();
    const hasOrderFields =
      resOrder.status === 200 &&
      Boolean(orderData.order_id) &&
      orderData.amount === 50000 &&
      orderData.currency === 'INR';

    assert(
      'Create order generates Razorpay order with { order_id, amount, currency }',
      hasOrderFields,
      `Status: ${resOrder.status}, Body: ${JSON.stringify(orderData)}`
    );

    const testOrderId = orderData.order_id || 'order_mock_test_123';
    const testPaymentId = 'pay_test_' + Date.now();

    // 4. Verification missing fields rejected with 400
    const resMissing = await fetch(`${baseUrl}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: testOrderId, payment_id: testPaymentId }) // missing signature
    });
    assert(
      'Verify payment rejects missing signature with HTTP 400',
      resMissing.status === 400,
      `Status: ${resMissing.status}`
    );

    // 5. Verification signature mismatch rejected with 400
    const resInvalidSig = await fetch(`${baseUrl}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: testOrderId,
        payment_id: testPaymentId,
        signature: 'invalid_forged_cryptographic_signature_1234567890'
      })
    });
    const invalidSigData = await resInvalidSig.json();
    assert(
      'Verify payment rejects signature mismatch with HTTP 400',
      resInvalidSig.status === 400 && invalidSigData.success === false,
      `Status: ${resInvalidSig.status}`
    );

    // 6. Valid HMAC-SHA256 signature verification returns HTTP 200 success
    const validSignature = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${testOrderId}|${testPaymentId}`)
      .digest('hex');

    const resValidSig = await fetch(`${baseUrl}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: testOrderId,
        payment_id: testPaymentId,
        signature: validSignature
      })
    });
    const validSigData = await resValidSig.json();
    assert(
      'Verify payment accepts authentic HMAC-SHA256 signature with HTTP 200',
      resValidSig.status === 200 && validSigData.success === true,
      `Status: ${resValidSig.status}, Body: ${JSON.stringify(validSigData)}`
    );

    // 7. Verify versioned route compatibility /api/v1/create-order
    const resV1 = await fetch(`${baseUrl}/api/v1/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 15000, currency: 'INR', receipt: 'rcpt_v1' })
    });
    assert(
      'Compatibility route POST /api/v1/create-order returns HTTP 200',
      resV1.status === 200,
      `Status: ${resV1.status}`
    );

    console.log('\n======================================================');
    console.log(`TOTAL TESTS: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
    console.log('======================================================\n');

    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    stopTestServer();
  }
}

runTests().catch((err) => {
  console.error('Test suite encountered an unexpected error:', err);
  stopTestServer();
  process.exit(1);
});
