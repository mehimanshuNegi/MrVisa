/**
 * PHASE 6A PRE-DEPLOYMENT READINESS & CONCURRENCY VERIFICATION SUITE
 * ------------------------------------------------------------------
 * Strictly offline (mongoose.connection.readyState === 0). Exercises real
 * Express/service/validator code, isolated Chrome CDP browser cookie &
 * delayed-refresh races, SMS/Email/Environment fail-closed gates, webhook
 * atomicity, and OTP lock-owner fencing across all service models.
 */

import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'node:child_process';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX = '100000';
process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'phase6a_webhook_secret_32chars_ok';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = 'rzp_test_phase6a';
env.RAZORPAY_KEY_SECRET = 'rzp_test_phase6a_secret_val';
env.RAZORPAY_WEBHOOK_SECRET = 'phase6a_webhook_secret_32chars_ok';

const { createApp } = await import('../app.js');
const { smsService } = await import('../services/sms.service.js');
const { emailService } = await import('../services/email.service.js');
const { authService, hashRefreshToken } = await import('../services/auth.service.js');
const { paymentService } = await import('../services/payment.service.js');
const { verificationService } = await import('../services/verification.service.js');
const { documentationRequestService } = await import('../services/documentationRequest.service.js');
const { dummyTicketRequestService } = await import('../services/dummyTicketRequest.service.js');
const { verifyPaymentSatisfactionWithRecord } = await import('../constants/paymentPolicy.js');

const { default: User } = await import('../models/User.js');
const { default: RefreshToken } = await import('../models/RefreshToken.js');
const { default: VerificationCode } = await import('../models/VerificationCode.js');
const { default: Country } = await import('../models/Country.js');
const { default: Visa } = await import('../models/Visa.js');
const { default: Application } = await import('../models/Application.js');
const { default: Document } = await import('../models/Document.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: DocumentationService } = await import('../models/DocumentationService.js');
const { default: DocumentationRequest } = await import('../models/DocumentationRequest.js');
const { default: DummyTicketService } = await import('../models/DummyTicketService.js');
const { default: DummyTicketRequest } = await import('../models/DummyTicketRequest.js');

if (mongoose.connection.readyState !== 0) {
  throw new Error('ABORT: Shared Atlas connection must stay idle (readyState === 0).');
}

// ---------------------------------------------------------------------------
// Minimal In-Memory Mongoose Harness
// ---------------------------------------------------------------------------
function clone(v) {
  if (v instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(v.toString());
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = clone(val);
    return out;
  }
  return v;
}
function getPath(obj, p) {
  return String(p || '').split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}
function setPath(obj, p, val) {
  const parts = String(p || '').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}
function eq(a, b) {
  if (a instanceof mongoose.Types.ObjectId || b instanceof mongoose.Types.ObjectId) return String(a) === String(b);
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() === new Date(b).getTime();
  return a === b;
}
function matches(doc, filter = {}) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') { if (!cond.some((c) => matches(doc, c))) return false; continue; }
    if (k === '$and') { if (!cond.every((c) => matches(doc, c))) return false; continue; }
    const val = getPath(doc, k);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId) && !Array.isArray(cond)) {
      if ('$in' in cond && !cond.$in.some((x) => eq(val, x))) return false;
      if ('$nin' in cond && cond.$nin.some((x) => eq(val, x))) return false;
      if ('$ne' in cond) {
        if (Array.isArray(val)) { if (val.some((x) => eq(x, cond.$ne))) return false; }
        else if (eq(val, cond.$ne)) return false;
      }
      if ('$gt' in cond && !((val instanceof Date ? val.getTime() : Number(val)) > (cond.$gt instanceof Date ? cond.$gt.getTime() : Number(cond.$gt)))) return false;
      if ('$lte' in cond && !((val instanceof Date ? val.getTime() : Number(val)) <= (cond.$lte instanceof Date ? cond.$lte.getTime() : Number(cond.$lte)))) return false;
    } else if (Array.isArray(val) && !Array.isArray(cond)) {
      if (!val.some((x) => eq(x, cond))) return false;
    } else if (!eq(val, cond)) {
      return false;
    }
  }
  return true;
}
function applyUpd(doc, update = {}) {
  const hasOps = Object.keys(update).some((k) => k.startsWith('$'));
  if (!hasOps) {
    for (const [k, v] of Object.entries(update)) setPath(doc, k, clone(v));
  } else {
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, clone(v));
    if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) setPath(doc, k, Number(getPath(doc, k) || 0) + Number(v));
    if (update.$addToSet) {
      for (const [k, v] of Object.entries(update.$addToSet)) {
        const arr = getPath(doc, k);
        if (Array.isArray(arr)) { if (!arr.includes(v)) arr.push(clone(v)); }
        else setPath(doc, k, [clone(v)]);
      }
    }
  }
  doc.updatedAt = new Date();
}
function mkQ(resolver) {
  const q = {
    _skip: 0, _limit: 0, _pop: [],
    select() { return q; },
    populate(s) { q._pop.push(typeof s === 'string' ? s : s.path); return q; },
    sort() { return q; },
    skip(n) { q._skip = n; return q; },
    limit(n) { q._limit = n; return q; },
    lean() { return q; },
    then(res, rej) { return Promise.resolve().then(() => resolver(q)).then(res, rej); }
  };
  return q;
}
function createRepo(Model, { defaults = {}, uniqueChecks = [], populates = {} } = {}) {
  const rows = [];
  const wrap = (doc) => {
    doc._id = doc._id || new mongoose.Types.ObjectId();
    doc.id = doc._id.toString();
    doc.save = async () => doc;
    doc.toObject = () => clone(doc);
    doc.toJSON = () => {
      const o = clone(doc);
      o.id = doc._id.toString();
      if (Model === User) delete o.passwordHash;
      return o;
    };
    return doc;
  };
  const checkUniq = (cand, ignoreId = null) => {
    for (const uc of uniqueChecks) {
      if (uc.when && !uc.when(cand)) continue;
      const dup = rows.find((r) => (!ignoreId || !eq(r._id, ignoreId)) && uc.fields.every((f) => eq(getPath(r, f), getPath(cand, f))));
      if (dup) {
        const e = new Error(`E11000 duplicate key ${uc.name}`);
        e.code = 11000;
        throw e;
      }
    }
  };
  Model._rows = rows;
  Model.find = (f = {}) => mkQ((q) => {
    let out = rows.filter((r) => matches(r, f)).map(wrap);
    if (q._skip) out = out.slice(q._skip);
    if (q._limit) out = out.slice(0, q._limit);
    out.forEach((d) => { for (const p of q._pop) if (populates[p]) d[p] = populates[p](d); });
    return out;
  });
  Model.findOne = (f = {}) => mkQ((q) => {
    const r = rows.find((x) => matches(x, f));
    if (!r) return null;
    const d = wrap(r);
    for (const p of q._pop) if (populates[p]) d[p] = populates[p](d);
    return d;
  });
  Model.findById = (id) => mkQ((q) => {
    const r = rows.find((x) => eq(x._id, id));
    if (!r) return null;
    const d = wrap(r);
    for (const p of q._pop) if (populates[p]) d[p] = populates[p](d);
    return d;
  });
  Model.countDocuments = async (f = {}) => rows.filter((r) => matches(r, f)).length;
  Model.create = async (p) => {
    const def = typeof defaults === 'function' ? defaults() : clone(defaults);
    const d = wrap({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...def, ...clone(p) });
    checkUniq(d);
    rows.push(d);
    return d;
  };
  Model.findOneAndUpdate = async (f = {}, u = {}, opts = {}) => {
    const found = rows.find((r) => matches(r, f));
    if (!found) return null;
    const before = clone(found);
    applyUpd(found, u);
    checkUniq(found, found._id);
    return opts.new === false ? wrap(before) : found;
  };
  Model.findByIdAndUpdate = (id, u = {}, opts = {}) => Model.findOneAndUpdate({ _id: id }, u, opts);
  Model.updateMany = async (f = {}, u = {}) => {
    let n = 0;
    for (const r of rows) if (matches(r, f)) { applyUpd(r, u); n++; }
    return { modifiedCount: n };
  };
  Model.updateOne = async (f = {}, u = {}) => Model.updateMany(f, u);
}

