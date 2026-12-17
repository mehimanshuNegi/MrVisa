/**
 * PHASE 2 ISOLATED VERIFICATION SUITE — CORE VISA APPLICATION, PROCESSING, PAYMENT & DELIVERY WORKFLOW
 * ---------------------------------------------------------------------------------------------------
 * Verifies Task 2.1 through Task 2.12 strictly offline using in-memory Mongoose model repositories,
 * mocked R2 storage Map, mocked SMS/email providers, and mocked Razorpay HTTP calls.
 * Asserts zero live MongoDB Atlas connection mutations (mongoose.connection.readyState === 0).
 */

import http from 'http';
import crypto from 'crypto';
import mongoose from 'mongoose';

process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'phase2_test_webhook_secret_32chars';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = env.RAZORPAY_KEY_ID || 'rzp_test_phase2_key';
env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET || 'rzp_test_phase2_secret_key_value';
env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET || 'phase2_test_webhook_secret_32chars';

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
const { default: Feedback } = await import('../models/Feedback.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { storageService } = await import('../services/storage.service.js');
const { smsService } = await import('../services/sms.service.js');
const { emailService } = await import('../services/email.service.js');
const { paymentService } = await import('../services/payment.service.js');
const { authService } = await import('../services/auth.service.js');
const { sanitizeApplicationForCustomer } = await import('../utils/sanitize.js');

// ---------------------------------------------------------------------------
// 1. In-Memory Mongoose Model Repository Harness (Zero Live Atlas Connection)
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
  if (cur && typeof cur === 'object') {
    delete cur[parts[parts.length - 1]];
  }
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

function createInMemoryRepo(Model, { defaults = {}, uniqueChecks = [], populateResolver = null } = {}) {
  const rows = [];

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
          if (Model === User) {
            delete out.passwordHash;
            delete out.emailVerificationTokenHash;
            delete out.emailVerificationExpiresAt;
            delete out.passwordResetTokenHash;
            delete out.passwordResetExpiresAt;
          }
          if (Model === Document) {
            delete out.stagingSessionHash;
            delete out.stagingExpiresAt;
            out.documentId = doc._id.toString();
          }
          if (Model === Application) {
            delete out.paymentLocks;
          }
          return out;
        }
      });
    }
    if (Model === User && !doc.comparePassword) {
      Object.defineProperty(doc, 'comparePassword', {
        enumerable: false,
        configurable: true,
        value: async (candidate) => Boolean(doc.passwordHash && candidate === doc.passwordHash)
      });
    }
    if (populateResolver) populateResolver(doc);
    return doc;
  }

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
        err.keyPattern = Object.fromEntries(check.fields.map((f) => [f, 1]));
        throw err;
      }
    }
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
      if (update.$set) {
        for (const [k, v] of Object.entries(update.$set)) setByPath(doc, k, cloneVal(v));
      }
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
          setByPath(doc, k, Number(getByPath(doc, k) || 0) + Number(v));
        }
      }
      if (update.$push) {
        for (const [k, v] of Object.entries(update.$push)) {
          const cur = getByPath(doc, k);
          const arr = Array.isArray(cur) ? cur : [];
          if (v && typeof v === 'object' && '$each' in v) {
            arr.push(...cloneVal(v.$each));
          } else {
            arr.push(cloneVal(v));
          }
          setByPath(doc, k, arr);
        }
      }
      if (update.$unset) {
        for (const k of Object.keys(update.$unset)) deleteByPath(doc, k);
      }
    }
    doc.updatedAt = new Date();
  }

  Model._rows = rows;
  Model.find = (query = {}) => new MockQuery((q) => {
    const matched = rows.filter((r) => matchesQuery(r, query));
    const list = applySortSkipLimit(matched, q);
    if (populateResolver) list.forEach(populateResolver);
    return list;
  });
  Model.findOne = (query = {}) => new MockQuery((q) => {
    const matched = applySortSkipLimit(rows.filter((r) => matchesQuery(r, query)), q);
    if (matched[0] && populateResolver) populateResolver(matched[0]);
    return matched[0] || null;
  });
  Model.findById = (id) => new MockQuery(() => {
    const found = rows.find((r) => valueEq(r._id, id)) || null;
    if (found && populateResolver) populateResolver(found);
    return found;
  });
  Model.countDocuments = async (query = {}) => rows.filter((r) => matchesQuery(r, query)).length;
  Model.create = async (payload) => {
    const doc = wrapDoc({ ...cloneVal(defaults), ...cloneVal(payload) });
    if (Model === User && typeof doc.email === 'string' && !doc.email.trim()) delete doc.email;
    if (Model === User && typeof doc.phone === 'string' && !doc.phone.trim()) delete doc.phone;
    if (Model === User) {
      if (doc.isPhoneVerified && doc.phone && !doc.canonicalPhone) {
        const digits = String(doc.phone).replace(/\D/g, '');
        doc.canonicalPhone = digits.length === 10 ? `+91${digits}` : (digits ? `+${digits}` : undefined);
      } else if (!doc.isPhoneVerified) {
        delete doc.canonicalPhone;
      }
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
        if (!k.startsWith('$') && (typeof v !== 'object' || v === null || v instanceof mongoose.Types.ObjectId)) {
          base[k] = v;
        }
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
  Model.updateOne = async (query, update) => {
    for (const r of rows) {
      if (matchesQuery(r, query)) {
        applyUpdate(r, update);
        return { modifiedCount: 1 };
      }
    }
    return { modifiedCount: 0 };
  };
  Model.updateMany = async (query, update) => {
    let modified = 0;
    for (const r of rows) {
      if (matchesQuery(r, query)) {
        applyUpdate(r, update);
        modified++;
      }
    }
    return { modifiedCount: modified };
  };
  Model.deleteMany = async (query) => {
    let deleted = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (matchesQuery(rows[i], query)) {
        rows.splice(i, 1);
        deleted++;
      }
    }
    return { deletedCount: deleted };
  };
}

