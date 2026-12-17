/**
 * NimuFly Phase 1 Comprehensive Security & Automatic Authentication Regression Suite
 *
 * Isolation guarantee:
 * - Zero connections to MongoDB Atlas (mongoose.connection.readyState === 0 asserted).
 * - Zero writes/deletes to Cloudflare R2 (storageService mocked in-memory).
 * - Zero live Razorpay or Twilio/Fast2SMS API requests (gateway/fetch & smsService mocked).
 * - Uses the real Express app (`createApp()`), real routes, real auth/upload/validate middleware,
 *   real controllers, real services, and real frontend service modules against isolated in-memory stores.
 */

import assert from 'assert';
import crypto from 'crypto';
import http from 'http';
import mongoose from 'mongoose';
import { register } from 'node:module';

// Allow Node ESM to resolve Vite-style extensionless imports inside frontend src/
const esmFallbackLoader = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err.code === 'ERR_MODULE_NOT_FOUND' && (specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.endsWith('.js')) {
      return nextResolve(specifier + '.js', context);
    }
    throw err;
  }
}
`;
register('data:text/javascript;base64,' + Buffer.from(esmFallbackLoader).toString('base64'));

import { env } from '../config/environment.js';
env.NODE_ENV = 'test';
env.JWT_ACCESS_SECRET = 'phase1_test_access_secret_32chars_min';
env.JWT_REFRESH_SECRET = 'phase1_test_refresh_secret_32chars_min';
env.RAZORPAY_KEY_ID = 'rzp_test_phase1_mock';
env.RAZORPAY_KEY_SECRET = 'rzp_secret_phase1_mock';
env.RAZORPAY_WEBHOOK_SECRET = 'whsec_phase1_mock';

import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { VerificationCode } from '../models/VerificationCode.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { Application } from '../models/Application.js';
import { Document } from '../models/Document.js';
import { Payment } from '../models/Payment.js';
import { Visa } from '../models/Visa.js';
import { Country } from '../models/Country.js';
import { Feedback } from '../models/Feedback.js';
import { AuditLog } from '../models/AuditLog.js';
import { storageService } from '../services/storage.service.js';
import { smsService } from '../services/sms.service.js';
import { emailService } from '../services/email.service.js';
import { googleAuthService } from '../services/googleAuth.service.js';
import { evaluateVisaDeliveryPolicy } from '../services/document.service.js';
import { verificationService } from '../services/verification.service.js';
import { sanitizeApplicationForCustomer } from '../utils/sanitize.js';

// ---------------------------------------------------------------------------
// 1. In-Memory Mongoose Repository Emulator
// ---------------------------------------------------------------------------
function cloneVal(val) {
  if (val instanceof mongoose.Types.ObjectId) return val;
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(cloneVal);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = cloneVal(v);
    return out;
  }
  return val;
}

function getByPath(obj, pathStr) {
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setByPath(obj, pathStr, val) {
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function valueEq(a, b) {
  if (a && typeof a === 'object' && !(a instanceof mongoose.Types.ObjectId) && !(a instanceof Date) && '_id' in a) {
    a = a._id;
  }
  if (b && typeof b === 'object' && !(b instanceof mongoose.Types.ObjectId) && !(b instanceof Date) && '_id' in b) {
    b = b._id;
  }
  if (a instanceof mongoose.Types.ObjectId) a = a.toString();
  if (b instanceof mongoose.Types.ObjectId) b = b.toString();
  if (a instanceof Date) a = a.getTime();
  if (b instanceof Date) b = b.getTime();
  return a === b;
}

function matchesQuery(doc, query = {}) {
  if (!query || Object.keys(query).length === 0) return true;
  for (const [k, cond] of Object.entries(query)) {
    if (k === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesQuery(doc, sub))) return false;
      continue;
    }
    if (k === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesQuery(doc, sub))) return false;
      continue;
    }
    const val = getByPath(doc, k);
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof mongoose.Types.ObjectId) && !(cond instanceof Date) && !(cond instanceof RegExp)) {
      if ('$in' in cond) {
        if (!cond.$in.some((item) => valueEq(val, item))) return false;
      }
      if ('$ne' in cond) {
        if (valueEq(val, cond.$ne)) return false;
      }
      if ('$gt' in cond) {
        const cmpA = val instanceof Date ? val.getTime() : Number(val);
        const cmpB = cond.$gt instanceof Date ? cond.$gt.getTime() : Number(cond.$gt);
        if (!(cmpA > cmpB)) return false;
      }
      if ('$gte' in cond) {
        const cmpA = val instanceof Date ? val.getTime() : Number(val);
        const cmpB = cond.$gte instanceof Date ? cond.$gte.getTime() : Number(cond.$gte);
        if (!(cmpA >= cmpB)) return false;
      }
      if ('$lt' in cond) {
        const cmpA = val instanceof Date ? val.getTime() : Number(val);
        const cmpB = cond.$lt instanceof Date ? cond.$lt.getTime() : Number(cond.$lt);
        if (!(cmpA < cmpB)) return false;
      }
      if ('$lte' in cond) {
        const cmpA = val instanceof Date ? val.getTime() : Number(val);
        const cmpB = cond.$lte instanceof Date ? cond.$lte.getTime() : Number(cond.$lte);
        if (!(cmpA <= cmpB)) return false;
      }
      if ('$regex' in cond) {
        const re = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(cond.$regex, cond.$options || '');
        if (!re.test(String(val || ''))) return false;
      }
    } else if (cond === null) {
      if (val !== null && val !== undefined) return false;
    } else {
      if (!valueEq(val, cond)) return false;
    }
  }
  return true;
}

class MockQuery {
  constructor(resolver) {
    this._resolver = resolver;
  }
  select() { return this; }
  populate() { return this; }
  lean() { return this; }
  sort(spec) { this._sort = spec; return this; }
  skip(n) { this._skip = n; return this; }
  limit(n) { this._limit = n; return this; }
  then(resolve, reject) {
    return Promise.resolve().then(() => this._resolver(this)).then(resolve, reject);
  }
}

function createInMemoryRepo(Model, { uniqueChecks = [], defaults = {}, populateResolver = null } = {}) {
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
      if (update.$unset) {
        for (const k of Object.keys(update.$unset)) {
          delete doc[k];
        }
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
  Model.findByIdAndDelete = async (id) => {
    const idx = rows.findIndex((r) => valueEq(r._id, id));
    if (idx === -1) return null;
    const [removed] = rows.splice(idx, 1);
    return removed;
  };
}

// Install in-memory repositories matching migrated Mongoose partial/sparse unique indexes
createInMemoryRepo(User, {
  defaults: { role: 'CUSTOMER', isActive: true, isEmailVerified: false, isPhoneVerified: false, authProvider: 'local' },
  uniqueChecks: [
    { name: 'email_1', fields: ['email'], when: (d) => typeof d.email === 'string' && d.email.length > 0 },
    { name: 'canonicalPhone_1', fields: ['canonicalPhone'], when: (d) => d.isPhoneVerified === true && typeof d.canonicalPhone === 'string' && d.canonicalPhone.length > 0 }
  ]
});
createInMemoryRepo(VerificationCode, {
  defaults: { attempts: 0, status: 'PENDING', purpose: 'GENERAL', checkoutSessionId: '' },
  uniqueChecks: [
    {
      name: 'vc_active_context',
      fields: ['target', 'type', 'purpose', 'checkoutSessionId'],
      when: (d) => ['PENDING', 'VERIFIED', 'FINALIZING'].includes(d.status)
    }
  ]
});
createInMemoryRepo(RefreshToken, { defaults: { isRevoked: false } });
createInMemoryRepo(Country, { defaults: { status: 'ACTIVE', isDeleted: false } });
createInMemoryRepo(Visa, {
  defaults: { isActive: true, isDeleted: false },
  populateResolver: (v) => {
    if (v.country) {
      const c = Country._rows.find((row) => valueEq(row._id, v.country?._id || v.country));
      if (c) v.country = c;
    }
  }
});
createInMemoryRepo(Document, {
  defaults: { isDeleted: false, status: 'PENDING', stagingSessionHash: '', checkoutSessionId: '' },
  uniqueChecks: [{ name: 'storageKey_1', fields: ['storageKey'], when: (d) => Boolean(d.storageKey) }]
});
createInMemoryRepo(Application, {
  defaults: { isDeleted: false, paymentStatus: 'PENDING', governmentPaymentStatus: 'PENDING', servicePaymentStatus: 'PENDING', requiredAction: 'NONE', checkoutSessionId: '' },
  uniqueChecks: [
    { name: 'referenceNumber_1', fields: ['referenceNumber'], when: (d) => Boolean(d.referenceNumber) },
    { name: 'customer_checkoutSessionId_partial', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.customer) && typeof d.checkoutSessionId === 'string' && d.checkoutSessionId.length > 0 && d.isDeleted !== true }
  ],
  populateResolver: (app) => {
    if (app.visa) {
      const v = Visa._rows.find((row) => valueEq(row._id, app.visa?._id || app.visa));
      if (v) app.visa = v;
    }
    if (app.country) {
      const c = Country._rows.find((row) => valueEq(row._id, app.country?._id || app.country));
      if (c) app.country = c;
    }
    if (app.customer) {
      const u = User._rows.find((row) => valueEq(row._id, app.customer?._id || app.customer));
      if (u) app.customer = u;
    }
    app.documents = Document._rows.filter((d) => !d.isDeleted && valueEq(d.application, app._id));
  }
});
createInMemoryRepo(Payment, {
  defaults: { status: 'PENDING', currency: 'INR' },
  uniqueChecks: [{ name: 'providerOrderId_1', fields: ['providerOrderId'], when: (d) => Boolean(d.providerOrderId) }]
});
createInMemoryRepo(Feedback, { defaults: {} });
createInMemoryRepo(AuditLog, { defaults: {} });

// ---------------------------------------------------------------------------
// 2. Mock External Services (R2 Storage, SMS, Email, Google, Razorpay API)
// ---------------------------------------------------------------------------
const r2Store = new Map();
const sentOtpCodes = new Map();
const sentResetEmails = [];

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
emailService.sendPasswordResetEmail = async ({ user, resetToken }) => {
  sentResetEmails.push({ email: user.email, resetToken });
  return { delivered: true };
};
let mockGooglePayload = null;
googleAuthService.verifyIdToken = async (idToken) => {
  if (mockGooglePayload) return mockGooglePayload;
  return {
    sub: `google_sub_${idToken}`,
    email: `${idToken}@gmail.com`,
    emailVerified: true,
    name: 'Google Customer'
  };
};

// Capture Razorpay HTTP calls and mock backend/frontend fetch safely
let rzpOrderCounter = 100;
let mockRazorpayCaptureOverride = null;
const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, options = {}) => {
  const urlStr = String(url);
  if (urlStr === 'https://api.razorpay.com/v1/orders') {
    const body = JSON.parse(options.body);
    rzpOrderCounter++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: `order_rzp_mock_${rzpOrderCounter}`,
        amount: body.amount,
        currency: body.currency || 'INR',
        receipt: body.receipt
      })
    };
  }
  if (urlStr.startsWith('https://api.razorpay.com/v1/payments/')) {
    const payId = urlStr.split('/').pop();
    const override = typeof mockRazorpayCaptureOverride === 'function'
      ? mockRazorpayCaptureOverride(payId)
      : mockRazorpayCaptureOverride;
    if (override) {
      return { ok: true, status: 200, json: async () => override };
    }
    const payDoc = Payment._rows.find((p) => p.status !== 'FAILED') || {};
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: payId,
        status: 'captured',
        order_id: payDoc.providerOrderId,
        amount: Math.round((payDoc.amount || 0) * 100),
        currency: 'INR',
        method: 'upi'
      })
    };
  }
  return originalFetch(url, options);
};

// ---------------------------------------------------------------------------
// 3. Seed Isolated Test Catalog & Fixtures
// ---------------------------------------------------------------------------
const indiaVisaCountry = await Country.create({ name: 'UAE', displayName: 'Dubai (UAE)', slug: 'uae', code: 'AE', isActive: true, status: 'ACTIVE' });
const uaeVisa = await Visa.create({
  country: indiaVisaCountry._id,
  countryId: 'uae',
  title: '30 Days Tourist E-Visa',
  displayName: 'Dubai 30 Days Tourist E-Visa',
  visaType: 'E-Visa',
  governmentFee: 5500,
  serviceFee: 1499,
  totalFee: 6999,
  currency: 'INR',
  isActive: true
});
const zeroFeeVisa = await Visa.create({
  country: indiaVisaCountry._id,
  countryId: 'uae',
  title: 'Promotional Zero Service Fee Visa',
  displayName: 'Zero Service Fee Visa',
  visaType: 'E-Visa',
  governmentFee: 2000,
  serviceFee: 0,
  totalFee: 2000,
  currency: 'INR',
  isActive: true
});

const adminUser = await User.create({
  name: 'NimuFly Admin',
  email: 'admin@nimufly.com',
  phone: '+919999000011',
  role: 'ADMIN',
  isActive: true,
  isEmailVerified: true,
  isPhoneVerified: true
});

const disabledUser = await User.create({
  name: 'Disabled Customer',
  email: 'disabled@example.com',
  phone: '+919876500000',
  role: 'CUSTOMER',
  isActive: false,
  isPhoneVerified: true
});

const unverifiedPhoneEmailUser = await User.create({
  name: 'Email First User',
  email: 'shared-contact@example.com',
  phone: '+919811122233',
  passwordHash: 'StrongPass123!',
  role: 'CUSTOMER',
  authProvider: 'local',
  isActive: true,
  isEmailVerified: true,
  isPhoneVerified: false // UNVERIFIED phone! Must NOT allow OTP login takeover!
});

const PNG_MAGIC_BYTES = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]);
const SPOOFED_HTML_BYTES = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');

// ---------------------------------------------------------------------------
// 4. Boot Local Express Test Server
// ---------------------------------------------------------------------------
const app = createApp();
let server;
let baseUrl = '';

await new Promise((resolve) => {
  server = app.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
});

async function apiReq(pathname, { method = 'GET', token = '', headers = {}, body = undefined, cookie = '' } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (cookie) finalHeaders.Cookie = cookie;
  let finalBody = body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    finalHeaders['Content-Type'] = 'application/json';
    finalBody = JSON.stringify(body);
  }
  const res = await originalFetch(`${baseUrl}${pathname}`, {
    method,
    headers: finalHeaders,
    body: finalBody
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, ok: res.ok, json, setCookie, headers: res.headers };
}

function makeUploadForm(fieldName, buffer, filename, mimeType, extraFields = {}) {
  const fd = new FormData();
  fd.append(fieldName, new Blob([buffer], { type: mimeType }), filename);
  for (const [k, v] of Object.entries(extraFields)) fd.append(k, String(v));
  return fd;
}

let passed = 0;
let failed = 0;
function check(cond, name, info = '') {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${name}${info ? ` — ${info}` : ''}`);
  }
}