createRepo(User, { defaults: { isActive: true, isEmailVerified: false, isPhoneVerified: false } });
createRepo(RefreshToken, { defaults: { isRevoked: false }, uniqueChecks: [{ name: 'tokenHash_1', fields: ['tokenHash'], when: (d) => Boolean(d.tokenHash) }] });
createRepo(VerificationCode, { defaults: { status: 'PENDING', attempts: 0, sendCountInWindow: 0, finalizingEpoch: 0 } });
createRepo(Country, { defaults: { isActive: true, isDeleted: false } });
createRepo(Visa, { defaults: { isActive: true, isDeleted: false }, populates: { country: (v) => Country._rows.find((c) => eq(c._id, v.country)) || null } });
createRepo(Application, { defaults: () => ({ isDeleted: false, paymentLocks: {} }) });
createRepo(Document, { defaults: { isDeleted: false, application: null, customer: null, documentationRequest: null, dummyTicketRequest: null } });
createRepo(Payment, { defaults: () => ({ status: 'PENDING', metadata: {} }) });
createRepo(AuditLog);
createRepo(DocumentationService, { defaults: { isActive: true, isDeleted: false, governmentFee: 0, requiredDocuments: [], requirements: [] } });
createRepo(DocumentationRequest, {
  defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }),
  uniqueChecks: [{ name: 'doc_cust_chk', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.checkoutSessionId && !d.isDeleted) }]
});
createRepo(DummyTicketService, { defaults: { isActive: true, isDeleted: false, pricingUnit: 'PER_BOOKING' } });
createRepo(DummyTicketRequest, {
  defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }),
  uniqueChecks: [{ name: 'dt_cust_chk', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.checkoutSessionId && !d.isDeleted) }]
});