createInMemoryRepo(User, {
  defaults: { role: 'CUSTOMER', isActive: true, isEmailVerified: false, isPhoneVerified: false, authProvider: 'local' },
  uniqueChecks: [
    { name: 'email_unique_sparse_v2', fields: ['email'], when: (d) => Boolean(d.email) },
    { name: 'canonical_verified_phone_unique', fields: ['canonicalPhone'], when: (d) => d.isPhoneVerified === true && Boolean(d.canonicalPhone) }
  ]
});
createInMemoryRepo(RefreshToken, { defaults: { isRevoked: false } });
createInMemoryRepo(VerificationCode, {
  defaults: { status: 'PENDING', attempts: 0, purpose: 'GENERAL', checkoutSessionId: '' },
  uniqueChecks: [
    {
      name: 'otp_active_context_unique',
      fields: ['target', 'type', 'purpose', 'checkoutSessionId'],
      when: (d) => ['PENDING', 'VERIFIED', 'FINALIZING'].includes(d.status)
    }
  ]
});
createInMemoryRepo(Country, { defaults: { isActive: true, isDeleted: false } });
createInMemoryRepo(Visa, {
  defaults: { isActive: true, isDeleted: false, currency: 'INR' },
  populateResolver: (v) => {
    if (v.country && !(typeof v.country === 'object' && v.country.name)) {
      const c = Country._rows.find((row) => valueEq(row._id, v.country));
      if (c) v.country = c;
    }
  }
});
createInMemoryRepo(Application, {
  defaults: { isDeleted: false, status: 'APPLICATION_RECEIVED', paymentStatus: 'PENDING', governmentPaymentStatus: 'PENDING', servicePaymentStatus: 'PENDING', timeline: [], correctionRequests: [], paymentLocks: {} },
  uniqueChecks: [
    { name: 'referenceNumber_1', fields: ['referenceNumber'], when: (d) => Boolean(d.referenceNumber) },
    { name: 'customer_checkoutSession_unique', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.customer) && Boolean(d.checkoutSessionId) && d.isDeleted === false }
  ],
  populateResolver: (a) => {
    if (a.customer && !(typeof a.customer === 'object' && a.customer.role)) {
      const u = User._rows.find((row) => valueEq(row._id, a.customer));
      if (u) a.customer = u;
    }
    if (a.visa && !(typeof a.visa === 'object' && a.visa.title)) {
      const v = Visa._rows.find((row) => valueEq(row._id, a.visa));
      if (v) a.visa = v;
    }
    if (a.country && !(typeof a.country === 'object' && a.country.name)) {
      const c = Country._rows.find((row) => valueEq(row._id, a.country));
      if (c) a.country = c;
    }
    a.documents = Document._rows.filter((d) => valueEq(d.application, a._id) && !d.isDeleted);
  }
});
createInMemoryRepo(Document, {
  defaults: { isDeleted: false, status: 'PENDING', documentCategory: 'TRAVELLER' },
  uniqueChecks: [{ name: 'storageKey_1', fields: ['storageKey'], when: (d) => Boolean(d.storageKey) }]
});
createInMemoryRepo(Payment, {
  defaults: { status: 'PENDING', currency: 'INR' },
  uniqueChecks: [{ name: 'providerOrderId_1', fields: ['providerOrderId'], when: (d) => Boolean(d.providerOrderId) }]
});
createInMemoryRepo(Feedback, { defaults: {} });
createInMemoryRepo(AuditLog, { defaults: {} });

// ---------------------------------------------------------------------------
// 2. Mock External Services (R2, SMS, Email, Razorpay API)
// ---------------------------------------------------------------------------
const r2Store = new Map();
const sentOtpCodes = new Map();

storageService.uploadFile = async ({ buffer, originalFilename, mimeType, folder = 'documents' }) => {
  const key = `${folder}/${crypto.randomUUID()}_${originalFilename || 'file.bin'}`;
  r2Store.set(key, { buffer: Buffer.from(buffer), originalFilename, mimeType });
  return { storageKey: key, originalFilename, mimeType, fileSize: buffer.length };
};
storageService.deleteFile = async (key) => {
  r2Store.delete(key);
  return { deleted: true };
};
storageService.getSignedUrl = async (key) => `https://mock-r2.local/signed/${encodeURIComponent(key)}?sig=mock`;
storageService.getObjectStream = async (key) => {
  const item = r2Store.get(key);
  if (!item) throw new Error('Object not found in mock R2');
  const { Readable } = await import('stream');
  return { stream: Readable.from(item.buffer), contentType: item.mimeType, contentLength: item.buffer.length };
};
smsService.sendOtpSms = async ({ phone, code }) => {
  sentOtpCodes.set(phone, code);
  return { delivered: true, provider: 'mock-sms' };
};
emailService.sendVerificationEmail = async () => ({ delivered: true });
emailService.sendVerificationOtpEmail = async ({ email, code }) => {
  sentOtpCodes.set(email, code);
  return { delivered: true };
};
emailService.sendPasswordResetEmail = async () => ({ delivered: true });

let rzpOrderCounter = 500;
let orderFetchHook = null;
const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, options = {}) => {
  const urlStr = String(url);
  if (urlStr === 'https://api.razorpay.com/v1/orders') {
    if (orderFetchHook) {
      const custom = await orderFetchHook(urlStr, options);
      if (custom) return custom;
    }
    const body = JSON.parse(options.body);
    rzpOrderCounter++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: `order_rzp_p2_${rzpOrderCounter}`,
        amount: body.amount,
        currency: body.currency || 'INR',
        receipt: body.receipt
      })
    };
  }
  if (urlStr.startsWith('https://api.razorpay.com/v1/payments/')) {
    const payId = urlStr.split('/').pop();
    const pendingPay = Payment._rows.slice().reverse().find((p) => p.status !== 'FAILED') || {};
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: payId,
        status: 'captured',
        order_id: pendingPay.providerOrderId,
        amount: pendingPay.amountPaise || Math.round((pendingPay.amount || 0) * 100),
        currency: 'INR',
        method: 'upi'
      })
    };
  }
  return originalFetch(url, options);
};

// ---------------------------------------------------------------------------
// 3. Test Assertion & HTTP Helpers
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;

