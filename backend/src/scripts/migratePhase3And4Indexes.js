/**
 * Controlled MongoDB Atlas Index Migration Script (Phases 3, 4 & 5 Cutover Plan)
 *
 * SAFETY:
 * - Defaults strictly to READ-ONLY DRY-RUN mode (`--dry-run` implicit; zero DB writes).
 * - Requires `--execute` AND `--expected-db=<dbName>` (defaults to 'test' check) for any mutation.
 * - Organizes operations into safe cutover stages:
 *   Stage A (Pre-Deploy Compatible): Create partial/lookup/checkout-idempotency indexes safely
 *           while legacy backend continues running.
 *   Stage B (Auth Compatibility Transition BEFORE Phase 4/5 Deploy): Verify `tokenHash_1` partial
 *           unique index is active, create `token_unique_sparse_v2` on `refreshtokens`, verify it
 *           is active, THEN drop legacy non-sparse `token_1` so new hashed RefreshToken writes (no
 *           `token` field) never hit E11000 `{ token: null }` during deploy cutover.
 *   Stage C (Post-Cutover Cleanup AFTER Phase 4/5 Backend Verified Live): Verify zero active
 *           plaintext RefreshToken docs & optionally clean up legacy `token_unique_sparse_v2` /
 *           older OTP context index.
 * - Never calls mongoose syncIndexes() or modifies/deletes any customer/order documents.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const STAGE_A_INDEXES = [
  {
    stage: 'STAGE_A',
    collection: 'refreshtokens',
    name: 'tokenHash_1',
    key: { tokenHash: 1 },
    options: {
      unique: true,
      name: 'tokenHash_1',
      partialFilterExpression: { tokenHash: { $type: 'string', $gt: '' } }
    },
    rationale: 'Phase 4/5 hashed refresh token lookup & zero-collision transition uniqueness'
  },
  {
    stage: 'STAGE_A',
    collection: 'refreshtokens',
    name: 'user_1_purpose_1_isRevoked_1',
    key: { user: 1, purpose: 1, isRevoked: 1 },
    options: { name: 'user_1_purpose_1_isRevoked_1' },
    rationale: 'Purpose-isolated session revocation (CUSTOMER vs ADMIN)'
  },
  {
    stage: 'STAGE_A',
    collection: 'applications',
    name: 'customer_1_createdAt_-1',
    key: { customer: 1, createdAt: -1 },
    options: { name: 'customer_1_createdAt_-1' },
    rationale: 'Customer unified visa order history & dashboard pagination'
  },
  {
    stage: 'STAGE_A',
    collection: 'applications',
    name: 'status_1_governmentPaymentStatus_1_createdAt_-1',
    key: { status: 1, governmentPaymentStatus: 1, createdAt: -1 },
    options: { name: 'status_1_governmentPaymentStatus_1_createdAt_-1' },
    rationale: 'Admin active/unpaid visa queue filtering & pagination'
  },
  {
    stage: 'STAGE_A',
    collection: 'payments',
    name: 'application_1_paymentStage_1_status_1',
    key: { application: 1, paymentStage: 1, status: 1 },
    options: { name: 'application_1_paymentStage_1_status_1' },
    rationale: 'Two-stage Visa Payment evidence verification & reconciliation'
  },
  {
    stage: 'STAGE_A',
    collection: 'payments',
    name: 'resourceType_1_documentationRequest_1_paymentStage_1_status_1',
    key: { resourceType: 1, documentationRequest: 1, paymentStage: 1, status: 1 },
    options: { name: 'resourceType_1_documentationRequest_1_paymentStage_1_status_1' },
    rationale: 'Documentation Payment evidence verification & deliverable gating'
  },
  {
    stage: 'STAGE_A',
    collection: 'payments',
    name: 'resourceType_1_dummyTicketRequest_1_paymentStage_1_status_1',
    key: { resourceType: 1, dummyTicketRequest: 1, paymentStage: 1, status: 1 },
    options: { name: 'resourceType_1_dummyTicketRequest_1_paymentStage_1_status_1' },
    rationale: 'Flight itinerary Payment evidence verification & deliverable gating'
  },
  {
    stage: 'STAGE_A',
    collection: 'payments',
    name: 'resourceType_1_hotelRequest_1_paymentStage_1_status_1',
    key: { resourceType: 1, hotelRequest: 1, paymentStage: 1, status: 1 },
    options: { name: 'resourceType_1_hotelRequest_1_paymentStage_1_status_1' },
    rationale: 'Hotel reservation Payment evidence verification & deliverable gating'
  },
  {
    stage: 'STAGE_A',
    collection: 'documentationrequests',
    name: 'customer_1_checkoutSessionId_1',
    key: { customer: 1, checkoutSessionId: 1 },
    options: {
      unique: true,
      name: 'customer_1_checkoutSessionId_1',
      partialFilterExpression: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }
    },
    rationale: 'Documentation checkout idempotency'
  },
  {
    stage: 'STAGE_A',
    collection: 'documentationrequests',
    name: 'customer_1_createdAt_-1',
    key: { customer: 1, createdAt: -1 },
    options: { name: 'customer_1_createdAt_-1' },
    rationale: 'Customer unified documentation order history pagination'
  },
  {
    stage: 'STAGE_A',
    collection: 'dummyticketrequests',
    name: 'customer_1_checkoutSessionId_1',
    key: { customer: 1, checkoutSessionId: 1 },
    options: {
      unique: true,
      name: 'customer_1_checkoutSessionId_1',
      partialFilterExpression: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }
    },
    rationale: 'Flight reservation checkout idempotency'
  },
  {
    stage: 'STAGE_A',
    collection: 'dummyticketrequests',
    name: 'customer_1_createdAt_-1',
    key: { customer: 1, createdAt: -1 },
    options: { name: 'customer_1_createdAt_-1' },
    rationale: 'Customer unified flight order history pagination'
  },
  {
    stage: 'STAGE_A',
    collection: 'hotelservices',
    name: 'slug_1',
    key: { slug: 1 },
    options: { unique: true, name: 'slug_1' },
    rationale: 'Hotel catalog slug uniqueness'
  },
  {
    stage: 'STAGE_A',
    collection: 'hotelrequests',
    name: 'customer_1_checkoutSessionId_1',
    key: { customer: 1, checkoutSessionId: 1 },
    options: {
      unique: true,
      name: 'customer_1_checkoutSessionId_1',
      partialFilterExpression: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }
    },
    rationale: 'Hotel reservation checkout idempotency'
  },
  {
    stage: 'STAGE_A',
    collection: 'hotelrequests',
    name: 'customer_1_createdAt_-1',
    key: { customer: 1, createdAt: -1 },
    options: { name: 'customer_1_createdAt_-1' },
    rationale: 'Customer hotel order history pagination'
  },
  {
    stage: 'STAGE_A',
    collection: 'contactrequests',
    name: 'referenceNumber_1',
    key: { referenceNumber: 1 },
    options: { unique: true, name: 'referenceNumber_1' },
    rationale: 'Support ticket reference uniqueness'
  },
  {
    stage: 'STAGE_A',
    collection: 'verificationcodes',
    name: 'target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1',
    key: { target: 1, type: 1, purpose: 1, serviceType: 1, checkoutSessionId: 1 },
    options: {
      unique: true,
      name: 'target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1',
      partialFilterExpression: { status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] } }
    },
    rationale: 'Strict service-scoped OTP active uniqueness preventing cross-service collisions'
  }
];

function canonicalize(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalize);
  return Object.keys(val)
    .sort()
    .reduce((acc, k) => {
      acc[k] = canonicalize(val[k]);
      return acc;
    }, {});
}

function keysEqual(a = {}, b = {}) {
  return JSON.stringify(Object.entries(a)) === JSON.stringify(Object.entries(b));
}

export function optionsMatch(existingIdx = {}, plannedOp = {}) {
  const opts = plannedOp.options || {};
  if (!keysEqual(existingIdx.key, plannedOp.key)) return { match: false, diff: 'key specification differs' };
  if (Boolean(existingIdx.unique) !== Boolean(opts.unique)) return { match: false, diff: 'unique option differs' };
  if (Boolean(existingIdx.sparse) !== Boolean(opts.sparse)) return { match: false, diff: 'sparse option differs' };
  const existingPfe = JSON.stringify(canonicalize(existingIdx.partialFilterExpression || null));
  const plannedPfe = JSON.stringify(canonicalize(opts.partialFilterExpression || null));
  if (existingPfe !== plannedPfe) return { match: false, diff: 'partialFilterExpression differs' };
  const existingTtl = existingIdx.expireAfterSeconds ?? null;
  const plannedTtl = opts.expireAfterSeconds ?? null;
  if (existingTtl !== plannedTtl) return { match: false, diff: 'expireAfterSeconds differs' };
  return { match: true, diff: '' };
}

function getArgValue(prefix) {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : '';
}

async function detectUniqueConflict(db, op) {
  if (!op.options?.unique) return 0;
  const collections = await db.listCollections({ name: op.collection }).toArray();
  if (collections.length === 0) return 0;

  const match = op.options.partialFilterExpression ? { ...op.options.partialFilterExpression } : {};
  const keyNames = Object.keys(op.key);
  const groupId = {};
  for (const k of keyNames) {
    groupId[k] = `$${k}`;
  }
  const agg = await db
    .collection(op.collection)
    .aggregate([
      ...(Object.keys(match).length ? [{ $match: match }] : []),
      { $group: { _id: groupId, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $count: 'dupGroups' }
    ])
    .toArray();
  return agg[0]?.dupGroups || 0;
}

export async function runMigration(
  db,
  {
    execute = false,
    stage = 'all',
    expectedDb = 'test',
    confirmPostCutover = false,
    stageAIndexes = STAGE_A_INDEXES
  } = {}
) {
  const stageArg = String(stage || 'all').toLowerCase();
  if (!['all', 'stage-a', 'stage-b', 'stage-c'].includes(stageArg)) {
    throw new Error(`Invalid --stage=${stageArg}. Use all, stage-a, stage-b, or stage-c.`);
  }

  if (db.databaseName !== expectedDb) {
    throw new Error(`Database identity check failed: connected='${db.databaseName}', expected='${expectedDb}'.`);
  }

  const existingCollections = new Set((await db.listCollections().toArray()).map((c) => c.name));
  const report = [];

  // STAGE A: Safe pre-deployment creation
  if (stageArg === 'all' || stageArg === 'stage-a') {
    for (const op of stageAIndexes) {
      const colExists = existingCollections.has(op.collection);
      let existingIndexes = [];
      if (colExists) {
        existingIndexes = await db.collection(op.collection).indexes();
      }
      const matched = existingIndexes.find((idx) => idx.name === op.name || keysEqual(idx.key, op.key));

      if (matched) {
        const cmp = optionsMatch(matched, op);
        if (!cmp.match) {
          report.push({
            stage: 'STAGE_A',
            collection: op.collection,
            collectionExists: colExists,
            index: op.name,
            action: 'OPTIONS_MISMATCH',
            reason: `Existing '${matched.name}' mismatches spec: ${cmp.diff}`
          });
          if (execute) {
            throw new Error(`Index option mismatch on ${op.collection}.${op.name} (${cmp.diff}); aborting cleanly.`);
          }
          continue;
        }
        report.push({ stage: 'STAGE_A', collection: op.collection, collectionExists: colExists, index: op.name, action: 'NO_OP', reason: `Exists (${matched.name})` });
        continue;
      }

      const conflicts = await detectUniqueConflict(db, op);
      if (conflicts > 0) {
        report.push({ stage: 'STAGE_A', collection: op.collection, collectionExists: colExists, index: op.name, action: 'BLOCKED_CONFLICT', reason: `${conflicts} duplicate group(s) detected` });
        if (execute) {
          throw new Error(`Unique conflict detected on ${op.collection}.${op.name}; aborting migration cleanly.`);
        }
        continue;
      }

      if (!execute) {
        report.push({
          stage: 'STAGE_A',
          collection: op.collection,
          collectionExists: colExists,
          index: op.name,
          action: 'PLANNED_CREATE',
          reason: colExists ? op.rationale : `${op.rationale} (implicitly creates missing empty collection)`
        });
        continue;
      }

      await db.collection(op.collection).createIndex(op.key, op.options);
      existingCollections.add(op.collection);
      report.push({ stage: 'STAGE_A', collection: op.collection, collectionExists: true, index: op.name, action: 'CREATED', reason: op.rationale });
    }
  }

  // STAGE B: Online Auth Compatibility Transition BEFORE Phase 4/5 deploy
  if (stageArg === 'all' || stageArg === 'stage-b') {
    let rtIndexes = [];
    if (existingCollections.has('refreshtokens')) {
      rtIndexes = await db.collection('refreshtokens').indexes();
    }
    const hasLegacyToken1 = rtIndexes.some((i) => i.name === 'token_1' && !i.sparse && !i.partialFilterExpression);
    const hasSparseTokenV2 = rtIndexes.some((i) => i.name === 'token_unique_sparse_v2');
    const rtPlainCount = existingCollections.has('refreshtokens')
      ? await db.collection('refreshtokens').countDocuments({ token: { $exists: true, $type: 'string', $gt: '' } })
      : 0;
    const rtMissingTokenCount = existingCollections.has('refreshtokens')
      ? await db.collection('refreshtokens').countDocuments({ $or: [{ token: null }, { token: { $exists: false } }] })
      : 0;

    if (hasLegacyToken1) {
      if (!execute) {
        report.push({
          stage: 'STAGE_B',
          collection: 'refreshtokens',
          index: 'token_unique_sparse_v2 + drop token_1',
          action: 'PLANNED_ONLINE_SWAP',
          reason: `Non-sparse token_1 blocks Phase 4/5 writes on 2nd login (E11000 token:null). plainDocs=${rtPlainCount}, noTokenDocs=${rtMissingTokenCount}. Create sparse unique v2, verify, then drop token_1 BEFORE deploy.`
        });
      } else {
        if (!hasSparseTokenV2) {
          await db.collection('refreshtokens').createIndex({ token: 1 }, { unique: true, sparse: true, name: 'token_unique_sparse_v2' });
        }
        const verified = (await db.collection('refreshtokens').indexes()).some(
          (i) => i.name === 'token_unique_sparse_v2' && i.unique && i.sparse
        );
        if (!verified) {
          throw new Error('Failed to verify token_unique_sparse_v2; preserving legacy token_1.');
        }
        await db.collection('refreshtokens').dropIndex('token_1');
        report.push({
          stage: 'STAGE_B',
          collection: 'refreshtokens',
          index: 'token_unique_sparse_v2',
          action: 'SWAPPED_ZERO_GAP',
          reason: 'Created sparse token_unique_sparse_v2, verified live uniqueness, dropped non-sparse token_1 safely.'
        });
      }
    } else {
      report.push({
        stage: 'STAGE_B',
        collection: 'refreshtokens',
        index: 'token_1',
        action: 'NO_OP',
        reason: hasSparseTokenV2 ? 'Already swapped to token_unique_sparse_v2' : 'Legacy non-sparse token_1 already absent'
      });
    }
  }

  // STAGE C: Post-Cutover Cleanup (ONLY after new backend verified deployed + replacement indexes verified active)
  if (stageArg === 'all' || stageArg === 'stage-c') {
    if (existingCollections.has('refreshtokens')) {
      const rtIndexes = await db.collection('refreshtokens').indexes();
      const hasSparseV2 = rtIndexes.some((i) => i.name === 'token_unique_sparse_v2');
      const hasTokenHash = rtIndexes.some((i) => i.name === 'tokenHash_1' && i.unique);
      const plainCount = await db.collection('refreshtokens').countDocuments({ token: { $exists: true, $ne: null } });
      const unhashedActiveCount = await db.collection('refreshtokens').countDocuments({
        isRevoked: false,
        $or: [{ tokenHash: null }, { tokenHash: { $exists: false } }]
      });

      if (hasSparseV2 || rtIndexes.some((i) => i.name === 'token_1')) {
        const canDropRt = Boolean(execute && confirmPostCutover && hasTokenHash && plainCount === 0 && unhashedActiveCount === 0);
        if (!canDropRt) {
          report.push({
            stage: 'STAGE_C',
            collection: 'refreshtokens',
            index: hasSparseV2 ? 'token_unique_sparse_v2' : 'token_1',
            action: 'PLANNED_DROP_POST_CUTOVER',
            reason: `Blocked until Phase 5.1 deployed + tokenHash_1 active (${hasTokenHash}) + plainCount===0 (${plainCount}) + unhashedActive===0 (${unhashedActiveCount}) + --confirm-backend-deployed.`
          });
        } else {
          const dropName = hasSparseV2 ? 'token_unique_sparse_v2' : 'token_1';
          await db.collection('refreshtokens').dropIndex(dropName);
          report.push({
            stage: 'STAGE_C',
            collection: 'refreshtokens',
            index: dropName,
            action: 'DROPPED_POST_CUTOVER',
            reason: 'Verified tokenHash_1 active and 0 legacy plaintext/unhashed active records remain.'
          });
        }
      }
    }

    if (existingCollections.has('verificationcodes')) {
      const vcIndexes = await db.collection('verificationcodes').indexes();
      const oldOtpCtx = vcIndexes.find((i) => i.name === 'target_1_type_1_purpose_1_checkoutSessionId_1');
      const hasNewServiceScopedOtpIdx = vcIndexes.some(
        (i) => i.name === 'target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1' && i.unique
      );
      const legacyOtpMissingSvcCount = await db.collection('verificationcodes').countDocuments({
        status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] },
        serviceType: { $exists: false }
      });
      if (oldOtpCtx) {
        const canDropOtp = Boolean(
          execute && confirmPostCutover && hasNewServiceScopedOtpIdx && legacyOtpMissingSvcCount === 0
        );
        if (!canDropOtp) {
          report.push({
            stage: 'STAGE_C',
            collection: 'verificationcodes',
            index: oldOtpCtx.name,
            action: 'PLANNED_DROP_POST_CUTOVER',
            reason: `Blocked until serviceType index active (${hasNewServiceScopedOtpIdx}) & 0 active legacy OTPs without serviceType (${legacyOtpMissingSvcCount}) & deployed backend confirmed.`
          });
        } else {
          await db.collection('verificationcodes').dropIndex(oldOtpCtx.name);
          report.push({
            stage: 'STAGE_C',
            collection: 'verificationcodes',
            index: oldOtpCtx.name,
            action: 'DROPPED_POST_CUTOVER',
            reason: 'Verified replacement serviceType-scoped unique index active; safely dropped legacy OTP constraint.'
          });
        }
      }
    }
  }

  return report;
}

export async function run() {
  const execute = process.argv.includes('--execute');
  const stageArg = (getArgValue('--stage=') || 'all').toLowerCase();
  const expectedDb = getArgValue('--expected-db=') || 'test';
  const confirmPostCutover = process.argv.includes('--confirm-backend-deployed');

  if (!['all', 'stage-a', 'stage-b', 'stage-c'].includes(stageArg)) {
    throw new Error(`Invalid --stage=${stageArg}. Use all, stage-a, stage-b, or stage-c.`);
  }

  console.log(`\n=== Phase 3–5 Index Migration (${execute ? 'EXECUTE MODE' : 'READ-ONLY DRY-RUN MODE'} | stage=${stageArg}) ===`);

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;

  try {
    const report = await runMigration(db, {
      execute,
      stage: stageArg,
      expectedDb,
      confirmPostCutover
    });
    console.table(report);
    if (!execute) {
      console.log('\nDry-run finished cleanly with zero database mutations.');
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  run().catch((err) => {
    console.error('Index migration inspection failed:', err.message);
    process.exit(1);
  });
}

export default run;