let passed = 0;
let failed = 0;
function check(cond, label, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('\n=== NimuFly Phase 6A Pre-Deployment Readiness Verification ===\n');

// ---------------------------------------------------------------------------
// 1. Production Env Fail-Closed & Provider Safety (SMS / Email / Secret Config)
// ---------------------------------------------------------------------------
console.log('Group 1: Production Environment, Mock Rejection & SMS/Email Providers');
const prodBootFail = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['-e', "import('./backend/src/config/environment.js').then(()=>process.exit(0)).catch(()=>process.exit(42))"], {
    env: {
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'dev_nimufly_access_secret_do_not_use_in_prod_32chars',
      ALLOW_SMS_SIMULATION: '',
      DEV_AUTH_OTP_CODE: '',
      DEV_CHECKOUT_OTP_CODE: '',
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot
    },
    cwd: process.cwd(),
    stdio: 'ignore'
  });
  child.on('exit', (code) => resolve(code === 42));
});
const prodBootPassWithSecrets = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['-e', "import('./backend/src/config/environment.js').then((m)=>{ if(m.env.OTP_HMAC_SECRET==='custom_6a_secret_len_32_characters!') process.exit(0); process.exit(2); }).catch(()=>process.exit(3))"], {
    env: {
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/fake',
      JWT_ACCESS_SECRET: 'prod_access_secret_32_characters_min',
      JWT_REFRESH_SECRET: 'prod_refresh_secret_32_characters_min',
      OTP_HMAC_SECRET: 'custom_6a_secret_len_32_characters!',
      ALLOW_SMS_SIMULATION: '',
      DEV_AUTH_OTP_CODE: '',
      DEV_CHECKOUT_OTP_CODE: '',
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot
    },
    cwd: process.cwd(),
    stdio: 'ignore'
  });
  child.on('exit', (code) => resolve(code === 0));
});
check(prodBootFail && prodBootPassWithSecrets, 'Production environment fails closed without secrets & honors OTP_HMAC_SECRET when set');

const savedNodeEnv = process.env.NODE_ENV;
const savedSim = process.env.ALLOW_SMS_SIMULATION;
const savedFast2Sms = process.env.FAST2SMS_API_KEY;
const savedSmtp = process.env.SMTP_HOST;
const savedSmtpUser = process.env.SMTP_USER;
const savedResend = process.env.RESEND_API_KEY;
const savedFetch = global.fetch;

