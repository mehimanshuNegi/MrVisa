/**
 * NimuFly Phase 5.1 — Dedicated Resource Stability, Concurrency Security & Performance Suite
 *
 * Isolation Guarantee:
 * - Zero connection to MongoDB Atlas (mongoose.connection.readyState === 0 asserted).
 * - Zero real R2 uploads/deletes, zero live Razorpay calls, zero real SMS/email sends.
 * - Tests real controllers, routes, middleware, services, and frontend apiClient epoch logic.
 */

import assert from 'assert';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { register } from 'node:module';

// Node ESM loader for extensionless frontend imports when testing apiClient.js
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

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX = '100000';
process.env.ALLOW_SMS_SIMULATION = 'true';

const { default: env } = await import('../config/environment.js');
env.JWT_ACCESS_SECRET = 'phase51_test_access_secret_minimum_32chars';
env.JWT_REFRESH_SECRET = 'phase51_test_refresh_secret_minimum_32chars';
env.RAZORPAY_KEY_ID = 'rzp_test_phase51_mock';
env.RAZORPAY_KEY_SECRET = 'rzp_secret_phase51_mock';
env.RAZORPAY_WEBHOOK_SECRET = 'whsec_phase51_mock';

const { createApp } = await import('../app.js');
const { BoundedPublicCache, publicCache } = await import('../utils/publicCache.js');
const { passportOcrService, MAX_OCR_FILE_SIZE_BYTES } = await import('../services/passportOcr.service.js');
const { verificationService, FINALIZING_LOCK_STALE_MS } = await import('../services/verification.service.js');
const { authService } = await import('../services/auth.service.js');
const { applicationService } = await import('../services/application.service.js');
const { documentationService } = await import('../services/documentation.service.js');
const { storageService } = await import('../services/storage.service.js');
const { STAGE_A_INDEXES } = await import('./migratePhase3And4Indexes.js');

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
const { default: HotelService } = await import('../models/HotelService.js');
const { default: HotelRequest } = await import('../models/HotelRequest.js');

assert.strictEqual(mongoose.connection.readyState, 0, 'Atlas connection must stay strictly idle (readyState === 0)');

// ---------------------------------------------------------------------------
// In-Memory Mongoose Harness
// ---------------------------------------------------------------------------
function cloneVal(v) {
  if (v instanceof mongoose.Types.ObjectId) return v;
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(cloneVal);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = cloneVal(val);
    return o;
  }
  return v;
}
function getPath(obj, p) {
  return String(p).split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}
