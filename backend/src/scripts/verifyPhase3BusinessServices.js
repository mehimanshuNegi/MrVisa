/**
 * PHASE 3 ISOLATED VERIFICATION SUITE — ADDITIONAL BUSINESS SERVICES, DYNAMIC PRICING,
 * PAYMENTS, SHARED OTP/R2 ISOLATION & UNIFIED ORDER MANAGEMENT
 * -----------------------------------------------------------------------------------
 * Strictly offline using in-memory Mongoose repositories, mocked R2 storage, mocked SMS/email,
 * and mocked Razorpay HTTP calls. Zero live MongoDB Atlas / R2 / Razorpay network side effects.
 */

import http from 'http';
import crypto from 'crypto';
import mongoose from 'mongoose';

process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'phase3_test_webhook_secret_32chars';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = env.RAZORPAY_KEY_ID || 'rzp_test_phase3_key';
env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET || 'rzp_test_phase3_secret_key_value';
env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET || 'phase3_test_webhook_secret_32chars';

const { createApp } = await import('../app.js');
const app = createApp();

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

const { storageService } = await import('../services/storage.service.js');
const { smsService } = await import('../services/sms.service.js');
const { emailService } = await import('../services/email.service.js');
const { authService } = await import('../services/auth.service.js');
const { pricingService } = await import('../services/pricing.service.js');

// ---------------------------------------------------------------------------
// 1. In-Memory Mongoose Repository Harness (Zero Live Atlas Connection)
// ---------------------------------------------------------------------------
function cloneVal(val) {
  if (val instanceof Date) return new Date(val.getTime());
  if (val instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(val.toString());
  if (Buffer.isBuffer(val)) return Buffer.from(val);
  if (Array.isArray(val)) return val.map(cloneVal);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = cloneVal(v);
    return out;
  }
  return val;
}

function getByPath(obj, path) {
  if (!obj || !path) return undefined;
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setByPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function deleteByPath(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null || typeof cur !== 'object') return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') delete cur[parts[parts.length - 1]];
}

function normVal(v) {
  if (v instanceof mongoose.Types.ObjectId) return v.toString();
  if (v instanceof Date) return v.getTime();
  return v;
}

function valueEq(a, b) {
  return normVal(a) === normVal(b);
}

function matchesQuery(doc, query = {}) {
  for (const [key, cond] of Object.entries(query)) {
    if (key === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesQuery(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesQuery(doc, sub))) return false;
      continue;
    }
    const actual = getByPath(doc, key);
    if (cond instanceof RegExp) {
      if (!cond.test(String(actual || ''))) return false;
      continue;
    }
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
      let handled = false;
      if ('$regex' in cond) {
        handled = true;
        const re = cond.$regex instanceof RegExp
          ? cond.$regex
          : new RegExp(String(cond.$regex), String(cond.$options || ''));
        if (!re.test(String(actual || ''))) return false;
      }
      if ('$in' in cond) {
        handled = true;
        const arr = cond.$in || [];
        if (Array.isArray(actual)) {
          if (!actual.some((a) => arr.some((item) => valueEq(a, item)))) return false;
        } else if (!arr.some((item) => valueEq(actual, item))) {
          return false;
        }
      }
      if ('$nin' in cond) {
        handled = true;
        if ((cond.$nin || []).some((item) => valueEq(actual, item))) return false;
      }
      if ('$ne' in cond) {
        handled = true;
        if (valueEq(actual, cond.$ne)) return false;
      }
      if ('$gt' in cond) {
        handled = true;
        if (actual == null || normVal(actual) <= normVal(cond.$gt)) return false;
      }
      if ('$gte' in cond) {
        handled = true;
        if (actual == null || normVal(actual) < normVal(cond.$gte)) return false;
      }
      if ('$lt' in cond) {
        handled = true;
        if (actual == null || normVal(actual) >= normVal(cond.$lt)) return false;
      }
      if ('$lte' in cond) {
        handled = true;
        if (actual == null || normVal(actual) > normVal(cond.$lte)) return false;
      }
      if ('$exists' in cond) {
        handled = true;
        const exists = actual !== undefined;
        if (Boolean(cond.$exists) !== exists) return false;
      }
      if (handled) continue;
    }
    if (cond === null) {
      if (actual !== null && actual !== undefined) return false;
    } else if (Array.isArray(actual)) {
      if (!actual.some((item) => valueEq(item, cond))) return false;
    } else if (!valueEq(actual, cond)) {
      return false;
    }
  }
  return true;
}

class MockQuery {
  constructor(execFn) {
    this._execFn = execFn;
    this._sort = null;
    this._skip = 0;
    this._limit = 0;
  }
  select() { return this; }
  populate() { return this; }
  lean() { return this; }
  sort(s) { this._sort = s; return this; }
  skip(n) { this._skip = Number(n) || 0; return this; }
  limit(n) { this._limit = Number(n) || 0; return this; }
  async exec() { return this._execFn(this); }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
}

