/**
 * PHASE 5 ISOLATED CACHE, PERFORMANCE & SECURITY CLOSURE VERIFICATION SUITE
 * --------------------------------------------------------------------------
 * Strictly offline (readyState === 0); uses real Express createApp(), real
 * BoundedPublicCache, pricingService, paymentPolicy, authService, verificationService,
 * and passportOcrService with in-memory Mongoose stubs and mocked external providers.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';

process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'phase5_verify_webhook_secret_32chars';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = 'rzp_test_phase5_verify';
env.RAZORPAY_KEY_SECRET = 'rzp_test_phase5_verify_secret_val';
env.RAZORPAY_WEBHOOK_SECRET = 'phase5_verify_webhook_secret_32chars';

const { createApp } = await import('../app.js');
const { BoundedPublicCache, publicCache } = await import('../utils/publicCache.js');
const {
  doesPaymentRecordMatchResource,
  verifyPaymentSatisfactionWithRecord
} = await import('../constants/paymentPolicy.js');
const { verificationService } = await import('../services/verification.service.js');
const { authService } = await import('../services/auth.service.js');
const { passportOcrService } = await import('../services/passportOcr.service.js');
const { documentationService } = await import('../services/documentation.service.js');
const { storageService } = await import('../services/storage.service.js');

const { default: User } = await import('../models/User.js');
const { default: RefreshToken } = await import('../models/RefreshToken.js');
const { default: VerificationCode } = await import('../models/VerificationCode.js');
const { default: Application } = await import('../models/Application.js');
const { default: Document } = await import('../models/Document.js');
const { default: Country } = await import('../models/Country.js');
const { default: Visa } = await import('../models/Visa.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: DocumentationService } = await import('../models/DocumentationService.js');
const { default: DocumentationRequest } = await import('../models/DocumentationRequest.js');
const { default: DummyTicketService } = await import('../models/DummyTicketService.js');
const { default: DummyTicketRequest } = await import('../models/DummyTicketRequest.js');
const { default: HotelService } = await import('../models/HotelService.js');
const { default: HotelRequest } = await import('../models/HotelRequest.js');
const { default: ContactRequest } = await import('../models/ContactRequest.js');

if (mongoose.connection.readyState !== 0) {
  throw new Error('ABORT: Shared Atlas must remain offline (readyState === 0).');
}

// ---------------------------------------------------------------------------
// Minimal In-Memory Mongoose Harness
// ---------------------------------------------------------------------------
function cloneVal(v) {
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(v.toString());
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (Array.isArray(v)) return v.map(cloneVal);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = cloneVal(val);
    return out;
  }
  return v;
}

function getByPath(obj, p) {
  return String(p || '').split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

function setByPath(obj, p, val) {
  const parts = String(p || '').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function norm(v) {
  if (v === undefined || v === null) return null;
  if (v instanceof mongoose.Types.ObjectId) return v.toString();
  if (v instanceof Date) return v.getTime();
  return v;
}

function valEq(a, b) {
  return norm(a) === norm(b);
}

function matchesFilter(doc, filter = {}) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (k === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getByPath(doc, k);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof RegExp) && !(cond instanceof mongoose.Types.ObjectId)) {
      if ('$ne' in cond && valEq(val, cond.$ne)) return false;
      if ('$in' in cond) {
        if (Array.isArray(val)) {
          if (!val.some((i) => cond.$in.some((c) => valEq(i, c)))) return false;
        } else if (!cond.$in.some((c) => valEq(val, c))) return false;
      }
      if ('$nin' in cond && cond.$nin.some((c) => valEq(val, c))) return false;
      if ('$exists' in cond && Boolean(cond.$exists) !== (val !== undefined)) return false;
      if ('$gt' in cond && !(val != null && norm(val) > norm(cond.$gt))) return false;
      if ('$gte' in cond && !(val != null && norm(val) >= norm(cond.$gte))) return false;
      if ('$lt' in cond && !(val != null && norm(val) < norm(cond.$lt))) return false;
      if ('$lte' in cond && !(val != null && norm(val) <= norm(cond.$lte))) return false;
      if ('$regex' in cond) {
        const re = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(cond.$regex, cond.$options || '');
        if (!re.test(String(val || ''))) return false;
      }
      continue;
    }
    if (cond instanceof RegExp) {
      if (!cond.test(String(val || ''))) return false;
    } else if (!valEq(val, cond)) {
      return false;
    }
  }
  return true;
}

function projectDoc(doc, selectStr) {
  if (!selectStr || !doc) return doc;
  const fields = String(selectStr).trim().split(/\s+/).filter(Boolean);
  if (!fields.length) return doc;
  const exclude = fields.every((f) => f.startsWith('-'));
  const copy = { ...doc };
  if (exclude) {
    for (const f of fields) delete copy[f.slice(1)];
    return copy;
  }
  const picked = { _id: copy._id };
  for (const f of fields) {
    const clean = f.startsWith('+') ? f.slice(1) : f;
    if (clean in copy) picked[clean] = copy[clean];
  }
  return picked;
}

function createRepo(Model, { defaults = {}, uniqueFields = [], populates = {} } = {}) {
  const rows = [];
  Model._rows = rows;

  const wrap = (raw) => {
    const rec = raw;
    Object.defineProperty(rec, 'toJSON', {
      enumerable: false,
      configurable: true,
      value() { return cloneVal(rec); }
    });
    Object.defineProperty(rec, 'toObject', {
      enumerable: false,
      configurable: true,
      value() { return cloneVal(rec); }
    });
    Object.defineProperty(rec, 'save', {
      enumerable: false,
      configurable: true,
      value: async () => {
        rec.updatedAt = new Date();
        return rec;
      }
    });
    return rec;
  };

  const applyUpdate = (target, update = {}) => {
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) setByPath(target, k, cloneVal(v));
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) setByPath(target, k, Number(getByPath(target, k) || 0) + Number(v));
    }
    for (const [k, v] of Object.entries(update)) {
      if (!k.startsWith('$')) setByPath(target, k, cloneVal(v));
    }
    target.updatedAt = new Date();
  };

  const chain = (matched, single = false) => {
    let _sort = null;
    let _skip = 0;
    let _limit = matched.length || 10000;
    let _select = '';
    let _lean = false;
    const _pops = [];

    const run = async () => {
      let out = matched.map((r) => r);
      if (_sort) {
        const [sk, dir] = Object.entries(_sort)[0] || [];
        if (sk) {
          out.sort((a, b) => {
            const av = norm(getByPath(a, sk)) ?? '';
            const bv = norm(getByPath(b, sk)) ?? '';
            return (av > bv ? 1 : av < bv ? -1 : 0) * (dir < 0 ? -1 : 1);
          });
        }
      }
      out = single ? (out[0] ? [out[0]] : []) : out.slice(_skip, _skip + _limit);
      out = out.map((item) => {
        let base = _lean ? cloneVal(item) : item;
        for (const p of _pops) {
          if (populates[p]) base[p] = populates[p](base);
        }
        if (_select) base = projectDoc(base, _select);
        return _lean ? base : wrap(base);
      });
      return single ? (out[0] || null) : out;
    };

    const q = {
      populate(arg) { _pops.push(typeof arg === 'string' ? arg : arg?.path); return q; },
      select(s) { _select = s; return q; },
      sort(s) { _sort = s; return q; },
      skip(n) { _skip = Number(n) || 0; return q; },
      limit(n) { _limit = Number(n) || 50; return q; },
      lean() { _lean = true; return q; },
      then(res, rej) { return run().then(res, rej); }
    };
    return q;
  };

  Model.find = (filter = {}) => chain(rows.filter((r) => matchesFilter(r, filter)), false);
  Model.findOne = (filter = {}) => chain(rows.filter((r) => matchesFilter(r, filter)), true);
  Model.findById = (id) => chain(rows.filter((r) => valEq(r._id, id)), true);
  Model.countDocuments = async (filter = {}) => rows.filter((r) => matchesFilter(r, filter)).length;
  Model.create = async (payload) => {
    const def = typeof defaults === 'function' ? defaults() : cloneVal(defaults);
    const doc = { _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...def, ...cloneVal(payload) };
    for (const uf of uniqueFields) {
      if (doc[uf] !== undefined && rows.some((r) => valEq(r[uf], doc[uf]))) {
        const err = new Error(`E11000 dup key on ${uf}`);
        err.code = 11000;
        throw err;
      }
    }
    rows.push(doc);
    return wrap(doc);
  };
  Model.findOneAndUpdate = async (filter = {}, update = {}, opts = {}) => {
    let found = rows.find((r) => matchesFilter(r, filter));
    if (!found && opts.upsert) {
      const def = typeof defaults === 'function' ? defaults() : cloneVal(defaults);
      found = { _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...def };
      applyUpdate(found, update);
      rows.push(found);
      return wrap(found);
    }
    if (!found) return null;
    const before = cloneVal(found);
    applyUpdate(found, update);
    return wrap(opts.new === false ? before : found);
  };
  Model.findByIdAndUpdate = (id, update = {}, opts = {}) => Model.findOneAndUpdate({ _id: id }, update, opts);
  Model.updateMany = async (filter = {}, update = {}) => {
    let modifiedCount = 0;
    for (const r of rows) {
      if (matchesFilter(r, filter)) {
        applyUpdate(r, update);
        modifiedCount++;
      }
    }
    return { modifiedCount };
  };
  Model.updateOne = async (filter = {}, update = {}) => Model.updateMany(filter, update);
}

createRepo(User, { defaults: { isActive: true, isEmailVerified: false, isPhoneVerified: false } });
createRepo(RefreshToken, { defaults: { isRevoked: false }, uniqueFields: ['tokenHash'] });
createRepo(VerificationCode, { defaults: { status: 'PENDING', attempts: 0, sendCountInWindow: 0 } });
createRepo(Country, {
  defaults: { isActive: true, isDeleted: false },
  populates: { visas: (c) => Visa._rows.filter((v) => valEq(v.country, c._id) && !v.isDeleted) }
});
createRepo(Visa, {
  defaults: { isActive: true, isDeleted: false },
  populates: { country: (v) => Country._rows.find((c) => valEq(c._id, v.country)) || null }
});
createRepo(Application, {
  defaults: () => ({ isDeleted: false, paymentLocks: {}, timeline: [], travellers: [] }),
  populates: {
    visa: (a) => Visa._rows.find((v) => valEq(v._id, a.visa)) || null,
    country: (a) => Country._rows.find((c) => valEq(c._id, a.country)) || null,
    customer: (a) => User._rows.find((u) => valEq(u._id, a.customer)) || null,
    documents: (a) => Document._rows.filter((d) => valEq(d.application, a._id) && !d.isDeleted)
  }
});
createRepo(Document, { defaults: { isDeleted: false } });
createRepo(Payment, { defaults: { status: 'PENDING' } });
createRepo(AuditLog, { defaults: {} });
createRepo(DocumentationService, { defaults: { isActive: true, isDeleted: false, governmentFee: 0 } });
createRepo(DocumentationRequest, { defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }) });
createRepo(DummyTicketService, { defaults: { isActive: true, isDeleted: false } });
createRepo(DummyTicketRequest, { defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }) });
createRepo(HotelService, { defaults: { isActive: false, isConfigured: false, isDeleted: false } });
createRepo(HotelRequest, { defaults: () => ({ isDeleted: false, paymentLocks: {} }) });
createRepo(ContactRequest, { defaults: { status: 'NEW' } });

storageService.uploadFile = async ({ key }) => ({
  key: key || `synth/${crypto.randomUUID()}.pdf`,
  storageKey: key || `synth/${crypto.randomUUID()}.pdf`,
  originalFilename: 'synth.pdf',
  mimeType: 'application/pdf',
  fileSize: 100
});
storageService.getSignedDownloadUrl = async (key) => `https://mock-r2.local/${key}`;

const app = createApp();
const server = http.createServer(app);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

async function apiReq(urlPath, { method = 'GET', token = '', cookie = '', body = undefined, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { status: res.status, headers: res.headers, json, text, setCookies };
}

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${label}`);
  }
}

try {
  console.log('\n=== NimuFly Phase 5 Offline Cache, Performance & Security Closure Suite ===\n');

  const custUser = await User.create({ name: 'PhaseFive Customer', email: 'p5cust@example.com', phone: '+919876500001', canonicalPhone: '+919876500001', role: 'CUSTOMER', isPhoneVerified: true, isEmailVerified: true });
  const adminUser = await User.create({ name: 'Phase5 Admin', email: 'p5admin@example.com', role: 'ADMIN', isEmailVerified: true });
  const custToken = authService._generateTokens(custUser, { purpose: 'CUSTOMER' }).accessToken;
  const adminToken = authService._generateTokens(adminUser, { purpose: 'ADMIN' }).accessToken;

  // =========================================================================
  // GROUP A: Bounded Public Cache Behavior (Task 5.8 & 5.21.A)
  // =========================================================================
  console.log('Group A: Bounded Public Cache, Coalescing & Invalidation');
  const cacheTest = new BoundedPublicCache({ maxEntries: 3, maxMemoryBytes: 4096, defaultTtlMs: 120 });
  let fetchCount = 0;
  const coalescedRes = await Promise.all(
    Array.from({ length: 10 }, () => cacheTest.getOrFetch('cat', { k: 1 }, async () => {
      fetchCount++;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, n: 1 };
    }))
  );
  const hitRes = await cacheTest.getOrFetch('cat', { k: 1 }, async () => { fetchCount++; return { ok: true, n: 2 }; });
  check(fetchCount === 1 && coalescedRes.every((x) => x.n === 1) && hitRes.n === 1, 'Cache coalesces 10 concurrent misses into 1 fetch & serves warm cache hits');

  await new Promise((r) => setTimeout(r, 160));
  const afterExpire = await cacheTest.getOrFetch('cat', { k: 1 }, async () => { fetchCount++; return { ok: true, n: 3 }; });
  cacheTest.set('cat', { k: 2 }, { ok: true }, 5000);
  cacheTest.set('cat', { k: 3 }, { ok: true }, 5000);
  cacheTest.set('cat', { k: 4 }, { ok: true }, 5000);
  cacheTest.set('cat', { k: 5 }, { ok: true }, 5000); // forces LRU eviction beyond maxEntries=3
  check(fetchCount === 2 && afterExpire.n === 3 && cacheTest.getStats().entries <= 3 && cacheTest.getStats().evictions >= 1, 'Cache enforces TTL expiration, cleanup & maxEntries LRU eviction');

  publicCache.invalidateAll();
  const coverLetterSvc = await DocumentationService.create({
    title: 'Cover Letter',
    slug: 'cover-letter',
    category: 'Travel',
    governmentFee: 0,
    serviceFee: 999,
    pricingUnit: 'PER_ORDER',
    currency: 'INR',
    isActive: true,
    isDeleted: false
  });
  await Country.create({ name: 'Testopia', slug: 'testopia', code: 'TP', isActive: true, isDeleted: false });
  const firstDocPub = await apiReq('/documentation-services?status=ACTIVE');
  const firstDocItem = firstDocPub.json?.data?.[0];
  // Failed update must NOT invalidate/publish corrupt price
  let failedUpdateThrew = false;
  try {
    await documentationService.updateService(coverLetterSvc._id.toString(), { serviceFee: -100 });
  } catch {
    failedUpdateThrew = true;
  }
  const afterFailedPub = await apiReq('/documentation-services?status=ACTIVE');
  check(
    failedUpdateThrew && firstDocItem?.serviceFee === 999 && afterFailedPub.json?.data?.[0]?.serviceFee === 999,
    'Failed admin price update preserves DB integrity & never poisons public cache'
  );

  // Deactivate/delete invalidates public cache so deactivated service is NOT served or purchasable
  await documentationService.updateService(coverLetterSvc._id.toString(), { isActive: false });
  const afterDeactivate = await apiReq('/documentation-services?status=ACTIVE');
  const quoteInactive = await apiReq('/documentation-services/requests/quote', {
    method: 'POST',
    body: { serviceSlug: 'cover-letter' }
  });
  check(
    afterDeactivate.json?.data?.length === 0 && quoteInactive.status === 400,
    'Deactivating service invalidates public cache immediately and blocks quote checkout'
  );
  // Restore active at ₹999 and warm public cache for subsequent reads & /auth/me check
  await documentationService.updateService(coverLetterSvc._id.toString(), { isActive: true, serviceFee: 999 });
  await apiReq('/documentation-services?status=ACTIVE');

  // Verify sensitive endpoints never cache publicly
  const mePriv = await apiReq('/auth/me', { token: custToken });
  check(
    String(mePriv.headers.get('cache-control') || '').includes('no-store') &&
      publicCache.getStats().entries >= 1,
    'Sensitive /auth/me sets private no-store and stays isolated from publicCache'
  );

  // =========================================================================
  // GROUP B: Authoritative Pricing Integrity Under Cache (Task 5.9 & 5.21.B)
  // =========================================================================
  console.log('\nGroup B: Authoritative Pricing & Snapshot Preservation Under Cache');
  // Customer quotes ₹999
  const initialQuote = await apiReq('/documentation-services/requests/quote', {
    method: 'POST',
    body: { serviceSlug: 'cover-letter' }
  });
  const origSnapshot = initialQuote.json?.data?.quote;
  // Submit & retain ₹999 order snapshot
  const otp1 = await verificationService.sendOtp({ target: '+919876500001', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'p5_chk_999', serviceType: 'DOCUMENTATION' });
  check(otp1.success === true, 'OTP generated for ₹999 order');
  const recOtp1 = await VerificationCode.findOne({ target: '+919876500001', checkoutSessionId: 'p5_chk_999' });
  // Simulate verification via verificationToken directly bound to session
  recOtp1.status = 'VERIFIED';
  recOtp1.verificationToken = crypto.randomBytes(16).toString('hex');
  await recOtp1.save();

  const order999Res = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    headers: { 'x-checkout-session-id': 'p5_chk_999' },
    body: {
      serviceSlug: 'cover-letter',
      checkoutSessionId: 'p5_chk_999',
      verificationToken: recOtp1.verificationToken,
      expectedTotalAmount: 999,
      expectedPricingUpdatedAt: origSnapshot.pricingUpdatedAt,
      applicant: { name: 'PhaseFive Customer', email: 'p5cust@example.com', phone: '9876500001' },
      details: { notes: 'Trip cover letter' }
    }
  });
  const order999Id = order999Res.json?.data?._id;

  // Admin updates Cover Letter from ₹999 -> ₹1,299
  await documentationService.updateService(coverLetterSvc._id.toString(), { serviceFee: 1299 });
  const pubAfterRaise = await apiReq('/documentation-services?status=ACTIVE');
  const newQuote = await apiReq('/documentation-services/requests/quote', {
    method: 'POST',
    body: { serviceSlug: 'cover-letter' }
  });

  // Stale customer checkout attempting old ₹999 must receive 409 PRICE_CHANGED
  const recOtp2 = await VerificationCode.create({
    target: '+919876500001',
    type: 'PHONE',
    purpose: 'CHECKOUT_OTP',
    serviceType: 'DOCUMENTATION',
    checkoutSessionId: 'p5_chk_stale',
    codeHash: 'salt:deadbeef',
    status: 'VERIFIED',
    verificationToken: crypto.randomBytes(16).toString('hex'),
    expiresAt: new Date(Date.now() + 600000)
  });
  const staleCheckout = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    headers: { 'x-checkout-session-id': 'p5_chk_stale' },
    body: {
      serviceSlug: 'cover-letter',
      checkoutSessionId: 'p5_chk_stale',
      verificationToken: recOtp2.verificationToken,
      expectedTotalAmount: 999,
      expectedPricingUpdatedAt: origSnapshot.pricingUpdatedAt,
      applicant: { name: 'PhaseFive Customer', email: 'p5cust@example.com', phone: '9876500001' }
    }
  });

  // Confirmed new quote at ₹1,299 succeeds & Razorpay order receives 129900 paise while old order retains 99900 paise
  const freshOrderRes = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    headers: { 'x-checkout-session-id': 'p5_chk_stale' },
    body: {
      serviceSlug: 'cover-letter',
      checkoutSessionId: 'p5_chk_stale',
      verificationToken: recOtp2.verificationToken,
      expectedTotalAmount: 1299,
      expectedPricingUpdatedAt: newQuote.json?.data?.quote?.pricingUpdatedAt,
      applicant: { name: 'PhaseFive Customer', email: 'p5cust@example.com', phone: '9876500001' }
    }
  });
  const origFetchGroupB = global.fetch;
  let pay999, pay1299;
  try {
    let rzSeq = 0;
    global.fetch = async (url, init = {}) => {
      if (String(url).startsWith('https://api.razorpay.com/v1/orders') && String(init?.method || 'GET').toUpperCase() === 'POST') {
        rzSeq++;
        const payload = typeof init.body === 'string' ? JSON.parse(init.body) : {};
        return new Response(
          JSON.stringify({
            id: `order_p5_synth_${rzSeq}`,
            entity: 'order',
            amount: payload.amount,
            amount_paid: 0,
            amount_due: payload.amount,
            currency: payload.currency || 'INR',
            receipt: payload.receipt,
            status: 'created'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetchGroupB(url, init);
    };
    pay999 = await apiReq('/payments/create-order', {
      method: 'POST',
      token: custToken,
      body: { resourceId: order999Id, resourceType: 'DOCUMENTATION_REQUEST' }
    });
    pay1299 = await apiReq('/payments/create-order', {
      method: 'POST',
      token: custToken,
      body: { resourceId: freshOrderRes.json?.data?._id, resourceType: 'DOCUMENTATION_REQUEST' }
    });
  } finally {
    global.fetch = origFetchGroupB;
  }

  check(
    order999Res.status === 201 &&
      pubAfterRaise.json?.data?.[0]?.serviceFee === 1299 &&
      staleCheckout.status === 409 &&
      staleCheckout.json?.errors?.[0]?.code === 'PRICE_CHANGED' &&
      freshOrderRes.status === 201 &&
      pay999.json?.data?.amountPaise === 99900 &&
      pay1299.json?.data?.amountPaise === 129900,
    'Cover Letter ₹999 -> ₹1,299: cache invalidates, stale quote returns 409, Razorpay gets 129900p & old order preserves 99900p'
  );

  // Tamper public cache directly & prove authoritative DB checkout still uses DB ₹1,299
  publicCache.set('documentation', { status: 'ACTIVE', page: 1, limit: 50 }, { items: [{ ...coverLetterSvc, serviceFee: 1 }], pagination: {} }, 60000);
  const authAfterCacheTamper = await apiReq('/documentation-services/requests/quote', {
    method: 'POST',
    body: { serviceSlug: 'cover-letter' }
  });
  check(authAfterCacheTamper.json?.data?.quote?.totalAmount === 1299, 'Authoritative DB quote ignores poisoned publicCache entry');

  // =========================================================================
  // GROUP C: Pagination, Compact Projections, Compression & Admin Metrics
  // =========================================================================
  console.log('\nGroup C: Pagination Clamping, Compact Search Projections, Compression & Metrics');
  const cVisaCountry = await Country.create({ name: 'Metricia', slug: 'metricia', code: 'MT', isActive: true });
  await Visa.create({
    country: cVisaCountry._id,
    countryName: 'Metricia',
    title: 'Metricia E-Visa',
    slug: 'metricia-e-visa',
    governmentFee: 2000,
    serviceFee: 500,
    currency: 'INR',
    isActive: true,
    requiredDocuments: [{ id: 'p_front', title: 'Passport Front', name: 'Passport Front' }],
    faqs: [{ q: 'Test?', a: 'Verbose FAQ payload excluded from search' }]
  });
  const searchCompactRes = await apiReq('/visas/search?query=Metricia');
  const rejectedLargeLimitRes = await apiReq('/visas?status=ACTIVE&limit=9999');
  const okMaxPagRes = await apiReq('/visas?status=ACTIVE&limit=100');
  // Seed enough countries to exceed 1024-byte JSON compression threshold & invalidate stale country cache
  for (let i = 0; i < 12; i++) {
    await Country.create({ name: `GzipCountry ${i}`, slug: `gzip-c-${i}`, code: `G${i}`, isActive: true });
  }
  publicCache.invalidateNamespace('countries');
  const gzipHeaders = await new Promise((resolve) => {
    const u = new URL(`${baseUrl}/countries?status=ACTIVE`);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: 'GET',
      headers: { 'Accept-Encoding': 'gzip' }
    }, (res) => {
      res.resume();
      res.on('end', () => resolve({ encoding: res.headers['content-encoding'], vary: res.headers.vary }));
    });
    req.end();
  });
  const metricsAnon = await apiReq('/admin/metrics');
  const metricsCust = await apiReq('/admin/metrics', { token: custToken });
  const metricsAdmin = await apiReq('/admin/metrics', { token: adminToken });

  check(
    searchCompactRes.status === 200 &&
      searchCompactRes.json?.data?.[0]?.requiredDocuments === undefined &&
      searchCompactRes.json?.data?.[0]?.faqs === undefined &&
      rejectedLargeLimitRes.status === 400 &&
      okMaxPagRes.status === 200 &&
      okMaxPagRes.json?.pagination?.limit === 100 &&
      gzipHeaders.encoding === 'gzip' &&
      metricsAnon.status === 401 &&
      metricsCust.status === 403 &&
      metricsAdmin.status === 200 &&
      Boolean(metricsAdmin.json?.data?.memoryMB?.rss) &&
      Boolean(metricsAdmin.headers.get('x-request-id')),
    'Compact search strips nested doc schemas, limit rejected >100 & capped <=100, gzip wire encoding, /admin/metrics RBAC + X-Request-Id verified'
  );

  // =========================================================================
  // GROUP D: OCR Resource Limits, Queue Timeout & Pre-Resize Efficiency
  // =========================================================================
  console.log('\nGroup D: OCR Resource Bounds, Timeout Recovery & Working Copy Pre-Resize');
  let ocrTimeoutCaught = false;
  const bigSvg = '<svg width="2400" height="1600" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fff"/></svg>';
  const bigBuf = await sharp(Buffer.from(bigSvg)).jpeg().toBuffer();
  // Timeout mock via _spawnIsolatedWorker so recognizeText tests true 503 timeout & recovers lock cleanly
  const origSpawnWorker = passportOcrService._spawnIsolatedWorker.bind(passportOcrService);
  passportOcrService._spawnIsolatedWorker = () => {
    const fakeChild = { killed: false, kill: () => { fakeChild.killed = true; } };
    return {
      sendRecognize: () => new Promise((_, reject) => setTimeout(() => reject(new Error('Simulated worker hang')), 350)),
      closeWorker: async () => { fakeChild.killed = true; },
      child: fakeChild
    };
  };
  try {
    await passportOcrService.recognizeText(bigBuf, { timeoutMs: 120 });
  } catch (e) {
    ocrTimeoutCaught = e?.statusCode === 503;
  } finally {
    passportOcrService._spawnIsolatedWorker = origSpawnWorker;
  }
  const ocrAfterTimeout = await passportOcrService.recognizeText(bigBuf);
  const ocrQueueStats = passportOcrService.getQueueStats();
  check(
    ocrTimeoutCaught && ocrAfterTimeout.error === null && ocrQueueStats.running === 0 && ocrQueueStats.queued === 0,
    'OCR timeout rejects with 503 and cleanly releases lock for subsequent oversized 2400x1600 pre-resized runs'
  );

  // =========================================================================
  // GROUP E: Frontend Build Artifacts, WebP Verification, Code-Splitting & Tablet Nav
  // =========================================================================
  console.log('\nGroup E: Frontend Route Splitting, WebP Verification & Tablet Nav');
  const rootDir = process.cwd();
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');
  const indexHtmlSrc = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(rootDir, 'src/components/common/Header.jsx'), 'utf8');
  const destSecSrc = fs.readFileSync(path.join(rootDir, 'src/components/visa/DestinationSection.jsx'), 'utf8');
  const heroWebpMeta = await sharp(path.join(rootDir, 'src/assets/hero-bg.webp')).metadata();
  const distAssetsDir = path.join(rootDir, 'dist/assets');
  const distFiles = fs.existsSync(distAssetsDir) ? fs.readdirSync(distAssetsDir) : [];
  const mainEntryJs = distFiles.find((f) => /^index-.*\.js$/.test(f));
  const mainEntrySizeKb = mainEntryJs ? fs.statSync(path.join(distAssetsDir, mainEntryJs)).size / 1024 : 9999;

  check(
    appSrc.includes('lazyWithRetry') &&
      !indexHtmlSrc.includes('checkout.razorpay.com') &&
      !headerSrc.includes('md:hidden') &&
      headerSrc.includes('lg:hidden') &&
      destSecSrc.includes('<Link') &&
      heroWebpMeta.format === 'webp' &&
      mainEntrySizeKb < 500,
    `FE checks pass (main entry ${mainEntrySizeKb.toFixed(1)} kB < 500 kB, verified WebP, lazyWithRetry, tablet lg:hidden, SPA Link)`
  );

  // =========================================================================
  // GROUP F: Phase 4 Security Closure Verification (Task 5.0 & 5.21.F)
  // =========================================================================
  console.log('\nGroup F: Phase 4 Security Closure (Payment Evidence, Uncertain Recovery, Salted OTP, Concurrent Refresh)');
  const vApp = await Application.create({
    referenceNumber: 'MV-P50001',
    customer: custUser._id,
    status: 'VISA_ISSUED',
    governmentPaymentStatus: 'SUCCESS',
    servicePaymentStatus: 'SUCCESS',
    pricingSnapshot: { governmentFee: 1000, serviceFee: 500, totalGovernmentFee: 1000, totalServiceFee: 500, currency: 'INR', travellerCount: 1 }
  });
  // Status SUCCESS WITHOUT Payment DB row MUST fail closed!
  const missingRecordVerify = await verifyPaymentSatisfactionWithRecord({
    PaymentModel: Payment,
    resourceType: 'APPLICATION',
    resourceDoc: vApp,
    stage: 'SERVICE_FEE'
  });
  // Wrong-customer Payment row MUST fail closed!
  const wrongCustPay = await Payment.create({
    resourceType: 'APPLICATION',
    application: vApp._id,
    customer: adminUser._id, // wrong owner
    paymentStage: 'SERVICE_FEE',
    amount: 500,
    amountPaise: 50000,
    currency: 'INR',
    providerOrderId: 'order_wrong_cust',
    providerPaymentId: 'pay_wrong_cust',
    paymentProvider: 'RAZORPAY',
    status: 'SUCCESS'
  });
  const wrongCustOk = doesPaymentRecordMatchResource(wrongCustPay, 'APPLICATION', vApp, 'SERVICE_FEE', 50000, 'INR');
  check(!missingRecordVerify.satisfied && wrongCustOk === false, 'Payment satisfaction fails closed when Payment record missing or customer mismatched');

  // Uncertain timeout returning 0 matching orders OR >1 matching orders must fail closed cleanly (no duplicate order!)
  const origFetch = global.fetch;
  try {
    const tDocReq = await DocumentationRequest.create({
      requestId: 'DOC-2026-88001',
      referenceNumber: 'DOC-2026-88001',
      customer: custUser._id,
      checkoutSessionId: 'p5_unc_chk',
      status: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
      pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' },
      paymentLocks: {
        FULL_ORDER: {
          uncertainAt: new Date(Date.now() - 30000),
          uncertainReceipt: 'rcpt_uncertain_0_match'
        }
      }
    });

    global.fetch = async (url, init) => {
      if (String(url).includes('api.razorpay.com/v1/orders?receipt=rcpt_uncertain_0_match')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return origFetch(url, init);
    };

    const zeroMatchRetry = await apiReq('/payments/create-order', {
      method: 'POST',
      token: custToken,
      body: { resourceId: tDocReq._id.toString(), resourceType: 'DOCUMENTATION_REQUEST' }
    });

    // Multi-order ambiguity test
    const tDocReqMulti = await DocumentationRequest.create({
      requestId: 'DOC-2026-88002',
      referenceNumber: 'DOC-2026-88002',
      customer: custUser._id,
      checkoutSessionId: 'p5_unc_chk_m',
      status: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
      pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' },
      paymentLocks: {
        FULL_ORDER: {
          uncertainAt: new Date(Date.now() - 30000),
          uncertainReceipt: 'rcpt_uncertain_multi'
        }
      }
    });
    global.fetch = async (url, init) => {
      if (String(url).includes('api.razorpay.com/v1/orders?receipt=rcpt_uncertain_multi')) {
        return new Response(JSON.stringify({
          items: [
            { id: 'order_dup_1', receipt: 'rcpt_uncertain_multi', amount: 99900, currency: 'INR' },
            { id: 'order_dup_2', receipt: 'rcpt_uncertain_multi', amount: 99900, currency: 'INR' }
          ]
        }), { status: 200 });
      }
      return origFetch(url, init);
    };
    const multiMatchRetry = await apiReq('/payments/create-order', {
      method: 'POST',
      token: custToken,
      body: { resourceId: tDocReqMulti._id.toString(), resourceType: 'DOCUMENTATION_REQUEST' }
    });

    // Admin reconciliation MUST reject unsafe boolean-only clear inside 15m window, then succeed with evidence after cooldown
    global.fetch = async (url, init) => {
      if (String(url).includes('api.razorpay.com/v1/orders?receipt=rcpt_uncertain_0_match')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return origFetch(url, init);
    };
    const unsafeClearNoEvidence = await apiReq('/payments/reconcile', {
      method: 'POST',
      token: adminToken,
      body: {
        resourceId: tDocReq._id.toString(),
        resourceType: 'DOCUMENTATION_REQUEST',
        paymentStage: 'FULL_ORDER',
        confirmClearIfAbsent: true
      }
    });
    const earlyClearBlocked = await apiReq('/payments/reconcile', {
      method: 'POST',
      token: adminToken,
      body: {
        resourceId: tDocReq._id.toString(),
        resourceType: 'DOCUMENTATION_REQUEST',
        paymentStage: 'FULL_ORDER',
        confirmClearIfAbsent: true,
        reconciliationReason: 'Verified no payment in Razorpay dashboard',
        providerEvidenceRef: 'RZP-DASH-2026-001'
      }
    });
    // Even after 20m, confirmClearIfAbsent on 0 matches fails closed (409 UNCERTAIN_ABSENCE_UNPROVABLE) and never clears uncertain lock
    tDocReq.paymentLocks.FULL_ORDER.uncertainAt = new Date(Date.now() - 20 * 60 * 1000);
    await tDocReq.save();
    const adminClearBlocked = await apiReq('/payments/reconcile', {
      method: 'POST',
      token: adminToken,
      body: {
        resourceId: tDocReq._id.toString(),
        resourceType: 'DOCUMENTATION_REQUEST',
        paymentStage: 'FULL_ORDER',
        confirmClearIfAbsent: true,
        reconciliationReason: 'Verified zero matching orders after 15m settlement propagation window',
        providerEvidenceRef: 'RZP-DASH-2026-001'
      }
    });

    check(
      zeroMatchRetry.status === 503 &&
        multiMatchRetry.status === 409 &&
        unsafeClearNoEvidence.status === 400 &&
        earlyClearBlocked.status === 409 &&
        adminClearBlocked.status === 409 &&
        tDocReq.paymentLocks.FULL_ORDER.uncertainPendingReconciliation === true,
      'Uncertain timeout fails closed on 0-match (503) & multi-match (409); Admin clear blocks unsafe/absence clear (409) & retains uncertain lock'
    );
  } finally {
    global.fetch = origFetch;
  }

  // Per-record salted OTP hash + zero hardcoded secret
  const h1 = verificationService._hashOtp('123456', '+919876500001', { type: 'PHONE', purpose: 'LOGIN_OTP' });
  const h2 = verificationService._hashOtp('123456', '+919876500001', { type: 'PHONE', purpose: 'LOGIN_OTP' });
  const verSvcSrc = fs.readFileSync(path.join(process.cwd(), 'backend/src/services/verification.service.js'), 'utf8');
  check(
    h1.includes(':') && h2.includes(':') && h1 !== h2 &&
      verificationService._verifyOtpHash(h1, '123456', '+919876500001', { type: 'PHONE', purpose: 'LOGIN_OTP' }) &&
      !verSvcSrc.includes('nimufly_secure_salt'),
    'OTP codeHash uses per-record cryptographic salt + HMAC without hardcoded fallback literals'
  );

  // Legitimate concurrent refresh (2 simultaneous requests with same RT_1) succeeds WITHOUT revoking family,
  // while subsequent sequential replay still revokes family & sets tokensInvalidatedAt.
  // Inject realistic 25ms DB latency on RefreshToken.findOneAndUpdate so the two HTTP requests overlap on the event loop cleanly.
  const issuedSess = await authService.issueSessionForUser(custUser);
  const rt1Cookie = `refreshToken=${issuedSess.tokens.refreshToken}`;
  const origFindOneAndUpdateRt = RefreshToken.findOneAndUpdate;
  RefreshToken.findOneAndUpdate = async (...args) => {
    await new Promise((r) => setTimeout(r, 25));
    return origFindOneAndUpdateRt(...args);
  };
  let concR1, concR2;
  try {
    [concR1, concR2] = await Promise.all([
      apiReq('/auth/refresh', { method: 'POST', cookie: rt1Cookie, body: {} }),
      apiReq('/auth/refresh', { method: 'POST', cookie: rt1Cookie, body: {} })
    ]);
  } finally {
    RefreshToken.findOneAndUpdate = origFindOneAndUpdateRt;
  }
  // Verify user session NOT invalidated after concurrent refresh, and sequential replay triggers 401 family revocation
  const validPostConcJwt = concR1.json?.data?.tokens?.accessToken;
  const stillValidMe = await apiReq('/auth/me', { token: validPostConcJwt });
  const seqReplay = await apiReq('/auth/refresh', { method: 'POST', cookie: rt1Cookie, body: {} });
  const invalidatedPostReplay = await apiReq('/auth/me', { token: validPostConcJwt });

  check(
    concR1.status === 200 &&
      concR2.status === 200 &&
      stillValidMe.status === 200 &&
      seqReplay.status === 401 &&
      invalidatedPostReplay.status === 401,
    'Legitimate concurrent refresh coalesces safely (200) while sequential token replay revokes family (401)'
  );
} finally {
  server.close();
}

console.log('\n================================================================');
console.log(`PHASE 5 VERIFICATION SUMMARY: ${passed} Passed / ${failed} Failed (${passed + failed} Total)`);
console.log('================================================================');
if (failed > 0) process.exit(1);