function setPath(obj, p, val) {
  const parts = String(p).split('.');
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
      if ('$ne' in cond && eq(val, cond.$ne)) return false;
      if ('$exists' in cond && Boolean(val !== undefined) !== Boolean(cond.$exists)) return false;
      if ('$gt' in cond && !((val instanceof Date ? val.getTime() : Number(val)) > (cond.$gt instanceof Date ? cond.$gt.getTime() : Number(cond.$gt)))) return false;
      if ('$lte' in cond && !((val instanceof Date ? val.getTime() : Number(val)) <= (cond.$lte instanceof Date ? cond.$lte.getTime() : Number(cond.$lte)))) return false;
      if ('$regex' in cond) {
        const re = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(cond.$regex, cond.$options || '');
        if (!re.test(String(val || ''))) return false;
      }
    } else if (!eq(val, cond)) {
      return false;
    }
  }
  return true;
}
function applyUpd(doc, update = {}) {
  const hasOps = Object.keys(update).some((k) => k.startsWith('$'));
  if (!hasOps) {
    for (const [k, v] of Object.entries(update)) setPath(doc, k, cloneVal(v));
  } else {
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, cloneVal(v));
    if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) setPath(doc, k, Number(getPath(doc, k) || 0) + Number(v));
    if (update.$push) {
      for (const [k, v] of Object.entries(update.$push)) {
        const arr = getPath(doc, k);
        if (Array.isArray(arr)) arr.push(cloneVal(v));
        else setPath(doc, k, [cloneVal(v)]);
      }
    }
    if (update.$unset) for (const k of Object.keys(update.$unset)) delete doc[k];
  }
  doc.updatedAt = new Date();
}
function mkQ(resolver) {
  const q = {
    _sort: null, _skip: 0, _limit: 0, _pop: [],
    select() { return q; },
    populate(spec) { q._pop.push(typeof spec === 'string' ? spec : spec.path); return q; },
    sort(s) { q._sort = s; return q; },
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
    doc.toObject = () => cloneVal(doc);
    doc.toJSON = () => {
      const o = cloneVal(doc);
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
  const resolvePop = (d, paths) => {
    if (!d) return d;
    for (const p of paths) if (populates[p]) d[p] = populates[p](d);
    return d;
  };
  Model._rows = rows;
  Model.find = (f = {}) => mkQ((q) => {
    let out = rows.filter((r) => matches(r, f)).map(wrap);
    if (q._skip) out = out.slice(q._skip);
    if (q._limit) out = out.slice(0, q._limit);
    out.forEach((d) => resolvePop(d, q._pop));
    return out;
  });
  Model.findOne = (f = {}) => mkQ((q) => {
    const r = rows.find((x) => matches(x, f));
    return r ? resolvePop(wrap(r), q._pop) : null;
  });
  Model.findById = (id) => mkQ((q) => {
    const r = rows.find((x) => eq(x._id, id));
    return r ? resolvePop(wrap(r), q._pop) : null;
  });
  Model.countDocuments = async (f = {}) => rows.filter((r) => matches(r, f)).length;
  Model.create = async (p) => {
    const def = typeof defaults === 'function' ? defaults() : cloneVal(defaults);
    const d = wrap({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...def, ...cloneVal(p) });
    checkUniq(d);
    rows.push(d);
    return d;
  };
  Model.findOneAndUpdate = async (f = {}, u = {}, opts = {}) => {
    let found = rows.find((r) => matches(r, f));
    if (!found && opts.upsert) {
      const def = typeof defaults === 'function' ? defaults() : cloneVal(defaults);
      found = wrap({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...def });
      applyUpd(found, u);
      checkUniq(found);
      rows.push(found);
      return found;
    }
    if (!found) return null;
    const before = cloneVal(found);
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
createRepo(Country, { defaults: { isActive: true, isDeleted: false }, populates: { visas: (c) => Visa._rows.filter((v) => eq(v.country, c._id)) } });
createRepo(Visa, { defaults: { isActive: true, isDeleted: false }, populates: { country: (v) => Country._rows.find((c) => eq(c._id, v.country)) } });
createRepo(Application, {
  defaults: () => ({ isDeleted: false, paymentLocks: {}, timeline: [], travellers: [] }),
  uniqueChecks: [{ name: 'cust_chk_1', fields: ['customer', 'checkoutSessionId'], when: (d) => Boolean(d.checkoutSessionId && !d.isDeleted) }],
  populates: {
    visa: (a) => Visa._rows.find((v) => eq(v._id, a.visa)) || null,
    country: (a) => Country._rows.find((c) => eq(c._id, a.country)) || null,
    customer: (a) => User._rows.find((u) => eq(u._id, a.customer)) || null,
    documents: (a) => Document._rows.filter((d) => eq(d.application, a._id) && !d.isDeleted)
  }
});
createRepo(Document, { defaults: { isDeleted: false, application: null, customer: null, documentationRequest: null, dummyTicketRequest: null, hotelRequest: null } });
createRepo(Payment, { defaults: { status: 'PENDING' } });
createRepo(AuditLog);
createRepo(DocumentationService, { defaults: { isActive: true, isDeleted: false, governmentFee: 0 } });
createRepo(DocumentationRequest, { defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }) });
createRepo(DummyTicketService, { defaults: { isActive: true, isDeleted: false } });
createRepo(DummyTicketRequest, { defaults: () => ({ isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', paymentLocks: {} }) });
createRepo(HotelService, { defaults: { isActive: false, isConfigured: false, isDeleted: false } });
createRepo(HotelRequest, { defaults: () => ({ isDeleted: false, paymentLocks: {} }) });

const mockR2Keys = new Set();
storageService.uploadFile = async ({ originalFilename }) => {
  const k = `synth/${crypto.randomUUID()}_${originalFilename || 'doc.jpg'}`;
  mockR2Keys.add(k);
  return { storageKey: k, originalFilename: originalFilename || 'doc.jpg', mimeType: 'image/jpeg', fileSize: 12000 };
};
storageService.getSignedDownloadUrl = async (k) => `https://mock-r2.local/${k}`;
storageService.deleteFile = async (k) => { mockR2Keys.delete(k); };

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
  return { status: res.status, headers: res.headers, json, text };
}

let passed = 0;
let failed = 0;
function check(cond, label, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

try {
  console.log('\n=== NimuFly Phase 5.1 Stability, Concurrency Security & Performance Suite ===\n');

  const custUser = await User.create({ name: 'Stability Customer', email: 'stab_cust@example.com', phone: '+919876501001', canonicalPhone: '+919876501001', role: 'CUSTOMER', isPhoneVerified: true, isEmailVerified: true });
  const adminUser = await User.create({ name: 'Stability Admin', email: 'stab_admin@example.com', role: 'ADMIN', isEmailVerified: true });
  const custToken = authService._generateTokens(custUser, { purpose: 'CUSTOMER' }).accessToken;
  const adminToken = authService._generateTokens(adminUser, { purpose: 'ADMIN' }).accessToken;

  // =========================================================================
  // GROUP A: OCR Resource Stability, Admission Control & Manual Fallback
  // =========================================================================
  console.log('Group A: Isolated OCR Worker, Admission Limits, Timeout & Safe Degraded Fallback');
  const synthSvg = `<svg width="2400" height="1600" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#f4f6fa"/><text x="120" y="240" font-family="monospace" font-size="48" fill="#111111">REPUBLIC OF BENCHMARK PASSPORT</text><text x="120" y="1140" font-family="monospace" font-size="52" fill="#000000">P&lt;INDTEST&lt;&lt;STABLE&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</text><text x="120" y="1260" font-family="monospace" font-size="52" fill="#000000">Z1122334&lt;4IND9001018M3001012&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;04</text></svg>`;
  const synthJpg = await sharp(Buffer.from(synthSvg)).jpeg({ quality: 88 }).toBuffer();

  // A1: Repeated sequential subprocess runs + post-exit parent RSS stability + accurate MRZ extraction
  const rss0 = process.memoryUsage().rss / 1048576;
  const ocrSeq1 = await passportOcrService.recognizeText(synthJpg);
  const ocrSeq2 = await passportOcrService.recognizeText(synthJpg);
  const rssAfterSeq = process.memoryUsage().rss / 1048576;
  check(
    ocrSeq1.lines.length >= 2 &&
      ocrSeq1.fullText.includes('Z1122334') &&
      ocrSeq2.error === null &&
      passportOcrService.getQueueStats().peakCombinedRssMB < 500 &&
      (rssAfterSeq - rss0) < 35,
    'Isolated OCR child worker processes repeated runs accurately with <500MB combined peak & zero parent leak',
    `combinedPeak=${passportOcrService.getQueueStats().peakCombinedRssMB}MB parentDelta=${(rssAfterSeq - rss0).toFixed(1)}MB`
  );

  // A2: Oversized image dimension (>6000px) and >10MB payload rejection before OCR
  const hugePng = await sharp({ create: { width: 6500, height: 100, channels: 3, background: { r: 255, g: 255, b: 255 } } }).jpeg().toBuffer();
  let hugeErrStatus = 0;
  try { await passportOcrService.recognizeText(hugePng); } catch (e) { hugeErrStatus = e?.statusCode || 500; }
  let over10MbStatus = 0;
  try { passportOcrService.checkAdmission({ fileSizeBytes: MAX_OCR_FILE_SIZE_BYTES + 1024 }); } catch (e) { over10MbStatus = e?.statusCode || 500; }
  check(hugeErrStatus === 400 && over10MbStatus === 400, 'Rejects oversized >6000px image & >10MB file with 400 before OCR buffering');

  // A3: Memory-pressure admission rejection BEFORE queuing/spawning
  const origBudget = env.OCR_MEMORY_BUDGET_MB;
  env.OCR_MEMORY_BUDGET_MB = 64; // below actual process RSS (~150MB)
  let memPressErr = null;
  try { passportOcrService.checkAdmission({ fileSizeBytes: 50000 }); } catch (e) { memPressErr = e; }
  env.OCR_MEMORY_BUDGET_MB = origBudget;
  check(memPressErr?.statusCode === 503 && memPressErr?.code === 'OCR_MEMORY_PRESSURE', 'Memory-pressure gate rejects OCR launch cleanly with 503 Retry-After guidance');

  // A4: Queue slot limit + queued byte limit + client abort cancellation cleanup
  const holdCtrl = new AbortController();
  let releaseHold;
  const holdPromise = passportOcrService.ocrLock.runExclusive(() => new Promise((r) => { releaseHold = r; }), 5000, { fileSizeBytes: 4 * 1024 * 1024 });
  await new Promise((r) => setTimeout(r, 20));
  const wait1 = passportOcrService.ocrLock.runExclusive(async () => 'done', 5000, { fileSizeBytes: 5 * 1024 * 1024, signal: holdCtrl.signal }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 20));
  let byteLimitErr = null;
  try {
    await passportOcrService.ocrLock.runExclusive(async () => 'never', 5000, { fileSizeBytes: 8 * 1024 * 1024 });
  } catch (e) { byteLimitErr = e; }
  holdCtrl.abort();
  const abortRes = await wait1;
  releaseHold();
  await holdPromise;
  const statsAfterCancel = passportOcrService.getQueueStats();
  check(
    byteLimitErr?.statusCode === 503 &&
      byteLimitErr?.code === 'OCR_QUEUE_MEMORY_LIMIT' &&
      abortRes?.code === 'OCR_CANCELLED' &&
      statsAfterCancel.queued === 0 &&
      statsAfterCancel.queuedBytes === 0,
    'OCR queue caps queued bytes (503) and decrements queuedBytes cleanly on client disconnect cancellation'
  );

  // A5: Safe Degraded Mode (ENABLE_PASSPORT_OCR=false) preserves R2 upload & manual fallback without fake OCR
  env.ENABLE_PASSPORT_OCR = false;
  const degradedRes = await passportOcrService.processPassportFront({
    buffer: synthJpg,
    originalFilename: 'passport.jpg',
    mimeType: 'image/jpeg',
    checkoutSessionId: 'chk_degraded_1',
    currentUser: custUser
  });
  env.ENABLE_PASSPORT_OCR = true;
  check(
    degradedRes.success === false &&
      degradedRes.ocrDisabled === true &&
      degradedRes.manualEntryRequired === true &&
      degradedRes.canContinueManually === true &&
      Boolean(degradedRes.uploadedDocument?.storageKey) &&
      degradedRes.extractedData.passportNumber === '',
    'Degraded mode disables ONNX while preserving passport R2 upload & empty manual entry fields (never fabricates OCR)'
  );

  // =========================================================================
  // GROUP B: Payment Reconciliation Evidence, Window & Concurrency Lock
  // =========================================================================
  console.log('\nGroup B: Uncertain Payment Reconciliation Controls & Mutex');
  const recDoc = await DocumentationRequest.create({
    requestId: 'DOC-2026-99101',
    referenceNumber: 'DOC-2026-99101',
    customer: custUser._id,
    checkoutSessionId: 'chk_rec_51',
    status: 'PENDING_PAYMENT',
    paymentStatus: 'PENDING',
    pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' },
    paymentLocks: { FULL_ORDER: { uncertainAt: new Date(Date.now() - 2000), uncertainReceipt: 'rcpt_p51_1' } }
  });

  const origFetch = global.fetch;
  try {
    let fetchCountB = 0;
    global.fetch = async (url, init) => {
      if (String(url).includes('api.razorpay.com/v1/orders?receipt=rcpt_p51_1')) {
        fetchCountB++;
        await new Promise((r) => setTimeout(r, 40)); // expose concurrent reconciliation window
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return origFetch(url, init);
    };

    const nonAdminReconcile = await apiReq('/payments/reconcile', {
      method: 'POST', token: custToken,
      body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER' }
    });
    const noEvidenceClear = await apiReq('/payments/reconcile', {
      method: 'POST', token: adminToken,
      body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER', confirmClearIfAbsent: true }
    });
    const wrongStageRes = await apiReq('/payments/reconcile', {
      method: 'POST', token: adminToken,
      body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'GOVERNMENT_FEE' }
    });
    const [concRec1, concRec2] = await Promise.all([
      apiReq('/payments/reconcile', {
        method: 'POST', token: adminToken,
        body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER', confirmClearIfAbsent: true, reconciliationReason: 'Checking gateway settlement status cleanly', providerEvidenceRef: 'RZP-DASH-101' }
      }),
      apiReq('/payments/reconcile', {
        method: 'POST', token: adminToken,
        body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER', confirmClearIfAbsent: true, reconciliationReason: 'Checking gateway settlement status cleanly', providerEvidenceRef: 'RZP-DASH-102' }
      })
    ]);
    // Even after 20m, confirmClearIfAbsent with 0 matches stays fail-closed (409 UNCERTAIN_ABSENCE_UNPROVABLE), preserves history, and blocks retry!
    recDoc.paymentLocks.FULL_ORDER.uncertainAt = new Date(Date.now() - 20 * 60 * 1000);
    await recDoc.save();
    const blockedLateClear = await apiReq('/payments/reconcile', {
      method: 'POST', token: adminToken,
      body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER', confirmClearIfAbsent: true, reconciliationReason: 'Confirmed absent in Razorpay dashboard after 20m', providerEvidenceRef: 'RZP-CASE-5541' }
    });
    // Replaying same absence check still retains uncertainPendingReconciliation=true and rejects with 409
    const replayBlockedClear = await apiReq('/payments/reconcile', {
      method: 'POST', token: adminToken,
      body: { resourceId: recDoc._id.toString(), resourceType: 'DOCUMENTATION_REQUEST', paymentStage: 'FULL_ORDER', confirmClearIfAbsent: true, reconciliationReason: 'Confirmed absent in Razorpay dashboard after 20m', providerEvidenceRef: 'RZP-CASE-5541' }
    });
    check(
      nonAdminReconcile.status === 403 &&
        noEvidenceClear.status === 400 &&
        wrongStageRes.status === 400 &&
        [concRec1.status, concRec2.status].sort().join(',') === '409,409' &&
        blockedLateClear.status === 409 &&
        replayBlockedClear.status === 409 &&
        recDoc.paymentLocks.FULL_ORDER.uncertainPendingReconciliation === true &&
        Array.isArray(recDoc.paymentLocks.FULL_ORDER.uncertainHistory) &&
        recDoc.paymentLocks.FULL_ORDER.uncertainHistory.length === 3 &&
        recDoc.paymentLocks.FULL_ORDER.uncertainHistory.every((h) => h.action === 'ABSENCE_CHECK_RETAINED') &&
        fetchCountB >= 2,
      'Reconciliation enforces RBAC (403), evidence (400), stage (400), mutex (409), refuses unsafe zero-match clear (409), and preserves history'
    );
  } finally {
    global.fetch = origFetch;
  }

  // =========================================================================
  // GROUP C: Deliberate OTP Check-to-Mutation TOCTOU Race & Fencing
  // =========================================================================
  console.log('\nGroup C: Deliberate OTP TOCTOU Stale-Worker Fencing Race');
  const testCountry = await Country.create({ name: 'Fenceland', slug: 'fenceland', code: 'FL', isActive: true });
  const testVisa = await Visa.create({
    country: testCountry._id, countryName: 'Fenceland', title: 'Fence Tourist', slug: 'fence-tourist',
    governmentFee: 2000, serviceFee: 500, currency: 'INR', isActive: true,
    requiredDocuments: []
  });
  const stagedDocRec = await Document.create({
    storageKey: 'synth/fence-passport.jpg',
    originalFilename: 'passport.jpg',
    mimeType: 'image/jpeg',
    documentType: 'PASSPORT_FRONT',
    documentCategory: 'TRAVELLER',
    serviceType: 'VISA',
    checkoutSessionId: 'chk_fence_race',
    stagingSessionHash: crypto.createHash('sha256').update('tok_fence_1').digest('hex'),
    stagingExpiresAt: new Date(Date.now() + 600000),
    isDeleted: false
  });
  const otpFenceRec = await VerificationCode.create({
    target: '+919876501001', type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_fence_race',
    codeHash: verificationService._hashOtp('112233', '+919876501001', { type: 'PHONE', purpose: 'CHECKOUT_OTP', checkoutSessionId: 'chk_fence_race' }),
    status: 'VERIFIED', verificationToken: 'vt_fence_race_token', expiresAt: new Date(Date.now() + 600000)
  });

  // Deliberate TOCTOU interleaving: pause Worker A right after assertLockOwnership/create while Worker B steals stale lock!
  const origClaimDocs = (await import('../services/document.service.js')).documentService.claimAndLinkStagedDocuments;
  let workerBResult = null;
  let workerAResumed = false;
  let workerAError = null;
  const docSvcRef = (await import('../services/document.service.js')).documentService;

  let signalWorkerAPaused;
  const workerAPausedPromise = new Promise((r) => { signalWorkerAPaused = r; });
  let releaseWorkerA;
  const workerAResumeGate = new Promise((r) => { releaseWorkerA = r; });

  let interceptFirstClaim = true;
  docSvcRef.claimAndLinkStagedDocuments = async (args) => {
    if (interceptFirstClaim) {
      interceptFirstClaim = false;
      signalWorkerAPaused();
      await workerAResumeGate;
    }
    return origClaimDocs.call(docSvcRef, args);
  };

  const payloadRace = {
    visaId: testVisa._id.toString(),
    checkoutSessionId: 'chk_fence_race',
    uploadSessionToken: 'tok_fence_1',
    verificationToken: 'vt_fence_race_token',
    travellers: [{
      travellerId: 'trav_1', firstName: 'Alice', lastName: 'Fence', phone: '9876501001', email: 'stab_cust@example.com',
      passportNumber: 'P9988112', dob: '1992-01-01', issueDate: '2022-01-01', expiryDate: '2031-12-31', nationality: 'Indian', gender: 'Female',
      docs: { passport: { frontStorageKey: 'synth/fence-passport.jpg' } }
    }]
  };

  try {
    let signalWorkerAExitedEarly;
    const workerAExitedEarlyPromise = new Promise((_, rej) => { signalWorkerAExitedEarly = rej; });
    const workerAPromise = applicationService.createApplication(payloadRace, custUser).catch((e) => {
      workerAError = e;
      if (interceptFirstClaim) signalWorkerAExitedEarly(e);
    });
    await Promise.race([workerAPausedPromise, workerAExitedEarlyPromise]);
    // Age lock artificially > FINALIZING_LOCK_STALE_MS so Worker B legitimately takes over!
    otpFenceRec.finalizingAt = new Date(Date.now() - FINALIZING_LOCK_STALE_MS - 5000);
    await otpFenceRec.save();
    workerBResult = await applicationService.createApplication(payloadRace, custUser);
    releaseWorkerA();
    await workerAPromise;
    workerAResumed = true;
  } finally {
    docSvcRef.claimAndLinkStagedDocuments = origClaimDocs;
  }

  const activeAppsForChk = Application._rows.filter((a) => a.checkoutSessionId === 'chk_fence_race' && !a.isDeleted);
  check(
    workerAResumed &&
      workerAError?.statusCode === 409 &&
      Boolean(workerBResult?.referenceNumber) &&
      activeAppsForChk.length === 1 &&
      otpFenceRec.status === 'CONSUMED' &&
      String(stagedDocRec.application) === String(workerBResult._id || workerBResult.id),
    'Stale Worker A paused mid-flight fails closed (409), rolls back orphan, and leaves single Worker B app + claimed doc + CONSUMED OTP'
  );

  // =========================================================================
  // GROUP D: Refresh Concurrency, Purpose Logout Isolation & FE Out-of-Order Guard
  // =========================================================================
  console.log('\nGroup D: Purpose Logout Isolation & Frontend Out-of-Order Refresh Epoch Guard');
  const { hashRefreshToken } = await import('../services/auth.service.js');
  const custSess = await authService.issueSessionForUser(custUser);
  const admGen = authService._generateTokens(adminUser, { purpose: 'ADMIN' });
  await RefreshToken.create({
    tokenHash: hashRefreshToken(admGen.refreshTokenValue),
    purpose: 'ADMIN',
    user: adminUser._id,
    expiresAt: admGen.refreshExpiresAt
  });
  const admSess = { tokens: { accessToken: admGen.accessToken, refreshToken: admGen.refreshTokenValue } };
  await authService.logout({ refreshToken: custSess.tokens.refreshToken, userId: custUser._id, purpose: 'CUSTOMER' });
  const admAfterCustLogout = await authService.refreshToken({ refreshToken: admSess.tokens.refreshToken, expectedPurpose: 'ADMIN' });
  let crossLogoutErr = null;
  try { await authService.refreshToken({ refreshToken: custSess.tokens.refreshToken, expectedPurpose: 'CUSTOMER' }); } catch (e) { crossLogoutErr = e; }

  // Frontend apiClient out-of-order delayed refresh vs logout epoch test (no Web Locks fallback path too)
  const { apiClient, customerTokenStore } = await import('../../../src/services/apiClient.js');
  customerTokenStore.clearAuth();
  globalThis.localStorage = { getItem: (k) => (k === 'nimufly_has_session' ? 'true' : null), setItem: () => {}, removeItem: () => {} };
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/auth/refresh')) {
      await new Promise((r) => setTimeout(r, 40)); // delayed refresh response
      return new Response(JSON.stringify({ data: { tokens: { accessToken: 'stale_resurrected_tok' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ message: 'Expired' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  };
  const delayed401Promise = apiClient('/auth/me', { authContext: 'customer' }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 15));
  customerTokenStore.clearAuth(); // User clicked Logout while refresh fetch was in flight!
  await delayed401Promise;
  const tokAfterLogoutRace = customerTokenStore.getToken();
  globalThis.fetch = origFetch;
  delete globalThis.localStorage;

  check(
    Boolean(admAfterCustLogout?.tokens?.accessToken) &&
      crossLogoutErr?.statusCode === 401 &&
      tokAfterLogoutRace === null,
    'Customer logout preserves Admin refresh session; FE authEpoch discards out-of-order refresh after logout'
  );

  // =========================================================================
  // GROUP E: Cache Invalidation Race Prevention (Stale In-Flight Cannot Poison)
  // =========================================================================
  console.log('\nGroup E: Cache Invalidation Version Guard Against Slow In-Flight Reads');
  const raceCache = new BoundedPublicCache({ maxEntries: 16, maxMemoryBytes: 65536, defaultTtlMs: 30000 });
  let slowPrice = 999;
  const inFlightSlow = raceCache.getOrFetch('doc_race', { slug: 'cover-letter' }, async () => {
    const captured = slowPrice;
    await new Promise((r) => setTimeout(r, 50)); // DB read stalls while admin edits price!
    return { price: captured };
  });
  await new Promise((r) => setTimeout(r, 10));
  slowPrice = 1299;
  raceCache.invalidateNamespace('doc_race'); // Admin committed ₹1,299 & invalidated!
  const slowCallerResult = await inFlightSlow;
  const cachedEntryAfterInvalidate = raceCache.get('doc_race', { slug: 'cover-letter' });
  const freshCallerResult = await raceCache.getOrFetch('doc_race', { slug: 'cover-letter' }, async () => ({ price: slowPrice }));

  // Verify live documentationService fails invalidation race cleanly too
  publicCache.invalidateAll();
  const raceSvc = await DocumentationService.create({ title: 'Race Doc', slug: 'race-doc', governmentFee: 0, serviceFee: 999, currency: 'INR', isActive: true, isDeleted: false });
  const staleResSvc = await documentationService.updateService(raceSvc._id.toString(), { serviceFee: 1499 });
  const quoteNow = await apiReq('/documentation-services/requests/quote', { method: 'POST', body: { serviceSlug: 'race-doc' } });
  check(
    slowCallerResult.price === 999 &&
      cachedEntryAfterInvalidate === undefined &&
      freshCallerResult.price === 1299 &&
      staleResSvc.serviceFee === 1499 &&
      quoteNow.json?.data?.quote?.totalAmount === 1499,
    'Versioned publicCache refuses stale slow in-flight repopulation after admin invalidation & quotes live updated fee'
  );

  // =========================================================================
  // GROUP F: Compression BREACH Guard, Mongoose 9 Hooks & Migration Safety
  // =========================================================================
  console.log('\nGroup F: Async Public Compression, Sensitive Skip, Mongoose 9 Hooks & Migration Safety');
  for (let i = 0; i < 16; i++) {
    await Country.create({ name: `BreachSafeCountry ${i}`, slug: `bsc-${i}`, code: `B${i}`, isActive: true });
  }
  publicCache.invalidateNamespace('countries');

  const rawHeadersCheck = (urlPath, extraHeaders = {}) => new Promise((resolve) => {
    const u = new URL(`${baseUrl}${urlPath}`);
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET',
      headers: { 'Accept-Encoding': 'gzip', ...extraHeaders }
    }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, encoding: res.headers['content-encoding'] || '', cacheControl: res.headers['cache-control'] || '' }));
    });
    req.end();
  });

  const freshCustToken = authService._generateTokens(custUser, { purpose: 'CUSTOMER' }).accessToken;
  const pubGzip = await rawHeadersCheck('/countries?status=ACTIVE');
  const appNoGzip = await rawHeadersCheck('/applications?page=1&limit=20', { Authorization: `Bearer ${adminToken}` });
  const meNoGzip = await rawHeadersCheck('/auth/me', { Authorization: `Bearer ${freshCustToken}` });

  // Verify real Mongoose 9 User schema validate() & hooks (no `next is not a function`)
  const m9User = new User({ name: 'Mongoose Nine', email: '  ', phone: '9876543210', isPhoneVerified: true, passwordHash: 'StrongPass123!' });
  await m9User.validate();
  const hasStageAVc = STAGE_A_INDEXES.some((x) => x.name === 'target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1');
  const migScriptSrc = fs.readFileSync(path.join(process.cwd(), 'backend/src/scripts/migratePhase3And4Indexes.js'), 'utf8');

  check(
    pubGzip.status === 200 &&
      pubGzip.encoding === 'gzip' &&
      appNoGzip.status === 200 &&
      appNoGzip.encoding === '' &&
      meNoGzip.status === 200 &&
      meNoGzip.encoding === '' &&
      meNoGzip.cacheControl.includes('no-store') &&
      m9User.email === undefined &&
      m9User.canonicalPhone === '+919876543210' &&
      hasStageAVc &&
      migScriptSrc.includes('hasNewServiceScopedOtpIdx'),
    'Async gzip compresses public catalog (>2KB) while skipping sensitive /applications & /auth/me; Mongoose 9 hooks & Stage C index guards verified',
    `pub=${JSON.stringify(pubGzip)} app=${JSON.stringify(appNoGzip)} me=${JSON.stringify(meNoGzip)} email=${String(m9User.email)} phone=${m9User.canonicalPhone}`
  );
} finally {
  server.close();
}

console.log('\n================================================================');
console.log(`PHASE 5.1 STABILITY SUITE: ${passed} Passed / ${failed} Failed (${passed + failed} Total)`);
console.log('================================================================');
if (failed > 0) process.exit(1);