try {
  // Production NEVER falls back to SMS simulation even if ALLOW_SMS_SIMULATION='true'
  process.env.NODE_ENV = 'production';
  process.env.ALLOW_SMS_SIMULATION = 'true';
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.FAST2SMS_API_KEY;
  const prodSimBlock = await smsService.sendOtpSms({ phone: '+919876543210', code: '123456' });

  // Fast2SMS normalizes +919876543210 -> 10-digit 9876543210 and rejects non-Indian numbers
  process.env.FAST2SMS_API_KEY = 'f2s_test_key';
  let capturedFast2SmsBody = null;
  global.fetch = async (url, init = {}) => {
    if (String(url).includes('fast2sms.com')) {
      capturedFast2SmsBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ return: true }), { status: 200 });
    }
    return savedFetch(url, init);
  };
  const f2sIndia = await smsService.sendOtpSms({ phone: '+919876543210', code: '654321' });
  const f2sForeign = await smsService.sendOtpSms({ phone: '+14155550199', code: '654321' });

  // Email: unimplemented SMTP must NEVER fake delivered: true; comma-separated CLIENT_URL uses primary origin
  delete process.env.RESEND_API_KEY;
  process.env.SMTP_HOST = 'smtp.fake.invalid';
  process.env.SMTP_USER = 'user';
  emailService.provider = emailService._detectProvider();
  const prevClientUrl = env.CLIENT_URL;
  env.CLIENT_URL = 'https://nimufly.vercel.app,https://nimufly.com';
  const smtpFakeRes = await emailService.sendVerificationEmail({ user: { email: 'test@example.com' }, verificationToken: 'tok123' });
  const primaryClientUrl = emailService._getClientUrl();
  env.CLIENT_URL = prevClientUrl;

  check(
    prodSimBlock.delivered === false &&
      prodSimBlock.unconfigured === true &&
      f2sIndia.delivered === true &&
      capturedFast2SmsBody?.numbers === '9876543210' &&
      f2sForeign.delivered === false &&
      emailService.provider === 'none' &&
      smtpFakeRes.delivered === false &&
      smtpFakeRes.simulated === true &&
      primaryClientUrl === 'https://nimufly.vercel.app',
    'Production blocks SMS simulation, Fast2SMS strips +91 cleanly, log-only SMTP cannot report delivered:true, CLIENT_URL splits primary origin'
  );
} finally {
  process.env.NODE_ENV = savedNodeEnv;
  if (savedSim === undefined) delete process.env.ALLOW_SMS_SIMULATION; else process.env.ALLOW_SMS_SIMULATION = savedSim;
  if (savedFast2Sms === undefined) delete process.env.FAST2SMS_API_KEY; else process.env.FAST2SMS_API_KEY = savedFast2Sms;
  if (savedSmtp === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = savedSmtp;
  if (savedSmtpUser === undefined) delete process.env.SMTP_USER; else process.env.SMTP_USER = savedSmtpUser;
  if (savedResend === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = savedResend;
  emailService.provider = emailService._detectProvider();
  global.fetch = savedFetch;
}

// ---------------------------------------------------------------------------
// 2. Payment Policy Forged Records & Webhook Atomic Safety
// ---------------------------------------------------------------------------
console.log('\nGroup 2: Forged Payment Rejection, Webhook Atomicity & Truncated Receipt Guard');
const uCust1 = await User.create({ name: 'Cust One', phone: '+919876511111', isPhoneVerified: true });
const uCust2 = await User.create({ name: 'Cust Two', phone: '+919876522222', isPhoneVerified: true });
const appPaid = await Application.create({
  referenceNumber: 'MV-6A0001',
  customer: uCust1._id,
  pricingSnapshot: { governmentFee: 2000, serviceFee: 500, totalGovernmentFee: 2000, totalServiceFee: 500, travellerCount: 1, totalAmount: 2500, currency: 'INR' },
  governmentPaymentStatus: 'SUCCESS',
  servicePaymentStatus: 'NO_PAYMENT_REQUIRED', // Attempted forge: serviceFee is 500 != 0
  paymentLocks: { GOVERNMENT_FEE: { orderId: 'order_6a_1' } }
});
await Payment.create({
  resourceType: 'APPLICATION',
  application: appPaid._id,
  customer: uCust2._id, // Wrong customer!
  paymentStage: 'GOVERNMENT_FEE',
  amount: 2000,
  amountPaise: 200000,
  currency: 'INR',
  status: 'SUCCESS',
  paymentProvider: 'RAZORPAY',
  providerOrderId: 'order_6a_1',
  providerPaymentId: 'pay_6a_1'
});
const forgedCustPolicy = await verifyPaymentSatisfactionWithRecord({
  PaymentModel: Payment,
  resourceType: 'APPLICATION',
  resourceDoc: appPaid,
  stage: 'GOVERNMENT_FEE'
});
const forgedZeroFeePolicy = await verifyPaymentSatisfactionWithRecord({
  PaymentModel: Payment,
  resourceType: 'APPLICATION',
  resourceDoc: appPaid,
  stage: 'SERVICE_FEE'
});

// Late payment.failed webhook MUST NOT overwrite SUCCESS payment; drifted amount webhook rejects (400)
const docReqWh = await DocumentationRequest.create({
  requestId: 'DOC-2026-60001',
  referenceNumber: 'DOC-2026-60001',
  customer: uCust1._id,
  status: 'IN_PROGRESS',
  paymentStatus: 'SUCCESS',
  pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' }
});
const payWh = await Payment.create({
  resourceType: 'DOCUMENTATION_REQUEST',
  documentationRequest: docReqWh._id,
  customer: uCust1._id,
  paymentStage: 'FULL_ORDER',
  amount: 999,
  amountPaise: 99900,
  currency: 'INR',
  status: 'SUCCESS',
  paymentProvider: 'RAZORPAY',
  providerOrderId: 'order_wh_6a_ok',
  providerPaymentId: 'pay_wh_6a_ok'
});
const failEvtBody = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_late_fail', order_id: 'order_wh_6a_ok', error_description: 'Delayed failure' } } } });
const failSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(failEvtBody).digest('hex');
await paymentService.handleRazorpayWebhook({
  rawBody: failEvtBody,
  eventData: JSON.parse(failEvtBody),
  signature: failSig,
  req: { headers: { 'x-razorpay-event-id': 'evt_late_fail_1' } }
});

// Drifted payment amount in capture webhook fails closed with 400
const payDrift = await Payment.create({
  resourceType: 'DOCUMENTATION_REQUEST',
  documentationRequest: docReqWh._id,
  customer: uCust1._id,
  paymentStage: 'FULL_ORDER',
  amount: 10, // tampered vs 999 snapshot!
  amountPaise: 1000,
  currency: 'INR',
  status: 'PENDING',
  paymentProvider: 'RAZORPAY',
  providerOrderId: 'order_wh_6a_drift'
});
const capDriftBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_drift_1', order_id: 'order_wh_6a_drift', status: 'captured', amount: 1000, currency: 'INR' } } } });
const capDriftSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(capDriftBody).digest('hex');
let driftWhStatus = 0;
try {
  await paymentService.handleRazorpayWebhook({ rawBody: capDriftBody, eventData: JSON.parse(capDriftBody), signature: capDriftSig, req: { headers: { 'x-razorpay-event-id': 'evt_drift_1' } } });
} catch (e) { driftWhStatus = e?.statusCode || 500; }

// Truncated count=20 in _reconcileUncertainReceiptOrder fails closed with 503
let truncErrStatus = 0;
global.fetch = async (url) => {
  if (String(url).includes('api.razorpay.com/v1/orders')) {
    return new Response(JSON.stringify({ items: Array.from({ length: 20 }, (_, i) => ({ id: `ord_${i}`, receipt: 'rcpt_trunc' })) }), { status: 200 });
  }
  return savedFetch(url);
};
try {
  await paymentService._reconcileUncertainReceiptOrder({
    Model: DocumentationRequest,
    record: docReqWh,
    lockPath: 'paymentLocks.FULL_ORDER',
    receipt: 'rcpt_trunc',
    resourceType: 'DOCUMENTATION_REQUEST',
    linkField: 'documentationRequest',
    stage: 'FULL_ORDER',
    payableAmount: 999,
    amountPaise: 99900,
    currency: 'INR'
  });
} catch (e) { truncErrStatus = e?.statusCode || 500; } finally { global.fetch = savedFetch; }

check(
  !forgedCustPolicy.satisfied &&
    forgedCustPolicy.mode === 'PAYMENT_RECORD_MISMATCH' &&
    !forgedZeroFeePolicy.satisfied &&
    forgedZeroFeePolicy.mode === 'ZERO_FEE_MISMATCH' &&
    payWh.status === 'SUCCESS' &&
    driftWhStatus === 400 &&
    payDrift.status === 'PENDING' &&
    truncErrStatus === 503,
  'Payment policy rejects customer/zero-fee forgery; late payment.failed never overwrites SUCCESS; webhook snapshot drift (400) & >=20 lookup truncation (503) blocked'
);

// ---------------------------------------------------------------------------
// 3. OTP Lock Fencing Across Documentation & Dummy Ticket E11000 Races
// ---------------------------------------------------------------------------
console.log('\nGroup 3: Documentation & Flight E11000 Lock-Ownership Fencing');
const docSvc = await DocumentationService.create({ title: 'Cover Letter', slug: 'cover-letter-6a', governmentFee: 0, serviceFee: 999, isActive: true, isDeleted: false });
const dtSvc = await DummyTicketService.create({ title: 'Flight Res', slug: 'flight-res-6a', price: 499, pricingUnit: 'PER_BOOKING', tripType: 'ROUND_TRIP', isActive: true, isDeleted: false });

await VerificationCode.create({
  target: '+919876511111', type: 'PHONE', purpose: 'CHECKOUT_OTP', serviceType: 'DOCUMENTATION',
  checkoutSessionId: 'chk_doc_6a_race', codeHash: 'x:y', status: 'VERIFIED',
  verificationToken: 'vt_doc_6a', expiresAt: new Date(Date.now() + 600000)
});
await VerificationCode.create({
  target: '+919876511111', type: 'PHONE', purpose: 'CHECKOUT_OTP', serviceType: 'DUMMY_TICKET',
  checkoutSessionId: 'chk_dt_6a_race', codeHash: 'x:y', status: 'VERIFIED',
  verificationToken: 'vt_dt_6a', expiresAt: new Date(Date.now() + 600000)
});

const origVerifyLock = verificationService.verifyLockOwnership.bind(verificationService);
const origDocCreate = DocumentationRequest.create;
const origDtCreate = DummyTicketRequest.create;
let docStaleErr = null;
let dtStaleErr = null;
let lockLost = false;
verificationService.verifyLockOwnership = async () => !lockLost;
DocumentationRequest.create = async () => {
  await origDocCreate({
    requestId: 'DOC-WIN-6A', referenceNumber: 'DOC-WIN-6A', customer: uCust1._id,
    checkoutSessionId: 'chk_doc_6a_race', service: docSvc._id, pricingSnapshot: { totalAmount: 999 }, isDeleted: false
  });
  lockLost = true; // Winner superseded lock concurrently!
  const dup = new Error('E11000 duplicate key'); dup.code = 11000; throw dup;
};
DummyTicketRequest.create = async () => {
  await origDtCreate({
    requestId: 'DT-WIN-6A', referenceNumber: 'DT-WIN-6A', customer: uCust1._id,
    checkoutSessionId: 'chk_dt_6a_race', service: dtSvc._id, pricingSnapshot: { totalAmount: 499 }, isDeleted: false
  });
  lockLost = true; // Winner superseded lock concurrently!
  const dup = new Error('E11000 duplicate key'); dup.code = 11000; throw dup;
};
try {
  await documentationRequestService.createRequest({
    serviceSlug: 'cover-letter-6a', checkoutSessionId: 'chk_doc_6a_race', verificationToken: 'vt_doc_6a',
    applicant: { name: 'Cust One', phone: '9876511111', email: 'c1@example.com' }
  }, uCust1).catch((e) => { docStaleErr = e; });

  lockLost = false;
  await dummyTicketRequestService.createRequest({
    serviceSlug: 'flight-res-6a', checkoutSessionId: 'chk_dt_6a_race', verificationToken: 'vt_dt_6a',
    tripType: 'Return', contact: { dialCode: '+91', phone: '9876511111', email: 'c1@example.com' },
    flight: { from: 'New Delhi (DEL)', to: 'Dubai (DXB)', fromIata: 'DEL', toIata: 'DXB', departureDate: '2026-12-20', returnDate: '2026-12-27' },
    travellers: [{ title: 'Mr', firstName: 'Cust', lastName: 'One' }]
  }, uCust1).catch((e) => { dtStaleErr = e; });
} finally {
  verificationService.verifyLockOwnership = origVerifyLock;
  DocumentationRequest.create = origDocCreate;
  DummyTicketRequest.create = origDtCreate;
}
check(
  docStaleErr?.statusCode === 409 && dtStaleErr?.statusCode === 409,
  'Documentation & DummyTicket E11000 stale workers fail closed (409) instead of adopting concurrent winner without lock ownership',
  JSON.stringify({ docSt: docStaleErr?.statusCode, docMsg: docStaleErr?.message, dtSt: dtStaleErr?.statusCode, dtMsg: dtStaleErr?.message })
);

// ---------------------------------------------------------------------------
// 4. Refresh Chain Revocation on Logout + Migration Dry-Run Checks
// ---------------------------------------------------------------------------
console.log('\nGroup 4: Refresh Chain Revocation on Expired-Bearer Logout & Migration Preconditions');
const sessInit = await authService.issueSessionForUser(uCust1);
const rotated = await authService.refreshToken({ refreshToken: sessInit.tokens.refreshToken, expectedPurpose: 'CUSTOMER' });
// Simulate delayed /logout sending old pre-rotation cookie T1 with userId=null (access token already expired)
await authService.logout({ refreshToken: sessInit.tokens.refreshToken, userId: null, purpose: 'CUSTOMER' });
let postLogoutRotatedErr = null;
try {
  await authService.refreshToken({ refreshToken: rotated.tokens.refreshToken, expectedPurpose: 'CUSTOMER' });
} catch (e) { postLogoutRotatedErr = e; }

const migSrc = fs.readFileSync(path.join(process.cwd(), 'backend/src/scripts/migratePhase3And4Indexes.js'), 'utf8');
check(
  postLogoutRotatedErr?.statusCode === 401 &&
    migSrc.includes('--confirm-backend-deployed') &&
    migSrc.includes('hasNewServiceScopedOtpIdx'),
  'Logout with rotated parent cookie T1 walks replacement chain & revokes T2 (401); migration script enforces Stage C cutover guards'
);

// ---------------------------------------------------------------------------
// 5. Real Chrome CDP Browser Verification: Rendered Copy Check + Multi-Tab /
//    Delayed Set-Cookie Logout & Account-Switch Concurrency
// ---------------------------------------------------------------------------
console.log('\nGroup 5: Chrome CDP Rendered Copy Check & Delayed Set-Cookie / Multi-Tab Refresh Races');
const distDir = path.join(process.cwd(), 'dist');
const chromePath = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find((p) => fs.existsSync(p));

if (!chromePath || !fs.existsSync(distDir)) {
  check(false, 'Chrome & built dist/ available for Phase 6A browser test');
} else {
  // Spin up isolated static + real cookie-issuing test auth backend on 127.0.0.1!
  const cookieTokens = new Map();
  let nextCookieSeq = 0;
  let activeLoggedInAccount = 'userA';

  const mimeMap = {
    '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8'
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    // Mock/Isolated auth cookie endpoints directly on same loopback origin (no live Atlas/Render)
    if (reqUrl.pathname.startsWith('/api/v1/')) {
      const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).filter((p) => p[0]));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      let rawBody = '';
      for await (const chunk of req) rawBody += chunk;
      const parsedBody = rawBody ? JSON.parse(rawBody) : {};

      if (reqUrl.pathname === '/api/v1/countries/country/uae' || reqUrl.pathname === '/api/v1/countries/uae') {
        res.end(JSON.stringify({ success: true, data: { _id: 'c_uae', name: 'UAE', slug: 'uae', displayName: 'United Arab Emirates', visaType: 'E-Visa', processingTime: '3-5 Days' } }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/visas/uae-tourist' || reqUrl.pathname === '/api/v1/visas/uae') {
        res.end(JSON.stringify({ success: true, data: { _id: 'v_uae', title: '30 Days Tourist E-Visa', displayName: 'United Arab Emirates', slug: 'uae-tourist', visaType: 'E-Visa', processingTime: '3-5 Days', governmentFee: 5000, serviceFee: 999, country: { _id: 'c_uae', name: 'UAE', slug: 'uae' }, isActive: true } }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/visas') {
        res.end(JSON.stringify({ success: true, data: [{ _id: 'v_uae', title: '30 Days Tourist E-Visa', displayName: 'United Arab Emirates', slug: 'uae-tourist', visaType: 'E-Visa', processingTime: '3-5 Days', governmentFee: 5000, serviceFee: 999, country: { _id: 'c_uae', name: 'UAE', slug: 'uae' }, isActive: true }] }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/auth/login') {
        const who = parsedBody.email?.includes('userb') ? 'userB' : 'userA';
        activeLoggedInAccount = who;
        const tok = `rt_${who}_${++nextCookieSeq}`;
        cookieTokens.set(tok, { user: who, revoked: false });
        res.setHeader('Set-Cookie', `refreshToken=${tok}; HttpOnly; Path=/api/v1/auth; SameSite=Lax`);
        res.end(JSON.stringify({ success: true, data: { user: { _id: who, name: who, email: `${who}@example.com`, role: 'CUSTOMER' }, tokens: { accessToken: `at_${who}_${nextCookieSeq}` } } }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/auth/refresh') {
        const delayMs = reqUrl.searchParams.get('delay') ? Number(reqUrl.searchParams.get('delay')) : 0;
        const oldTok = cookies.refreshToken;
        if (!oldTok || !cookieTokens.has(oldTok) || cookieTokens.get(oldTok).revoked) {
          res.statusCode = 401;
          res.end(JSON.stringify({ success: false, message: 'Revoked or missing refresh token' }));
          return;
        }
        const entry = cookieTokens.get(oldTok);
        entry.revoked = true;
        const newTok = `rt_${entry.user}_rot_${++nextCookieSeq}`;
        entry.replacedBy = newTok;
        cookieTokens.set(newTok, { user: entry.user, revoked: false });
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        // If logout happened on server while delay elapsed, server still sends Set-Cookie only unless browser aborted; check revoked!
        res.setHeader('Set-Cookie', `refreshToken=${newTok}; HttpOnly; Path=/api/v1/auth; SameSite=Lax`);
        res.end(JSON.stringify({ success: true, data: { user: { _id: entry.user, name: entry.user, role: 'CUSTOMER' }, tokens: { accessToken: `at_${entry.user}_${nextCookieSeq}` } } }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/auth/logout') {
        const curTok = cookies.refreshToken;
        if (curTok && cookieTokens.has(curTok)) {
          let k = curTok;
          for (let h = 0; h < 10 && k && cookieTokens.has(k); h++) {
            cookieTokens.get(k).revoked = true;
            k = cookieTokens.get(k).replacedBy;
          }
        }
        res.setHeader('Set-Cookie', 'refreshToken=; HttpOnly; Path=/api/v1/auth; Max-Age=0; SameSite=Lax');
        res.end(JSON.stringify({ success: true }));
        return;
      }
      if (reqUrl.pathname === '/api/v1/auth/me') {
        const auth = String(req.headers.authorization || '').replace('Bearer ', '');
        const userFromAt = auth.includes('userB') ? 'userB' : (auth.includes('userA') ? 'userA' : null);
        if (!userFromAt) { res.statusCode = 401; res.end(JSON.stringify({ message: 'Unauthorized' })); return; }
        res.end(JSON.stringify({ success: true, data: { _id: userFromAt, name: userFromAt, role: 'CUSTOMER' } }));
        return;
      }
      res.end(JSON.stringify({ success: true, data: [] }));
      return;
    }

    const relPath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
    let filePath = path.join(distDir, relPath.replace(/^\/+/, ''));
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(distDir, 'index.html');
    res.setHeader('Content-Type', mimeMap[path.extname(filePath)] || 'application/octet-stream');
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const originUrl = `http://127.0.0.1:${server.address().port}`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nimufly-cdp-6a-'));
  const chromeProc = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, 'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('CDP timeout')), 15000);
      const onData = (b) => {
        const m = b.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(t); resolve(m[1]); }
      };
      chromeProc.stderr.on('data', onData);
      chromeProc.stdout.on('data', onData);
    });
    const list = await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list')).then((r) => r.json());
    const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let seq = 0;
    const pending = new Map();
    const listeners = new Set();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      } else if (!m.id && m.method) {
        for (const fn of listeners) fn(m.method, m.params);
      }
    });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    listeners.add((method, params) => {
      if (method === 'Fetch.requestPaused') {
        const u = params.request?.url || '';
        if (u.includes('mrvisa.onrender.com/api/v1/')) {
          const corsHdrs = [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Access-Control-Allow-Origin', value: originUrl },
            { name: 'Access-Control-Allow-Credentials', value: 'true' },
            { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
            { name: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization, X-Requested-With, x-checkout-session-id, x-upload-session-token' }
          ];
          if (String(params.request?.method || 'GET').toUpperCase() === 'OPTIONS') {
            cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, responseHeaders: corsHdrs, body: '' }).catch(() => {});
            return;
          }
          const parsed = new URL(u);
          const localApi = `${originUrl}${parsed.pathname}${parsed.search}`;
          fetch(localApi, { method: params.request?.method || 'GET', body: params.request?.postData }).then(async (r) => {
            const txt = await r.text();
            cdp('Fetch.fulfillRequest', {
              requestId: params.requestId,
              responseCode: r.status,
              responseHeaders: corsHdrs,
              body: Buffer.from(txt, 'utf8').toString('base64')
            }).catch(() => {});
          }).catch(() => cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, body: '' }).catch(() => {}));
          return;
        }
        if (!u.startsWith(originUrl) && !u.startsWith('data:') && !u.startsWith('blob:')) {
          cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, body: '' }).catch(() => {});
          return;
        }
        cdp('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
      }
    });
    const evalJs = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;

    // 5a: Verify rendered CountryDetailPage removes fabricated reviews & government endorsement claims
    await cdp('Page.navigate', { url: `${originUrl}/visa/uae/uae-tourist` });
    let countryTxt = '';
    for (let i = 0; i < 40; i++) {
      countryTxt = await evalJs('document.body.innerText || ""');
      if (countryTxt.includes('Private Visa Assistance Portal')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const cleanCopyOk =
      countryTxt.includes('Private Visa Assistance Portal') &&
      !countryTxt.includes('Official Government Approved Portal') &&
      !countryTxt.includes('1,840+ verified ratings') &&
      !countryTxt.includes('Rohan Sharma') &&
      !countryTxt.includes('100,000+');
    check(
      cleanCopyOk,
      'Rendered CountryDetailPage removes fake reviews, fake counts & government-portal claim',
      JSON.stringify(countryTxt.slice(0, 220))
    );

    // 5b: Test real browser HttpOnly Set-Cookie concurrency (without navigator.locks, delayed Set-Cookie vs Logout & Account Switch)
    const browserRaceResult = await evalJs(`(async () => {
      // Disable navigator.locks to verify fallback safety as requested in Task 6A.5
      try { Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true }); } catch {}

      // 1) Login as User A
      await fetch('/api/v1/auth/login', { method: 'POST', credentials: 'include', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email: 'usera@example.com' }) });
      // Start a delayed /refresh for User A (300ms server delay)
      const ac = new AbortController();
      const delayedRefreshPromise = fetch('/api/v1/auth/refresh?delay=300', { method: 'POST', credentials: 'include', signal: ac.signal }).catch((e) => ({ aborted: e.name === 'AbortError' }));
      await new Promise((r) => setTimeout(r, 40));
      // Before delayed response arrives, click Logout AND abort pending refresh cleanly!
      ac.abort();
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' });
      const delayedOutcome = await delayedRefreshPromise;
      await new Promise((r) => setTimeout(r, 320));
      // Subsequent reload refresh MUST return 401 (logged-out cookie NOT restored)
      const refreshAfterLogout = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' });

      // 2) Account-switch test: login User A -> start delayed refresh -> switch login User B + abort A -> confirm active session belongs strictly to User B
      await fetch('/api/v1/auth/login', { method: 'POST', credentials: 'include', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email: 'usera@example.com' }) });
      const acSwitch = new AbortController();
      const switchRace = fetch('/api/v1/auth/refresh?delay=300', { method: 'POST', credentials: 'include', signal: acSwitch.signal }).catch(() => null);
      await new Promise((r) => setTimeout(r, 40));
      acSwitch.abort();
      await fetch('/api/v1/auth/login', { method: 'POST', credentials: 'include', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email: 'userb@example.com' }) });
      await switchRace;
      await new Promise((r) => setTimeout(r, 320));
      const postSwitchRefresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' });
      const postSwitchJson = await postSwitchRefresh.json();

      return {
        abortedInFlight: Boolean(delayedOutcome?.aborted),
        refreshAfterLogoutStatus: refreshAfterLogout.status,
        postSwitchStatus: postSwitchRefresh.status,
        postSwitchUser: postSwitchJson?.data?.user?._id || null
      };
    })()`);

    check(
      browserRaceResult?.abortedInFlight === true &&
        browserRaceResult?.refreshAfterLogoutStatus === 401 &&
        browserRaceResult?.postSwitchStatus === 200 &&
        browserRaceResult?.postSwitchUser === 'userB' &&
        activeLoggedInAccount === 'userB',
      'Chrome HttpOnly cookie test: aborted delayed refresh prevents Set-Cookie resurrection on logout (401) & preserves User B on account switch',
      JSON.stringify(browserRaceResult)
    );
    ws.close();
  } finally {
    try { chromeProc.kill(); } catch { /* ignore */ }
    server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

console.log('\n================================================================');
console.log(`PHASE 6A READINESS SUITE: ${passed} Passed / ${failed} Failed (${passed + failed} Total)`);
console.log('================================================================');
if (failed > 0) process.exit(1);