function check(cond, name, detail = '') {
  if (cond) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    console.error(`  \x1b[31m✗ FAIL:\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52]);
const PDF_MAGIC = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');

function signRazorpay(orderId, paymentId) {
  return crypto.createHmac('sha256', env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
}

function makeUploadForm(fileField, bytes, filename, mimeType, fields = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null) form.append(k, String(v));
  }
  form.append(fileField, new Blob([bytes], { type: mimeType }), filename);
  return form;
}

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function apiReq(path, { method = 'GET', token = null, headers = {}, body = undefined } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await originalFetch(`${baseUrl}${path}`, {
      method,
      headers: finalHeaders,
      body: payload,
      signal: AbortSignal.timeout(3000)
    });
  } catch (err) {
    throw new Error(`HTTP request failed/timed out on ${method} ${path}: ${err.message}`);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

async function issueCheckoutOtpAndSession({ phone, name, email, checkoutSessionId, token = null }) {
  await apiReq('/api/v1/auth/verification/send-otp', {
    method: 'POST',
    token,
    body: { target: phone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId }
  });
  const code = sentOtpCodes.get(`+91${phone}`);
  const verifyRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token,
    body: { target: phone, type: 'PHONE', code, purpose: 'CHECKOUT_OTP', checkoutSessionId, applicantName: name, email }
  });
  return {
    verificationToken: verifyRes.json?.data?.verificationToken,
    accessToken: verifyRes.json?.data?.tokens?.accessToken || token,
    user: verifyRes.json?.data?.user
  };
}

async function stageDoc({ checkoutSessionId, uploadSessionToken = '', token = null, bytes = PNG_MAGIC, filename = 'doc.png', mimeType = 'image/png', documentType, travellerId = 'trav_1', documentCategory = 'TRAVELLER', requirementKey = '' }) {
  const hdrs = { 'x-checkout-session-id': checkoutSessionId };
  if (uploadSessionToken) hdrs['x-upload-session-token'] = uploadSessionToken;
  const res = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    token,
    headers: hdrs,
    body: makeUploadForm('file', bytes, filename, mimeType, {
      documentType,
      travellerId,
      documentCategory,
      requirementKey,
      checkoutSessionId
    })
  });
  return res.json?.data;
}

// ---------------------------------------------------------------------------
// 4. Seed Mock Catalogue (Isolated In-Memory Only)
// ---------------------------------------------------------------------------
const adminUser = await User.create({
  name: 'Phase2 Admin',
  email: 'p2admin@nimufly.local',
  passwordHash: 'AdminPass123!',
  role: 'SUPER_ADMIN',
  isEmailVerified: true,
  isActive: true
});
const adminSession = await authService.login({ email: 'p2admin@nimufly.local', password: 'AdminPass123!' });
const adminToken = adminSession.tokens.accessToken;

const otherCustomer = await User.create({
  name: 'Other Customer',
  email: 'other-p2@nimufly.local',
  phone: '+919800112233',
  isPhoneVerified: true,
  authProvider: 'phone'
});
const otherToken = (await authService.issueSessionForUser(otherCustomer)).tokens.accessToken;

const singaporeCountry = await Country.create({
  name: 'Singapore',
  slug: 'singapore',
  flag: '🇸🇬',
  isActive: true
});

// Visa A: Normal Paid Multi-Traveller Visa with Shared Doc & Conditional Refusal Doc
const normalVisa = await Visa.create({
  country: singaporeCountry._id,
  title: 'Singapore 30-Day Tourist eVisa',
  displayName: 'Singapore 30-Day Tourist eVisa',
  slug: 'singapore-30-day-tourist-evisa',
  visaType: 'Tourist Visa',
  governmentFee: 2500,
  serviceFee: 999,
  currency: 'INR',
  processingTime: '3-5 Business Days',
  requiredDocuments: [
    { id: 'passport', name: 'Passport Front & Back Scan', required: true },
    { id: 'passport_photo', name: 'Passport Size Photo', required: true },
    { id: 'hotel_itinerary', name: 'Confirmed Hotel Booking', required: true, shared: true },
    { id: 'refusal_letter', name: 'Previous Refusal Explanation', required: true, conditionalOn: 'previousVisaRefusal' }
  ]
});

// Visa B: Zero Government Fee Visa (Service Fee Payable Later)
const zeroGovVisa = await Visa.create({
  country: singaporeCountry._id,
  title: 'Singapore Transit Waiver Pass',
  displayName: 'Singapore Transit Waiver Pass',
  slug: 'singapore-transit-waiver',
  visaType: 'Transit Visa',
  governmentFee: 0,
  serviceFee: 499,
  currency: 'INR',
  processingTime: '2 Business Days',
  requiredDocuments: [
    { id: 'passport', name: 'Passport Front & Back Scan', required: true },
    { id: 'passport_photo', name: 'Passport Size Photo', required: true }
  ]
});

// Visa C: Zero Service Fee Visa (Free Service Fee Promo)
const zeroSrvVisa = await Visa.create({
  country: singaporeCountry._id,
  title: 'Zero Service Fee Community Pass',
  displayName: 'Zero Service Fee Community Pass',
  slug: 'zero-service-fee-pass',
  visaType: 'Tourist Visa',
  governmentFee: 1200,
  serviceFee: 0,
  currency: 'INR',
  processingTime: '2 Business Days',
  requiredDocuments: [
    { id: 'passport', name: 'Passport Front & Back Scan', required: true }
  ]
});

try {
  // =========================================================================
  // TEST GROUP 1: Multi-Traveller (1, 2, 8), Shared Docs, Conditional Docs & Isolation
  // =========================================================================
  console.log('\nSuite 1: Multi-Traveller Applications, Shared Docs, Conditional Docs & Validation');

  const chk1 = 'chk_p2_multi_2';
  const otp1 = await issueCheckoutOtpAndSession({
    phone: '9876001122',
    name: 'Aarav Patel',
    email: 'aarav.p2@example.com',
    checkoutSessionId: chk1
  });

  // Stage docs for 2 travellers + shared doc (using a single upload session token)
  const t1Pass = await stageDoc({ checkoutSessionId: chk1, token: otp1.accessToken, documentType: 'PASSPORT_FRONT', travellerId: 'trav_1', requirementKey: 'passport' });
  const uploadTok1 = t1Pass.uploadSessionToken;
  const t1Photo = await stageDoc({ checkoutSessionId: chk1, uploadSessionToken: uploadTok1, token: otp1.accessToken, documentType: 'PASSPORT_PHOTO', travellerId: 'trav_1', requirementKey: 'passport_photo' });
  const t2Pass = await stageDoc({ checkoutSessionId: chk1, uploadSessionToken: uploadTok1, token: otp1.accessToken, documentType: 'PASSPORT_FRONT', travellerId: 'trav_2', requirementKey: 'passport' });
  const t2Photo = await stageDoc({ checkoutSessionId: chk1, uploadSessionToken: uploadTok1, token: otp1.accessToken, documentType: 'PASSPORT_PHOTO', travellerId: 'trav_2', requirementKey: 'passport_photo' });
  const sharedHotel = await stageDoc({ checkoutSessionId: chk1, uploadSessionToken: uploadTok1, token: otp1.accessToken, bytes: PDF_MAGIC, filename: 'hotel.pdf', mimeType: 'application/pdf', documentType: 'Confirmed Hotel Booking', travellerId: 'SHARED', documentCategory: 'SHARED_APPLICATION', requirementKey: 'hotel_itinerary' });

  // Negative check: Missing secondary traveller photo must fail 400
  const missingT2PhotoTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      visaId: normalVisa._id.toString(),
      checkoutSessionId: chk1,
      uploadSessionToken: uploadTok1,
      verificationToken: otp1.verificationToken,
      previousVisaRefusal: false,
      travellers: [
        { travellerId: 'trav_1', name: 'Aarav Patel', firstName: 'Aarav', lastName: 'Patel', email: 'aarav.p2@example.com', phone: '9876001122', passportNumber: 'M1111111', nationality: 'Indian', dob: '1992-01-10', gender: 'Male', docs: { passport: { storageKey: t1Pass.storageKey }, passport_photo: { storageKey: t1Photo.storageKey } } },
        { travellerId: 'trav_2', name: 'Meera Patel', firstName: 'Meera', lastName: 'Patel', passportNumber: 'M2222222', nationality: 'Indian', dob: '1994-03-15', gender: 'Female', docs: { passport: { storageKey: t2Pass.storageKey } } }
      ],
      documents: [{ documentId: sharedHotel.id, storageKey: sharedHotel.storageKey, travellerId: 'SHARED', documentCategory: 'SHARED_APPLICATION', requirementKey: 'hotel_itinerary', documentType: 'Confirmed Hotel Booking' }]
    }
  });
  check(missingT2PhotoTry.status === 400, 'Backend rejects submission missing secondary traveller required photo (400)', `status=${missingT2PhotoTry.status}`);

  // Negative check: previousVisaRefusal: true without refusal_letter fails 400
  const missingRefusalDocTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      visaId: normalVisa._id.toString(),
      checkoutSessionId: chk1,
      uploadSessionToken: uploadTok1,
      verificationToken: otp1.verificationToken,
      previousVisaRefusal: true,
      previousVisaRefusalReason: 'Denied in 2023 due to itinerary mismatch',
      travellers: [
        { travellerId: 'trav_1', name: 'Aarav Patel', firstName: 'Aarav', lastName: 'Patel', email: 'aarav.p2@example.com', phone: '9876001122', passportNumber: 'M1111111', nationality: 'Indian', dob: '1992-01-10', gender: 'Male', docs: { passport: { storageKey: t1Pass.storageKey }, passport_photo: { storageKey: t1Photo.storageKey } } },
        { travellerId: 'trav_2', name: 'Meera Patel', firstName: 'Meera', lastName: 'Patel', passportNumber: 'M2222222', nationality: 'Indian', dob: '1994-03-15', gender: 'Female', docs: { passport: { storageKey: t2Pass.storageKey }, passport_photo: { storageKey: t2Photo.storageKey } } }
      ],
      documents: [{ documentId: sharedHotel.id, storageKey: sharedHotel.storageKey, travellerId: 'SHARED', documentCategory: 'SHARED_APPLICATION', requirementKey: 'hotel_itinerary', documentType: 'Confirmed Hotel Booking' }]
    }
  });
  check(missingRefusalDocTry.status === 400, 'Conditional requirement missing when previousVisaRefusal=true is rejected (400)');

  // Negative check: >8 travellers rejected
  const nineTravellersTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      visaId: normalVisa._id.toString(),
      checkoutSessionId: chk1,
      verificationToken: otp1.verificationToken,
      travellers: Array.from({ length: 9 }, (_, i) => ({ travellerId: `t_${i + 1}`, name: 'Test User', firstName: 'Test', lastName: 'User' }))
    }
  });
  check(nineTravellersTry.status === 400, 'Submission exceeding 8 travellers is rejected by validation (400)');

  // Negative check: Cross-traveller spoofing (claiming t1's storageKey under trav_2 explicitly) fails 403/400
  const crossTravSpoof = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      visaId: normalVisa._id.toString(),
      checkoutSessionId: chk1,
      uploadSessionToken: uploadTok1,
      verificationToken: otp1.verificationToken,
      previousVisaRefusal: false,
      travellers: [
        { travellerId: 'trav_1', name: 'Aarav Patel', firstName: 'Aarav', lastName: 'Patel', email: 'aarav.p2@example.com', phone: '9876001122', passportNumber: 'M1111111', nationality: 'Indian', dob: '1992-01-10', gender: 'Male', docs: { passport: { storageKey: t1Pass.storageKey }, passport_photo: { storageKey: t1Photo.storageKey } } },
        { travellerId: 'trav_2', name: 'Meera Patel', firstName: 'Meera', lastName: 'Patel', passportNumber: 'M2222222', nationality: 'Indian', dob: '1994-03-15', gender: 'Female', docs: { passport: { storageKey: t1Pass.storageKey }, passport_photo: { storageKey: t2Photo.storageKey } } }
      ],
      documents: [{ documentId: sharedHotel.id, storageKey: sharedHotel.storageKey, travellerId: 'SHARED', documentCategory: 'SHARED_APPLICATION', requirementKey: 'hotel_itinerary', documentType: 'Confirmed Hotel Booking' }]
    }
  });
  check(crossTravSpoof.status === 400 || crossTravSpoof.status === 403, 'Cross-traveller document ownership spoofing is blocked', `status=${crossTravSpoof.status}`);

  // Valid 2-traveller submission
  const r2CountBefore = r2Store.size;
  const app2Res = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      visaId: normalVisa._id.toString(),
      checkoutSessionId: chk1,
      uploadSessionToken: uploadTok1,
      verificationToken: otp1.verificationToken,
      previousVisaRefusal: false,
      travellers: [
        { travellerId: 'trav_1', name: 'Aarav Patel', firstName: 'Aarav', lastName: 'Patel', email: 'aarav.p2@example.com', phone: '9876001122', passportNumber: 'M1111111', nationality: 'Indian', dob: '1992-01-10', gender: 'Male', docs: { passport: { storageKey: t1Pass.storageKey }, passport_photo: { storageKey: t1Photo.storageKey } } },
        { travellerId: 'trav_2', name: 'Meera Patel', firstName: 'Meera', lastName: 'Patel', passportNumber: 'M2222222', nationality: 'Indian', dob: '1994-03-15', gender: 'Female', docs: { passport: { storageKey: t2Pass.storageKey }, passport_photo: { storageKey: t2Photo.storageKey } } }
      ],
      documents: [
        { documentId: t1Pass.id, storageKey: t1Pass.storageKey, travellerId: 'trav_1', documentCategory: 'TRAVELLER', requirementKey: 'passport', documentType: 'PASSPORT_FRONT' },
        { documentId: t1Photo.id, storageKey: t1Photo.storageKey, travellerId: 'trav_1', documentCategory: 'TRAVELLER', requirementKey: 'passport_photo', documentType: 'PASSPORT_PHOTO' },
        { documentId: t2Pass.id, storageKey: t2Pass.storageKey, travellerId: 'trav_2', documentCategory: 'TRAVELLER', requirementKey: 'passport', documentType: 'PASSPORT_FRONT' },
        { documentId: t2Photo.id, storageKey: t2Photo.storageKey, travellerId: 'trav_2', documentCategory: 'TRAVELLER', requirementKey: 'passport_photo', documentType: 'PASSPORT_PHOTO' },
        { documentId: sharedHotel.id, storageKey: sharedHotel.storageKey, travellerId: 'SHARED', documentCategory: 'SHARED_APPLICATION', requirementKey: 'hotel_itinerary', documentType: 'Confirmed Hotel Booking' }
      ]
    }
  });
  const multiApp = app2Res.json?.data;
  const multiRef = multiApp?.referenceNumber;
  check(
    app2Res.status === 201 &&
    multiApp?.travellers?.length === 2 &&
    multiApp?.travellers?.[0]?.travellerId === 'trav_1' &&
    multiApp?.travellers?.[1]?.travellerId === 'trav_2' &&
    multiApp?.pricingSnapshot?.totalGovernmentFee === 5000 &&
    multiApp?.pricingSnapshot?.totalServiceFee === 1998 &&
    multiApp?.documents?.some((d) => d.documentCategory === 'SHARED_APPLICATION' && d.travellerId === 'SHARED') &&
    r2Store.size === r2CountBefore,
    '2-traveller submission retains all traveller IDs, docs, authoritative pricing (5000 gov + 1998 srv) and does not duplicate shared R2 objects'
  );

  // Full 8-traveller valid submission (single stage + submit using zeroGovVisa or normalVisa docs)
  const chk8 = 'chk_p2_multi_8';
  const otp8 = await issueCheckoutOtpAndSession({
    phone: '9876008888',
    name: 'Group Leader',
    checkoutSessionId: chk8,
    token: otp1.accessToken
  });
  let tok8 = '';
  const travs8 = [];
  const docs8 = [];
  const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
  for (let i = 1; i <= 8; i++) {
    const tid = `trav_8_${i}`;
    const dp = await stageDoc({ checkoutSessionId: chk8, uploadSessionToken: tok8, token: otp8.accessToken, documentType: 'PASSPORT_FRONT', travellerId: tid, requirementKey: 'passport' });
    if (!tok8) tok8 = dp.uploadSessionToken;
    const dph = await stageDoc({ checkoutSessionId: chk8, uploadSessionToken: tok8, token: otp8.accessToken, documentType: 'PASSPORT_PHOTO', travellerId: tid, requirementKey: 'passport_photo' });
    travs8.push({
      travellerId: tid,
      name: `Member ${WORDS[i - 1]}`,
      firstName: 'Member',
      lastName: WORDS[i - 1],
      ...(i === 1 ? { email: 'group8@example.com', phone: '9876008888' } : {}),
      passportNumber: `P80000${i}X`,
      nationality: 'Indian',
      dob: '1990-01-01',
      gender: 'Male',
      docs: { passport: { storageKey: dp.storageKey }, passport_photo: { storageKey: dph.storageKey } }
    });
    docs8.push(
      { documentId: dp.id, storageKey: dp.storageKey, travellerId: tid, documentCategory: 'TRAVELLER', requirementKey: 'passport', documentType: 'PASSPORT_FRONT' },
      { documentId: dph.id, storageKey: dph.storageKey, travellerId: tid, documentCategory: 'TRAVELLER', requirementKey: 'passport_photo', documentType: 'PASSPORT_PHOTO' }
    );
  }
  const app8Res = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otp8.accessToken,
    body: {
      visaId: zeroGovVisa._id.toString(),
      checkoutSessionId: chk8,
      uploadSessionToken: tok8,
      verificationToken: otp8.verificationToken,
      travellers: travs8,
      documents: docs8
    }
  });
  const app8 = app8Res.json?.data;
  check(
    app8Res.status === 201 &&
    app8?.travellers?.length === 8 &&
    app8?.documents?.length === 16 &&
    app8?.governmentPaymentStatus === 'NO_PAYMENT_REQUIRED' &&
    app8?.status === 'DOCUMENTS_UNDER_REVIEW',
    '8-traveller zero-gov-fee application succeeds cleanly, saves 16 docs across 8 travellers, and advances straight to DOCUMENTS_UNDER_REVIEW'
  );

  // =========================================================================
  // TEST GROUP 2: Zero-Fee Stage 1, Stage 1 Razorpay Concurrency & Timeout Guard
  // =========================================================================
  console.log('\nSuite 2: Zero-Fee Payment Flow, Stage 1 Concurrency Locks & Timeouts');

  const zeroOrderRes = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otp8.accessToken,
    body: { applicationId: app8.referenceNumber, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  check(
    zeroOrderRes.status === 200 && zeroOrderRes.json?.data?.noPaymentRequired === true && zeroOrderRes.json?.data?.amount === 0,
    'Zero government fee create-order returns noPaymentRequired=true without contacting Razorpay'
  );

  // Unpaid multiApp MUST NOT appear in Admin Active Queue yet
  const adminUnpaidCheck = await apiReq('/api/v1/applications?queue=active', { token: adminToken });
  const activeItems = Array.isArray(adminUnpaidCheck.json?.data) ? adminUnpaidCheck.json.data : (adminUnpaidCheck.json?.data?.items || []);
  const unpaidInActive = activeItems.some((a) => a.referenceNumber === multiRef);
  const zeroGovInActive = activeItems.some((a) => a.referenceNumber === app8.referenceNumber);
  const adminUnpaidQueue = await apiReq('/api/v1/applications?queue=unpaid', { token: adminToken });
  const unpaidItems = Array.isArray(adminUnpaidQueue.json?.data) ? adminUnpaidQueue.json.data : (adminUnpaidQueue.json?.data?.items || []);
  const multiInUnpaid = unpaidItems.some((a) => a.referenceNumber === multiRef);
  check(
    !unpaidInActive && zeroGovInActive && multiInUnpaid,
    'Admin Active Queue strictly excludes unpaid apps, includes paid/NO_PAYMENT_REQUIRED apps, and separates unpaid apps into unpaid queue'
  );

  // Test Stage 1 timeout -> sets uncertainAt & blocks immediate retry with 409
  const chkTimeout = 'chk_p2_timeout';
  const otpTo = await issueCheckoutOtpAndSession({ phone: '9876007777', name: 'Timeout Tester', email: 'timeout-p2@example.com', checkoutSessionId: chkTimeout, token: otp1.accessToken });
  const tpPass = await stageDoc({ checkoutSessionId: chkTimeout, token: otpTo.accessToken, documentType: 'PASSPORT_FRONT', travellerId: 'trav_to', requirementKey: 'passport' });
  const toAppRes = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: otpTo.accessToken,
    body: {
      visaId: zeroSrvVisa._id.toString(),
      checkoutSessionId: chkTimeout,
      uploadSessionToken: tpPass.uploadSessionToken,
      verificationToken: otpTo.verificationToken,
      travellers: [{ travellerId: 'trav_to', name: 'Timeout Tester', firstName: 'Timeout', lastName: 'Tester', email: 'timeout-p2@example.com', phone: '9876007777', passportNumber: 'T9999999', nationality: 'Indian', dob: '1991-01-01', gender: 'Male', docs: { passport: { storageKey: tpPass.storageKey } } }],
      documents: [{ documentId: tpPass.id, storageKey: tpPass.storageKey, travellerId: 'trav_to', documentCategory: 'TRAVELLER', requirementKey: 'passport', documentType: 'PASSPORT_FRONT' }]
    }
  });
  const toRef = toAppRes.json?.data?.referenceNumber;

  orderFetchHook = async () => {
    const abortErr = new Error('The operation was aborted due to timeout');
    abortErr.name = 'AbortError';
    throw abortErr;
  };
  const timeoutOrderTry = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { applicationId: toRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  orderFetchHook = null;
  const retryAfterUncertainTimeout = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { applicationId: toRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  check(
    timeoutOrderTry.status === 502 && retryAfterUncertainTimeout.status === 503,
    'Gateway order timeout marks uncertain lock window (502) and blocks duplicate order retry with 503'
  );

  // Concurrent Stage 1 Razorpay order creation on multiRef
  orderFetchHook = async (_u, opts) => {
    await new Promise((r) => setTimeout(r, 80));
    const b = JSON.parse(opts.body);
    rzpOrderCounter++;
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: `order_rzp_p2_${rzpOrderCounter}`, amount: b.amount, currency: b.currency || 'INR', receipt: b.receipt })
    };
  };
  const [raceA, raceB] = await Promise.all([
    apiReq('/api/v1/payments/create-order', { method: 'POST', token: otp1.accessToken, body: { applicationId: multiRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' } }),
    apiReq('/api/v1/payments/create-order', { method: 'POST', token: otp1.accessToken, body: { applicationId: multiRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' } })
  ]);
  orderFetchHook = null;
  const orderOk = [raceA, raceB].find((r) => r.status === 200 || r.status === 201);
  const orderBlocked = [raceA, raceB].find((r) => r.status === 409);
  check(
    Boolean(orderOk && orderBlocked) && orderOk.json?.data?.amountPaise === 500000,
    'Concurrent Stage 1 create-order serializes with 409 Conflict lock and exact integer paise (500000)'
  );

  // Complete Stage 1 Gov Fee payment for multiRef
  const govOrderId = orderOk.json.data.orderId;
  const govPayId = 'pay_gov_p2_1001';
  const govVerifyRes = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: otp1.accessToken,
    body: { orderId: govOrderId, paymentId: govPayId, signature: signRazorpay(govOrderId, govPayId), applicationId: multiRef }
  });
  check(
    govVerifyRes.status === 200 &&
    govVerifyRes.json?.data?.application?.status === 'DOCUMENTS_UNDER_REVIEW' &&
    govVerifyRes.json?.data?.application?.governmentPaymentStatus === 'SUCCESS',
    'Verified Stage 1 Gov Fee payment transitions multi-traveller application to DOCUMENTS_UNDER_REVIEW'
  );

  // =========================================================================
  // TEST GROUP 3: Admin Review, Transition Guard & Multi-Request Correction Loop
  // =========================================================================
  console.log('\nSuite 3: Admin Review, Status Transition Guards & Multi-Request Correction Loop');

  // Admin cannot skip directly to VISA_ISSUED without PDF
  const illegalDirectIssue = await apiReq(`/api/v1/applications/${multiRef}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'VISA_ISSUED' }
  });
  check(
    illegalDirectIssue.status === 400 || illegalDirectIssue.status === 422,
    'Admin PATCH cannot force VISA_ISSUED directly without actual PDF issuance workflow',
    `status=${illegalDirectIssue.status}`
  );

  // Admin flags BOTH Trav 2's photo AND Shared Hotel Itinerary for replacement
  const corrReqRes = await apiReq(`/api/v1/applications/${multiRef}/correction-requests`, {
    method: 'POST',
    token: adminToken,
    body: {
      adminMessage: 'Please re-upload blurry traveller 2 photo and clearer hotel PDF.',
      requiredAction: 'UPLOAD_DOCUMENT',
      requests: [
        { targetType: 'DOCUMENT_REPLACEMENT', travellerId: 'trav_2', documentId: t2Photo.id, requirementKey: 'passport_photo', documentType: 'Passport Size Photo', reason: 'Face is out of focus' },
        { targetType: 'DOCUMENT_REPLACEMENT', travellerId: 'SHARED', documentId: sharedHotel.id, requirementKey: 'hotel_itinerary', documentType: 'Confirmed Hotel Booking', reason: 'Dates unreadable' }
      ]
    }
  });
  const openReqsAfterFlag = corrReqRes.json?.data?.correctionRequests || [];
  const reqT2Photo = openReqsAfterFlag.find((r) => r.travellerId === 'trav_2');
  const reqSharedHotel = openReqsAfterFlag.find((r) => r.travellerId === 'SHARED');
  check(
    corrReqRes.status === 200 &&
    corrReqRes.json?.data?.status === 'ADDITIONAL_INFORMATION_REQUIRED' &&
    openReqsAfterFlag.filter((r) => r.status === 'OPEN').length === 2,
    'Admin creates multi-target correction requests placing application into ADDITIONAL_INFORMATION_REQUIRED'
  );

  // Security & failure recovery checks on customer replacement upload
  const badFileReplace = await apiReq(`/api/v1/applications/${multiRef}/documents`, {
    method: 'POST',
    token: otp1.accessToken,
    body: makeUploadForm('file', Buffer.from('not-an-image'), 'malware.jpg', 'image/jpeg', {
      documentType: 'Passport Size Photo',
      travellerId: 'trav_2',
      documentCategory: 'TRAVELLER',
      correctionRequestId: reqT2Photo.requestId,
      supersedesDocumentId: t2Photo.id
    })
  });
  const t2PhotoStillIntact = await Document.findById(t2Photo.id);

  // Mark t1Pass VERIFIED and confirm customer CANNOT replace a VERIFIED doc
  await apiReq(`/api/v1/documents/${t1Pass.id}/status`, { method: 'PATCH', token: adminToken, body: { status: 'VERIFIED' } });
  const replaceVerifiedTry = await apiReq(`/api/v1/applications/${multiRef}/documents`, {
    method: 'POST',
    token: otp1.accessToken,
    body: makeUploadForm('file', PNG_MAGIC, 'tamper.png', 'image/png', {
      documentType: 'PASSPORT_FRONT',
      travellerId: 'trav_1',
      documentCategory: 'TRAVELLER',
      supersedesDocumentId: t1Pass.id
    })
  });
  check(
    badFileReplace.status === 400 &&
    t2PhotoStillIntact?.isDeleted === false &&
    t2PhotoStillIntact?.storageKey === t2Photo.storageKey &&
    (replaceVerifiedTry.status === 403 || replaceVerifiedTry.status === 400),
    'Failed replacement preserves original DB/R2 doc and verified docs cannot be overwritten by customer'
  );

  // Partial correction 1: Customer uploads real replacement for Trav 2 photo only
  const repPhotoRes = await apiReq(`/api/v1/applications/${multiRef}/documents`, {
    method: 'POST',
    token: otp1.accessToken,
    body: makeUploadForm('file', PNG_MAGIC, 'clear_photo_t2.png', 'image/png', {
      documentType: 'Passport Size Photo',
      travellerId: 'trav_2',
      documentCategory: 'TRAVELLER',
      requirementKey: 'passport_photo',
      correctionRequestId: reqT2Photo.requestId,
      supersedesDocumentId: t2Photo.id
    })
  });
  const partialSubmitRes = await apiReq(`/api/v1/applications/${multiRef}/actions`, {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      actionType: 'UPDATE_PHOTO',
      correctionResponses: [{ requestId: reqT2Photo.requestId, replacementDocumentId: repPhotoRes.json?.data?.id, note: 'Uploaded high-res photo' }]
    }
  });
  const stillOpenAfterPartial = (partialSubmitRes.json?.data?.correctionRequests || []).filter((r) => r.status === 'OPEN');
  check(
    repPhotoRes.status === 201 &&
    partialSubmitRes.status === 200 &&
    partialSubmitRes.json?.data?.status === 'ADDITIONAL_INFORMATION_REQUIRED' &&
    stillOpenAfterPartial.length === 1 &&
    stillOpenAfterPartial[0].requestId === reqSharedHotel.requestId,
    'Partial correction resolves first request safely while keeping remaining request OPEN & app in ADDITIONAL_INFORMATION_REQUIRED'
  );

  // Final correction 2: Customer uploads replacement for Shared Hotel PDF -> returns to DOCUMENTS_UNDER_REVIEW
  const repHotelRes = await apiReq(`/api/v1/applications/${multiRef}/documents`, {
    method: 'POST',
    token: otp1.accessToken,
    body: makeUploadForm('file', PDF_MAGIC, 'clear_hotel.pdf', 'application/pdf', {
      documentType: 'Confirmed Hotel Booking',
      travellerId: 'SHARED',
      documentCategory: 'SHARED_APPLICATION',
      requirementKey: 'hotel_itinerary',
      correctionRequestId: reqSharedHotel.requestId,
      supersedesDocumentId: sharedHotel.id
    })
  });
  const fullSubmitRes = await apiReq(`/api/v1/applications/${multiRef}/actions`, {
    method: 'POST',
    token: otp1.accessToken,
    body: {
      actionType: 'UPLOAD_DOCUMENT',
      correctionResponses: [{ requestId: reqSharedHotel.requestId, replacementDocumentId: repHotelRes.json?.data?.id, note: 'Clear hotel PDF attached' }]
    }
  });
  check(
    fullSubmitRes.status === 200 &&
    fullSubmitRes.json?.data?.status === 'DOCUMENTS_UNDER_REVIEW' &&
    fullSubmitRes.json?.data?.requiredAction === 'NONE',
    'Submitting all open correction requests returns application cleanly to DOCUMENTS_UNDER_REVIEW (not auto-approved)'
  );

  // =========================================================================
  // TEST GROUP 4: Admin Issued Visa PDF Upload, Issuance & Stage 2 Delivery Gate
  // =========================================================================
  console.log('\nSuite 4: Official Visa PDF Issuance, Mixed Outcome Rejection & Stage 2 Delivery Gate');

  // Non-admin customer MUST NOT be allowed to upload ISSUED_VISA docs
  const custSpoofIssued = await apiReq(`/api/v1/applications/${multiRef}/documents`, {
    method: 'POST',
    token: otp1.accessToken,
    body: makeUploadForm('file', PDF_MAGIC, 'fake_visa.pdf', 'application/pdf', {
      documentType: 'Issued Visa PDF',
      documentCategory: 'ISSUED_VISA',
      travellerId: 'SHARED'
    })
  });
  check(custSpoofIssued.status === 403, 'Customer upload with documentCategory=ISSUED_VISA is strictly rejected (403)');

  // Advance to PROCESSING -> APPROVED; verify APPROVED does NOT unlock Stage 2 or delivery!
  await apiReq(`/api/v1/applications/${multiRef}`, { method: 'PATCH', token: adminToken, body: { status: 'PROCESSING' } });
  const approvedRes = await apiReq(`/api/v1/applications/${multiRef}`, { method: 'PATCH', token: adminToken, body: { status: 'APPROVED' } });
  const stage2OnApproved = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otp1.accessToken,
    body: { applicationId: multiRef, paymentStage: 'SERVICE_FEE', paymentMethod: 'UPI' }
  });
  check(
    approvedRes.status === 200 &&
    approvedRes.json?.data?.status === 'APPROVED' &&
    stage2OnApproved.status === 400,
    'APPROVED status without PDF issuance strictly blocks Stage 2 Service Fee creation (400)'
  );

  // Corrupted/non-PDF uploaded to /issued-visas is rejected
  const nonPdfVisaTry = await apiReq(`/api/v1/applications/${multiRef}/issued-visas`, {
    method: 'POST',
    token: adminToken,
    body: makeUploadForm('file', PNG_MAGIC, 'image_not_pdf.png', 'image/png', {
      applicableTravellerIds: JSON.stringify(['trav_1', 'trav_2']),
      travellerId: 'SHARED'
    })
  });
  check(nonPdfVisaTry.status === 400 || nonPdfVisaTry.status === 500, 'Issued visa PDF endpoint rejects non-PDF image uploads', `status=${nonPdfVisaTry.status}`);

  // Admin uploads separate valid PDFs for trav_1 & trav_2
  const pdfT1Res = await apiReq(`/api/v1/applications/${multiRef}/issued-visas`, {
    method: 'POST',
    token: adminToken,
    body: makeUploadForm('file', PDF_MAGIC, 'visa_aarav.pdf', 'application/pdf', {
      travellerId: 'trav_1',
      applicableTravellerIds: JSON.stringify(['trav_1'])
    })
  });
  const pdfT2Res = await apiReq(`/api/v1/applications/${multiRef}/issued-visas`, {
    method: 'POST',
    token: adminToken,
    body: makeUploadForm('file', PDF_MAGIC, 'visa_meera.pdf', 'application/pdf', {
      travellerId: 'trav_2',
      applicableTravellerIds: JSON.stringify(['trav_2'])
    })
  });

  // Mixed outcome rejection (one ISSUED, one REJECTED) fails closed with 400
  const mixedIssueTry = await apiReq(`/api/v1/applications/${multiRef}/issue-visa`, {
    method: 'POST',
    token: adminToken,
    body: {
      docNumber: 'SG-EV-9001',
      issueDate: '2026-12-09',
      expiryDate: '2027-03-09',
      validity: '90 Days',
      entryType: 'Multiple',
      issuances: [
        { travellerId: 'trav_1', outcome: 'ISSUED', documentId: pdfT1Res.json?.data?.id },
        { travellerId: 'trav_2', outcome: 'REJECTED', rejectionReason: 'Passport damaged' }
      ]
    }
  });
  check(mixedIssueTry.status === 409 || mixedIssueTry.status === 400, 'Mixed group issuance outcome (ISSUED + REJECTED) fails closed with 409/400');

  // Confirm full issuance for both travellers
  const confirmIssueRes = await apiReq(`/api/v1/applications/${multiRef}/issue-visa`, {
    method: 'POST',
    token: adminToken,
    body: {
      docNumber: 'SG-EV-9001',
      issueDate: '2026-12-09',
      expiryDate: '2027-03-09',
      validity: '90 Days',
      entryType: 'Multiple',
      remarks: 'Issued cleanly for both travellers',
      issuances: [
        { travellerId: 'trav_1', outcome: 'ISSUED', documentId: pdfT1Res.json?.data?.id, visaNumber: 'SG-EV-9001-A' },
        { travellerId: 'trav_2', outcome: 'ISSUED', documentId: pdfT2Res.json?.data?.id, visaNumber: 'SG-EV-9001-B' }
      ]
    }
  });
  check(
    confirmIssueRes.status === 200 &&
    confirmIssueRes.json?.data?.status === 'VISA_ISSUED' &&
    confirmIssueRes.json?.data?.requiredAction === 'PAY_SERVICE_FEE',
    'Confirming issuance with per-traveller PDFs moves application to VISA_ISSUED + PAY_SERVICE_FEE'
  );

  // Unpaid Stage 2 strictly redacts visa metadata & blocks ALL PDF endpoints
  const lockedAppGet = await apiReq(`/api/v1/applications/${multiRef}`, { token: otp1.accessToken });
  const lockedPdfId = pdfT1Res.json?.data?.id;
  const lockedDownloadTry = await apiReq(`/api/v1/applications/${multiRef}/documents/${lockedPdfId}/download`, { token: otp1.accessToken });
  const lockedSignedTry = await apiReq(`/api/v1/documents/${lockedPdfId}/signed-url`, { token: otp1.accessToken });
  const lockedStreamTry = await apiReq(`/api/v1/documents/${lockedPdfId}/file`, { token: otp1.accessToken });
  check(
    !lockedAppGet.json?.data?.visaDetails?.docNumber &&
    !lockedAppGet.json?.data?.visaDetails?.downloadUrl &&
    lockedDownloadTry.status === 403 &&
    lockedSignedTry.status === 403 &&
    lockedStreamTry.status === 403,
    'Unpaid Stage 2 redacts visaDetails metadata and blocks all PDF download/signed/stream endpoints with 403'
  );

  // Pay Stage 2 Service Fee
  const srvOrderRes = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otp1.accessToken,
    body: { applicationId: multiRef, paymentStage: 'SERVICE_FEE', paymentMethod: 'UPI' }
  });
  const srvOrderId = srvOrderRes.json?.data?.orderId;
  const srvPayId = 'pay_srv_p2_2002';
  const srvVerifyRes = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: otp1.accessToken,
    body: { orderId: srvOrderId, paymentId: srvPayId, signature: signRazorpay(srvOrderId, srvPayId), applicationId: multiRef }
  });
  const multiPayments = Payment._rows.filter((p) => valueEq(p.application, multiApp._id) && p.status === 'SUCCESS');

  const unlockedAppGet = await apiReq(`/api/v1/applications/${multiRef}`, { token: otp1.accessToken });
  const unlockedSigned = await apiReq(`/api/v1/documents/${lockedPdfId}/signed-url`, { token: otp1.accessToken });
  const unlockedDownload = await apiReq(`/api/v1/applications/${multiRef}/documents/${lockedPdfId}/download`, { token: otp1.accessToken });
  const unlockedStream = await apiReq(`/api/v1/documents/${lockedPdfId}/file`, { token: otp1.accessToken });
  const otherDownloadTry = await apiReq(`/api/v1/documents/${lockedPdfId}/signed-url`, { token: otherToken });
  const anonDownloadTry = await apiReq(`/api/v1/documents/${lockedPdfId}/signed-url`);
  check(
    srvVerifyRes.status === 200 &&
    multiPayments.length === 2 &&
    multiPayments.some((p) => p.paymentStage === 'GOVERNMENT_FEE' && p.amount === 5000) &&
    multiPayments.some((p) => p.paymentStage === 'SERVICE_FEE' && p.amount === 1998) &&
    unlockedAppGet.json?.data?.visaDetails?.docNumber === 'SG-EV-9001' &&
    unlockedSigned.status === 200 &&
    Boolean(unlockedSigned.json?.data?.signedUrl) &&
    unlockedDownload.status === 200 &&
    unlockedDownload.text.startsWith('%PDF-1.4') &&
    unlockedStream.status === 200 &&
    unlockedStream.text.startsWith('%PDF-1.4') &&
    otherDownloadTry.status === 403 &&
    anonDownloadTry.status === 401,
    'Stage 2 verification records distinct Gov+Srv Payments, unlocks real PDF stream strictly for owner, and blocks non-owner/anon'
  );

  // Zero-Service-Fee application (`toRef` -> pay Gov Fee -> upload Shared PDF -> issue -> instant download!)
  const toGovOrder = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { applicationId: toRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  const toAppDoc = await Application.findOne({ referenceNumber: toRef });
  // Clear simulated uncertain timeout only via normal retry? Wait earlier timeout left uncertainAt inside lock! Let's clear uncertainAt to test rest of zero-service-fee flow after Stage 1 completes
  await Application.findByIdAndUpdate(toAppDoc._id, { $set: { 'paymentLocks.GOVERNMENT_FEE.uncertainAt': null } });
  const toGovOrderOk = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { applicationId: toRef, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  const toPayId = 'pay_zero_srv_gov_1';
  await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { orderId: toGovOrderOk.json.data.orderId, paymentId: toPayId, signature: signRazorpay(toGovOrderOk.json.data.orderId, toPayId), applicationId: toRef }
  });
  await apiReq(`/api/v1/applications/${toRef}`, { method: 'PATCH', token: adminToken, body: { status: 'PROCESSING' } });
  const sharedZeroSrvPdf = await apiReq(`/api/v1/applications/${toRef}/issued-visas`, {
    method: 'POST',
    token: adminToken,
    body: makeUploadForm('file', PDF_MAGIC, 'zero_srv_visa.pdf', 'application/pdf', {
      travellerId: 'SHARED',
      applicableTravellerIds: JSON.stringify(['trav_to'])
    })
  });
  const issueZeroSrvRes = await apiReq(`/api/v1/applications/${toRef}/issue-visa`, {
    method: 'POST',
    token: adminToken,
    body: {
      docNumber: 'SG-FREE-SRV-1',
      issueDate: '2026-12-09',
      validity: '30 Days',
      issuances: [{ travellerId: 'trav_to', outcome: 'ISSUED', documentId: sharedZeroSrvPdf.json?.data?.id }]
    }
  });
  const zeroSrvCreateOrder = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: otpTo.accessToken,
    body: { applicationId: toRef, paymentStage: 'SERVICE_FEE', paymentMethod: 'UPI' }
  });
  const zeroSrvSigned = await apiReq(`/api/v1/documents/${sharedZeroSrvPdf.json?.data?.id}/signed-url`, { token: otpTo.accessToken });
  const zeroSrvDownload = await apiReq(`/api/v1/applications/${toRef}/documents/${sharedZeroSrvPdf.json?.data?.id}/download`, { token: otpTo.accessToken });
  check(
    toGovOrder.status === 503 &&
    issueZeroSrvRes.status === 200 &&
    issueZeroSrvRes.json?.data?.servicePaymentStatus === 'NO_PAYMENT_REQUIRED' &&
    zeroSrvCreateOrder.status === 200 &&
    zeroSrvCreateOrder.json?.data?.noPaymentRequired === true &&
    zeroSrvSigned.status === 200 &&
    Boolean(zeroSrvSigned.json?.data?.signedUrl) &&
    zeroSrvDownload.status === 200 &&
    zeroSrvDownload.text.startsWith('%PDF-1.4'),
    'Zero-service-fee issuance sets servicePaymentStatus=NO_PAYMENT_REQUIRED, skips Razorpay Stage 2, and unlocks PDF download immediately'
  );

  // Check zero live DB connection invariant
  check(mongoose.connection.readyState === 0, 'Atlas connection remained completely idle (readyState === 0) across all Phase 2 tests');

  // Keep lint happy on imported helpers used directly in assertions
  check(typeof paymentService.createPaymentOrder === 'function' && typeof sanitizeApplicationForCustomer === 'function', 'Phase 2 exported service and sanitizer contracts present');

  console.log('\n====================================================');
  console.log(`PHASE 2 VISA WORKFLOW SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================\n');

  if (failed > 0) process.exitCode = 1;
} finally {
  server.close();
}