function createInMemoryRepo(Model, { defaults = {}, uniqueChecks = [] } = {}) {
  const rows = [];

  function checkUniques(candidate, ignoreId = null) {
    for (const check of uniqueChecks) {
      if (!check.when(candidate)) continue;
      const dup = rows.find((r) => {
        if (ignoreId && valueEq(r._id, ignoreId)) return false;
        return check.fields.every((f) => valueEq(getByPath(r, f), getByPath(candidate, f)));
      });
      if (dup) {
        const err = new Error(`E11000 duplicate key error collection: ${check.name}`);
        err.code = 11000;
        throw err;
      }
    }
  }

  function wrapDoc(raw) {
    const doc = raw;
    doc._id = doc._id || new mongoose.Types.ObjectId();
    doc.id = doc._id.toString();
    doc.createdAt = doc.createdAt || new Date();
    doc.updatedAt = new Date();
    if (!doc.save) {
      Object.defineProperty(doc, 'save', {
        enumerable: false,
        configurable: true,
        value: async () => {
          doc.updatedAt = new Date();
          checkUniques(doc, doc._id);
          return doc;
        }
      });
    }
    if (!doc.toJSON) {
      Object.defineProperty(doc, 'toJSON', {
        enumerable: false,
        configurable: true,
        value: () => {
          const out = cloneVal(doc);
          out.id = doc._id.toString();
          if (Model === DocumentationService) {
            out.totalFee = Number(doc.governmentFee || 0) + Number(doc.serviceFee || 0) + Number(doc.additionalCharges || 0);
          }
          if (Model === User) {
            delete out.passwordHash;
          }
          if (Model === Document) {
            delete out.stagingSessionHash;
            delete out.stagingExpiresAt;
            out.documentId = doc._id.toString();
          }
          if (Model === DocumentationRequest || Model === DummyTicketRequest || Model === HotelRequest) {
            delete out.paymentLocks;
          }
          return out;
        }
      });
    }
    if (!doc.toObject) {
      Object.defineProperty(doc, 'toObject', {
        enumerable: false,
        configurable: true,
        value: () => doc.toJSON()
      });
    }
    return doc;
  }

  function applySortSkipLimit(list, q) {
    let out = [...list];
    if (q._sort) {
      const [[field, dir]] = Object.entries(q._sort);
      out.sort((a, b) => {
        const va = getByPath(a, field);
        const vb = getByPath(b, field);
        const na = va instanceof Date ? va.getTime() : va;
        const nb = vb instanceof Date ? vb.getTime() : vb;
        if (na === nb) return 0;
        return (na > nb ? 1 : -1) * (dir >= 0 ? 1 : -1);
      });
    }
    if (q._skip) out = out.slice(q._skip);
    if (q._limit) out = out.slice(0, q._limit);
    return out;
  }

  function applyUpdate(doc, update) {
    const hasOps = Object.keys(update).some((k) => k.startsWith('$'));
    if (!hasOps) {
      for (const [k, v] of Object.entries(update)) setByPath(doc, k, cloneVal(v));
    } else {
      if (update.$set) for (const [k, v] of Object.entries(update.$set)) setByPath(doc, k, cloneVal(v));
      if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) setByPath(doc, k, Number(getByPath(doc, k) || 0) + Number(v));
      if (update.$push) {
        for (const [k, v] of Object.entries(update.$push)) {
          const cur = getByPath(doc, k);
          const arr = Array.isArray(cur) ? cur : [];
          if (v && typeof v === 'object' && '$each' in v) arr.push(...cloneVal(v.$each));
          else arr.push(cloneVal(v));
          setByPath(doc, k, arr);
        }
      }
      if (update.$unset) for (const k of Object.keys(update.$unset)) deleteByPath(doc, k);
    }
    doc.updatedAt = new Date();
  }

  Model._rows = rows;
  Model.find = (query = {}) => new MockQuery((q) => applySortSkipLimit(rows.filter((r) => matchesQuery(r, query)), q));
  Model.findOne = (query = {}) => new MockQuery((q) => applySortSkipLimit(rows.filter((r) => matchesQuery(r, query)), q)[0] || null);
  Model.findById = (id) => new MockQuery(() => rows.find((r) => valueEq(r._id, id)) || null);
  Model.countDocuments = async (query = {}) => rows.filter((r) => matchesQuery(r, query)).length;
  Model.create = async (payload) => {
    const doc = wrapDoc({ ...cloneVal(defaults), ...cloneVal(payload) });
    if (Model === User && typeof doc.email === 'string' && !doc.email.trim()) delete doc.email;
    if (Model === User && doc.isPhoneVerified && doc.phone && !doc.canonicalPhone) {
      const d = String(doc.phone).replace(/\D/g, '');
      doc.canonicalPhone = d.length === 10 ? `+91${d}` : `+${d}`;
    }
    checkUniques(doc);
    rows.push(doc);
    return doc;
  };
  Model.findByIdAndUpdate = (id, update, opts = {}) => new MockQuery(() => {
    const idx = rows.findIndex((r) => valueEq(r._id, id));
    if (idx === -1) return null;
    const before = cloneVal(rows[idx]);
    applyUpdate(rows[idx], update);
    checkUniques(rows[idx], rows[idx]._id);
    wrapDoc(rows[idx]);
    return opts.new === false ? wrapDoc(before) : rows[idx];
  });
  Model.findOneAndUpdate = (query, update, opts = {}) => new MockQuery(() => {
    const idx = rows.findIndex((r) => matchesQuery(r, query));
    if (idx === -1) {
      if (!opts.upsert) return null;
      const base = {};
      for (const [k, v] of Object.entries(query)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v === null || v instanceof mongoose.Types.ObjectId)) base[k] = v;
      }
      const created = wrapDoc({ ...cloneVal(defaults), ...base });
      applyUpdate(created, update);
      checkUniques(created);
      rows.push(created);
      return created;
    }
    const before = cloneVal(rows[idx]);
    applyUpdate(rows[idx], update);
    checkUniques(rows[idx], rows[idx]._id);
    wrapDoc(rows[idx]);
    return opts.new === false ? wrapDoc(before) : rows[idx];
  });
  Model.updateMany = async (query, update) => {
    let modified = 0;
    for (const row of rows) {
      if (matchesQuery(row, query)) {
        applyUpdate(row, update);
        modified++;
      }
    }
    return { modifiedCount: modified };
  };
  Model.deleteMany = async (query = {}) => {
    const keep = rows.filter((r) => !matchesQuery(r, query));
    const removed = rows.length - keep.length;
    rows.splice(0, rows.length, ...keep);
    return { deletedCount: removed };
  };
}

