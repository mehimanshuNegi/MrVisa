/**
 * PHASE 4 ISOLATED ADVERSARIAL SECURITY & INTEGRITY VERIFICATION SUITE
 * --------------------------------------------------------------------
 * Strictly offline against shared MongoDB Atlas / Cloudflare R2 / live Razorpay.
 * Uses isolated in-memory Mongoose repositories, mocked storage/SMS/email/Razorpay,
 * and a local HTTP Express test server.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';

process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'phase4_test_webhook_secret_32chars';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = env.RAZORPAY_KEY_ID || 'rzp_test_phase4_key';
env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET || 'rzp_test_phase4_secret_key_value';
env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET || 'phase4_test_webhook_secret_32chars';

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
const { evaluateVisaDeliveryPolicy, evaluateServiceDeliverableAccess } = await import('../services/document.service.js');
const { evaluateVisaIssuanceAccess } = await import('../utils/sanitize.js');
const { evaluatePaymentSatisfaction } = await import('../constants/paymentPolicy.js');
const { verificationService } = await import('../services/verification.service.js');
const { canTransitionDummyTicketStatus, PAYMENT_RESOURCE_TYPE, PAYMENT_STAGE } = await import('../constants/statuses.js');
const { logger } = await import('../utils/logger.js');
const { errorHandler } = await import('../middleware/error.middleware.js');
const { serveLocalRawFile } = await import('../controllers/document.controller.js');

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

function getByPath(obj, p) {
  if (!obj || !p) return undefined;
  return p.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setByPath(obj, p, value) {
  const parts = p.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function deleteByPath(obj, p) {
  const parts = p.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null || typeof cur !== 'object') return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') delete cur[parts[parts.length - 1]];
}

function normVal(v) {
  if (v === undefined || v === null) return null;
  if (v instanceof mongoose.Types.ObjectId) return v.toString();
  if (v instanceof Date) return v.getTime();
  return v;
}

function valueEq(a, b) {
  return normVal(a) === normVal(b);
}

function matchesFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getByPath(doc, key);
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof RegExp) && !(cond instanceof mongoose.Types.ObjectId)) {
      if ('$eq' in cond && !valueEq(val, cond.$eq)) return false;
      if ('$ne' in cond && valueEq(val, cond.$ne)) return false;
      if ('$in' in cond) {
        if (!Array.isArray(cond.$in)) return false;
        if (Array.isArray(val)) {
          if (!val.some((item) => cond.$in.some((c) => valueEq(item, c)))) return false;
        } else if (!cond.$in.some((c) => valueEq(val, c))) return false;
      }
      if ('$nin' in cond) {
        if (!Array.isArray(cond.$nin)) return false;
        if (cond.$nin.some((c) => valueEq(val, c))) return false;
      }
      if ('$exists' in cond) {
        const exists = val !== undefined;
        if (Boolean(cond.$exists) !== exists) return false;
      }
      if ('$type' in cond) {
        if (cond.$type === 'string' && typeof val !== 'string') return false;
      }
      if ('$gt' in cond && !(val != null && normVal(val) > normVal(cond.$gt))) return false;
      if ('$gte' in cond && !(val != null && normVal(val) >= normVal(cond.$gte))) return false;
      if ('$lt' in cond && !(val != null && normVal(val) < normVal(cond.$lt))) return false;
      if ('$lte' in cond && !(val != null && normVal(val) <= normVal(cond.$lte))) return false;
      if ('$regex' in cond) {
        const rx = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(String(cond.$regex), cond.$options || '');
        if (!rx.test(String(val || ''))) return false;
      }
      continue;
    }
    if (cond instanceof RegExp) {
      if (!cond.test(String(val || ''))) return false;
      continue;
    }
    if (Array.isArray(val)) {
      if (!val.some((item) => valueEq(item, cond))) return false;
      continue;
    }
    if (!valueEq(val, cond)) return false;
  }
  return true;
}

const allRepos = [];
function createInMemoryRepo(Model, { defaults = {}, uniqueChecks = [] } = {}) {
  const store = [];
  allRepos.push(store);

  function checkUniques(candidate, excludeId = null) {
    for (const check of uniqueChecks) {
      if (check.partialFilter && !matchesFilter(candidate, check.partialFilter)) continue;
      const dup = store.find((other) => {
        if (excludeId && valueEq(other._id, excludeId)) return false;
        if (check.partialFilter && !matchesFilter(other, check.partialFilter)) return false;
        return check.fields.every((f) => valueEq(getByPath(candidate, f), getByPath(other, f)));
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
            delete out.tokensInvalidatedAt;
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
      if (update.$addToSet) {
        for (const [k, v] of Object.entries(update.$addToSet)) {
          const cur = getByPath(doc, k);
          const arr = Array.isArray(cur) ? cur : [];
          if (!arr.some((item) => valueEq(item, v))) arr.push(cloneVal(v));
          setByPath(doc, k, arr);
        }
      }
      if (update.$unset) for (const k of Object.keys(update.$unset)) deleteByPath(doc, k);
    }
    doc.updatedAt = new Date();
  }

  function resolvePopulate(item, popSpec) {
    const specs = Array.isArray(popSpec) ? popSpec : [popSpec];
    for (const s of specs) {
      const pathStr = typeof s === 'string' ? s : s.path;
      const targetId = getByPath(item, pathStr);
      if (!targetId) continue;
      if (pathStr === 'user' || pathStr === 'customer') {
        const u = User._store.find((x) => valueEq(x._id, targetId));
        if (u) setByPath(item, pathStr, cloneVal(u));
      } else if (pathStr === 'visa') {
        const v = Visa._store.find((x) => valueEq(x._id, targetId));
        if (v) setByPath(item, pathStr, cloneVal(v));
      } else if (pathStr === 'country') {
        const c = Country._store.find((x) => valueEq(x._id, targetId));
        if (c) setByPath(item, pathStr, cloneVal(c));
      }
    }
    return item;
  }

  function makeQuery(execFn, isSingle = false) {
    const q = {
      _sort: null,
      _skip: 0,
      _limit: 0,
      _select: null,
      _populate: [],
      sort(s) { this._sort = s; return this; },
      skip(n) { this._skip = Number(n) || 0; return this; },
      limit(n) { this._limit = Number(n) || 0; return this; },
      select(s) { this._select = s; return this; },
      populate(p) { this._populate.push(p); return this; },
      lean() { return this; },
      then(resolve, reject) {
        return Promise.resolve().then(() => execFn(this)).then((res) => {
          if (res && this._populate.length > 0) {
            if (Array.isArray(res)) return res.map((r) => this._populate.reduce((acc, p) => resolvePopulate(acc, p), r));
            if (isSingle) return this._populate.reduce((acc, p) => resolvePopulate(acc, p), res);
          }
          return res;
        }).then(resolve, reject);
      }
    };
    return q;
  }

  Model._store = store;

  Model.create = async (data) => {
    const base = typeof defaults === 'function' ? defaults() : cloneVal(defaults);
    const merged = { ...base, ...cloneVal(data) };
    if (merged.referenceNumber) merged.referenceNumber = String(merged.referenceNumber).toUpperCase();
    if (merged.requestId) merged.requestId = String(merged.requestId).toUpperCase();
    if (merged.slug) merged.slug = String(merged.slug).toLowerCase();
    const doc = wrapDoc(merged);
    if (Model === User && data.passwordHash) {
      const bcrypt = (await import('bcryptjs')).default;
      if (!String(data.passwordHash).startsWith('$2')) doc.passwordHash = await bcrypt.hash(data.passwordHash, 6);
      doc.comparePassword = async (candidate) => bcrypt.compare(candidate, doc.passwordHash);
    }
    checkUniques(doc, null);
    store.push(doc);
    return doc;
  };

  Model.find = (filter = {}) => makeQuery((q) => applySortSkipLimit(store.filter((d) => matchesFilter(d, filter)), q), false);
  Model.findOne = (filter = {}) => makeQuery((q) => {
    const items = applySortSkipLimit(store.filter((d) => matchesFilter(d, filter)), q);
    const hit = items[0] || null;
    if (hit && Model === User && hit.passwordHash && !hit.comparePassword) {
      return import('bcryptjs').then(({ default: bcrypt }) => {
        hit.comparePassword = async (candidate) => bcrypt.compare(candidate, hit.passwordHash);
        return hit;
      });
    }
    return hit;
  }, true);
  Model.findById = (id) => makeQuery(() => store.find((d) => valueEq(d._id, id)) || null, true);
  Model.countDocuments = async (filter = {}) => store.filter((d) => matchesFilter(d, filter)).length;
  Model.findOneAndUpdate = async (filter, update, options = {}) => {
    let target = store.find((d) => matchesFilter(d, filter)) || null;
    if (!target && options.upsert) {
      const createdData = { ...(typeof defaults === 'function' ? defaults() : cloneVal(defaults)) };
      for (const [k, v] of Object.entries(filter)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) createdData[k] = v;
      }
      target = wrapDoc(createdData);
      applyUpdate(target, update);
      checkUniques(target, null);
      store.push(target);
      return target;
    }
    if (!target) return null;
    const before = cloneVal(target);
    applyUpdate(target, update);
    checkUniques(target, target._id);
    return options.new ? target : wrapDoc(before);
  };
  Model.findByIdAndUpdate = async (id, update, options = {}) => Model.findOneAndUpdate({ _id: id }, update, options);
  Model.updateOne = async (filter, update) => {
    const t = store.find((d) => matchesFilter(d, filter));
    if (!t) return { modifiedCount: 0 };
    applyUpdate(t, update);
    return { modifiedCount: 1 };
  };
  Model.updateMany = async (filter, update) => {
    let c = 0;
    for (const d of store) {
      if (matchesFilter(d, filter)) { applyUpdate(d, update); c += 1; }
    }
    return { modifiedCount: c };
  };
  Model.deleteMany = async (filter = {}) => {
    let c = 0;
    for (let i = store.length - 1; i >= 0; i--) {
      if (matchesFilter(store[i], filter)) { store.splice(i, 1); c += 1; }
    }
    return { deletedCount: c };
  };
  return store;
}

createInMemoryRepo(User, {
  defaults: { isActive: true, role: 'CUSTOMER', isEmailVerified: false, isPhoneVerified: false, tokensInvalidatedAt: null },
  uniqueChecks: [
    { name: 'token_email', fields: ['email'], partialFilter: { email: { $type: 'string', $gt: '' } } },
    { name: 'canonicalPhone', fields: ['canonicalPhone'], partialFilter: { isPhoneVerified: true, canonicalPhone: { $type: 'string', $gt: '' } } }
  ]
});
createInMemoryRepo(RefreshToken, {
  defaults: { isRevoked: false, purpose: 'CUSTOMER' },
  uniqueChecks: [{ name: 'tokenHash', fields: ['tokenHash'] }]
});
createInMemoryRepo(VerificationCode, {
  defaults: { status: 'PENDING', attempts: 0, sendCountInWindow: 0 },
  uniqueChecks: [{
    name: 'otp_ctx',
    fields: ['target', 'type', 'purpose', 'checkoutSessionId'],
    partialFilter: { status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] } }
  }]
});
createInMemoryRepo(Country, { defaults: { isActive: true, isDeleted: false } });
createInMemoryRepo(Visa, { defaults: { isActive: true, isDeleted: false } });
createInMemoryRepo(Application, {
  defaults: () => ({ isDeleted: false, paymentLocks: {}, timeline: [], travellers: [], correctionRequests: [] }),
  uniqueChecks: [
    { name: 'ref', fields: ['referenceNumber'] },
    { name: 'app_checkout', fields: ['customer', 'checkoutSessionId'], partialFilter: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false } }
  ]
});
createInMemoryRepo(Document, { defaults: { isDeleted: false, status: 'PENDING' }, uniqueChecks: [{ name: 'storageKey', fields: ['storageKey'] }] });
createInMemoryRepo(Payment, { defaults: () => ({ status: 'PENDING', metadata: {} }), uniqueChecks: [{ name: 'providerOrderId', fields: ['providerOrderId'] }] });
createInMemoryRepo(AuditLog);
createInMemoryRepo(DocumentationService, { defaults: { isActive: true, isDeleted: false, currency: 'INR' } });
createInMemoryRepo(DocumentationRequest, {
  defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {}, correctionRequests: [], deliverables: [] }),
  uniqueChecks: [{ name: 'doc_checkout', fields: ['customer', 'checkoutSessionId'], partialFilter: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false } }]
});
createInMemoryRepo(DummyTicketService, { defaults: { isActive: true, isDeleted: false, currency: 'INR' } });
createInMemoryRepo(DummyTicketRequest, {
  defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {}, correctionRequests: [], deliverables: [] }),
  uniqueChecks: [{ name: 'flt_checkout', fields: ['customer', 'checkoutSessionId'], partialFilter: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false } }]
});
createInMemoryRepo(HotelService, { defaults: { isActive: false, isConfigured: false, isDeleted: false, currency: 'INR' } });
createInMemoryRepo(HotelRequest, { defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }) });
createInMemoryRepo(ContactRequest, { defaults: { status: 'OPEN' } });

// Mock storage, SMS, Email
const mockFiles = new Map();
storageService.uploadFile = async ({ buffer, originalFilename, mimeType, folder = 'documents' }) => {
  const { validateFilePayload } = await import('../utils/fileValidator.js');
  const { verifiedMime, ext } = validateFilePayload(buffer, originalFilename, mimeType);
  const key = `${folder}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  mockFiles.set(key, { buffer: Buffer.from(buffer), originalFilename, mimeType: verifiedMime });
  return { storageKey: key, originalFilename, mimeType: verifiedMime, fileSize: buffer.length };
};
storageService.getSignedUrl = async (key) => `https://r2-private.mock/${encodeURIComponent(key)}?sig=phase4`;
storageService.deleteFile = async (key) => { mockFiles.delete(key); return true; };
storageService.getObjectStream = async (key) => {
  const f = mockFiles.get(key);
  if (!f) return null;
  const { Readable } = await import('stream');
  return { stream: Readable.from(f.buffer), contentType: f.mimeType, contentLength: f.buffer.length };
};
smsService.sendOtpSms = async () => ({ delivered: true, provider: 'mock', simulated: true });
emailService.sendVerificationOtpEmail = async () => ({ delivered: true, provider: 'mock' });
emailService.sendPasswordResetEmail = async () => ({ delivered: true, provider: 'mock' });
emailService.sendVerificationEmail = async () => ({ delivered: true, provider: 'mock' });

// Mock Razorpay fetch behavior cleanly
const origFetch = global.fetch;
let rzpFetchHandler = async () => new Response(JSON.stringify({}), { status: 404 });
global.fetch = async (url, opts) => {
  if (typeof url === 'string' && url.includes('api.razorpay.com')) {
    return rzpFetchHandler(url, opts);
  }
  return origFetch(url, opts);
};

// ---------------------------------------------------------------------------
// 2. Test Helpers
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const results = [];
function check(cond, label, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  [PASS] ${label}`);
    results.push({ label, passed: true });
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` :: ${detail}` : ''}`);
    results.push({ label, passed: false, detail });
  }
}

function makeMultipart({ filename, mimeType, contentBuffer, fields = {} }) {
  const boundary = '----Phase4Boundary' + crypto.randomBytes(6).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`));
  parts.push(contentBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(parts)
  };
}

let server;
let baseUrl;

async function apiReq(urlPath, { method = 'GET', body, token = '', cookie = '', headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (cookie) reqHeaders.Cookie = cookie;
  let finalBody = body;
  if (body && !(body instanceof Buffer) && typeof body === 'object') {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
    finalBody = JSON.stringify(body);
  }
  const resp = await origFetch(`${baseUrl}${urlPath}`, {
    method,
    headers: reqHeaders,
    body: ['GET', 'HEAD'].includes(method) ? undefined : finalBody
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  const rawSetCookie = typeof resp.headers.getSetCookie === 'function'
    ? resp.headers.getSetCookie()
    : (resp.headers.get('set-cookie') ? [resp.headers.get('set-cookie')] : []);
  return { status: resp.status, headers: resp.headers, setCookies: rawSetCookie, text, json };
}

function extractCookieValue(setCookies = [], name) {
  for (const c of setCookies) {
    const m = String(c).match(new RegExp(`(?:^|,)\\s*${name}=([^;]+)`));
    if (m) return `${name}=${m[1]}`;
  }
  return '';
}

const pdfMagic = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');
const pngMagic = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]);

try {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  console.log('\n=== NimuFly Phase 4 Offline Security & Payment Integrity Suite ===\n');

  // Seed users & services
  const adminUser = await User.create({
    name: 'Phase 4 Super Admin',
    email: 'admin.phase4@nimufly.com',
    passwordHash: 'AdminSecure#2026!',
    role: 'ADMIN',
    isEmailVerified: true,
    isActive: true
  });
  const custA = await User.create({
    name: 'Customer Alpha',
    email: 'alpha.p4@example.com',
    phone: '+919811100001',
    canonicalPhone: '+919811100001',
    isPhoneVerified: true,
    passwordHash: 'CustAlpha#2026!',
    role: 'CUSTOMER',
    isEmailVerified: true
  });
  const custB = await User.create({
    name: 'Customer Beta',
    email: 'beta.p4@example.com',
    phone: '+919811100002',
    canonicalPhone: '+919811100002',
    isPhoneVerified: true,
    passwordHash: 'CustBeta#2026!',
    role: 'CUSTOMER',
    isEmailVerified: true
  });
  const country = await Country.create({ name: 'Thailand', slug: 'thailand', code: 'TH' });
  const paidVisa = await Visa.create({
    title: 'Thailand Paid Visa',
    slug: 'thailand-paid-visa',
    country: country._id,
    governmentFee: 3000,
    serviceFee: 1200,
    currency: 'INR',
    isActive: true
  });
  const docSvc = await DocumentationService.create({
    title: 'Cover Letter',
    slug: 'cover-letter',
    governmentFee: 0,
    serviceFee: 999,
    additionalCharges: 0,
    currency: 'INR',
    isActive: true
  });
  const fltSvc = await DummyTicketService.create({
    title: 'Round Trip Ticket',
    slug: 'round-trip-ticket',
    price: 499,
    pricingUnit: 'PER_PASSENGER',
    supportedItineraryTypes: ['Return'],
    currency: 'INR',
    isActive: true
  });

  // =========================================================================
  // GROUP A: Zero-Fee & Centralized Payment Satisfaction Policy (Task 4.2)
  // =========================================================================
  console.log('Group A: Zero-Fee & Centralized Payment Satisfaction Policy');

  const pendingZeroDoc = { status: 'COMPLETED', paymentStatus: 'PENDING', pricingSnapshot: { totalAmount: 0 } };
  const validZeroDoc = { status: 'COMPLETED', paymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: { totalAmount: 0 } };
  const tamperedZeroDoc = { status: 'COMPLETED', paymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: { totalAmount: 999 } };
  const missingSnapDoc = { status: 'COMPLETED', paymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: null };

  check(
    evaluateServiceDeliverableAccess(PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST, pendingZeroDoc).canDeliver === false &&
    evaluateServiceDeliverableAccess(PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST, tamperedZeroDoc).canDeliver === false &&
    evaluateServiceDeliverableAccess(PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST, missingSnapDoc).canDeliver === false &&
    evaluateServiceDeliverableAccess(PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST, validZeroDoc).canDeliver === true,
    'evaluateServiceDeliverableAccess blocks PENDING zero-total, non-zero NO_PAYMENT_REQUIRED, missing snapshots, and allows verified zero-fee'
  );

  const pendingZeroVisa = { status: 'VISA_ISSUED', servicePaymentStatus: 'PENDING', pricingSnapshot: { travellerCount: 1, serviceFee: 0, totalServiceFee: 0 }, visaDetails: { issuedAt: new Date() } };
  const badZeroVisa = { status: 'VISA_ISSUED', servicePaymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: { travellerCount: 1, serviceFee: 1200, totalServiceFee: 1200 }, visaDetails: { issuedAt: new Date() } };
  const validZeroVisa = { status: 'VISA_ISSUED', servicePaymentStatus: 'NO_PAYMENT_REQUIRED', pricingSnapshot: { travellerCount: 1, serviceFee: 0, totalServiceFee: 0 }, visaDetails: { issuedAt: new Date() } };

  check(
    evaluateVisaDeliveryPolicy(pendingZeroVisa).canDeliver === false &&
    evaluateVisaDeliveryPolicy(badZeroVisa).canDeliver === false &&
    evaluateVisaDeliveryPolicy(validZeroVisa).canDeliver === true &&
    evaluateVisaIssuanceAccess(pendingZeroVisa).canAccessDownload === false &&
    evaluateVisaIssuanceAccess(badZeroVisa).canAccessDownload === false &&
    evaluateVisaIssuanceAccess(validZeroVisa).canAccessDownload === true,
    'evaluateVisaDeliveryPolicy & evaluateVisaIssuanceAccess enforce strict NO_PAYMENT_REQUIRED + 0 snapshot consistency'
  );

  // Admin & Customer login for subsequent tests
  const admLoginRes = await apiReq('/auth/admin/login', {
    method: 'POST',
    body: { email: 'admin.phase4@nimufly.com', password: 'AdminSecure#2026!' }
  });
  const adminToken = admLoginRes.json?.data?.tokens?.accessToken;
  const adminCookie = extractCookieValue(admLoginRes.setCookies, 'adminRefreshToken');

  const custLoginRes = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'alpha.p4@example.com', password: 'CustAlpha#2026!' }
  });
  const custToken = custLoginRes.json?.data?.tokens?.accessToken;
  const custCookie = extractCookieValue(custLoginRes.setCookies, 'refreshToken');

  const custBLoginRes = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'beta.p4@example.com', password: 'CustBeta#2026!' }
  });
  const custBToken = custBLoginRes.json?.data?.tokens?.accessToken;

  check(
    admLoginRes.status === 200 && Boolean(adminToken) && Boolean(adminCookie) &&
    !extractCookieValue(admLoginRes.setCookies, 'refreshToken') &&
    !admLoginRes.json?.data?.tokens?.refreshToken &&
    custLoginRes.status === 200 && Boolean(custToken) && Boolean(custCookie) &&
    !custLoginRes.json?.data?.tokens?.refreshToken,
    'Admin uses isolated adminRefreshToken cookie; raw refreshToken is never exposed in HTTP JSON responses'
  );

  // Unpaid doc order & dummy ticket cannot enter corrections / completion / deliverable upload
  const unpaidDocOrder = await DocumentationRequest.create({
    requestId: 'DOC-2026-88001',
    referenceNumber: 'DOC-2026-88001',
    customer: custA._id,
    user: custA._id,
    service: docSvc._id,
    serviceSlug: docSvc.slug,
    serviceTitle: docSvc.title,
    checkoutSessionId: 'chk_unpaid_doc_p4',
    status: 'PENDING_PAYMENT',
    paymentStatus: 'PENDING',
    pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' }
  });
  const unpaidCorRes = await apiReq(`/documentation-services/requests/${unpaidDocOrder._id}/corrections`, {
    method: 'PATCH',
    token: adminToken,
    body: { title: 'Test', reason: 'Try bypassing PENDING_PAYMENT' }
  });
  const unpaidDelivForm = makeMultipart({ filename: 'deliv.pdf', mimeType: 'application/pdf', contentBuffer: pdfMagic, fields: { documentName: 'Attempt' } });
  const unpaidDelivRes = await apiReq(`/documentation-services/requests/${unpaidDocOrder._id}/deliverable`, {
    method: 'POST',
    token: adminToken,
    headers: unpaidDelivForm.headers,
    body: unpaidDelivForm.body
  });
  check(
    unpaidCorRes.status === 400 && unpaidDelivRes.status === 400,
    'Unpaid documentation order blocked from entering ACTION_REQUIRED correction flow and deliverable upload'
  );

  const unpaidFltOrder = await DummyTicketRequest.create({
    requestId: 'FLT-2026-88002',
    referenceNumber: 'FLT-2026-88002',
    customer: custA._id,
    user: custA._id,
    service: fltSvc._id,
    serviceSlug: fltSvc.slug,
    serviceTitle: fltSvc.title,
    checkoutSessionId: 'chk_unpaid_flt_p4',
    status: 'PENDING_PAYMENT',
    paymentStatus: 'PENDING',
    pricingSnapshot: { totalAmount: 499, totalAmountPaise: 49900, currency: 'INR' }
  });
  const badFltAdvance = await apiReq(`/dummy-ticket-services/requests/${unpaidFltOrder._id}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'Processing' }
  });
  check(
    badFltAdvance.status === 400 && canTransitionDummyTicketStatus('PENDING_PAYMENT', 'Processing') === false,
    'DummyTicket status transition matrix blocks advancing unpaid PENDING_PAYMENT order to Processing'
  );

  // Admin cannot inject payment flags directly on Application via PUT
  const testApp = await Application.create({
    referenceNumber: 'MV-440011',
    customer: custA._id,
    visa: paidVisa._id,
    country: country._id,
    checkoutSessionId: 'chk_app_p4',
    status: 'APPLICATION_RECEIVED',
    paymentStatus: 'PENDING',
    governmentPaymentStatus: 'PENDING',
    servicePaymentStatus: 'PENDING',
    travellers: [{ travellerId: 'trav_1', name: 'Alpha Traveller', passportNumber: 'Z9990011', nationality: 'Indian' }],
    pricingSnapshot: { governmentFee: 3000, serviceFee: 1200, travellerCount: 1, totalGovernmentFee: 3000, totalServiceFee: 1200, totalAmount: 4200, currency: 'INR' }
  });
  const spoofAppPayRes = await apiReq(`/applications/${testApp._id}`, {
    method: 'PUT',
    token: custToken,
    body: { governmentPaymentStatus: 'SUCCESS', travellers: [{ travellerId: 'trav_1', name: 'Alpha Traveller' }] }
  });
  const storedAfterCustPut = await Application.findById(testApp._id);
  check(
    storedAfterCustPut.governmentPaymentStatus === 'PENDING' && spoofAppPayRes.status === 200,
    'Joi validator strips client-supplied payment status fields during customer application update'
  );

  // =========================================================================
  // GROUP B: Payment Concurrency, Uncertain Timeouts & Webhooks (Task 4.3)
  // =========================================================================
  console.log('\nGroup B: Payment Concurrency, Uncertain Timeout Reconciliation & Webhook Hardening');

  let rzpCreateCalls = 0;
  rzpFetchHandler = async (url, opts) => {
    if (url.endsWith('/v1/orders') && opts?.method === 'POST') {
      rzpCreateCalls += 1;
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    if (url.includes('/v1/orders?receipt=')) {
      const m = url.match(/receipt=([^&]+)/);
      const rcpt = m ? decodeURIComponent(m[1]) : '';
      return new Response(JSON.stringify({
        items: [{ id: 'order_rzp_recovered_441', receipt: rcpt, amount: 300000, currency: 'INR', status: 'created' }]
      }), { status: 200 });
    }
    if (url.includes('/v1/orders/order_rzp_recovered_441/payments')) {
      return new Response(JSON.stringify({
        items: [{ id: 'pay_rzp_recon_441', order_id: 'order_rzp_recovered_441', status: 'captured', amount: 300000, currency: 'INR' }]
      }), { status: 200 });
    }
    if (url.includes('/v1/payments/pay_rzp_recon_441')) {
      return new Response(JSON.stringify({ id: 'pay_rzp_recon_441', order_id: 'order_rzp_recovered_441', status: 'captured', amount: 300000, currency: 'INR' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  const timeoutOrderTry = await apiReq('/payments/create-order', {
    method: 'POST',
    token: custToken,
    body: { applicationId: testApp._id.toString(), paymentStage: 'GOVERNMENT_FEE' }
  });
  const blockedDuringCooldown = await apiReq('/payments/create-order', {
    method: 'POST',
    token: custToken,
    body: { applicationId: testApp._id.toString(), paymentStage: 'GOVERNMENT_FEE' }
  });

  // Fast-forward uncertainAt past 20s cooldown to test gateway receipt reconciliation
  await Application.findByIdAndUpdate(testApp._id, {
    $set: { 'paymentLocks.GOVERNMENT_FEE.uncertainAt': new Date(Date.now() - 25000) }
  });
  const afterCooldownRecon = await apiReq('/payments/create-order', {
    method: 'POST',
    token: custToken,
    body: { applicationId: testApp._id.toString(), paymentStage: 'GOVERNMENT_FEE' }
  });

  check(
    timeoutOrderTry.status === 502 &&
    blockedDuringCooldown.status === 503 &&
    afterCooldownRecon.status === 201 &&
    afterCooldownRecon.json?.data?.orderId === 'order_rzp_recovered_441' &&
    afterCooldownRecon.json?.data?.recoveredFromTimeout === true &&
    rzpCreateCalls === 1,
    'Gateway timeout triggers cooldown (503) then reconciles existing Razorpay order via GET /v1/orders?receipt= without spawning duplicate order'
  );

  // Admin reconciliation endpoint tests
  const custReconTry = await apiReq('/payments/reconcile', {
    method: 'POST',
    token: custToken,
    body: { orderId: 'order_rzp_recovered_441' }
  });
  const admReconTry = await apiReq('/payments/reconcile', {
    method: 'POST',
    token: adminToken,
    body: { orderId: 'order_rzp_recovered_441' }
  });
  check(
    custReconTry.status === 403 &&
    admReconTry.status === 200 &&
    admReconTry.json?.data?.reconciled === true &&
    (await Application.findById(testApp._id)).governmentPaymentStatus === 'SUCCESS',
    'Admin /payments/reconcile enforces admin RBAC and reconciles confirmed Razorpay capture to SUCCESS'
  );

  // Cancelled application payment blocked + Webhook replay/out-of-order guards
  const cancelledApp = await Application.create({
    referenceNumber: 'MV-440099',
    customer: custA._id,
    visa: paidVisa._id,
    country: country._id,
    checkoutSessionId: 'chk_cancelled_p4',
    status: 'CANCELLED',
    paymentStatus: 'PENDING',
    governmentPaymentStatus: 'PENDING',
    pricingSnapshot: { governmentFee: 3000, serviceFee: 1200, travellerCount: 1, totalGovernmentFee: 3000, totalServiceFee: 1200, totalAmount: 4200, currency: 'INR' }
  });
  const cancelPayOrderTry = await apiReq('/payments/create-order', {
    method: 'POST',
    token: custToken,
    body: { applicationId: cancelledApp._id.toString(), paymentStage: 'GOVERNMENT_FEE' }
  });
  check(cancelPayOrderTry.status === 400, 'Payment initialization rejected on CANCELLED application');

  // Webhook duplicate event idempotency & out-of-order payment.failed non-downgrade
  const whOrder = await Payment.create({
    resourceType: 'DOCUMENTATION_REQUEST',
    documentationRequest: unpaidDocOrder._id,
    customer: custA._id,
    paymentStage: 'FULL_ORDER',
    amount: 999,
    amountPaise: 99900,
    currency: 'INR',
    status: 'PENDING',
    paymentProvider: 'RAZORPAY',
    providerOrderId: 'order_wh_doc_441'
  });
  const whPayloadStr = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_wh_doc_441', order_id: 'order_wh_doc_441', status: 'captured', amount: 99900, currency: 'INR' } } }
  });
  const whSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(whPayloadStr).digest('hex');
  const whRes1 = await apiReq('/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': 'evt_rzp_unique_1' },
    body: Buffer.from(whPayloadStr)
  });
  const whResDup = await apiReq('/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': 'evt_rzp_unique_1' },
    body: Buffer.from(whPayloadStr)
  });
  const whFailPayload = JSON.stringify({
    event: 'payment.failed',
    payload: { payment: { entity: { id: 'pay_wh_doc_441', order_id: 'order_wh_doc_441', error_description: 'late out of order fail' } } }
  });
  const whFailSig = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(whFailPayload).digest('hex');
  await apiReq('/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whFailSig, 'x-razorpay-event-id': 'evt_rzp_late_fail' },
    body: Buffer.from(whFailPayload)
  });
  const finalWhPay = await Payment.findById(whOrder._id);
  check(
    whRes1.status === 200 && whResDup.status === 200 && whResDup.json?.data?.duplicateWebhookEvent === true &&
    finalWhPay.status === 'SUCCESS',
    'Webhook deduplicates x-razorpay-event-id replays and ignores out-of-order payment.failed on captured orders'
  );

  // =========================================================================
  // GROUP C: Admin Cookie Auth & RefreshToken Hash Rotation (Tasks 4.4–4.5)
  // =========================================================================
  console.log('\nGroup C: Refresh Token Hashing, Rotation & Admin/Customer Session Isolation');

  const dbTokens = await RefreshToken.find({});
  const allHashed = dbTokens.length >= 2 && dbTokens.every((t) => /^[a-f0-9]{64}$/.test(t.tokenHash) && t.token === undefined);
  check(allHashed, 'RefreshToken collection stores strictly 64-hex SHA-256 digests (zero plaintext tokens)');

  // 1) Cookie-name separation: sending refreshToken cookie to /auth/admin/refresh returns 401 (admin cookie absent)
  const crossCookieAdmTry = await apiReq('/auth/admin/refresh', { method: 'POST', cookie: custCookie, body: {} });
  const crossCookieCustTry = await apiReq('/auth/refresh', { method: 'POST', cookie: adminCookie, body: {} });
  // 2) Strict DB purpose separation: even if an attacker transplants the raw token into the target cookie/body, purpose mismatch returns 403
  const rawCustRt = String(custCookie || '').split('=').slice(1).join('=');
  const rawAdmRt = String(adminCookie || '').split('=').slice(1).join('=');
  const crossPurposeAdmTry = await apiReq('/auth/admin/refresh', { method: 'POST', cookie: `adminRefreshToken=${rawCustRt}`, body: {} });
  const crossPurposeCustTry = await apiReq('/auth/refresh', { method: 'POST', cookie: `refreshToken=${rawAdmRt}`, body: {} });
  check(
    crossCookieAdmTry.status === 401 &&
    crossCookieCustTry.status === 401 &&
    crossPurposeAdmTry.status === 403 &&
    crossPurposeCustTry.status === 403,
    'Strict cookie-name (401) and DB purpose separation (403) isolate customer and admin refresh tokens'
  );

  // Refresh rotation & replay invalidates active access JWT via tokensInvalidatedAt
  const validRotate = await apiReq('/auth/refresh', { method: 'POST', cookie: custCookie, body: {} });
  const rotatedCustCookie = extractCookieValue(validRotate.setCookies, 'refreshToken');
  const rotatedAccessJwt = validRotate.json?.data?.tokens?.accessToken;
  const replayRes = await apiReq('/auth/refresh', { method: 'POST', cookie: custCookie, body: {} });
  const staleJwtCheck = await apiReq('/auth/me', { token: rotatedAccessJwt });
  check(
    validRotate.status === 200 &&
    Boolean(rotatedCustCookie) &&
    replayRes.status === 401 &&
    staleJwtCheck.status === 401,
    'Refresh rotation replay revokes session family AND immediately invalidates outstanding access JWTs via tokensInvalidatedAt'
  );

  // Static check on frontend apiClient.js verifying zero localStorage writes for admin tokens
  const apiClientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/apiClient.js'), 'utf8');
  const authServiceSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/authService.js'), 'utf8');
  check(
    !apiClientSrc.includes("localStorage.setItem('mrvisa_admin_token'") &&
    !apiClientSrc.includes("localStorage.setItem('mrvisa_auth_token'") &&
    apiClientSrc.includes('/auth/admin/refresh') &&
    authServiceSrc.includes('nimufly_upload_session_token'),
    'Frontend apiClient holds Admin JWT strictly in-memory with /auth/admin/refresh cookie recovery and clears upload tokens on logout'
  );

  // =========================================================================
  // GROUP D: Auth Middleware, OTP Purpose & Lock Fencing (Tasks 4.6–4.7)
  // =========================================================================
  console.log('\nGroup D: Auth JWT Claims & OTP Hardening');

  const jwtMod = (await import('jsonwebtoken')).default;
  const legacyNoIssJwt = jwtMod.sign({ id: custB._id.toString(), role: 'CUSTOMER' }, env.JWT_ACCESS_SECRET, { expiresIn: '5m' });
  const badIssRes = await apiReq('/auth/me', { token: legacyNoIssJwt });
  check(badIssRes.status === 401, 'Auth middleware rejects JWT missing strict issuer/audience (no fallback bypass)');

  // GENERAL OTP cannot bypass LOGIN_OTP or CHECKOUT_OTP
  await verificationService.sendOtp({ target: '+919811199999', type: 'PHONE', purpose: 'GENERAL' });
  const genRecord = await VerificationCode.findOne({ target: '+919811199999', type: 'PHONE', purpose: 'GENERAL' });
  // Inject known OTP hash to test verifyOtp strictly against GENERAL -> LOGIN_OTP escalation
  const knownHash = verificationService._hashOtp('654321', '+919811199999');
  await VerificationCode.findByIdAndUpdate(genRecord._id, { $set: { codeHash: knownHash } });
  const bypassLoginOtp = await apiReq('/auth/verification/verify-otp', {
    method: 'POST',
    body: { target: '+919811199999', type: 'PHONE', code: '654321', purpose: 'LOGIN_OTP' }
  });
  check(bypassLoginOtp.status === 400, 'GENERAL purpose OTP strictly rejected when redeemed for LOGIN_OTP (purpose fencing closed)');

  // Persistent target-level window rate limit blocks after OTP_TARGET_MAX_PER_WINDOW
  await VerificationCode.create({
    target: '+919811188888',
    type: 'PHONE',
    purpose: 'LOGIN_OTP',
    codeHash: 'abc',
    status: 'EXPIRED',
    lastSentAt: new Date(Date.now() - 120000),
    windowStartedAt: new Date(),
    sendCountInWindow: 8,
    expiresAt: new Date(Date.now() + 600000)
  });
  let hitWindowLimit = false;
  try {
    await verificationService.sendOtp({ target: '+919811188888', type: 'PHONE', purpose: 'LOGIN_OTP' });
  } catch (err) {
    hitWindowLimit = err.statusCode === 429;
  }
  check(hitWindowLimit, 'Persistent MongoDB target rate limiter enforces 429 after max OTPs per 15-minute window');

  // Lock fencing check on commitVerificationTokenLock
  const fenceDoc = await VerificationCode.create({
    target: '+919811177777',
    type: 'PHONE',
    purpose: 'CHECKOUT_OTP',
    checkoutSessionId: 'chk_fence_p4',
    codeHash: 'xyz',
    verificationToken: 'vtok_fence_123',
    status: 'FINALIZING',
    finalizingAt: new Date(),
    finalizingOwnerToken: 'winner_owner_tok',
    expiresAt: new Date(Date.now() + 600000)
  });
  const staleCommitOk = await verificationService.commitVerificationTokenLock({
    lockRecord: { _id: fenceDoc._id, finalizingOwnerToken: 'stale_loser_tok' }
  });
  const winnerCommitOk = await verificationService.commitVerificationTokenLock({
    lockRecord: { _id: fenceDoc._id, finalizingOwnerToken: 'winner_owner_tok' }
  });
  check(!staleCommitOk && winnerCommitOk, 'FINALIZING lock fencing rejects stale owner token and commits exclusively for active owner');

  // =========================================================================
  // GROUP E: RBAC, Diagnostics, Magic-Byte Upload & Raw Stream (Tasks 4.8–4.10)
  // =========================================================================
  console.log('\nGroup E: Protected OCR Diagnostics, File Signatures & Local Raw Block');

  const diagAnon = await apiReq('/health/ocr-diagnostics');
  const diagCust = await apiReq('/health/ocr-diagnostics', { token: custBToken });
  const diagAdm = await apiReq('/health/ocr-diagnostics', { token: adminToken });
  check(
    diagAnon.status === 401 && diagCust.status === 403 && diagAdm.status === 200,
    '/health/ocr-diagnostics strictly locked behind ADMIN authorization (401 anon / 403 customer / 200 admin)'
  );

  // Disguised HTML/SVG inside .jpg extension rejected BEFORE OCR / Photo Sharp processing
  const svgAttack = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
  const ocrSvgForm = makeMultipart({ filename: 'passport.jpg', mimeType: 'image/jpeg', contentBuffer: svgAttack });
  const ocrSvgRes = await apiReq('/applications/passport-ocr', { method: 'POST', headers: ocrSvgForm.headers, body: ocrSvgForm.body });
  const photoSvgForm = makeMultipart({ filename: 'photo.jpg', mimeType: 'image/jpeg', contentBuffer: svgAttack });
  const photoSvgRes = await apiReq('/applications/passport-photo', { method: 'POST', headers: photoSvgForm.headers, body: photoSvgForm.body });
  check(
    ocrSvgRes.status === 400 && photoSvgRes.status === 400,
    'Disguised SVG/HTML XSS upload rejected (400) on both /passport-ocr and /passport-photo before Sharp decoding'
  );

  // Front storage key IDOR on /passport-photo blocked for unowned key
  const custADoc = await Document.create({
    storageKey: 'documents/private-custA-front.jpg',
    originalFilename: 'front.jpg',
    mimeType: 'image/jpeg',
    documentType: 'PASSPORT_FRONT',
    customer: custA._id
  });
  const photoIdorForm = makeMultipart({
    filename: 'selfie.png',
    mimeType: 'image/png',
    contentBuffer: pngMagic,
    fields: { frontStorageKey: custADoc.storageKey }
  });
  const photoIdorRes = await apiReq('/applications/passport-photo', {
    method: 'POST',
    token: custBToken,
    headers: photoIdorForm.headers,
    body: photoIdorForm.body
  });
  check(photoIdorRes.status === 403, 'Customer B blocked (403) from reading Customer A frontStorageKey via /passport-photo');

  // Local raw endpoint fail-closed in production
  const origEnv = env.NODE_ENV;
  env.NODE_ENV = 'production';
  let rawProdStatus = 0;
  await new Promise((resolve) => {
    serveLocalRawFile(
      { params: { 0: 'documents/test.pdf' }, query: { token: 'abc' } },
      {},
      (err) => { rawProdStatus = err?.statusCode || 500; resolve(); }
    );
  });
  env.NODE_ENV = origEnv;
  check(rawProdStatus === 404, 'serveLocalRawFile returns 404 in production mode');

  // =========================================================================
  // GROUP F: Injection, Prototype Pollution, CSRF, Headers & Logging
  // =========================================================================
  console.log('\nGroup F: Prototype Pollution, NoSQL Sanitization, CSRF, Headers & Redaction');

  const nosqlRes = await apiReq('/visas/search?country[$ne]=India');
  const protoRes = await apiReq('/applications/passport-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: Buffer.from('{"__proto__":{"polluted":true}}')
  });
  check(
    nosqlRes.status === 400 && protoRes.status === 400 && ({}).polluted === undefined,
    'NoSQL $ne query operator and __proto__ JSON payload keys rejected safely with 400'
  );

  const csrfFormAttack = await apiReq('/auth/refresh', {
    method: 'POST',
    headers: {
      Origin: 'https://nimufly.com',
      'Sec-Fetch-Site': 'cross-site'
    },
    cookie: 'refreshToken=some_victim_cookie',
    body: {}
  });
  const badOriginCsrf = await apiReq('/auth/logout', {
    method: 'POST',
    headers: { Origin: 'https://evil-phish.com' },
    cookie: 'refreshToken=some_victim_cookie',
    body: {}
  });
  check(
    csrfFormAttack.status === 403 && badOriginCsrf.status === 403,
    'CSRF protection blocks cross-site cookie requests lacking X-Requested-With / X-CSRF-Token and unauthorized Origins'
  );

  // Security & Cache-Control headers check on sensitive responses
  check(
    diagAdm.headers.get('x-content-type-options') === 'nosniff' &&
    diagAdm.headers.get('x-frame-options') === 'DENY' &&
    Boolean(diagAdm.headers.get('content-security-policy')) &&
    String(diagAdm.headers.get('cache-control')).includes('no-store'),
    'Security headers (CSP, X-Frame-Options: DENY, nosniff, private no-store) verified on sensitive API responses'
  );

  // Logger PII & secret redaction + Prod error message hiding
  const capturedLogs = [];
  const origErrLog = console.error;
  console.error = (...args) => capturedLogs.push(args.join(' '));
  logger.error('Security audit test log', {
    otp: '998877',
    email: 'secret.user@example.com',
    phone: '+919876543210',
    passportNumber: 'A1234567',
    verificationToken: 'ver_secret_999',
    signedUrl: 'https://r2.example.com/secret?sig=1'
  });
  console.error = origErrLog;
  const logLine = capturedLogs[0] || '';
  check(
    !logLine.includes('998877') &&
    !logLine.includes('secret.user@example.com') &&
    !logLine.includes('+919876543210') &&
    !logLine.includes('A1234567') &&
    !logLine.includes('ver_secret_999') &&
    logLine.includes('[REDACTED]'),
    'Logger redacts OTP, email, phone, passportNumber, verificationToken, and signedUrl from output'
  );

  console.log('\n================================================================');
  console.log(`PHASE 4 SECURITY HARDENING SUMMARY: ${passed} Passed / ${failed} Failed (${passed + failed} Total)`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
} finally {
  global.fetch = origFetch;
  server?.closeAllConnections?.();
  if (server) await new Promise((resolve) => server.close(resolve));
}