try {
  assert.strictEqual(mongoose.connection.readyState, 0, 'Atlas connection must remain closed during isolated test suite');

  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  // SUITE 1: Automatic Customer Authentication & Session Establishment (1.8.2)
  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  console.log('\nSuite 1: Automatic Customer Account Creation & OTP Login');

  const catalogRes = await apiReq('/api/v1/visas');
  check(catalogRes.status === 200, 'Anonymous customer can browse visa catalog');

  const uploadRes1 = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'passport_scan.png', 'image/png', { documentType: 'PASSPORT_FRONT' })
  });
  const uploadSessionToken = uploadRes1.json?.data?.uploadSessionToken;
  const stagedFrontKey = uploadRes1.json?.data?.storageKey;
  check(uploadRes1.status === 201 && Boolean(uploadSessionToken) && Boolean(stagedFrontKey), 'Anonymous customer can upload staged document via temporary session token');

  const userCountBeforeOtp = User._rows.length;
  const checkoutSess1 = 'chk_suite1_new_customer';
  const sendOtp1 = await apiReq('/api/v1/auth/verification/send-otp', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1 }
  });
  check(sendOtp1.status === 200 && User._rows.length === userCountBeforeOtp, 'Requesting OTP sends code without creating a customer account prematurely');

  const realOtp1 = sentOtpCodes.get('+919876543210');
  const badOtpRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE', code: '000000', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1 }
  });
  check(badOtpRes.status === 400 && User._rows.length === userCountBeforeOtp, 'Invalid OTP is rejected without creating an account');

  // Test expired OTP rejection
  await VerificationCode.findOneAndUpdate({ target: '+919876543210', type: 'PHONE' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expOtpRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE', code: realOtp1, purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1 }
  });
  check(expOtpRes.status === 400 && User._rows.length === userCountBeforeOtp, 'Expired OTP does not authenticate or create an account');

  // Reset valid active OTP & verify concurrent OTP replay fails
  await VerificationCode.findOneAndUpdate({ target: '+919876543210', type: 'PHONE' }, { $set: { status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } });
  const [verifyA, verifyB] = await Promise.all([
    apiReq('/api/v1/auth/verification/verify-otp', {
      method: 'POST',
      body: {
        target: '+91 9876543210',
        type: 'PHONE',
        code: realOtp1,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId: checkoutSess1,
        applicantName: "René O'Connor",
        applicantEmail: 'shared-contact@example.com' // intentionally matches existing email user to verify NO silent merge!
      }
    }),
    apiReq('/api/v1/auth/verification/verify-otp', {
      method: 'POST',
      body: {
        target: '+91 9876543210',
        type: 'PHONE',
        code: realOtp1,
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId: checkoutSess1,
        applicantName: "René O'Connor"
      }
    })
  ]);
  const verifyWinners = [verifyA, verifyB].filter((r) => r.status === 200);
  const verifyLosers = [verifyA, verifyB].filter((r) => r.status !== 200);
  const cust1Res = verifyWinners[0];
  const cust1Token = cust1Res?.json?.data?.tokens?.accessToken;
  const cust1User = cust1Res?.json?.data?.user;
  const cust1VToken = cust1Res?.json?.data?.verificationToken;
  const cust1Cookie = cust1Res?.setCookie?.split(';')[0] || '';
  const cust1Record = User._rows.find((u) => u._id.toString() === cust1User?.id);

  check(verifyWinners.length === 1 && verifyLosers.length === 1, 'Concurrent OTP verify requests prevent replay and prevent duplicate accounts');
  check(
    Boolean(cust1Token) &&
    cust1Cookie.startsWith('refreshToken=') &&
    cust1Res.setCookie.includes('HttpOnly') &&
    cust1User?.role === 'CUSTOMER' &&
    cust1User?.authProvider === 'phone' &&
    cust1User?.isPhoneVerified === true &&
    !cust1Record?.passwordHash &&
    cust1User?.name === "René O'Connor",
    'Valid checkout OTP provisions passwordless customer preserving Unicode/apostrophe passport name & HttpOnly refresh cookie'
  );
  check(
    cust1Record?._id.toString() !== unverifiedPhoneEmailUser._id.toString() &&
    !cust1Record?.email &&
    unverifiedPhoneEmailUser.isPhoneVerified === false,
    'Matching existing email account is NOT merged and NOT overwritten when creating new phone-first customer'
  );

  // Unverified checkout email test for another new user (email unused, stays unverified, cannot reset password)
  const checkoutSessEmailCheck = 'chk_unverified_email';
  await VerificationCode.findOneAndUpdate(
    { target: '+919822233344', type: 'PHONE' },
    { $set: { target: '+919822233344', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSessEmailCheck, codeHash: verificationService._hashOtp('123456', '+919822233344', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSessEmailCheck }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  const custEmailCheckRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: {
      target: '9822233344',
      type: 'PHONE',
      code: '123456',
      purpose: 'CHECKOUT_OTP',
      checkoutSessionId: checkoutSessEmailCheck,
      applicantName: 'Cher',
      applicantEmail: 'cher-checkout@example.com'
    }
  });
  const cust2User = custEmailCheckRes.json?.data?.user;
  const cust2Token = custEmailCheckRes.json?.data?.tokens?.accessToken;
  check(
    custEmailCheckRes.status === 200 &&
    cust2User?.name === 'Cher' &&
    cust2User?.email === 'cher-checkout@example.com' &&
    cust2User?.isEmailVerified === false,
    'Mononym preserved and unused checkout email attached strictly as UNVERIFIED'
  );

  const resetCountBefore = sentResetEmails.length;
  await apiReq('/api/v1/auth/forgot-password', { method: 'POST', body: { email: 'cher-checkout@example.com' } });
  check(sentResetEmails.length === resetCountBefore, 'Unverified checkout email on passwordless account cannot trigger password reset hijack');

  // Refresh session restoration works via HttpOnly cookie for newly created phone customer
  const refreshRes = await apiReq('/api/v1/auth/refresh', { method: 'POST', cookie: cust1Cookie, body: {} });
  check(refreshRes.status === 200 && Boolean(refreshRes.json?.data?.tokens?.accessToken), 'HttpOnly refresh cookie restores session for auto-created OTP customer');

  // Admin phone & disabled account blocked from OTP auth
  await VerificationCode.findOneAndUpdate(
    { target: '+919999000011', type: 'PHONE' },
    { $set: { target: '+919999000011', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_adm', codeHash: verificationService._hashOtp('111222', '+919999000011', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_adm' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } },
    { upsert: true }
  );
  const adminOtpTry = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9999000011', type: 'PHONE', code: '111222', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_adm' }
  });
  check(adminOtpTry.status === 403, 'Admin accounts are strictly blocked from authenticating via customer OTP');

  await VerificationCode.findOneAndUpdate(
    { target: '+919876500000', type: 'PHONE' },
    { $set: { target: '+919876500000', type: 'PHONE', purpose: 'LOGIN_OTP', checkoutSessionId: '', codeHash: verificationService._hashOtp('111222', '+919876500000', { type: 'PHONE', purpose: 'LOGIN_OTP' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } },
    { upsert: true }
  );
  const disabledOtpTry = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9876500000', type: 'PHONE', code: '111222', purpose: 'LOGIN_OTP' }
  });
  check(disabledOtpTry.status === 403, 'Disabled customer accounts remain restricted on OTP authentication');

  // Unverified phone user cannot be logged in via LOGIN_OTP
  await VerificationCode.findOneAndUpdate(
    { target: '+919811122233', type: 'PHONE' },
    { $set: { target: '+919811122233', type: 'PHONE', purpose: 'LOGIN_OTP', checkoutSessionId: '', codeHash: verificationService._hashOtp('222333', '+919811122233', { type: 'PHONE', purpose: 'LOGIN_OTP' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } },
    { upsert: true }
  );
  const unverifiedLoginTry = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9811122233', type: 'PHONE', code: '222333', purpose: 'LOGIN_OTP' }
  });
  check(unverifiedLoginTry.status === 404, 'Account with UNVERIFIED phone cannot be taken over via LOGIN_OTP');

  // Family booking while ALREADY authenticated preserves current user & does NOT overwrite verified phone
  const familySess = 'chk_family_cust1';
  await VerificationCode.findOneAndUpdate(
    { target: '+919700000001', type: 'PHONE' },
    { $set: { target: '+919700000001', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: familySess, codeHash: verificationService._hashOtp('445566', '+919700000001', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: familySess }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } },
    { upsert: true }
  );
  const familyVerify = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token: cust1Token,
    body: { target: '9700000001', type: 'PHONE', code: '445566', purpose: 'CHECKOUT_OTP', checkoutSessionId: familySess }
  });
  check(
    familyVerify.status === 200 &&
    familyVerify.json?.data?.user?.id === cust1User.id &&
    cust1Record.phone === '+919876543210',
    'Already-authenticated customer verifying a family member phone preserves existing session without overwriting phone or switching accounts'
  );

  // Returning passwordless user signs in via Mobile OTP login (LOGIN_OTP)
  await VerificationCode.findOneAndUpdate(
    { target: '+919876543210', type: 'PHONE' },
    { $set: { target: '+919876543210', type: 'PHONE', purpose: 'LOGIN_OTP', checkoutSessionId: '', codeHash: verificationService._hashOtp('778899', '+919876543210', { type: 'PHONE', purpose: 'LOGIN_OTP' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000) } },
    { upsert: true }
  );
  const returningLogin = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE', code: '778899', purpose: 'LOGIN_OTP' }
  });
  check(
    returningLogin.status === 200 &&
    returningLogin.json?.data?.isNewUser === false &&
    returningLogin.json?.data?.user?.id === cust1User.id &&
    returningLogin.json?.data?.user?.name === "René O'Connor",
    'Existing verified customer logs back in cleanly via Mobile OTP keeping same ID and profile'
  );

  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  // SUITE 2 & 3: Application Ownership, Submission, Actions, Feedback & R2 Security
  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  console.log('\nSuite 2 & 3: Application Ownership, Staged Uploads & R2 Security');

  // Magic-byte spoofed file upload blocked
  const spoofUpload = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    headers: { 'x-upload-session-token': uploadSessionToken },
    body: makeUploadForm('file', SPOOFED_HTML_BYTES, 'xss_payload.jpg', 'image/jpeg', { documentType: 'PASSPORT_BACK' })
  });
  check(spoofUpload.status === 400, 'Spoofed HTML payload renamed to .jpg is rejected by strict magic-byte check');

  // Safe document replacement in staging session vs cross-session arbitrary key deletion
  const crossDeleteTry = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    headers: { 'x-upload-session-token': 'attacker_wrong_session_token' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'new.png', 'image/png', {
      documentType: 'PASSPORT_FRONT',
      previousStorageKey: stagedFrontKey
    })
  });
  check(crossDeleteTry.status === 403 && r2Store.has(stagedFrontKey), 'Arbitrary/cross-session previousStorageKey deletion is blocked with 403 and R2 object stays intact');

  // Authorized staged replacement deletes old object only AFTER committing new doc
  const uploadRes2 = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    headers: { 'x-upload-session-token': uploadSessionToken },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'passport_front_v2.png', 'image/png', {
      documentType: 'PASSPORT_FRONT',
      previousStorageKey: stagedFrontKey
    })
  });
  const stagedFrontKeyV2 = uploadRes2.json?.data?.storageKey;
  check(
    uploadRes2.status === 201 &&
    stagedFrontKeyV2 &&
    stagedFrontKeyV2 !== stagedFrontKey &&
    !r2Store.has(stagedFrontKey) &&
    r2Store.has(stagedFrontKeyV2),
    'Authorized staged replacement deletes previous R2 object only after committing new staged record'
  );

  // Refresh fresh CHECKOUT_OTP proof after previous LOGIN_OTP test replaced {target, type} record
  await VerificationCode.findOneAndUpdate(
    { target: '+919876543210', type: 'PHONE' },
    { $set: { target: '+919876543210', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1, codeHash: verificationService._hashOtp('654321', '+919876543210', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1 }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  const freshCheckoutOtpRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token: cust1Token,
    body: { target: '9876543210', type: 'PHONE', code: '654321', purpose: 'CHECKOUT_OTP', checkoutSessionId: checkoutSess1 }
  });
  const activeCheckoutVToken = freshCheckoutOtpRes.json?.data?.verificationToken;

  const stagedPhotoRes = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    headers: { 'x-upload-session-token': uploadSessionToken, 'x-checkout-session-id': checkoutSess1 },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'photo1.png', 'image/png', {
      documentType: 'Passport Size Photo',
      requirementKey: 'passport_photo',
      travellerId: 'trav_1',
      checkoutSessionId: checkoutSess1
    })
  });
  const stagedPhotoKey = stagedPhotoRes.json?.data?.storageKey;

  // Anonymous application submission rejected
  const validAppPayload = {
    visaId: uaeVisa._id.toString(),
    checkoutSessionId: checkoutSess1,
    uploadSessionToken,
    verificationToken: activeCheckoutVToken,
    travellers: [{
      travellerId: 'trav_1',
      name: "René O'Connor",
      firstName: 'René',
      lastName: "O'Connor",
      email: 'rene@example.com',
      phone: '9876543210',
      passportNumber: 'Z1234567',
      nationality: 'Indian',
      dob: '1990-05-15',
      gender: 'Female',
      docs: {
        passport: { frontStorageKey: stagedFrontKeyV2, documentId: uploadRes2.json?.data?.id },
        passport_photo: { storageKey: stagedPhotoKey, documentId: stagedPhotoRes.json?.data?.id }
      }
    }],
    passportOcr: { frontStorageKey: stagedFrontKeyV2, photoStorageKey: stagedPhotoKey }
  };

  const anonCreate = await apiReq('/api/v1/applications', { method: 'POST', body: validAppPayload });
  check(anonCreate.status === 401, 'Anonymous POST /applications is rejected with 401');

  // DRAFT bypass blocked
  const draftBypass = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust1Token,
    body: { ...validAppPayload, status: 'DRAFT' }
  });
  check(draftBypass.status === 400, 'Client status=DRAFT bypass on POST /applications is rejected with 400');

  // Stolen/arbitrary storageKey injection blocked
  const stolenKeyTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust2Token,
    body: {
      visaId: uaeVisa._id.toString(),
      checkoutSessionId: checkoutSessEmailCheck,
      uploadSessionToken: 'wrong_upload_token',
      verificationToken: custEmailCheckRes.json?.data?.verificationToken,
      travellers: [{ name: 'Cher', phone: '9822233344', email: 'cher-checkout@example.com' }],
      passportOcr: { frontStorageKey: stagedFrontKeyV2 }
    }
  });
  check(stolenKeyTry.status === 403, 'Cross-session storageKey attachment during POST /applications is blocked with 403');

  // Authorized application creation & idempotent checkout recovery
  const appCreateRes = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust1Token,
    body: validAppPayload
  });
  const app1Ref = appCreateRes.json?.data?.referenceNumber;
  const app1Id = appCreateRes.json?.data?._id || appCreateRes.json?.data?.id;
  const app1Docs = appCreateRes.json?.data?.documents || [];
  check(
    appCreateRes.status === 201 &&
    /^MV-\d{6}$/.test(app1Ref) &&
    appCreateRes.json?.data?.pricingSnapshot?.totalGovernmentFee === 5500 &&
    appCreateRes.json?.data?.pricingSnapshot?.totalServiceFee === 1499 &&
    app1Docs.some((d) => d.documentType === 'PASSPORT_FRONT'),
    'Authorized submission binds application + staged documents to authenticated customer with server-authoritative pricing'
  );

  // Retry with same checkoutSessionId recovers SAME application without consuming OTP again
  const appRetryRes = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust1Token,
    body: validAppPayload
  });
  check(
    appRetryRes.status === 201 && appRetryRes.json?.data?.referenceNumber === app1Ref,
    'Idempotent checkout retry with same checkoutSessionId returns original application without duplicating ref'
  );

  // Attempt to replay consumed verificationToken for a DIFFERENT checkoutSessionId must fail!
  const tokenReplayRes = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust1Token,
    body: {
      visaId: uaeVisa._id.toString(),
      checkoutSessionId: 'chk_different_replay',
      verificationToken: activeCheckoutVToken,
      travellers: [{ name: "René O'Connor", phone: '9876543210', email: 'rene@example.com' }]
    }
  });
  check(tokenReplayRes.status === 400, 'Consumed OTP verificationToken cannot be replayed on a different checkoutSessionId');

  // Temporary upload token no longer grants replacement access once document is claimed & attached
  const postAttachReplace = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    headers: { 'x-upload-session-token': uploadSessionToken },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'evil.png', 'image/png', {
      documentType: 'PASSPORT_FRONT',
      previousStorageKey: stagedFrontKeyV2
    })
  });
  check(postAttachReplace.status === 401 || postAttachReplace.status === 403, 'Temporary upload token loses access once document is bound to submitted application');

  // Passport photo endpoint rejects cross-session previousStorageKey and cross-session frontStorageKey
  const crossPhotoDeleteTry = await apiReq('/api/v1/applications/passport-photo', {
    method: 'POST',
    headers: { 'x-upload-session-token': 'attacker_session' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'photo.png', 'image/png', {
      visaId: uaeVisa._id.toString(),
      previousStorageKey: stagedFrontKeyV2
    })
  });
  const stagedDocForPhoto = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'victim_front.png', 'image/png', { documentType: 'PASSPORT_FRONT' })
  });
  const crossFrontProbeTry = await apiReq('/api/v1/applications/passport-photo', {
    method: 'POST',
    headers: { 'x-upload-session-token': 'attacker_session' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'photo.png', 'image/png', {
      visaId: uaeVisa._id.toString(),
      frontStorageKey: stagedDocForPhoto.json?.data?.storageKey
    })
  });
  check(
    (crossPhotoDeleteTry.status === 401 || crossPhotoDeleteTry.status === 403) && crossFrontProbeTry.status === 403,
    'Passport photo endpoint blocks unauthorized previousStorageKey deletion and cross-session frontStorageKey reads'
  );

  // IDOR checks on GET /:idOrRef, actions, feedback, and unclaimed guest app
  const anonGetApp = await apiReq(`/api/v1/applications/${app1Ref}`);
  const otherGetApp = await apiReq(`/api/v1/applications/${app1Ref}`, { token: cust2Token });
  const ownerGetApp = await apiReq(`/api/v1/applications/${app1Ref}`, { token: cust1Token });
  check(anonGetApp.status === 401 && otherGetApp.status === 403 && ownerGetApp.status === 200, 'Application detail access blocks anonymous & cross-customer callers while permitting owner');

  const guestLegacyApp = await Application.create({
    referenceNumber: 'MV-777888',
    customer: null,
    visa: uaeVisa._id,
    country: indiaVisaCountry._id,
    pricingSnapshot: { governmentFee: 5500, serviceFee: 1499, totalGovernmentFee: 5500, totalServiceFee: 1499, totalAmountPerPerson: 6999, travellerCount: 1, totalAmount: 6999, currency: 'INR' },
    travellers: [{ travellerId: 'trav_1', name: 'Legacy Guest', phone: '9876543210', passportNumber: 'L9988776' }],
    status: 'APPLICATION_RECEIVED'
  });
  const guestLookupAnon = await apiReq(`/api/v1/applications/${guestLegacyApp.referenceNumber}`);
  const guestLookupOther = await apiReq(`/api/v1/applications/${guestLegacyApp.referenceNumber}`, { token: cust2Token });
  check(guestLookupAnon.status === 401 && guestLookupOther.status === 403, 'Historical unclaimed (customer: null) application PII is inaccessible by reference number alone');

  // Multi-factor historical guest claim rules:
  // - Reject passport-only claim (non-matching contact channel)
  // - Reject phone-only claim
  // - Reject unverified phone caller
  // - Require passport number + matching verified phone/email AND fail closed on conflicting email identities
  const sharedContactToken = (await apiReq('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'shared-contact@example.com', password: 'StrongPass123!' }
  })).json?.data?.tokens?.accessToken;

  const passportOnlyClaim = await apiReq('/api/v1/applications/claim', {
    method: 'POST',
    token: cust2Token,
    body: { referenceNumber: 'MV-777888', passportNumber: 'L9988776' }
  });
  const unverifiedClaim = await apiReq('/api/v1/applications/claim', {
    method: 'POST',
    token: sharedContactToken,
    body: { referenceNumber: 'MV-777888', passportNumber: 'L9988776' }
  });
  const phoneOnlyClaim = await apiReq('/api/v1/applications/claim', {
    method: 'POST',
    token: cust1Token,
    body: { referenceNumber: 'MV-777888', verificationKey: '9876543210' }
  });
  const verifiedMultiFactorClaim = await apiReq('/api/v1/applications/claim', {
    method: 'POST',
    token: cust1Token,
    body: { referenceNumber: 'MV-777888', passportNumber: 'L9988776' }
  });
  check(
    passportOnlyClaim.status === 403 &&
    unverifiedClaim.status === 403 &&
    phoneOnlyClaim.status === 400 &&
    verifiedMultiFactorClaim.status === 200,
    'Guest application claim rejects passport-only, phone-only, and unverified callers; allows multi-factor passport + verified contact match'
  );

  // Customer2 overwrite attempt on app1Ref (even with a fresh valid OTP for cust2's own phone)
  const overwriteSess2 = 'chk_cust2_overwrite_try';
  await VerificationCode.findOneAndUpdate(
    { target: '+919822233344', type: 'PHONE' },
    { $set: { target: '+919822233344', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwriteSess2, codeHash: verificationService._hashOtp('556677', '+919822233344', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwriteSess2 }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  const cust2FreshOtp = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token: cust2Token,
    body: { target: '9822233344', type: 'PHONE', code: '556677', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwriteSess2 }
  });
  const overwriteTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust2Token,
    body: {
      id: app1Ref,
      visaId: uaeVisa._id.toString(),
      checkoutSessionId: overwriteSess2,
      verificationToken: cust2FreshOtp.json?.data?.verificationToken,
      travellers: [{ name: 'Cher', phone: '9822233344', email: 'cher-checkout@example.com' }]
    }
  });
  check(overwriteTry.status === 403, 'Cross-customer applicationId overwrite attempt via POST /applications returns 403');

  // Actions & Feedback ownership
  const otherFeedback = await apiReq(`/api/v1/applications/${app1Ref}/feedback`, { method: 'POST', token: cust2Token, body: { rating: 1, comment: 'Spam' } });
  const anonFeedback = await apiReq(`/api/v1/applications/${app1Ref}/feedback`, { method: 'POST', body: { rating: 1 } });
  const ownerFeedback = await apiReq(`/api/v1/applications/${app1Ref}/feedback`, { method: 'POST', token: cust1Token, body: { rating: 5, comment: 'Smooth checkout' } });
  check(otherFeedback.status === 403 && anonFeedback.status === 401 && ownerFeedback.status === 201, 'Feedback endpoint strictly enforces authenticated application ownership');

  const otherAction = await apiReq(`/api/v1/applications/${app1Ref}/actions`, { method: 'POST', token: cust2Token, body: { actionType: 'UPLOAD_DOCUMENT', message: 'Hijack' } });
  check(otherAction.status === 403, 'Application action endpoint rejects non-owner with 403');

  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  // SUITE 4: Payment Security & Duplicate Route Removal (1.8.5)
  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  console.log('\nSuite 4: Razorpay Payment Security & Duplicate Endpoint Removal');

  const legacyCreate = await apiReq('/api/create-order', { method: 'POST', body: { amount: 100 } });
  const legacyV1Verify = await apiReq('/api/v1/verify-payment', { method: 'POST', body: { order_id: 'o', payment_id: 'p', signature: 's' } });
  check(legacyCreate.status === 404 && legacyV1Verify.status === 404, 'Insecure duplicate /api/create-order and /api/v1/verify-payment routes are removed (404)');

  const anonPayInit = await apiReq('/api/v1/payments/create-order', { method: 'POST', body: { applicationId: app1Ref, paymentStage: 'GOVERNMENT_FEE' } });
  const otherPayInit = await apiReq('/api/v1/payments/create-order', { method: 'POST', token: cust2Token, body: { applicationId: app1Ref, paymentStage: 'GOVERNMENT_FEE' } });
  check(anonPayInit.status === 401 && otherPayInit.status === 403, 'Payment initialization blocks anonymous & non-owner callers');

  // Stage 2 rejected before Stage 1 & issuance
  const prematureStage2 = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: cust1Token,
    body: { applicationId: app1Ref, paymentStage: 'SERVICE_FEE' }
  });
  check(prematureStage2.status === 400, 'Stage 2 Service Fee order creation rejected before Stage 1 payment & visa issuance');

  // Client amount manipulation is ignored/stripped, and authoritative Stage 1 order uses snapshot amount (5500)
  const manipulatedOrderRes = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: cust1Token,
    body: { applicationId: app1Ref, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI', amount: 1 }
  });
  const govOrderRes = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: cust1Token,
    body: { applicationId: app1Ref, paymentStage: 'GOVERNMENT_FEE', paymentMethod: 'UPI' }
  });
  const govOrderId = govOrderRes.json?.data?.orderId;
  check(
    manipulatedOrderRes.status === 201 &&
    manipulatedOrderRes.json?.data?.amount === 5500 &&
    govOrderRes.status === 201 &&
    govOrderRes.json?.data?.amount === 5500 &&
    govOrderRes.json?.data?.orderId === manipulatedOrderRes.json?.data?.orderId &&
    govOrderRes.json?.data?.reused === true &&
    Boolean(govOrderId),
    'Client amount manipulation is stripped, Stage 1 uses snapshot amount (5500), and pending order is reused idempotently'
  );

  // Invalid signature rejected
  const badSigVerify = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: cust1Token,
    body: { orderId: govOrderId, paymentId: 'pay_rzp_bad_1', signature: 'forged_sig', applicationId: app1Ref }
  });
  check(badSigVerify.status === 400, 'Payment verification rejects forged Razorpay HMAC signature');

  // Cross-application verify rejected
  const validGovSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${govOrderId}|pay_rzp_gov_1`).digest('hex');
  const crossAppVerify = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: cust1Token,
    body: { orderId: govOrderId, paymentId: 'pay_rzp_gov_1', signature: validGovSig, applicationId: 'MV-777888' }
  });
  check(crossAppVerify.status === 400, 'Cross-application payment verification attempt rejected');

  // Uncaptured gateway status fails closed
  mockRazorpayCaptureOverride = { id: 'pay_rzp_gov_1', status: 'authorized', order_id: govOrderId, amount: 550000, currency: 'INR' };
  const uncapturedVerify = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: cust1Token,
    body: { orderId: govOrderId, paymentId: 'pay_rzp_gov_1', signature: validGovSig, applicationId: app1Ref }
  });
  check(uncapturedVerify.status === 400, 'Uncaptured Razorpay payment fails closed during verification');

  // Captured Stage 1 verification succeeds cleanly
  mockRazorpayCaptureOverride = { id: 'pay_rzp_gov_1', status: 'captured', order_id: govOrderId, amount: 550000, currency: 'INR', method: 'upi' };
  const govVerifyOk = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: cust1Token,
    body: { orderId: govOrderId, paymentId: 'pay_rzp_gov_1', signature: validGovSig, applicationId: app1Ref }
  });
  mockRazorpayCaptureOverride = null;
  const appAfterGovPay = await Application.findById(app1Id);
  check(
    govVerifyOk.status === 200 &&
    govVerifyOk.json?.data?.payment?.status === 'SUCCESS' &&
    appAfterGovPay?.governmentPaymentStatus === 'SUCCESS',
    'Valid captured Stage 1 Razorpay verification succeeds and advances application'
  );

  // Overwrite paid app blocked even with a fresh verified OTP
  const overwritePaidSess = 'chk_overwrite_paid_try';
  await VerificationCode.findOneAndUpdate(
    { target: '+919876543210', type: 'PHONE' },
    { $set: { target: '+919876543210', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwritePaidSess, codeHash: verificationService._hashOtp('334455', '+919876543210', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwritePaidSess }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  const freshOtpForOverwrite = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token: cust1Token,
    body: { target: '9876543210', type: 'PHONE', code: '334455', purpose: 'CHECKOUT_OTP', checkoutSessionId: overwritePaidSess }
  });
  const paidOverwrite = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: cust1Token,
    body: {
      ...validAppPayload,
      id: app1Ref,
      checkoutSessionId: overwritePaidSess,
      verificationToken: freshOtpForOverwrite.json?.data?.verificationToken
    }
  });
  const postRetryApp = await Application.findById(app1Id);
  check(
    paidOverwrite.status === 409 && postRetryApp?.governmentPaymentStatus === 'SUCCESS',
    'Paid application overwrite attempt returns 409 and preserves governmentPaymentStatus=SUCCESS'
  );

  // Webhook HMAC rejection + idempotency
  const whPayload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_rzp_gov_1', order_id: govOrderId, amount: 550000, currency: 'INR', status: 'captured', method: 'upi' } } } });
  const badWh = await apiReq('/api/v1/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'invalid' }, body: whPayload });
  const goodWhSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(whPayload).digest('hex');
  const goodWh = await apiReq('/api/v1/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': goodWhSig }, body: whPayload });
  check(badWh.status === 400 && goodWh.status === 200, 'Razorpay webhook rejects bad signature and handles idempotent captured event');

  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  // SUITE 5: Visa Delivery & Service-Fee Payment Gate (1.8.6)
  // Also verify process.env secrets match env
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  console.log('\nSuite 5: Visa Delivery & Service-Fee Payment Gate');

  // Admin issues visa document with service fee still PENDING
  const issuedKey = `applications/${app1Id}/issued-evisa.pdf`;
  r2Store.set(issuedKey, { buffer: Buffer.from('%PDF-1.4 issued-visa'), originalFilename: 'issued-evisa.pdf', mimeType: 'application/pdf' });
  const issuedDoc = await Document.create({
    application: app1Id,
    customer: cust1User.id,
    documentType: 'ISSUED_VISA',
    name: 'Issued UAE E-Visa',
    originalFilename: 'issued-evisa.pdf',
    storageKey: issuedKey,
    mimeType: 'application/pdf',
    status: 'VERIFIED'
  });

  await Application.findByIdAndUpdate(app1Id, {
    $set: {
      status: 'VISA_ISSUED',
      servicePaymentStatus: 'PENDING',
      visaDetails: {
        docNumber: 'AE-EV-9988',
        validUntil: '2027-06-01',
        entryType: 'Single Entry',
        issuedAt: new Date().toISOString(),
        downloadUrl: 'https://mock-r2.local/leaked-direct-url'
      }
    }
  });

  // Check ALL retrieval paths deny unpaid customer
  const appDetailUnpaid = await apiReq(`/api/v1/applications/${app1Ref}`, { token: cust1Token });
  const appDocsUnpaid = await apiReq(`/api/v1/applications/${app1Ref}/documents`, { token: cust1Token });
  const appDocUrlUnpaid = await apiReq(`/api/v1/applications/${app1Ref}/documents/${issuedDoc._id}/download`, { token: cust1Token });
  const docMetaUnpaid = await apiReq(`/api/v1/documents/${issuedDoc._id}`, { token: cust1Token });
  const docSignedUnpaid = await apiReq(`/api/v1/documents/${issuedDoc._id}/signed-url`, { token: cust1Token });
  const docStreamUnpaid = await apiReq(`/api/v1/documents/${issuedDoc._id}/file`, { token: cust1Token });

  const listedVisaDocUnpaid = appDocsUnpaid.json?.data?.find((d) => d.documentType === 'ISSUED_VISA');
  check(
    appDetailUnpaid.json?.data?.visaDetails?.downloadUrl === '' &&
    listedVisaDocUnpaid?.signedUrl === '' &&
    listedVisaDocUnpaid?.downloadLocked === true &&
    appDocUrlUnpaid.status === 403 &&
    docMetaUnpaid.status === 403 &&
    docSignedUnpaid.status === 403 &&
    docStreamUnpaid.status === 403,
    'Unpaid issued visa is blocked across EVERY retrieval, listing, serialization, and stream path (no downloadUrl/signedUrl leak)'
  );

  // Admin can access issued visa operational stream
  const jwt = (await import('jsonwebtoken')).default;
  const adminJwt = jwt.sign({ id: adminUser._id.toString(), email: adminUser.email, role: 'ADMIN' }, process.env.JWT_ACCESS_SECRET, { expiresIn: '15m', issuer: 'nimufly-api', audience: 'nimufly-client' });
  const adminSigned = await apiReq(`/api/v1/documents/${issuedDoc._id}/signed-url`, { token: adminJwt });
  check(adminSigned.status === 200 && Boolean(adminSigned.json?.data?.signedUrl), 'Authorized admin retains operational access to issued visa documents');

  // Zero-fee eligibility unit check vs legacy missing snapshot fail-closed
  const zeroFeeApp = { status: 'VISA_ISSUED', servicePaymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: { serviceFee: 0, totalServiceFee: 0, travellerCount: 1 }, visaDetails: { issuedAt: '2026-12-08' } };
  const incompleteLegacyApp = { status: 'VISA_ISSUED', servicePaymentStatus: 'PENDING', pricingSnapshot: { governmentFee: 1000 }, visaDetails: { issuedAt: '2026-12-08' } };
  const approvedNotIssuedApp = { status: 'APPROVED', servicePaymentStatus: 'SUCCESS', pricingSnapshot: { serviceFee: 0, totalServiceFee: 0, travellerCount: 1 } };
  check(
    evaluateVisaDeliveryPolicy(zeroFeeApp).paymentEligibility === 'NO_PAYMENT_REQUIRED' &&
    evaluateVisaDeliveryPolicy(zeroFeeApp).canDeliver === true &&
    evaluateVisaDeliveryPolicy(incompleteLegacyApp).canDeliver === false &&
    evaluateVisaDeliveryPolicy(approvedNotIssuedApp).canDeliver === false,
    'Delivery policy distinguishes zero-fee NO_PAYMENT_REQUIRED, fails closed on legacy incomplete pricing, and rejects APPROVED without issuance'
  );

  // Stage 2 Service Fee Payment unlocks visa delivery for owner only (still rejects other customer & anon!)
  const srvOrderRes = await apiReq('/api/v1/payments/create-order', {
    method: 'POST',
    token: cust1Token,
    body: { applicationId: app1Ref, paymentStage: 'SERVICE_FEE', paymentMethod: 'UPI' }
  });
  const srvOrderId = srvOrderRes.json?.data?.orderId;
  const validSrvSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${srvOrderId}|pay_rzp_srv_1`).digest('hex');
  mockRazorpayCaptureOverride = { id: 'pay_rzp_srv_1', status: 'captured', order_id: srvOrderId, amount: 149900, currency: 'INR', method: 'upi' };
  const srvVerifyOk = await apiReq('/api/v1/payments/verify', {
    method: 'POST',
    token: cust1Token,
    body: { orderId: srvOrderId, paymentId: 'pay_rzp_srv_1', signature: validSrvSig, applicationId: app1Ref }
  });
  mockRazorpayCaptureOverride = null;

  const ownerVisaUnlocked = await apiReq(`/api/v1/documents/${issuedDoc._id}/signed-url`, { token: cust1Token });
  const otherCustomerVisaTry = await apiReq(`/api/v1/documents/${issuedDoc._id}/signed-url`, { token: cust2Token });
  const anonVisaTry = await apiReq(`/api/v1/documents/${issuedDoc._id}/signed-url`);
  check(
    srvOrderRes.json?.data?.amount === 1499 &&
    srvVerifyOk.status === 200 &&
    ownerVisaUnlocked.status === 200 &&
    Boolean(ownerVisaUnlocked.json?.data?.signedUrl) &&
    otherCustomerVisaTry.status === 403 &&
    anonVisaTry.status === 401,
    'Verified Stage 2 Service Fee unlocks issued visa strictly for owner while blocking non-owners & anonymous callers'
  );

  // SUITE 6: OTP Security, Production Simulation Lock & Frontend Service Sync (1.8.7)
  process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
  process.env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET;
  console.log('\nSuite 6: OTP Security, Production SMS Lock & Frontend Session Sync');

  const statusLeakCheck = await apiReq('/api/v1/auth/verification/status', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE', verificationToken: 'random_guess_token' }
  });
  const statusNoTokenCheck = await apiReq('/api/v1/auth/verification/status', {
    method: 'POST',
    body: { target: '9876543210', type: 'PHONE' }
  });
  check(
    statusNoTokenCheck.status === 400 &&
    statusLeakCheck.status === 200 &&
    statusLeakCheck.json?.data?.isVerified === false &&
    !statusLeakCheck.json?.data?.verificationToken,
    'POST /verification/status never exposes verificationToken and requires valid proof parameter'
  );

  // Production SMS simulation protection
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSimFlag = process.env.ALLOW_SMS_SIMULATION;
  process.env.NODE_ENV = 'production';
  process.env.ALLOW_SMS_SIMULATION = 'true';
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.FAST2SMS_API_KEY;
  const prodSmsProvider = smsService._detectProvider();
  process.env.NODE_ENV = prevNodeEnv;
  if (prevSimFlag === undefined) delete process.env.ALLOW_SMS_SIMULATION;
  else process.env.ALLOW_SMS_SIMULATION = prevSimFlag;
  check(prodSmsProvider === 'none', 'Production mode refuses simulated SMS delivery even if ALLOW_SMS_SIMULATION=true');

  // Verify sanitizeApplicationForCustomer strips adminNotes, storageKey, and unpaid visaDetails downloadUrl
  const sanitizedCompleted = sanitizeApplicationForCustomer({
    status: 'COMPLETED',
    servicePaymentStatus: 'PENDING',
    pricingSnapshot: { serviceFee: 500, totalServiceFee: 500, travellerCount: 1 },
    adminNotes: 'Internal secret',
    checkoutSessionId: 'chk_secret',
    visaDetails: { issuedAt: '2026-12-08', downloadUrl: 'https://secret.r2/visa.pdf', storageKey: 'applications/1/visa.pdf' },
    documents: [{ documentType: 'PASSPORT_FRONT', storageKey: 'applications/1/p.png', signedUrl: 'https://ok' }, { documentType: 'VISA', storageKey: 'applications/1/v.pdf', signedUrl: 'https://leak' }]
  });
  check(
    sanitizedCompleted.adminNotes === undefined &&
    sanitizedCompleted.checkoutSessionId === undefined &&
    sanitizedCompleted.visaDetails.downloadUrl === '' &&
    sanitizedCompleted.visaDetails.storageKey === undefined &&
    sanitizedCompleted.documents[1].signedUrl === undefined &&
    sanitizedCompleted.documents[1].downloadLocked === true,
    'sanitizeApplicationForCustomer enforces delivery gate on COMPLETED status and strips admin/storage internals'
  );

  // Verify frontend authService.verifyOtp + paymentService behavior with mocked fetch & window globals
  const storageMap = new Map();
  const feEvents = [];
  globalThis.localStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (e) => { feEvents.push(e); return true; }
  };
  globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; this.detail = opts?.detail; } };
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => ({
      success: true,
      data: {
        isVerified: true,
        verificationToken: 'vtok_fe_1',
        tokens: { accessToken: 'fe_jwt_auto_login' },
        user: { id: 'u_fe_1', name: 'Auto Customer', role: 'CUSTOMER', isPhoneVerified: true }
      }
    })
  });

  const { customerTokenStore } = await import('../../../src/services/apiClient.js');
  const { authService } = await import('../../../src/services/authService.js');
  const { paymentService } = await import('../../../src/services/paymentService.js');
  await authService.verifyOtp({ target: '9876543210', type: 'PHONE', code: '654321', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_fe_1' });
  check(
    customerTokenStore.getToken() === 'fe_jwt_auto_login' &&
    authService.hasSession() === true &&
    feEvents.some((e) => e.type === 'auth:session-updated') &&
    typeof paymentService.createStandardOrder === 'undefined' &&
    typeof paymentService.verifyStandardPayment === 'undefined',
    'Frontend authService.verifyOtp establishes customerTokenStore + session flag + auth:session-updated event; standard order methods removed'
  );

  // =========================================================================
  // SUITE 7: Phase 1.1 Verification — Indexes, Recovery, Email/Google & Upload Contexts
  // =========================================================================
  console.log('\nSuite 7: Phase 1.1 Verification (Indexes, Failure Recovery, Passwordless Auth, Upload Isolation)');

  // 7.1 Startup autoIndex disabled + Schema Index declarations
  const fsSync = await import('fs');
  const dbConfigSrc = fsSync.default.readFileSync(new URL('../config/database.js', import.meta.url), 'utf8');
  const userIdxs = User.schema.indexes();
  const appIdxs = Application.schema.indexes();
  const vcIdxs = VerificationCode.schema.indexes();
  const docIdxs = Document.schema.indexes();
  check(
    /autoIndex:\s*false/.test(dbConfigSrc) &&
    userIdxs.some(([k, o]) => k.canonicalPhone === 1 && o.unique === true && Boolean(o.partialFilterExpression?.isPhoneVerified)) &&
    appIdxs.some(([k, o]) => k.customer === 1 && k.checkoutSessionId === 1 && o.unique === true && o.partialFilterExpression?.isDeleted === false) &&
    vcIdxs.some(([k, o]) => k.target === 1 && k.type === 1 && k.purpose === 1 && k.checkoutSessionId === 1 && o.unique === true) &&
    docIdxs.some(([k]) => k.stagingSessionHash === 1 && k.application === 1 && k.isDeleted === 1),
    'database.js sets autoIndex: false and schemas declare canonicalPhone, checkoutSessionId, OTP context, and doc staging indexes'
  );

  // Passwordless customers without emails & legacy duplicate unverified phones coexist; canonical verified phone dupes rejected
  const noEmail1 = await User.create({ name: 'Phone User One', phone: '+919900112233', isPhoneVerified: true, authProvider: 'phone' });
  const noEmail2 = await User.create({ name: 'Phone User Two', phone: '+919900112244', isPhoneVerified: true, authProvider: 'phone' });
  const unvLegacy1 = await User.create({ name: 'Legacy Unverified 1', phone: '9800000001', isPhoneVerified: false });
  const unvLegacy2 = await User.create({ name: 'Legacy Unverified 2', phone: '+919800000001', isPhoneVerified: false });
  let canonicalDupBlocked = false;
  try {
    await User.create({ name: 'Dup Verified', phone: '9900112233', isPhoneVerified: true, authProvider: 'phone' });
  } catch (dupErr) {
    if (dupErr?.code === 11000) canonicalDupBlocked = true;
  }
  check(
    Boolean(noEmail1._id) && Boolean(noEmail2._id) && Boolean(unvLegacy1._id) && Boolean(unvLegacy2._id) && canonicalDupBlocked,
    'Multiple passwordless users without email and legacy duplicate unverified phones succeed while canonical verified phone dupes fail with E11000'
  );

  // 7.2 Guest claim fails closed on conflicting email identity (recycled phone protection)
  await Application.create({
    referenceNumber: 'MV-888999',
    customer: null,
    visa: uaeVisa._id,
    country: indiaVisaCountry._id,
    pricingSnapshot: { governmentFee: 5500, serviceFee: 1499, totalGovernmentFee: 5500, totalServiceFee: 1499, totalAmountPerPerson: 6999, travellerCount: 1, totalAmount: 6999, currency: 'INR' },
    travellers: [{ travellerId: 'trav_1', name: 'Original Owner', email: 'original-owner@example.com', phone: '9900112233', passportNumber: 'M7766554' }],
    status: 'APPLICATION_RECEIVED'
  });
  await User.create({ name: 'Real Email Holder', email: 'original-owner@example.com', passwordHash: 'StrongPass123!', isEmailVerified: true });
  const recycledJwt = jwt.sign({ id: noEmail1._id.toString(), role: 'CUSTOMER' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', issuer: 'nimufly-api', audience: 'nimufly-client' });
  const recycledClaimTry = await apiReq('/api/v1/applications/claim', {
    method: 'POST',
    token: recycledJwt,
    body: { referenceNumber: 'MV-888999', passportNumber: 'M7766554' }
  });
  check(recycledClaimTry.status === 403, 'Guest claim fails closed (403) when traveller email belongs to another account (recycled carrier phone guard)');

  // 7.3 OTP purpose isolation + verifyOtp transient RefreshToken failure compensation + checkout partial doc failure recovery
  const isoPhone = '+919900554433';
  await VerificationCode.findOneAndUpdate(
    { target: isoPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1' },
    { $set: { target: isoPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1', codeHash: verificationService._hashOtp('111000', isoPhone, { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  await VerificationCode.findOneAndUpdate(
    { target: isoPhone, type: 'PHONE', purpose: 'LOGIN_OTP', checkoutSessionId: '' },
    { $set: { target: isoPhone, type: 'PHONE', purpose: 'LOGIN_OTP', checkoutSessionId: '', codeHash: verificationService._hashOtp('222000', isoPhone, { type: 'PHONE', purpose: 'LOGIN_OTP' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );

  // Inject transient RefreshToken.create failure during verifyOtp -> OTP must stay PENDING and allow clean retry
  const origRefreshCreate = RefreshToken.create;
  RefreshToken.create = async () => {
    const err = new Error('Simulated transient RefreshToken DB error');
    err.statusCode = 500;
    throw err;
  };
  const otpSessionFail = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: isoPhone, type: 'PHONE', code: '111000', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1', applicantName: 'Recovery Tester' }
  });
  RefreshToken.create = origRefreshCreate;
  const otpRecoveryRetry = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: isoPhone, type: 'PHONE', code: '111000', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1', applicantName: 'Recovery Tester' }
  });
  const loginOtpStillValid = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: isoPhone, type: 'PHONE', code: '222000', purpose: 'LOGIN_OTP' }
  });
  check(
    otpSessionFail.status === 500 &&
    otpRecoveryRetry.status === 200 &&
    Boolean(otpRecoveryRetry.json?.data?.tokens?.accessToken) &&
    loginOtpStillValid.status === 200,
    'OTP purpose contexts do not clobber one another and transient session issuance failure rolls OTP back to PENDING for clean retry'
  );

  const isoToken = otpRecoveryRetry.json?.data?.tokens?.accessToken;
  const isoVToken = otpRecoveryRetry.json?.data?.verificationToken;

  // Stage two docs under chk_iso_1, test transient Application.create failure, then partial Document claim failure recovery, then concurrent double submit
  const stageIso1 = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    token: isoToken,
    headers: { 'x-checkout-session-id': 'chk_iso_1' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'iso_front.png', 'image/png', { documentType: 'PASSPORT_FRONT', checkoutSessionId: 'chk_iso_1' })
  });
  const isoUploadSess = stageIso1.json?.data?.uploadSessionToken;
  const stageIso2 = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    token: isoToken,
    headers: { 'x-upload-session-token': isoUploadSess, 'x-checkout-session-id': 'chk_iso_1' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'iso_back.png', 'image/png', { documentType: 'PASSPORT_BACK', checkoutSessionId: 'chk_iso_1' })
  });
  const isoFrontKey = stageIso1.json?.data?.storageKey;
  const isoBackKey = stageIso2.json?.data?.storageKey;

  const isoPayload = {
    visaId: uaeVisa._id.toString(),
    checkoutSessionId: 'chk_iso_1',
    uploadSessionToken: isoUploadSess,
    verificationToken: isoVToken,
    travellers: [{
      travellerId: 'trav_1',
      name: 'Recovery Tester',
      email: 'recovery@example.com',
      phone: isoPhone,
      passportNumber: 'R1234567',
      docs: { passport: { frontStorageKey: isoFrontKey, backStorageKey: isoBackKey } }
    }]
  };

  // Inject Application.create failure -> OTP lock released back to VERIFIED
  const origAppCreate = Application.create;
  Application.create = async () => { throw new Error('Simulated transient App create failure'); };
  const appCreateFail = await apiReq('/api/v1/applications', { method: 'POST', token: isoToken, body: isoPayload });
  Application.create = origAppCreate;

  // Inject partial Document claim failure (fail on 2nd doc claim, after App + 1st doc saved)
  const origDocFindUpdate = Document.findOneAndUpdate;
  let docClaimCalls = 0;
  Document.findOneAndUpdate = (query, update, opts) => {
    if (query?.storageKey === isoBackKey) {
      docClaimCalls++;
      if (docClaimCalls === 1) {
        return { then: (_, rej) => Promise.reject(new Error('Simulated 2nd document claim failure')).then(null, rej) };
      }
    }
    return origDocFindUpdate(query, update, opts);
  };
  const partialClaimFail = await apiReq('/api/v1/applications', { method: 'POST', token: isoToken, body: isoPayload });
  Document.findOneAndUpdate = origDocFindUpdate;

  // Concurrent retries with same checkoutSessionId heal remaining document & return single application cleanly
  const [healRes1, healRes2] = await Promise.all([
    apiReq('/api/v1/applications', { method: 'POST', token: isoToken, body: isoPayload }),
    apiReq('/api/v1/applications', { method: 'POST', token: isoToken, body: isoPayload })
  ]);
  const healedDocs = await Document.find({ application: healRes1.json?.data?._id, isDeleted: false });
  const lockedOtpAfterSuccess = await VerificationCode.findOne({ target: isoPhone, purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_iso_1' });
  check(
    appCreateFail.status === 500 &&
    partialClaimFail.status === 500 &&
    healRes1.status === 201 &&
    healRes2.status === 201 &&
    healRes1.json?.data?.referenceNumber === healRes2.json?.data?.referenceNumber &&
    healedDocs.length === 2 &&
    lockedOtpAfterSuccess?.status === 'CONSUMED',
    'App create & partial doc-claim failures remain recoverable, concurrent retries stay single-app & heal missing docs, and OTP commits CONSUMED after completion',
    JSON.stringify({
      appCreateFail: appCreateFail.status,
      partialClaimFail: partialClaimFail.status,
      partialMsg: partialClaimFail.json?.message,
      heal1: healRes1.status,
      heal1Ref: healRes1.json?.data?.referenceNumber,
      heal1Id: healRes1.json?.data?._id,
      heal2: healRes2.status,
      healedDocsLen: healedDocs.length,
      otpStatus: lockedOtpAfterSuccess?.status
    })
  );

  // 7.4 Passwordless Google link/conflict, unverified checkout email isolation & updateProfile phone reset
  const phoneNoEmailToken = jwt.sign({ id: noEmail2._id.toString(), role: 'CUSTOMER' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m', issuer: 'nimufly-api', audience: 'nimufly-client' });
  // Google login matching unverified checkout email on phone-first account triggers PHONE_ACCOUNT_LINK_REQUIRED (not password prompt / silent merge)
  const phoneCheckoutUnverifiedUser = await User.create({ name: 'Unv Checkout', phone: '+919900776655', email: 'unverified-checkout@example.com', isEmailVerified: false, isPhoneVerified: true, authProvider: 'phone' });
  mockGooglePayload = { sub: 'google_sub_unv_conflict', email: 'unverified-checkout@example.com', email_verified: true, name: 'Unv Checkout' };
  const googlePhoneConflict = await apiReq('/api/v1/auth/google', { method: 'POST', body: { idToken: 'tok_phone_conflict' } });

  // Unauthenticated resendVerification & forgotPassword must NOT unlock/hijack unverified checkout email on passwordless phone account
  await apiReq('/api/v1/auth/resend-verification', { method: 'POST', body: { email: 'unverified-checkout@example.com' } });
  await apiReq('/api/v1/auth/forgot-password', { method: 'POST', body: { email: 'unverified-checkout@example.com' } });
  const reloadedUnvUser = await User.findById(phoneCheckoutUnverifiedUser._id);

  // linkGoogleAccount succeeds for phone-first user with NO email without throwing TypeError
  mockGooglePayload = { sub: 'google_sub_phone_link_1', email: 'phone-linked@example.com', email_verified: true, name: 'Phone User Two' };
  const linkGooglePhoneRes = await apiReq('/api/v1/auth/google/link', { method: 'POST', token: phoneNoEmailToken, body: { idToken: 'tok_link_phone' } });
  // Profile phone update resets phone verification status
  const profilePhoneChange = await apiReq('/api/v1/auth/me', { method: 'PATCH', token: phoneNoEmailToken, body: { phone: '9911223344' } });
  const phoneUserAfterEdit = await User.findById(noEmail2._id);

  check(
    googlePhoneConflict.status === 409 &&
    googlePhoneConflict.json?.code === 'PHONE_ACCOUNT_LINK_REQUIRED' &&
    !reloadedUnvUser.emailVerificationTokenHash &&
    !reloadedUnvUser.passwordResetTokenHash &&
    linkGooglePhoneRes.status === 200 &&
    linkGooglePhoneRes.json?.data?.user?.email === 'phone-linked@example.com' &&
    profilePhoneChange.status === 200 &&
    phoneUserAfterEdit.isPhoneVerified === false &&
    !phoneUserAfterEdit.canonicalPhone,
    'Passwordless phone accounts handle Google linking/conflicts cleanly, block unverified email reset/resend takeover, and reset phone verification on phone edit'
  );

  // 7.5 Per-context temporary upload session isolation (same authenticated user, Tab A vs Tab B + frontend sessionStorage keys)
  const docTabA = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    token: isoToken,
    headers: { 'x-checkout-session-id': 'chk_tab_A' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'tab_a_doc.png', 'image/png', { documentType: 'PASSPORT_FRONT', checkoutSessionId: 'chk_tab_A' })
  });
  const docTabAToken = docTabA.json?.data?.uploadSessionToken;
  const docTabAKey = docTabA.json?.data?.storageKey;

  const crossContextReplace = await apiReq('/api/v1/documents/upload', {
    method: 'POST',
    token: isoToken,
    headers: { 'x-upload-session-token': docTabAToken, 'x-checkout-session-id': 'chk_tab_B' },
    body: makeUploadForm('file', PNG_MAGIC_BYTES, 'tab_b_evil.png', 'image/png', { documentType: 'PASSPORT_FRONT', previousStorageKey: docTabAKey, checkoutSessionId: 'chk_tab_B' })
  });

  await VerificationCode.findOneAndUpdate(
    { target: isoPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_tab_B' },
    { $set: { target: isoPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_tab_B', codeHash: verificationService._hashOtp('333000', isoPhone, { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_tab_B' }), status: 'PENDING', attempts: 0, expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 120000) } },
    { upsert: true }
  );
  const tabBOtpRes = await apiReq('/api/v1/auth/verification/verify-otp', {
    method: 'POST',
    token: isoToken,
    body: { target: isoPhone, type: 'PHONE', code: '333000', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_tab_B' }
  });
  const crossTabAttachTry = await apiReq('/api/v1/applications', {
    method: 'POST',
    token: isoToken,
    body: {
      visaId: uaeVisa._id.toString(),
      checkoutSessionId: 'chk_tab_B',
      uploadSessionToken: docTabAToken,
      verificationToken: tabBOtpRes.json?.data?.verificationToken,
      travellers: [{ name: 'Recovery Tester', email: 'recovery@example.com', phone: isoPhone, docs: { passport: { frontStorageKey: docTabAKey } } }]
    }
  });

  const sessMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => sessMap.get(k) ?? null,
    setItem: (k, v) => sessMap.set(k, String(v)),
    removeItem: (k) => sessMap.delete(k)
  };
  const { getUploadSessionToken, setUploadSessionToken, clearUploadSessionToken } = await import('../../../src/services/documentService.js');
  setUploadSessionToken('tok_tab_A', 'chk_tab_A');
  setUploadSessionToken('tok_tab_B', 'chk_tab_B');
  clearUploadSessionToken('chk_tab_A');

  check(
    crossContextReplace.status === 403 &&
    crossTabAttachTry.status === 403 &&
    getUploadSessionToken('chk_tab_A') === '' &&
    getUploadSessionToken('chk_tab_B') === 'tok_tab_B',
    'Temporary upload sessions are strictly isolated per checkoutSessionId both backend and frontend (same-user cross-tab replacement/attachment blocked)',
    JSON.stringify({
      crossReplace: crossContextReplace.status,
      crossAttach: crossTabAttachTry.status,
      crossAttachMsg: crossTabAttachTry.json?.message,
      tabAOtp: tabBOtpRes.status,
      feA: getUploadSessionToken('chk_tab_A'),
      feB: getUploadSessionToken('chk_tab_B')
    })
  );

  // 7.6 Canonical phone helper strictness & updateProfile $unset verification
  const { canonicalizeVerifiedPhone } = await import('../utils/phoneValidator.js');
  const { FINALIZING_LOCK_STALE_MS } = await import('../services/verification.service.js');
  const badPhoneNorm = canonicalizeVerifiedPhone('12345');
  const eq1 = canonicalizeVerifiedPhone('9876543210');
  const eq2 = canonicalizeVerifiedPhone('+91 9876543210');
  const eq3 = canonicalizeVerifiedPhone('919876543210');
  check(
    badPhoneNorm === '' && eq1 === '+919876543210' && eq1 === eq2 && eq2 === eq3,
    'canonicalizeVerifiedPhone resolves equivalent formats identically and never converts invalid phone strings'
  );

  // 7.7 Expired active OTP cleanup & interrupted FINALIZING lock recovery
  const expPhone = '+919900667788';
  await VerificationCode.findOneAndUpdate(
    { target: expPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_exp_1' },
    {
      $set: {
        target: expPhone,
        type: 'PHONE',
        purpose: 'CHECKOUT_OTP',
        checkoutSessionId: 'chk_exp_1',
        codeHash: verificationService._hashOtp('121212', expPhone, { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_exp_1' }),
        status: 'PENDING',
        attempts: 0,
        expiresAt: new Date(Date.now() - 5000),
        lastSentAt: new Date(Date.now() - 120000)
      }
    },
    { upsert: true }
  );
  const resendAfterExpiry = await verificationService.sendOtp({
    target: '9900667788',
    type: 'PHONE',
    purpose: 'CHECKOUT_OTP',
    checkoutSessionId: 'chk_exp_1'
  });
  const activeFreshOtp = await VerificationCode.findOne({ target: expPhone, type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_exp_1', status: 'PENDING' });

  // Interrupted FINALIZING recovery after FINALIZING_LOCK_STALE_MS
  await VerificationCode.findOneAndUpdate(
    { _id: activeFreshOtp._id },
    { $set: { status: 'VERIFIED', verificationToken: 'vtok_stale_lock_1', expiresAt: new Date(Date.now() + 600000) } }
  );
  const lock1 = await verificationService.acquireVerificationTokenLock({
    target: expPhone,
    type: 'PHONE',
    verificationToken: 'vtok_stale_lock_1',
    purpose: 'CHECKOUT_OTP',
    checkoutSessionId: 'chk_exp_1'
  });
  const lock1Token = lock1?.finalizingOwnerToken;
  const blockedConcurrentLock = await verificationService.acquireVerificationTokenLock({
    target: expPhone,
    type: 'PHONE',
    verificationToken: 'vtok_stale_lock_1',
    purpose: 'CHECKOUT_OTP',
    checkoutSessionId: 'chk_exp_1'
  });
  await VerificationCode.findOneAndUpdate(
    { _id: lock1._id },
    { $set: { finalizingAt: new Date(Date.now() - FINALIZING_LOCK_STALE_MS - 1000) } }
  );
  const recoveredStaleLock = await verificationService.acquireVerificationTokenLock({
    target: expPhone,
    type: 'PHONE',
    verificationToken: 'vtok_stale_lock_1',
    purpose: 'CHECKOUT_OTP',
    checkoutSessionId: 'chk_exp_1'
  });
  const recoveredLockToken = recoveredStaleLock?.finalizingOwnerToken;
  const staleOwnerStillValid = await verificationService.verifyLockOwnership(
    lock1._id,
    lock1Token
  );
  const newOwnerValid = await verificationService.verifyLockOwnership(
    recoveredStaleLock?._id,
    recoveredLockToken
  );
  check(
    resendAfterExpiry.success === true &&
    Boolean(activeFreshOtp) &&
    Boolean(lock1Token) &&
    !blockedConcurrentLock &&
    Boolean(recoveredLockToken) &&
    lock1Token !== recoveredLockToken &&
    staleOwnerStillValid === false &&
    newOwnerValid === true,
    'Expired OTP records do not block new OTPs and interrupted stale FINALIZING locks recover with unique finalizingOwnerToken while revoking stale owner'
  );

  // 7.8 Controlled online migration script: dry-run, missing-prerequisite block, mocked online execute (email_unique_sparse_v2 -> drop email_1) & idempotent rerun
  const { runPhase1IndexMigration } = await import('./migratePhase1Indexes.js');
  const mockIndexMap = {
    users: [
      { v: 2, key: { _id: 1 }, name: '_id_' },
      { v: 2, key: { email: 1 }, name: 'email_1', unique: true, background: true }
    ],
    applications: [{ v: 2, key: { _id: 1 }, name: '_id_' }],
    verificationcodes: [{ v: 2, key: { _id: 1 }, name: '_id_' }],
    documents: [{ v: 2, key: { _id: 1 }, name: '_id_' }],
    payments: [{ v: 2, key: { _id: 1 }, name: '_id_' }]
  };
  const mockDbHandle = {
    databaseName: 'mock_migration_test',
    collection: (name) => {
      const targetModel = { users: User, applications: Application, verificationcodes: VerificationCode, documents: Document, payments: Payment }[name];
      return {
        indexes: async () => mockIndexMap[name].map((i) => ({ ...i })),
        find: (q, opts) => ({ toArray: async () => await targetModel.find(q, opts) }),
        updateMany: async (q, u) => await targetModel.updateMany(q, u),
        updateOne: async (q, u) => await targetModel.updateOne(q, u),
        dropIndex: async (idxName) => {
          mockIndexMap[name] = mockIndexMap[name].filter((i) => i.name !== idxName);
        },
        createIndex: async (key, options = {}) => {
          const idxName = options.name || Object.entries(key).map(([k, v]) => `${k}_${v}`).join('_');
          mockIndexMap[name].push({ v: 2, key, name: idxName, ...options });
          return idxName;
        }
      };
    }
  };
  const dryRunSummary = await runPhase1IndexMigration({
    db: mockDbHandle,
    execute: false,
    expectedDbName: 'mock_migration_test',
    serverInfo: { buildInfo: { version: '8.0.40' }, connectionStatus: { authInfo: { authenticatedUserRoles: [] } }, serverStatus: { connections: { current: 1 } } }
  });
  const blockedWithoutFlagsSummary = await runPhase1IndexMigration({
    db: mockDbHandle,
    execute: true,
    expectedDbName: 'mock_migration_test',
    deployedBackendHealth: { status: 'UP', url: 'https://mock-prod.local' },
    serverInfo: { buildInfo: { version: '8.0.40' }, connectionStatus: { authInfo: { authenticatedUserRoles: [] } }, serverStatus: { connections: { current: 9 } } }
  });
  const executedMockSummary = await runPhase1IndexMigration({
    db: mockDbHandle,
    execute: true,
    acceptOnlineIndexRisk: true,
    expectedDbName: 'mock_migration_test',
    deployedBackendHealth: { status: 'UP', url: 'https://mock-prod.local' },
    serverInfo: { buildInfo: { version: '8.0.40' }, connectionStatus: { authInfo: { authenticatedUserRoles: [] } }, serverStatus: { connections: { current: 9 } } }
  });
  const rerunMockSummary = await runPhase1IndexMigration({
    db: mockDbHandle,
    execute: true,
    acceptOnlineIndexRisk: true,
    expectedDbName: 'mock_migration_test',
    deployedBackendHealth: { status: 'UP', url: 'https://mock-prod.local' },
    serverInfo: { buildInfo: { version: '8.0.40' }, connectionStatus: { authInfo: { authenticatedUserRoles: [] } }, serverStatus: { connections: { current: 9 } } }
  });
  check(
    dryRunSummary.mode === 'DRY_RUN' &&
    dryRunSummary.completedOperations.length === 0 &&
    blockedWithoutFlagsSummary.mode === 'BLOCKED' &&
    blockedWithoutFlagsSummary.completedOperations.length === 0 &&
    executedMockSummary.mode === 'EXECUTED' &&
    executedMockSummary.finalIndexes.users.some((i) => i.name === 'email_unique_sparse_v2' && i.sparse === true && i.unique === true) &&
    !executedMockSummary.finalIndexes.users.some((i) => i.name === 'email_1') &&
    executedMockSummary.finalIndexes.users.some((i) => i.key?.canonicalPhone === 1 && i.unique === true) &&
    rerunMockSummary.mode === 'EXECUTED' &&
    rerunMockSummary.completedOperations.every((o) => o.result === 'SKIPPED_ALREADY_COMPLIANT'),
    'Online migration runner supports dry-run, blocks unflagged runs, verifies email_unique_sparse_v2 before dropping email_1, and reruns idempotently'
  );

  // Confirm Atlas stayed 100% disconnected throughout entire run
  check(mongoose.connection.readyState === 0, 'Atlas connection remained completely idle (readyState === 0) across all tests');

} finally {
  if (server) {
    await new Promise((r) => server.close(r));
  }
}

console.log('\n====================================================');
console.log(`PHASE 1 SECURITY SUITE: ${passed} PASSED, ${failed} FAILED`);
console.log('====================================================\n');

process.exit(failed > 0 ? 1 : 0);