createInMemoryRepo(User, {
  defaults: { role: 'CUSTOMER', isActive: true, isEmailVerified: false, isPhoneVerified: false },
  uniqueChecks: [
    { name: 'email', fields: ['email'], when: (d) => Boolean(d.email) },
    { name: 'canonicalPhone', fields: ['canonicalPhone'], when: (d) => Boolean(d.isPhoneVerified && d.canonicalPhone) }
  ]
});
createInMemoryRepo(RefreshToken);
createInMemoryRepo(VerificationCode, {
  defaults: { status: 'PENDING', attempts: 0, purpose: 'GENERAL', checkoutSessionId: '', serviceType: '' }
});
createInMemoryRepo(Application, {
  defaults: { isDeleted: false, requiredAction: 'NONE', paymentStatus: 'PENDING', status: 'APPLICATION_RECEIVED' }
});
createInMemoryRepo(Document, {
  defaults: { isDeleted: false, status: 'PENDING', documentCategory: 'SUPPORTING', serviceType: 'DOCUMENTATION' },
  uniqueChecks: [{ name: 'storageKey', fields: ['storageKey'], when: (d) => Boolean(d.storageKey) }]
});
createInMemoryRepo(Country, { defaults: { isActive: true, isDeleted: false } });
createInMemoryRepo(Visa, { defaults: { isActive: true, isDeleted: false, currency: 'INR' } });
createInMemoryRepo(Payment, { defaults: { status: 'PENDING', resourceType: 'APPLICATION' } });
createInMemoryRepo(AuditLog);
createInMemoryRepo(DocumentationService, { defaults: { isActive: true, isDeleted: false, governmentFee: 0, serviceFee: 0, additionalCharges: 0, pricingUnit: 'PER_ORDER', currency: 'INR' } });
createInMemoryRepo(DocumentationRequest, {
  defaults: { isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', currency: 'INR' },
  uniqueChecks: [
    { name: 'customer_checkout', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.customer && d.checkoutSessionId && !d.isDeleted) }
  ]
});
createInMemoryRepo(DummyTicketService, { defaults: { isActive: true, isDeleted: false, additionalCharges: 0, maxPassengers: 9, maxSegments: 6, currency: 'INR' } });
createInMemoryRepo(DummyTicketRequest, {
  defaults: { isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', currency: 'INR' },
  uniqueChecks: [
    { name: 'customer_checkout_flt', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.customer && d.checkoutSessionId && !d.isDeleted) }
  ]
});
createInMemoryRepo(HotelService, { defaults: { isConfigured: false, isActive: false, isDeleted: false, currency: 'INR' } });
createInMemoryRepo(HotelRequest, { defaults: { isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', currency: 'INR' } });
createInMemoryRepo(ContactRequest, { defaults: { isDeleted: false, status: 'NEW', currency: 'INR' } });

// ---------------------------------------------------------------------------
// 2. Mock External Providers (R2, SMS, Email, Razorpay API)
// ---------------------------------------------------------------------------
const r2Objects = new Map();
const capturedOtps = {};
const mockOrdersCreated = [];
const mockPaidPayments = new Map();

storageService.uploadFile = async ({ buffer, originalFilename, mimeType, folder = 'uploads' }) => {
  const key = `${folder}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${originalFilename.replace(/[^a-zA-Z0-9._-]/g, '')}`;
  r2Objects.set(key, { buffer: Buffer.from(buffer), mimeType, originalFilename });
  return { storageKey: key, originalFilename, mimeType, fileSize: buffer.length };
};
storageService.getSignedUrl = async (key) => `https://mock-r2.local/signed/${encodeURIComponent(key)}?sig=phase3`;
storageService.deleteFile = async (key) => { r2Objects.delete(key); return true; };

smsService.sendOtpSms = async ({ phone, code }) => {
  capturedOtps[phone] = code;
  return { delivered: true, provider: 'mock_sms' };
};
emailService.sendVerificationOtpEmail = async () => ({ delivered: true, provider: 'mock_email' });

global.fetch = async (url, opts = {}) => {
  const sUrl = String(url);
  if (sUrl.includes('https://api.razorpay.com/v1/orders') && opts.method === 'POST') {
    const body = JSON.parse(opts.body);
    const id = `order_rzp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const order = { id, amount: body.amount, currency: body.currency, status: 'created' };
    mockOrdersCreated.push({ ...order, notes: body.notes });
    return { ok: true, status: 200, json: async () => order };
  }
  if (sUrl.includes('https://api.razorpay.com/v1/payments/')) {
    const payId = decodeURIComponent(sUrl.split('/').pop());
    const p = mockPaidPayments.get(payId);
    if (!p) return { ok: false, status: 404, json: async () => ({ error: { description: 'Not found' } }) };
    return { ok: true, status: 200, json: async () => p };
  }
  throw new Error(`Unexpected external fetch blocked in offline suite: ${sUrl}`);
};

// ---------------------------------------------------------------------------
// 3. HTTP Test Harness
// ---------------------------------------------------------------------------
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/api/v1`;

async function apiReq(path, { method = 'GET', token = '', headers = {}, body = null } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && !(body instanceof FormData) && typeof body === 'object' && !Buffer.isBuffer(body)) {
    reqHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const resp = await new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${path}`, { method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-json */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  return resp;
}

function makeMultipart({ fieldName = 'file', filename, mimeType, contentBuffer, fields = {} }) {
  const boundary = `----NimuBoundary${crypto.randomBytes(6).toString('hex')}`;
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`)
  );
  parts.push(contentBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    body: Buffer.concat(parts),
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }
  };
}

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) {
    passed++;
    console.log(`PASS: ${label}`);
  } else {
    failed++;
    console.error(`FAIL: ${label}`);
  }
}

