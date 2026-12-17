/**
 * PHASE 6B MIGRATION READINESS, RECONCILIATION & ISSUANCE SAFETY SUITE
 * ---------------------------------------------------------------------
 * Strictly offline (mongoose.connection.readyState === 0). Exercises:
 * 1. Real migratePhase3And4Indexes.js runMigration() logic against mock MongoDB db:
 *    - dry-run default (no mutations when execute=false)
 *    - --expected-db mismatch rejection
 *    - index option mismatch detection (OPTIONS_MISMATCH)
 *    - unique conflict blocking (BLOCKED_CONFLICT)
 *    - Stage A idempotency + missing collection implicit creation
 *    - Stage B create-before-drop sequencing + interrupted recovery + failed verification preservation
 *    - Stage C post-cutover guards (--confirm-backend-deployed, tokenHash_1, active counts)
 * 2. Real paymentService.reconcilePaymentOrder() safety guarantees (Task 6B.3):
 *    - confirmClearIfAbsent on 0 receipt matches stays fail-closed (409 UNCERTAIN_ABSENCE_UNPROVABLE),
 *      retains uncertainPendingReconciliation=true even after 20m, appends ABSENCE_CHECK_RETAINED history,
 *      and blocks creating a duplicate second Razorpay order
 *    - Positive orderId recovery when Payment record wasn't persisted before timeout binds exact orderId,
 *      verifies amount/currency/notes against pricingSnapshot, clears uncertain lock only upon binding,
 *      reuses recovered orderId on subsequent createPaymentOrder, and credits late captured payments cleanly
 *    - Amount mismatch on discovered remote order fails closed (409)
 * 3. Real Stage 2 Visa Issuance & Download strictly rejects APPROVED without issuance metadata/PDFs (Task 6B.4)
 * 4. Multi-service active OTP uniqueness enforcement (Task 6B.14)
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'node:child_process';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX = '100000';
process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'phase6b_webhook_secret_32chars_ok';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = 'rzp_test_phase6b';
env.RAZORPAY_KEY_SECRET = 'rzp_test_phase6b_secret_val';
env.RAZORPAY_WEBHOOK_SECRET = 'phase6b_webhook_secret_32chars_ok';

const { runMigration } = await import('./migratePhase3And4Indexes.js');
const { paymentService } = await import('../services/payment.service.js');
const { verificationService } = await import('../services/verification.service.js');
const { verifyPaymentSatisfactionWithRecord } = await import('../constants/paymentPolicy.js');
const { APPLICATION_STATUS, PAYMENT_STATUS, PAYMENT_PROVIDER, PAYMENT_STAGE, PAYMENT_RESOURCE_TYPE, DOCUMENT_STATUS } =
  await import('../constants/statuses.js');
const { ROLES } = await import('../constants/roles.js');

const { default: User } = await import('../models/User.js');
const { default: Application } = await import('../models/Application.js');
const { default: Document } = await import('../models/Document.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: VerificationCode } = await import('../models/VerificationCode.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: DocumentationRequest } = await import('../models/DocumentationRequest.js');
const { default: DummyTicketRequest } = await import('../models/DummyTicketRequest.js');
const { default: HotelRequest } = await import('../models/HotelRequest.js');

if (mongoose.connection.readyState !== 0) {
  throw new Error('ABORT: Shared Atlas connection must stay idle (readyState === 0).');
}

// ---------------------------------------------------------------------------
// Minimal In-Memory Mongoose Harness (with $push & $exists support)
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
      if ('$exists' in cond) {
        const exists = val !== undefined;
        if (Boolean(cond.$exists) !== exists) return false;
      }
      if ('$in' in cond && !cond.$in.some((x) => eq(val, x))) return false;
      if ('$nin' in cond && cond.$nin.some((x) => eq(val, x))) return false;
      if ('$ne' in cond && eq(val, cond.$ne)) return false;
      if ('$gt' in cond) {
        const cmp = typeof cond.$gt === 'string' ? String(val || '') > cond.$gt : Number(val) > Number(cond.$gt);
        if (!cmp) return false;
      }
      if ('$lte' in cond) {
        const vT = val instanceof Date ? val.getTime() : Number(val);
        const cT = cond.$lte instanceof Date ? cond.$lte.getTime() : Number(cond.$lte);
        if (!(vT <= cT)) return false;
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
    for (const [k, v] of Object.entries(update)) setPath(doc, k, clone(v));
  } else {
    if (update.$set) for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, clone(v));
    if (update.$inc) for (const [k, v] of Object.entries(update.$inc)) setPath(doc, k, Number(getPath(doc, k) || 0) + Number(v));
    if (update.$push) {
      for (const [k, v] of Object.entries(update.$push)) {
        const arr = getPath(doc, k);
        if (Array.isArray(arr)) arr.push(clone(v));
        else setPath(doc, k, [clone(v)]);
      }
    }
  }
  doc.updatedAt = new Date();
}
function mkQ(resolver) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return q; },
    then(res, rej) { return Promise.resolve().then(() => resolver(q)).then(res, rej); }
  };
  return q;
}
function createRepo(Model, { defaults = {}, uniqueChecks = [] } = {}) {
  const rows = [];
  const wrap = (doc) => {
    doc._id = doc._id || new mongoose.Types.ObjectId();
    doc.id = doc._id.toString();
    doc.save = async () => doc;
    doc.toObject = () => clone(doc);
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
  Model.find = (f = {}) => mkQ(() => rows.filter((r) => matches(r, f)).map(wrap));
  Model.findOne = (f = {}) => mkQ(() => {
    const r = rows.find((x) => matches(x, f));
    return r ? wrap(r) : null;
  });
  Model.findById = (id) => mkQ(() => {
    const r = rows.find((x) => eq(x._id, id));
    return r ? wrap(r) : null;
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
    if (!found) {
      if (opts.upsert) {
        const hasOps = Object.keys(u).some((k) => k.startsWith('$'));
        const { $or: _or, $and: _and, ...eqFields } = f;
        const seed = {
          ...clone(eqFields),
          ...(hasOps ? {} : clone(u)),
          ...(u.$set ? clone(u.$set) : {}),
          ...(u.$setOnInsert ? clone(u.$setOnInsert) : {})
        };
        return Model.create(seed);
      }
      return null;
    }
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
}

createRepo(User, { defaults: { role: ROLES.CUSTOMER, isActive: true, isDeleted: false } });
createRepo(Application, { defaults: { isDeleted: false, issuances: [], travellers: [] } });
createRepo(Document, { defaults: { isDeleted: false } });
createRepo(Payment, {
  defaults: { currency: 'INR', status: PAYMENT_STATUS.PENDING },
  uniqueChecks: [{ name: 'providerOrderId_1', when: (d) => typeof d.providerOrderId === 'string' && d.providerOrderId.length > 0, fields: ['providerOrderId'] }]
});
createRepo(VerificationCode, {
  defaults: { status: 'PENDING', purpose: 'APPLICATION_SUBMIT', serviceType: 'VISA', checkoutSessionId: '' },
  uniqueChecks: [
    {
      name: 'target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1',
      when: (d) => ['PENDING', 'VERIFIED', 'FINALIZING'].includes(d.status),
      fields: ['target', 'type', 'purpose', 'serviceType', 'checkoutSessionId']
    }
  ]
});
createRepo(AuditLog);
createRepo(DocumentationRequest, { defaults: { isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING' } });
createRepo(DummyTicketRequest, { defaults: { isDeleted: false, status: 'PENDING_PAYMENT', paymentStatus: 'PENDING' } });
createRepo(HotelRequest, { defaults: { isDeleted: false } });

// ---------------------------------------------------------------------------
// Simulated MongoDB Driver `db` for migratePhase3And4Indexes.js testing
// ---------------------------------------------------------------------------
function createMockMongoDb({ databaseName = 'test', collections = {} } = {}) {
  const store = {};
  for (const [name, cfg] of Object.entries(collections)) {
    store[name] = {
      docs: clone(cfg.docs || []),
      indexes: clone(cfg.indexes || [{ v: 2, key: { _id: 1 }, name: '_id_' }]),
      createCalls: [],
      dropCalls: []
    };
  }
  return {
    databaseName,
    _store: store,
    listCollections(filter = {}) {
      const names = Object.keys(store).filter((n) => (!filter?.name ? true : n === filter.name));
      return { toArray: async () => names.map((name) => ({ name })) };
    },
    collection(name) {
      if (!store[name]) {
        store[name] = { docs: [], indexes: [{ v: 2, key: { _id: 1 }, name: '_id_' }], createCalls: [], dropCalls: [] };
      }
      const c = store[name];
      return {
        indexes: async () => clone(c.indexes),
        countDocuments: async (f = {}) => c.docs.filter((d) => matches(d, f)).length,
        aggregate: (pipeline = []) => ({
          toArray: async () => {
            let docs = [...c.docs];
            for (const step of pipeline) {
              if (step.$match && 'checkoutSessionId' in step.$match) {
                docs = docs.filter((d) => typeof d.checkoutSessionId === 'string' && d.checkoutSessionId > '' && d.isDeleted === false);
              }
              if (step.$group) {
                const groups = new Map();
                for (const d of docs) {
                  const key = Object.values(step.$group._id).map((expr) => String(d[expr.slice(1)] ?? 'null')).join('|');
                  groups.set(key, (groups.get(key) || 0) + 1);
                }
                docs = [...groups.entries()].map(([_id, count]) => ({ _id, count }));
              }
              if (step.$match && step.$match.count?.$gt !== undefined) {
                docs = docs.filter((d) => d.count > step.$match.count.$gt);
              }
              if (step.$count) {
                return [{ [step.$count]: docs.length }];
              }
            }
            return docs;
          }
        }),
        createIndex: async (key, opts = {}) => {
          c.createCalls.push({ key: clone(key), opts: clone(opts) });
          c.indexes.push({ v: 2, key: clone(key), ...clone(opts) });
          return opts.name || Object.keys(key).join('_');
        },
        dropIndex: async (indexName) => {
          c.dropCalls.push(indexName);
          const before = c.indexes.length;
          c.indexes = c.indexes.filter((i) => i.name !== indexName);
          if (c.indexes.length === before) throw new Error(`index not found with name [${indexName}]`);
          return { ok: 1 };
        }
      };
    }
  };
}

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

async function runTests() {
  console.log('\n=== PHASE 6B MIGRATION READINESS & RECONCILIATION VERIFICATION SUITE ===\n');

  // 1. Dry-run default + --expected-db safety + missing collections
  console.log('1. Migration Dry-Run Default, Expected-DB Check & Idempotency');
  const dbDry = createMockMongoDb({
    databaseName: 'test',
    collections: {
      applications: { indexes: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { customer: 1, createdAt: -1 }, name: 'customer_1_createdAt_-1' }] },
      refreshtokens: { indexes: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { token: 1 }, name: 'token_1', unique: true }] },
      verificationcodes: {
        indexes: [
          { v: 2, key: { _id: 1 }, name: '_id_' },
          {
            v: 2,
            key: { target: 1, type: 1, purpose: 1, checkoutSessionId: 1 },
            name: 'target_1_type_1_purpose_1_checkoutSessionId_1',
            unique: true,
            partialFilterExpression: { status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] } }
          }
        ]
      }
    }
  });
  let dbMismatchBlocked = false;
  try {
    await runMigration(dbDry, { execute: true, stage: 'stage-a', expectedDb: 'prod_other' });
  } catch (e) {
    dbMismatchBlocked = /Database identity check failed/i.test(e.message);
  }
  const dryRep = await runMigration(dbDry, { execute: false, stage: 'all', expectedDb: 'test' });
  const anyCreatedInDryRun = Object.values(dbDry._store).some((c) => c.createCalls.length > 0 || c.dropCalls.length > 0);
  check(
    dbMismatchBlocked &&
      !anyCreatedInDryRun &&
      dryRep.some((r) => r.stage === 'STAGE_A' && r.collection === 'hotelrequests' && r.collectionExists === false && r.action === 'PLANNED_CREATE') &&
      dryRep.some((r) => r.stage === 'STAGE_B' && r.action === 'PLANNED_ONLINE_SWAP') &&
      dryRep.some((r) => r.stage === 'STAGE_C' && r.action === 'PLANNED_DROP_POST_CUTOVER'),
    'Dry-run default performs 0 mutations, detects missing collections, and enforces --expected-db guard'
  );

  // 2. Option mismatch detection & duplicate key blocking
  console.log('\n2. Option Mismatch Detection & Duplicate Conflict Blocking');
  const dbMismatch = createMockMongoDb({
    databaseName: 'test',
    collections: {
      refreshtokens: {
        indexes: [
          { v: 2, key: { _id: 1 }, name: '_id_' },
          // Exists with matching name/key, BUT non-unique (mismatched options!)
          { v: 2, key: { tokenHash: 1 }, name: 'tokenHash_1', unique: false }
        ]
      },
      documentationrequests: {
        docs: [
          { _id: '1', customer: 'custA', checkoutSessionId: 'dup_chk_1', isDeleted: false },
          { _id: '2', customer: 'custA', checkoutSessionId: 'dup_chk_1', isDeleted: false }
        ]
      }
    }
  });
  const mismatchDry = await runMigration(dbMismatch, { execute: false, stage: 'stage-a' });
  let mismatchAborted = false;
  try {
    await runMigration(dbMismatch, { execute: true, stage: 'stage-a' });
  } catch (e) {
    mismatchAborted = /option mismatch/i.test(e.message);
  }
  check(
    mismatchDry.some((r) => r.collection === 'refreshtokens' && r.action === 'OPTIONS_MISMATCH') &&
      mismatchDry.some((r) => r.collection === 'documentationrequests' && r.index === 'customer_1_checkoutSessionId_1' && r.action === 'BLOCKED_CONFLICT') &&
      mismatchAborted,
    'Detects OPTIONS_MISMATCH & unique conflicts on dry-run and aborts --execute before partial mutations'
  );

  // 3. Stage A idempotency + Stage B create-before-drop + interrupted recovery + Stage C guard
  console.log('\n3. Stage A Idempotency, Stage B Online Swap & Interrupted Recovery, Stage C Guards');
  const execStageA1 = await runMigration(dbDry, { execute: true, stage: 'stage-a' });
  const execStageA2 = await runMigration(dbDry, { execute: true, stage: 'stage-a' });
  // Simulate interrupted Stage B where token_unique_sparse_v2 ALREADY exists (valid) while token_1 still remains
  dbDry._store.refreshtokens.indexes.push({ v: 2, key: { token: 1 }, name: 'token_unique_sparse_v2', unique: true, sparse: true });
  const execStageBRecover = await runMigration(dbDry, { execute: true, stage: 'stage-b' });
  const rtAfterB = dbDry._store.refreshtokens.indexes;
  // Also verify failed verification preserves token_1 (does NOT drop when sparse=false)
  const dbBadB = createMockMongoDb({
    databaseName: 'test',
    collections: {
      refreshtokens: {
        indexes: [
          { v: 2, key: { _id: 1 }, name: '_id_' },
          { v: 2, key: { token: 1 }, name: 'token_1', unique: true },
          { v: 2, key: { token: 1 }, name: 'token_unique_sparse_v2', unique: true, sparse: false }
        ]
      }
    }
  });
  let badBAborted = false;
  try {
    await runMigration(dbBadB, { execute: true, stage: 'stage-b' });
  } catch {
    badBAborted = dbBadB._store.refreshtokens.indexes.some((i) => i.name === 'token_1');
  }
  // Stage C stays blocked unless --confirm-backend-deployed is passed
  const stageCNoConfirm = await runMigration(dbDry, { execute: true, stage: 'stage-c', confirmPostCutover: false });
  const stageCConfirmed = await runMigration(dbDry, { execute: true, stage: 'stage-c', confirmPostCutover: true });
  check(
    execStageA1.some((r) => r.action === 'CREATED') &&
      execStageA2.every((r) => r.action === 'NO_OP') &&
      execStageBRecover.some((r) => r.action === 'SWAPPED_ZERO_GAP') &&
      !rtAfterB.some((i) => i.name === 'token_1') &&
      rtAfterB.some((i) => i.name === 'token_unique_sparse_v2' && i.sparse && i.unique) &&
      badBAborted &&
      stageCNoConfirm.every((r) => r.action === 'PLANNED_DROP_POST_CUTOVER') &&
      stageCConfirmed.every((r) => r.action === 'DROPPED_POST_CUTOVER'),
    'Stage A is idempotent, Stage B verifies create-before-drop & interrupted recovery, Stage C requires --confirm-backend-deployed'
  );

  // 4. Task 6B.3: Payment Reconciliation Absence Refusal + Positive Recovery + Late Capture
  console.log('\n4. Task 6B.3: Payment Reconciliation Absence Refusal & Positive Gateway Binding');
  const cust = await User.create({ name: 'Cutover Customer', phone: '+919876540066', canonicalPhone: '+919876540066', isPhoneVerified: true });
  const admin = await User.create({ name: 'Cutover Admin', email: 'admin6b@nimufly.com', role: ROLES.ADMIN });
  const docRec = await DocumentationRequest.create({
    requestId: 'DOC-2026-66001',
    referenceNumber: 'DOC-2026-66001',
    customer: cust._id,
    checkoutSessionId: 'chk_p6b_rec',
    pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' },
    paymentLocks: {
      FULL_ORDER: {
        uncertainAt: new Date(Date.now() - 25 * 60 * 1000), // well past 15m!
        uncertainReceipt: 'DOC-2026-66001_FULL_1',
        uncertainPendingReconciliation: true
      }
    }
  });

  const origFetch = global.fetch;
  try {
    // Case A: 0 matches on receipt search MUST stay fail-closed even after 25m
    global.fetch = async (url) => {
      if (String(url).includes('/v1/orders?receipt=')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return origFetch(url);
    };
    let absenceErr = null;
    try {
      await paymentService.reconcilePaymentOrder({
        resourceId: docRec._id.toString(),
        resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
        paymentStage: PAYMENT_STAGE.FULL_ORDER,
        confirmClearIfAbsent: true,
        reconciliationReason: 'Verified dashboard absent after 25m window',
        providerEvidenceRef: 'RZP-ABS-6B-01',
        adminUser: admin
      });
    } catch (e) {
      absenceErr = e;
    }

    // Confirm createPaymentOrder still blocks duplicate order creation while lock retained
    let dupBlocked = false;
    try {
      await paymentService.createPaymentOrder({
        resourceId: docRec._id.toString(),
        resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
        customerUser: cust
      });
    } catch (e) {
      dupBlocked = e.statusCode === 503;
    }

    check(
      absenceErr?.statusCode === 409 &&
        absenceErr?.code === 'UNCERTAIN_ABSENCE_UNPROVABLE' &&
        docRec.paymentLocks.FULL_ORDER.uncertainPendingReconciliation === true &&
        docRec.paymentLocks.FULL_ORDER.uncertainHistory.length === 1 &&
        docRec.paymentLocks.FULL_ORDER.uncertainHistory[0].action === 'ABSENCE_CHECK_RETAINED' &&
        dupBlocked,
      'confirmClearIfAbsent on 0 receipt matches stays fail-closed (409), retains lock past 20m, and blocks 2nd order'
    );

    // Case B: Amount mismatch on positive orderId rejects with 409 and refuses binding
    global.fetch = async (url) => {
      if (String(url).endsWith('/v1/orders/order_bad_amt')) {
        return new Response(
          JSON.stringify({ id: 'order_bad_amt', amount: 49900, currency: 'INR', receipt: 'DOC-2026-66001_FULL_1' }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    };
    let mismatchRejected = false;
    try {
      await paymentService.reconcilePaymentOrder({
        orderId: 'order_bad_amt',
        resourceId: docRec._id.toString(),
        resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
        paymentStage: PAYMENT_STAGE.FULL_ORDER,
        adminUser: admin
      });
    } catch (e) {
      mismatchRejected = e.statusCode === 409;
    }

    // Case C: Positive orderId recovery when Payment record was never saved before timeout -> binds & reuses exact orderId
    const recoveredOrderId = 'order_pos_6b_001';
    global.fetch = async (url) => {
      if (String(url).endsWith(`/v1/orders/${recoveredOrderId}`)) {
        return new Response(
          JSON.stringify({
            id: recoveredOrderId,
            amount: 99900,
            currency: 'INR',
            receipt: 'DOC-2026-66001_FULL_1',
            notes: { resourceId: docRec._id.toString() }
          }),
          { status: 200 }
        );
      }
      if (String(url).endsWith(`/v1/orders/${recoveredOrderId}/payments`)) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    };

    const recBindRes = await paymentService.reconcilePaymentOrder({
      orderId: recoveredOrderId,
      resourceId: docRec._id.toString(),
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      paymentStage: PAYMENT_STAGE.FULL_ORDER,
      reconciliationReason: 'Recovered exact orderId from Razorpay dashboard after write timeout',
      adminUser: admin
    });
    const reusedCheckout = await paymentService.createPaymentOrder({
      resourceId: docRec._id.toString(),
      resourceType: PAYMENT_RESOURCE_TYPE.DOCUMENTATION_REQUEST,
      customerUser: cust
    });

    // Case D: Late capture on that bound order verifies and unlocks service payment cleanly
    global.fetch = async (url) => {
      if (String(url).endsWith(`/v1/orders/${recoveredOrderId}/payments`)) {
        return new Response(
          JSON.stringify({
            items: [{ id: 'pay_late_6b_001', order_id: recoveredOrderId, status: 'captured', amount: 99900, currency: 'INR' }]
          }),
          { status: 200 }
        );
      }
      if (String(url).endsWith('/v1/payments/pay_late_6b_001')) {
        return new Response(
          JSON.stringify({ id: 'pay_late_6b_001', order_id: recoveredOrderId, status: 'captured', amount: 99900, currency: 'INR' }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    };
    const lateCaptureRes = await paymentService.reconcilePaymentOrder({
      orderId: recoveredOrderId,
      adminUser: admin
    });

    check(
      mismatchRejected &&
        recBindRes.reconciled === false &&
        recBindRes.recoveredOrderBinding === true &&
        recBindRes.reusedOrderId === recoveredOrderId &&
        docRec.paymentLocks.FULL_ORDER.uncertainPendingReconciliation === false &&
        reusedCheckout.reused === true &&
        reusedCheckout.orderId === recoveredOrderId &&
        lateCaptureRes.reconciled === true &&
        docRec.paymentStatus === PAYMENT_STATUS.SUCCESS,
      'Positive orderId recovery rejects bad amounts (409), creates Payment on missing DB row, reuses single orderId, and verifies late capture'
    );
  } finally {
    global.fetch = origFetch;
  }

  // 5. Task 6B.4: APPROVED without issuance blocked from Stage 2 payment & visa download
  console.log('\n5. Task 6B.4: APPROVED Without Actual Issuance Strictly Blocked');
  const approvedOnlyApp = await Application.create({
    referenceNumber: 'APP-2026-66002',
    customer: cust._id,
    status: APPLICATION_STATUS.APPROVED,
    governmentPaymentStatus: PAYMENT_STATUS.SUCCESS,
    servicePaymentStatus: PAYMENT_STATUS.PENDING,
    pricingSnapshot: { travellerCount: 1, governmentFee: 2000, serviceFee: 1499, totalGovernmentFee: 2000, totalServiceFee: 1499, currency: 'INR' },
    travellers: [{ _id: new mongoose.Types.ObjectId(), fullName: 'Test Applicant', isActive: true }],
    issuances: []
  });
  let stage2Blocked = false;
  try {
    await paymentService.createPaymentOrder({
      applicationId: approvedOnlyApp._id.toString(),
      paymentStage: PAYMENT_STAGE.SERVICE_FEE,
      customerUser: cust
    });
  } catch (e) {
    stage2Blocked = e.statusCode === 400;
  }
  const visaDocCheck = await verifyPaymentSatisfactionWithRecord({
    resourceType: PAYMENT_RESOURCE_TYPE.APPLICATION,
    resourceDoc: approvedOnlyApp,
    stage: PAYMENT_STAGE.SERVICE_FEE
  });
  check(
    stage2Blocked && visaDocCheck.satisfied === false,
    'APPROVED without VISA_ISSUED + issuance metadata strictly blocks Stage 2 service-fee order and visa download access'
  );

  // 6. Multi-service active OTP uniqueness enforcement
  console.log('\n6. Multi-Service Active OTP Uniqueness Index Compatibility');
  const otpVisa = await verificationService.sendOtp({
    target: '+919876501122',
    type: 'PHONE',
    purpose: 'CHECKOUT_OTP',
    serviceType: 'VISA',
    checkoutSessionId: 'chk_otp_6b_visa'
  });
  // Advance past 60s cooldown so we verify concurrent active OTP coexistence for same phone across services
  VerificationCode._rows[0].lastSentAt = new Date(Date.now() - 65 * 1000);
  const otpDoc = await verificationService.sendOtp({
    target: '+919876501122',
    type: 'PHONE',
    purpose: 'CHECKOUT_OTP',
    serviceType: 'DOCUMENTATION',
    checkoutSessionId: 'chk_otp_6b_doc'
  });
  let dupOtpBlocked = false;
  try {
    await VerificationCode.create({
      target: '+919876501122',
      type: 'PHONE',
      purpose: 'CHECKOUT_OTP',
      serviceType: 'VISA',
      checkoutSessionId: 'chk_otp_6b_visa',
      codeHash: crypto.randomBytes(16).toString('hex'),
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 600000)
    });
  } catch (e) {
    dupOtpBlocked = e.code === 11000;
  }
  check(
    otpVisa.success && otpDoc.success && VerificationCode._rows.length === 2 && dupOtpBlocked,
    'Service-scoped OTP index allows concurrent VISA + DOCUMENTATION OTPs and blocks identical active duplicate (E11000)'
  );

  // 7. Production OCR disabled-by-default & render.yaml / manual upload fallback checks
  console.log('\n7. Production OCR Disabled-by-Default & Manual Passport Fallback');
  const probeEnvModule = (envOverrides = {}, removeKeys = []) => {
    const childEnv = { ...process.env, ...envOverrides };
    if (envOverrides.NODE_ENV === 'production') {
      if (envOverrides.ALLOW_SMS_SIMULATION === undefined) childEnv.ALLOW_SMS_SIMULATION = '';
      if (envOverrides.DEV_AUTH_OTP_CODE === undefined) childEnv.DEV_AUTH_OTP_CODE = '';
      if (envOverrides.DEV_CHECKOUT_OTP_CODE === undefined) childEnv.DEV_CHECKOUT_OTP_CODE = '';
    }
    for (const k of removeKeys) delete childEnv[k];
    const envModUrl = new URL('../config/environment.js', import.meta.url).href;
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import env from '${envModUrl}'; console.log(JSON.stringify({ nodeEnv: env.NODE_ENV, ocr: env.ENABLE_PASSPORT_OCR }));`
      ],
      { env: childEnv, encoding: 'utf8' }
    );
    return JSON.parse(out.trim().split(/\r?\n/).pop());
  };

  const baseProdEnv = {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/nimufly_test_only',
    JWT_ACCESS_SECRET: 'prod_test_access_secret_32chars_min_ok',
    JWT_REFRESH_SECRET: 'prod_test_refresh_secret_32chars_min_ok'
  };
  const prodUnsetOcr = probeEnvModule(baseProdEnv, ['ENABLE_PASSPORT_OCR']);
  const prodEmptyOcr = probeEnvModule({ ...baseProdEnv, ENABLE_PASSPORT_OCR: '' });
  const prodExplicitTrue = probeEnvModule({ ...baseProdEnv, ENABLE_PASSPORT_OCR: 'true' });
  const devUnsetOcr = probeEnvModule({ NODE_ENV: 'development' }, ['ENABLE_PASSPORT_OCR']);

  const repoRoot = fs.existsSync(path.resolve(process.cwd(), 'render.yaml'))
    ? process.cwd()
    : path.resolve(process.cwd(), '..');
  const renderYaml = fs.readFileSync(path.join(repoRoot, 'render.yaml'), 'utf8');
  const renderPinsOcrFalse = /key:\s*ENABLE_PASSPORT_OCR[\s\S]*?value:\s*"?false"?/i.test(renderYaml);

  // Also test passportOcrService manual upload fallback when ENABLE_PASSPORT_OCR=false
  const { default: sharp } = await import('sharp');
  const { storageService } = await import('../services/storage.service.js');
  const { passportOcrService } = await import('../services/passportOcr.service.js');
  const origUploadFile = storageService.uploadFile;
  const origGetSignedUrl = storageService.getSignedUrl;
  const origDocCreate = Document.create;
  const prevOcrFlag = env.ENABLE_PASSPORT_OCR;
  try {
    storageService.uploadFile = async () => ({ storageKey: 'mock/staged/passport_6c.jpg', etag: 'mock' });
    storageService.getSignedUrl = async () => 'https://example.invalid/mock-signed';
    const synthJpg = await sharp({
      create: { width: 800, height: 500, channels: 3, background: { r: 245, g: 246, b: 250 } }
    }).jpeg({ quality: 85 }).toBuffer();
    env.ENABLE_PASSPORT_OCR = false;
    const manualFallback = await passportOcrService.processPassportFront({
      buffer: synthJpg,
      originalFilename: 'passport_front.jpg',
      mimeType: 'image/jpeg',
      checkoutSessionId: 'chk_ocr_disabled_6c',
      currentUser: cust
    });
    check(
      prodUnsetOcr.ocr === false &&
        prodEmptyOcr.ocr === false &&
        prodExplicitTrue.ocr === true &&
        devUnsetOcr.ocr === true &&
        renderPinsOcrFalse &&
        passportOcrService.ocrLock.isOcrEnabled() === false &&
        manualFallback.success === false &&
        manualFallback.ocrDisabled === true &&
        manualFallback.manualEntryRequired === true &&
        manualFallback.canContinueManually === true &&
        Boolean(manualFallback.uploadedDocument?.storageKey),
      'Production defaults ENABLE_PASSPORT_OCR=false, allows explicit true, preserves dev true, render.yaml pins false, and manual passport upload works'
    );
  } finally {
    env.ENABLE_PASSPORT_OCR = prevOcrFlag;
    storageService.uploadFile = origUploadFile;
    storageService.getSignedUrl = origGetSignedUrl;
    Document.create = origDocCreate;
  }

  console.log(`\nPhase 6B Summary: ${passed} passed, ${failed} failed (mongoose.readyState=${mongoose.connection.readyState})\n`);
  if (failed > 0 || mongoose.connection.readyState !== 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Phase 6B verification suite crashed:', err);
  process.exit(1);
});