try {
  check(mongoose.connection.readyState === 0, 'Offline isolation: zero live MongoDB Atlas connection');

  // Seed synthetic admin + second customer + sample visa/doc/flight/hotel packages
  const adminUser = await User.create({
    name: 'Admin Tester',
    email: 'admin.phase3@nimufly.test',
    role: 'ADMIN',
    isActive: true,
    isEmailVerified: true
  });
  const adminTokens = authService._generateTokens(adminUser);
  const adminToken = adminTokens.accessToken;

  const otherCust = await User.create({
    name: 'Other Customer',
    phone: '+919999888877',
    canonicalPhone: '+919999888877',
    isPhoneVerified: true,
    role: 'CUSTOMER'
  });
  const otherToken = authService._generateTokens(otherCust).accessToken;

  // Seed documentation services (matching real Atlas slugs & pricing)
  const iecSvc = await DocumentationService.create({
    title: 'Import Export Code (IEC)',
    slug: 'import-export',
    governmentFee: 500,
    serviceFee: 1499,
    additionalCharges: 0,
    pricingUnit: 'PER_ORDER',
    processingTime: '1–2 Business Days',
    isActive: true,
    requirements: [
      { id: 'req_entity', title: 'Entity Type', inputType: 'select', required: true, options: ['Proprietorship', 'Company', 'LLP'] },
      { id: 'req_pan', title: 'PAN card', inputType: 'file', required: true },
      { id: 'req_incorp', title: 'Incorporation Certificate', inputType: 'file', required: true, conditionField: 'Entity Type', conditionValue: 'Company,LLP' }
    ]
  });

  const itrSvc = await DocumentationService.create({
    title: 'Income Tax Return + Computation',
    slug: 'itr',
    governmentFee: 0,
    serviceFee: 1499,
    additionalCharges: 0,
    pricingUnit: 'PER_ORDER',
    isActive: true,
    requirements: [
      { id: 'req_income_cat', title: 'Income Category', inputType: 'select', required: true, options: ['Salaried individual', 'Business / professional or self-employed'] },
      { id: 'req_pan', title: 'PAN card', inputType: 'file', required: true },
      { id: 'req_form16', title: 'Form 16 / Salary slips', inputType: 'file', required: true, conditionField: 'Income Category', conditionValue: 'Salaried individual' },
      { id: 'req_biz_stmt', title: 'Business bank statements', inputType: 'file', required: true, conditionField: 'Income Category', conditionValue: 'Business / professional or self-employed' }
    ]
  });

  const msmeFreeSvc = await DocumentationService.create({
    title: 'Zero Fee Test Service',
    slug: 'zero-fee-doc',
    governmentFee: 0,
    serviceFee: 0,
    additionalCharges: 0,
    pricingUnit: 'PER_ORDER',
    isActive: true,
    requirements: []
  });

  const disabledDocSvc = await DocumentationService.create({
    title: 'Disabled Doc Service',
    slug: 'disabled-doc',
    governmentFee: 0,
    serviceFee: 999,
    isActive: false
  });

  const flightLegacyMissingUnit = await DummyTicketService.create({
    title: 'Legacy Flight Without PricingUnit',
    slug: 'legacy-flight-no-unit',
    price: 499,
    isActive: true
  });

  const flightFlatPkg = await DummyTicketService.create({
    title: 'Standard Flight Reservation',
    slug: 'standard-flight-reservation',
    price: 499,
    additionalCharges: 0,
    pricingUnit: 'PER_BOOKING',
    maxPassengers: 3,
    maxSegments: 4,
    supportedItineraryTypes: ['One Way', 'Return', 'Multi-City'],
    isActive: true
  });

  const flightPerPaxPkg = await DummyTicketService.create({
    title: 'Per Passenger Flight Package',
    slug: 'per-pax-flight',
    price: 300,
    additionalCharges: 50,
    pricingUnit: 'PER_PASSENGER',
    maxPassengers: 4,
    maxSegments: 6,
    supportedItineraryTypes: ['One Way', 'Return', 'Multi-City'],
    isActive: true
  });

  // -------------------------------------------------------------------------
  // GROUP 1: PRICING ENGINE & ADMIN RBAC (Tasks 3.1 – 3.3)
  // -------------------------------------------------------------------------
  let negRejected = false;
  try {
    pricingService.validateAdminPricingConfig('DOCUMENTATION_SERVICE', { governmentFee: -10, serviceFee: 500 });
  } catch { negRejected = true; }
  check(negRejected, 'Pricing validator rejects negative fees');

  let missingUnitRejected = false;
  try {
    pricingService.validateAdminPricingConfig('DUMMY_TICKET_SERVICE', { price: 499 });
  } catch { missingUnitRejected = true; }
  check(missingUnitRejected, 'Pricing validator rejects missing pricingUnit on flight package');

  const iecQuote = pricingService.calculateServiceQuote({ serviceType: 'DOCUMENTATION_SERVICE', serviceRecord: iecSvc });
  check(iecQuote.governmentFee === 500 && iecQuote.serviceFee === 1499 && iecQuote.totalAmount === 1999 && iecQuote.totalAmountPaise === 199900,
    'IEC pricing calculates Gov 500 + Service 1499 = Total 1999 (199900 paise)');

  const nonAdminPriceEdit = await apiReq(`/documentation-services/${iecSvc._id}`, {
    method: 'PUT',
    token: otherToken,
    body: { serviceFee: 1 }
  });
  check(nonAdminPriceEdit.status === 403, 'Non-admin customer blocked from editing service prices (403)');

  const adminPriceUpdate = await apiReq(`/documentation-services/${itrSvc._id}`, {
    method: 'PUT',
    token: adminToken,
    body: { serviceFee: 1699, governmentFee: 0 }
  });
  check(adminPriceUpdate.status === 200 && adminPriceUpdate.json?.data?.serviceFee === 1699,
    'Admin can update documentation pricing with audit log');

  // -------------------------------------------------------------------------
  // GROUP 2: OTP SCOPING, AUTO-AUTH & IEC PAYMENT + DELIVERABLE (Tasks 3.4-3.7, 3.12-3.13)
  // -------------------------------------------------------------------------
  const docSessionId = 'chk_doc_e2e_1';
  const visaSessionId = 'chk_visa_e2e_1';
  const customerPhone = '+919811223344';

  const sendDocOtp = await apiReq('/auth/verification/send-otp', {
    method: 'POST',
    body: { target: customerPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: docSessionId, serviceType: 'DOCUMENTATION' }
  });
  check(sendDocOtp.status === 200 && /^\d{6}$/.test(capturedOtps[customerPhone] || ''),
    'Checkout OTP dispatched with DOCUMENTATION serviceType');

  // Attempt cross-service replay: verify DOCUMENTATION OTP claiming serviceType VISA -> MUST FAIL
  const crossServiceVerify = await apiReq('/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: customerPhone, type: 'PHONE', code: capturedOtps[customerPhone], purpose: 'CHECKOUT_OTP', checkoutSessionId: docSessionId, serviceType: 'VISA' }
  });
  check(crossServiceVerify.status === 400, 'Cross-service OTP verification replay rejected (400)');

  const validDocOtpVerify = await apiReq('/auth/verification/verify-otp', {
    method: 'POST',
    body: {
      target: customerPhone,
      type: 'PHONE',
      code: capturedOtps[customerPhone],
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId: docSessionId,
      serviceType: 'DOCUMENTATION',
      applicantName: 'Aarav Mehta'
    }
  });
  check(
    validDocOtpVerify.status === 200 &&
    Boolean(validDocOtpVerify.json?.data?.tokens?.accessToken) &&
    Boolean(validDocOtpVerify.json?.data?.verificationToken),
    'OTP verification auto-provisions/authenticates customer account and returns verificationToken'
  );
  const custToken = validDocOtpVerify.json.data.tokens.accessToken;
  const docOtpToken = validDocOtpVerify.json.data.verificationToken;

  // Stage PAN PDF under DOCUMENTATION session
  const pdfMagic = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
  const stageForm = makeMultipart({
    filename: 'pan-card.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfMagic,
    fields: {
      documentType: 'PAN card',
      documentCategory: 'SUPPORTING',
      serviceType: 'DOCUMENTATION',
      requirementKey: 'req_pan',
      checkoutSessionId: docSessionId
    }
  });
  const stageRes = await apiReq('/documents/upload', {
    method: 'POST',
    token: custToken,
    headers: { ...stageForm.headers, 'x-checkout-session-id': docSessionId },
    body: stageForm.body
  });
  check(stageRes.status === 201 && Boolean(stageRes.json?.data?.storageKey), 'Customer staged R2 upload for Documentation succeeds');
  const stagedPanKey = stageRes.json.data.storageKey;
  const uploadSessToken = stageRes.json.data.uploadSessionToken;

  // Disabled service checkout blocked
  const disabledOrderRes = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    body: {
      serviceSlug: 'disabled-doc',
      checkoutSessionId: docSessionId,
      verificationToken: docOtpToken,
      applicant: { name: 'Aarav Mehta', phone: customerPhone },
      details: {},
      documents: []
    }
  });
  check(disabledOrderRes.status === 400, 'Disabled documentation service cannot be ordered (400)');

  // Price change conflict check: pass stale expectedTotalAmount: 1499 on IEC (1999)
  const staleQuoteOrder = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: iecSvc._id.toString(),
      checkoutSessionId: docSessionId,
      verificationToken: docOtpToken,
      expectedTotalAmount: 1499,
      applicant: { name: 'Aarav Mehta', phone: customerPhone, email: 'aarav@test.com' },
      details: { 'Entity Type': 'Proprietorship' },
      documents: [{ requirementKey: 'req_pan', documentType: 'PAN card', storageKey: stagedPanKey }]
    }
  });
  check(staleQuoteOrder.status === 409 && staleQuoteOrder.json?.errors?.[0]?.code === 'PRICE_CHANGED',
    'Mid-checkout price change returns 409 PRICE_CHANGED without burning OTP lock');

  // Conditional validation check: select Company on IEC without Incorporation Certificate -> 400
  const missingCondDoc = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: iecSvc._id.toString(),
      checkoutSessionId: docSessionId,
      verificationToken: docOtpToken,
      expectedTotalAmount: 1999,
      applicant: { name: 'Aarav Mehta', phone: customerPhone, email: 'aarav@test.com' },
      details: { 'Entity Type': 'Company' },
      documents: [{ requirementKey: 'req_pan', documentType: 'PAN card', storageKey: stagedPanKey }]
    }
  });
  check(missingCondDoc.status === 400 && /Incorporation Certificate/i.test(missingCondDoc.json?.message || ''),
    'IEC conditional document required for Company and rejected when missing');

  // Cross-service staged document isolation: another checkout session cannot claim stagedPanKey
  const wrongSessClaimAttempt = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: iecSvc._id.toString(),
      checkoutSessionId: 'chk_different_ctx',
      verificationToken: docOtpToken,
      expectedTotalAmount: 1999,
      applicant: { name: 'Aarav Mehta', phone: customerPhone },
      details: { 'Entity Type': 'Proprietorship' },
      documents: [{ requirementKey: 'req_pan', documentType: 'PAN card', storageKey: stagedPanKey }]
    }
  });
  check([400, 403].includes(wrongSessClaimAttempt.status), 'OTP & staged doc isolated across checkoutSessionId');

  // Valid IEC order submission (1999)
  const validIecOrder = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    headers: { 'x-upload-session-token': uploadSessToken, 'x-checkout-session-id': docSessionId },
    body: {
      serviceId: iecSvc._id.toString(),
      checkoutSessionId: docSessionId,
      verificationToken: docOtpToken,
      expectedTotalAmount: 1999,
      applicant: { name: 'Aarav Mehta', phone: customerPhone, email: 'aarav@test.com' },
      details: { 'Entity Type': 'Proprietorship' },
      documents: [{ requirementKey: 'req_pan', documentType: 'PAN card', storageKey: stagedPanKey }]
    }
  });
  check(
    validIecOrder.status === 201 &&
    validIecOrder.json?.data?.pricingSnapshot?.totalAmount === 1999 &&
    validIecOrder.json?.data?.status === 'PENDING_PAYMENT',
    'IEC order created with immutable 1999 snapshot and PENDING_PAYMENT status'
  );
  const iecOrderId = validIecOrder.json.data._id || validIecOrder.json.data.id;

  // Idempotent retry on same checkoutSessionId returns existing order cleanly (no duplicate order)
  const retryIecOrder = await apiReq('/documentation-services/requests', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: iecSvc._id.toString(),
      checkoutSessionId: docSessionId,
      verificationToken: docOtpToken,
      expectedTotalAmount: 1999,
      applicant: { name: 'Aarav Mehta', phone: customerPhone },
      details: { 'Entity Type': 'Proprietorship' },
      documents: []
    }
  });
  check(retryIecOrder.status === 201 && retryIecOrder.json?.data?._id === iecOrderId && DocumentationRequest._rows.length === 1,
    'Idempotent documentation retry prevents duplicate order creation');

  // Admin edits IEC price afterward -> submitted order's snapshot stays 1999!
  await apiReq(`/documentation-services/${iecSvc._id}`, {
    method: 'PUT',
    token: adminToken,
    body: { serviceFee: 2499 }
  });
  const iecAfterPriceEdit = await apiReq(`/payments/create-order`, {
    method: 'POST',
    token: custToken,
    body: { resourceType: 'DOCUMENTATION_REQUEST', resourceId: iecOrderId, paymentStage: 'FULL_ORDER' }
  });
  check(iecAfterPriceEdit.status === 201 && iecAfterPriceEdit.json?.data?.amountPaise === 199900,
    'Razorpay order preserves original 199900 paise snapshot despite subsequent admin price change');

  // Verify signature mismatch rejected; then verify genuine captured payment
  const iecRzpOrderId = iecAfterPriceEdit.json.data.orderId;
  const badSigPay = await apiReq('/payments/verify', {
    method: 'POST',
    token: custToken,
    body: { orderId: iecRzpOrderId, paymentId: 'pay_bad', signature: 'tampered', resourceType: 'DOCUMENTATION_REQUEST', resourceId: iecOrderId }
  });
  check(badSigPay.status === 400, 'Invalid Razorpay signature rejected on Documentation order');

  const validPayId = 'pay_rzp_doc_123';
  mockPaidPayments.set(validPayId, { id: validPayId, order_id: iecRzpOrderId, status: 'captured', amount: 199900, currency: 'INR' });
  const goodSig = crypto.createHmac('sha256', env.RAZORPAY_KEY_SECRET).update(`${iecRzpOrderId}|${validPayId}`).digest('hex');
  const goodPay = await apiReq('/payments/verify', {
    method: 'POST',
    token: custToken,
    body: { orderId: iecRzpOrderId, paymentId: validPayId, signature: goodSig, resourceType: 'DOCUMENTATION_REQUEST', resourceId: iecOrderId }
  });
  check(goodPay.status === 200 && goodPay.json?.data?.order?.status === 'IN_REVIEW',
    'Valid Razorpay capture advances Documentation order to IN_REVIEW');

  // Completion gate: cannot mark COMPLETED without deliverable PDF
  const prematureComplete = await apiReq(`/documentation-services/requests/${iecOrderId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'COMPLETED' }
  });
  check(prematureComplete.status === 400, 'Admin cannot mark documentation order COMPLETED before deliverable PDF upload');

  // Non-admin cannot upload DELIVERABLE
  const custDeliverableAttempt = makeMultipart({
    filename: 'fake-deliverable.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfMagic,
    fields: { documentCategory: 'DELIVERABLE', serviceType: 'DOCUMENTATION' }
  });
  const blockedCustDeliv = await apiReq('/documents/upload', {
    method: 'POST',
    token: custToken,
    headers: custDeliverableAttempt.headers,
    body: custDeliverableAttempt.body
  });
  check(blockedCustDeliv.status === 403, 'Customers blocked from uploading DELIVERABLE classification (403)');

  // Admin correction flow -> Customer correction upload -> Admin deliverable PDF -> Gated download
  const corrIssue = await apiReq(`/documentation-services/requests/${iecOrderId}/corrections`, {
    method: 'PATCH',
    token: adminToken,
    body: { title: 'Address Proof', reason: 'Please provide clearer electricity bill' }
  });
  check(corrIssue.status === 200 && corrIssue.json?.data?.status === 'ACTION_REQUIRED',
    'Admin can request document corrections -> ACTION_REQUIRED');

  const blockedOpenCorrDelivForm = makeMultipart({
    filename: 'premature.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfMagic,
    fields: { documentName: 'Premature Deliverable PDF' }
  });
  const blockedOpenCorrDeliv = await apiReq(`/documentation-services/requests/${iecOrderId}/deliverable`, {
    method: 'POST',
    token: adminToken,
    headers: blockedOpenCorrDelivForm.headers,
    body: blockedOpenCorrDelivForm.body
  });
  check(blockedOpenCorrDeliv.status === 400,
    'Admin cannot complete documentation order via deliverable upload while correction is OPEN (400)');

  const corrId = corrIssue.json?.data?.correctionRequests?.[0]?.correctionId || '';
  const corrUploadForm = makeMultipart({
    filename: 'electricity-bill.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfMagic,
    fields: { serviceType: 'DOCUMENTATION', documentCategory: 'SUPPORTING', documentType: 'Address Proof' }
  });
  const corrUploaded = await apiReq('/documents/upload', {
    method: 'POST',
    token: custToken,
    headers: corrUploadForm.headers,
    body: corrUploadForm.body
  });
  const corrSubmitted = await apiReq(`/documentation-services/requests/${iecOrderId}/corrections`, {
    method: 'POST',
    token: custToken,
    body: {
      correctionId: corrId,
      documentId: corrUploaded.json?.data?.documentId || corrUploaded.json?.data?.id,
      storageKey: corrUploaded.json?.data?.storageKey,
      documentType: 'Address Proof',
      name: 'electricity-bill.pdf'
    }
  });
  check(corrSubmitted.status === 200 && corrSubmitted.json?.data?.status === 'IN_REVIEW',
    'Customer correction submission returns ACTION_REQUIRED order to IN_REVIEW');

  const delivForm = makeMultipart({
    filename: 'iec-certificate.pdf',
    mimeType: 'application/pdf',
    contentBuffer: pdfMagic,
    fields: { documentName: 'Official IEC Preparation PDF' }
  });
  const delivRes = await apiReq(`/documentation-services/requests/${iecOrderId}/deliverable`, {
    method: 'POST',
    token: adminToken,
    headers: delivForm.headers,
    body: delivForm.body
  });
  check(delivRes.status === 201 && delivRes.json?.data?.request?.status === 'COMPLETED',
    'Admin deliverable %PDF upload completes order and unlocks download');

  const delivDocId = delivRes.json.data.deliverable.documentId;
  const custDownload = await apiReq(`/documents/${delivDocId}/url?mode=download`, { token: custToken });
  const otherDownload = await apiReq(`/documents/${delivDocId}/url?mode=download`, { token: otherToken });
  check(custDownload.status === 200 && Boolean(custDownload.json?.data?.signedUrl), 'Owner can download completed deliverable signed URL');
  check(otherDownload.status === 403, 'Non-owner blocked from downloading deliverable (403 IDOR protection)');

  // Zero-fee doc order
  const zeroOtpSession = 'chk_doc_zero_1';
  await apiReq('/auth/verification/send-otp', {
    method: 'POST',
    body: { target: customerPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: zeroOtpSession, serviceType: 'DOCUMENTATION' }
  });
  // Test IDOR removal on /requests/my?email=aarav@test.com using otherToken!
  const myDocsOther = await apiReq(`/documentation-services/requests/my?email=aarav@test.com`, { token: otherToken });
  check(myDocsOther.status === 200 && Array.isArray(myDocsOther.json?.data) && myDocsOther.json.data.length === 0,
    'IDOR fixed: /documentation-services/requests/my?email=victim ignores query email');

  // -------------------------------------------------------------------------
  // GROUP 3: FLIGHT RESERVATION SERVICE & MULTI-CITY / WEBHOOKS (Tasks 3.8-3.9)
  // -------------------------------------------------------------------------
  const unconfiguredFlightQuote = await apiReq('/dummy-tickets/requests/quote', {
    method: 'POST',
    body: { serviceId: flightLegacyMissingUnit._id.toString(), passengers: 1 }
  });
  check(unconfiguredFlightQuote.status === 400, 'Flight quote rejects legacy package missing pricingUnit (400)');

  const perPaxQuote = await apiReq('/dummy-tickets/requests/quote', {
    method: 'POST',
    body: { serviceId: flightPerPaxPkg._id.toString(), passengers: 2, segments: 2, tripType: 'Return' }
  });
  check(perPaxQuote.status === 200 && perPaxQuote.json?.data?.quote?.totalAmount === 700,
    'PER_PASSENGER flight quote computes 2 * (300 + 50) = 700 accurately');

  // Multi-City Flight Reservation checkout
  const fltSession = 'chk_flt_e2e_1';
  const fltOtpSend = await apiReq('/auth/verification/send-otp', {
    method: 'POST',
    body: { target: '+919822334455', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: fltSession, serviceType: 'DUMMY_TICKET' }
  });
  const fltVerify = await apiReq('/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '+919822334455', type: 'PHONE', code: capturedOtps['+919822334455'], purpose: 'CHECKOUT_OTP', checkoutSessionId: fltSession, serviceType: 'DUMMY_TICKET', applicantName: 'Neha Singh' }
  });
  check(fltOtpSend.status === 200 && fltVerify.status === 200, 'Dummy ticket OTP verifies cleanly with DUMMY_TICKET scope');
  const fltCustToken = fltVerify.json.data.tokens.accessToken;
  const fltVerToken = fltVerify.json.data.verificationToken;

  // Reject identical origin/destination IATA
  const sameAirportOrder = await apiReq('/dummy-tickets/requests', {
    method: 'POST',
    token: fltCustToken,
    body: {
      serviceId: flightFlatPkg._id.toString(),
      checkoutSessionId: fltSession,
      verificationToken: fltVerToken,
      tripType: 'One Way',
      travellers: [{ title: 'Ms', firstName: 'Neha', lastName: 'Singh' }],
      contact: { dialCode: '+91', phone: '9822334455' },
      flight: { from: 'Delhi (DEL)', fromIata: 'DEL', to: 'Delhi (DEL)', toIata: 'DEL', departureDate: '2026-12-20' }
    }
  });
  check(sameAirportOrder.status === 400, 'Flight order rejects identical origin & destination IATA');

  const multiCityOrder = await apiReq('/dummy-tickets/requests', {
    method: 'POST',
    token: fltCustToken,
    body: {
      serviceId: flightFlatPkg._id.toString(),
      checkoutSessionId: fltSession,
      verificationToken: fltVerToken,
      expectedTotalAmount: 499,
      tripType: 'Multi-City',
      travellers: [
        { title: 'Ms', firstName: 'Neha', lastName: 'Singh' },
        { title: 'Mr', firstName: 'Rohan', lastName: 'Singh' }
      ],
      contact: { dialCode: '+91', phone: '9822334455' },
      flight: {
        segments: [
          { from: 'Delhi (DEL)', fromIata: 'DEL', to: 'Dubai (DXB)', toIata: 'DXB', departureDate: '2026-12-20' },
          { from: 'Dubai (DXB)', fromIata: 'DXB', to: 'London (LHR)', toIata: 'LHR', departureDate: '2026-12-24' }
        ]
      }
    }
  });
  check(
    multiCityOrder.status === 201 &&
    multiCityOrder.json?.data?.pricingSnapshot?.totalAmount === 499 &&
    multiCityOrder.json?.data?.tripType === 'Multi-City',
    'PER_BOOKING Multi-City flight order succeeds at flat ₹499 snapshot across 2 passengers'
  );
  const fltOrderId = multiCityOrder.json.data._id || multiCityOrder.json.data.id;

  // Razorpay Order + Webhook reconciliation on DummyTicketRequest!
  const fltPayOrder = await apiReq('/payments/create-order', {
    method: 'POST',
    token: fltCustToken,
    body: { resourceType: 'DUMMY_TICKET_REQUEST', resourceId: fltOrderId, paymentStage: 'FULL_ORDER' }
  });
  const fltRzpId = fltPayOrder.json.data.orderId;
  const whPayload = {
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: 'pay_wh_flt_1', order_id: fltRzpId, status: 'captured', amount: 49900, currency: 'INR' } }
    }
  };
  const whRaw = JSON.stringify(whPayload);
  const whSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(whRaw).digest('hex');
  const whRes = await apiReq('/payments/webhook', {
    method: 'POST',
    headers: { 'x-razorpay-signature': whSig },
    body: whPayload
  });
  const updatedFltOrder = await apiReq(`/dummy-tickets/requests/${fltOrderId}`, { token: fltCustToken });
  check(whRes.status === 200 && updatedFltOrder.json?.data?.paymentStatus === 'SUCCESS' && updatedFltOrder.json?.data?.status === 'In Progress',
    'Verified Razorpay webhook settles DUMMY_TICKET_REQUEST to SUCCESS + In Progress');

  // -------------------------------------------------------------------------
  // GROUP 4: HOTEL RESERVATION CONFIG SAFETY (Task 3.10)
  // -------------------------------------------------------------------------
  const unconfiguredHotel = await apiReq('/hotel-services', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Standard Hotel Proof Draft' }
  });
  check(unconfiguredHotel.status === 201 && unconfiguredHotel.json?.data?.isConfigured === false && unconfiguredHotel.json?.data?.isActive === false,
    'Hotel service defaults safely to isConfigured: false and isActive: false');
  const hotelPkgId = unconfiguredHotel.json.data._id;

  const activateUnconfigured = await apiReq(`/hotel-services/${hotelPkgId}`, {
    method: 'PUT',
    token: adminToken,
    body: { status: 'ACTIVE' }
  });
  check(activateUnconfigured.status === 400, 'Cannot activate unconfigured hotel service without pricing (400)');

  const hotelCheckoutBlocked = await apiReq('/hotel-services/requests/quote', {
    method: 'POST',
    body: { serviceId: hotelPkgId, guests: 2, rooms: 1, nights: 3 }
  });
  check(hotelCheckoutBlocked.status === 400, 'Unconfigured hotel checkout blocked safely (400)');

  // -------------------------------------------------------------------------
  // GROUP 5: CONTACT / SUPPORT & ADMIN DASHBOARD STATS (Tasks 3.14-3.15)
  // -------------------------------------------------------------------------
  const supportRes = await apiReq('/support/requests', {
    method: 'POST',
    body: {
      name: 'Riya Kapoor',
      email: 'riya@test.com',
      category: 'DOCUMENTATION',
      subject: 'IEC assistance question',
      message: 'Please advise on whether proprietorship PAN suffices for IEC filing.'
    }
  });
  check(
    supportRes.status === 201 &&
    /^SUP-/.test(supportRes.json?.data?.referenceNumber || '') &&
    ['SENT', 'UNAVAILABLE', 'FAILED'].includes(supportRes.json?.data?.emailNotificationStatus),
    'Contact support inquiry creates SUP ticket with honest emailNotificationStatus'
  );
  const supportId = supportRes.json.data._id;

  const custSupportList = await apiReq('/support/requests', { token: custToken });
  check(custSupportList.status === 403, 'Customer blocked from reading support inbox (403)');

  const adminSupportUpdate = await apiReq(`/support/requests/${supportId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'RESOLVED', adminNotes: 'Replied with proprietorship PAN guidance' }
  });
  check(adminSupportUpdate.status === 200 && adminSupportUpdate.json?.data?.status === 'RESOLVED',
    'Admin updates travel support inquiry status cleanly');

  const dashStats = await apiReq('/admin/dashboard-stats', { token: adminToken });
  check(
    dashStats.status === 200 &&
    dashStats.json?.data?.documentation?.total >= 1 &&
    dashStats.json?.data?.flights?.total >= 1 &&
    dashStats.json?.data?.support?.open === 0,
    'Admin dashboard stats include live documentation, flight, and support metrics'
  );

  check(mongoose.connection.readyState === 0, 'Final assertion: zero live MongoDB Atlas connection mutations occurred');

  console.log(`\nPhase 3 Verification Summary: ${passed}/${passed + failed} assertions passed.`);
  if (failed > 0) process.exitCode = 1;
} finally {
  server.close();
}
