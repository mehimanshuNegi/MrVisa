/**
 * Non-Destructive Online MongoDB Atlas Index Migration Script (Phase 1 / 1.1)
 *
 * Online Safety Strategy:
 * - Defaults strictly to read-only DRY-RUN mode (`execute = false`).
 * - Never modifies, merges, or deletes existing customer, application, payment, document, or OTP records.
 * - For `users.email_1` -> `email_unique_sparse_v2`:
 *     1. Creates `email_unique_sparse_v2` (`{ unique: true, sparse: true }`) FIRST while legacy `email_1` stays intact.
 *     2. If MongoDB rejects coexisting index specs (code 85/86), leaves `email_1` untouched (`DEFERRED`).
 *     3. Verifies live `email_unique_sparse_v2` definition and zero email conflicts BEFORE dropping `email_1`.
 * - Never calls `syncIndexes()`, never runs `initIndexes.js`, never drops unrelated indexes.
 * - Transparently reports whether full DB backup / maintenance pause were skipped under user-accepted residual risk.
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';

export const TARGET_INDEX_SPECS = {
  users: {
    emailSparseUnique: {
      name: 'email_unique_sparse_v2',
      key: { email: 1 },
      options: { name: 'email_unique_sparse_v2', unique: true, sparse: true, background: true }
    },
    canonicalPhonePartialUnique: {
      name: 'canonicalPhone_1',
      key: { canonicalPhone: 1 },
      options: {
        name: 'canonicalPhone_1',
        unique: true,
        partialFilterExpression: {
          isPhoneVerified: true,
          canonicalPhone: { $type: 'string', $gt: '' }
        },
        background: true
      }
    }
  },
  applications: {
    customerCheckoutPartialUnique: {
      name: 'customer_1_checkoutSessionId_1',
      key: { customer: 1, checkoutSessionId: 1 },
      options: {
        name: 'customer_1_checkoutSessionId_1',
        unique: true,
        partialFilterExpression: {
          checkoutSessionId: { $type: 'string', $gt: '' },
          isDeleted: false
        },
        background: true
      }
    }
  },
  verificationcodes: {
    cooldownQuery: {
      name: 'target_1_type_1_lastSentAt_-1',
      key: { target: 1, type: 1, lastSentAt: -1 },
      options: { name: 'target_1_type_1_lastSentAt_-1', background: true }
    },
    contextPartialUnique: {
      name: 'target_1_type_1_purpose_1_checkoutSessionId_1',
      key: { target: 1, type: 1, purpose: 1, checkoutSessionId: 1 },
      options: {
        name: 'target_1_type_1_purpose_1_checkoutSessionId_1',
        unique: true,
        partialFilterExpression: {
          status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] }
        },
        background: true
      }
    }
  },
  documents: {
    stagingContextCompound: {
      name: 'stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1',
      key: { stagingSessionHash: 1, checkoutSessionId: 1, application: 1, isDeleted: 1 },
      options: {
        name: 'stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1',
        background: true
      }
    }
  }
};

function stableJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(stableJson).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

export function indexMatchesSpec(existingIdx, expectedKey, expectedOptions = {}) {
  if (!existingIdx) return false;
  if (stableJson(existingIdx.key) !== stableJson(expectedKey)) return false;
  if (expectedOptions.name && existingIdx.name !== expectedOptions.name) return false;
  if (Boolean(existingIdx.unique) !== Boolean(expectedOptions.unique)) return false;
  if (Boolean(existingIdx.sparse) !== Boolean(expectedOptions.sparse)) return false;
  if (expectedOptions.partialFilterExpression) {
    if (stableJson(existingIdx.partialFilterExpression || {}) !== stableJson(expectedOptions.partialFilterExpression)) {
      return false;
    }
  } else if (existingIdx.partialFilterExpression) {
    return false;
  }
  return true;
}

function parseSemverTuple(versionStr = '') {
  const parts = String(versionStr || '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .slice(0, 3)
    .map(Number);
  return { major: parts[0] || 0, minor: parts[1] || 0, patch: parts[2] || 0 };
}

function resolveOnlineSafetyChecks({
  execute = false,
  confirmMaintenance = false,
  backupVerifiedPath = '',
  acceptOnlineIndexRisk = false,
  serverVersion = '8.0.0',
  repoRoot = ''
}) {
  const blockers = [];
  const semver = parseSemverTuple(serverVersion);
  if (semver.major < 4 || (semver.major === 4 && semver.minor < 4)) {
    blockers.push(`MongoDB version '${serverVersion}' is below minimum supported 4.4 for required partial index operators.`);
  }

  if (backupVerifiedPath) {
    const resolvedBackup = path.resolve(backupVerifiedPath);
    const resolvedRepo = repoRoot ? path.resolve(repoRoot) : '';
    if (resolvedRepo && resolvedBackup.toLowerCase().startsWith(resolvedRepo.toLowerCase())) {
      blockers.push('Backup/artifact path must reside strictly outside the Git repository.');
    }
    if (!fs.existsSync(resolvedBackup)) {
      blockers.push(`Backup/index artifact path does not exist: ${resolvedBackup}`);
    }
  }

  if (execute && !acceptOnlineIndexRisk) {
    if (!confirmMaintenance) {
      blockers.push(
        'Refusing live execution without either --confirm-maintenance or explicit --accept-online-index-risk.'
      );
    }
    if (!backupVerifiedPath) {
      blockers.push(
        'Refusing live execution without --backup-verified=<outside-repo-path> or explicit --accept-online-index-risk.'
      );
    }
  }

  return blockers;
}

/**
 * Runs read-only audit and non-destructive online index migration when `execute === true` and safety checks pass.
 * Strictly avoids modifying existing database documents.
 */
export async function runPhase1IndexMigration({
  db,
  execute = false,
  confirmMaintenance = false,
  backupVerifiedPath = '',
  acceptOnlineIndexRisk = false,
  expectedDbName = '',
  repoRoot = '',
  serverInfo = null,
  deployedBackendHealth = null,
  recoveryLogDir = ''
} = {}) {
  if (!db) throw new Error('Database handle is required');

  const dbName = db.databaseName || expectedDbName || 'unknown';
  if (expectedDbName && dbName !== expectedDbName) {
    throw new Error(`Database identity mismatch: expected '${expectedDbName}', connected to '${dbName}'. Aborting.`);
  }

  let buildInfo = serverInfo?.buildInfo;
  let connStatus = serverInfo?.connectionStatus;
  let serverStatus = serverInfo?.serverStatus;

  if (!buildInfo || !connStatus || !serverStatus) {
    const admin = typeof db.admin === 'function' ? db.admin() : null;
    if (admin) {
      buildInfo = buildInfo || (await admin.command({ buildInfo: 1 }).catch(() => ({})));
      connStatus = connStatus || (await admin.command({ connectionStatus: 1 }).catch(() => ({})));
      serverStatus = serverStatus || (await admin.command({ serverStatus: 1 }).catch(() => ({})));
    }
  }

  const serverVersion = buildInfo?.version || '8.0.0';
  const connectionsCurrent = serverStatus?.connections?.current ?? null;
  const userRoles = connStatus?.authInfo?.authenticatedUserRoles || [];

  const usersCol = db.collection('users');
  const appsCol = db.collection('applications');
  const vcCol = db.collection('verificationcodes');
  const docsCol = db.collection('documents');
  const payCol = db.collection('payments');

  // 1. Capture complete original index definitions before any modification
  const originalIndexes = {
    users: await usersCol.indexes(),
    applications: await appsCol.indexes(),
    verificationcodes: await vcCol.indexes(),
    documents: await docsCol.indexes(),
    payments: await payCol.indexes()
  };

  // 2. Fresh read-only aggregate compatibility audit (zero PII)
  const userDocs = await usersCol
    .find({}, { projection: { _id: 1, email: 1, phone: 1, canonicalPhone: 1, isPhoneVerified: 1, isEmailVerified: 1, role: 1, isActive: 1 } })
    .toArray();

  let missingEmailCount = 0;
  let nullEmailCount = 0;
  let emptyEmailCount = 0;
  const normalizedEmailCounts = new Map();
  let verifiedPhoneCount = 0;
  let invalidVerifiedPhoneCount = 0;
  let verifiedMissingCanonicalCount = 0;
  const verifiedCanonicalCounts = new Map();
  const allRawPhoneCounts = new Map();

  for (const u of userDocs) {
    if (!Object.prototype.hasOwnProperty.call(u, 'email') || u.email === undefined) {
      missingEmailCount++;
    } else if (u.email === null) {
      nullEmailCount++;
    } else if (typeof u.email === 'string' && !u.email.trim()) {
      emptyEmailCount++;
    } else if (typeof u.email === 'string') {
      const cleanEmail = u.email.trim().toLowerCase();
      normalizedEmailCounts.set(cleanEmail, (normalizedEmailCounts.get(cleanEmail) || 0) + 1);
    }

    if (typeof u.phone === 'string' && u.phone.trim()) {
      allRawPhoneCounts.set(u.phone.trim(), (allRawPhoneCounts.get(u.phone.trim()) || 0) + 1);
    }

    if (u.isPhoneVerified) {
      verifiedPhoneCount++;
      const canonical = canonicalizeVerifiedPhone(u.phone);
      if (!canonical) {
        invalidVerifiedPhoneCount++;
      } else {
        verifiedCanonicalCounts.set(canonical, (verifiedCanonicalCounts.get(canonical) || 0) + 1);
        if (u.canonicalPhone !== canonical) {
          verifiedMissingCanonicalCount++;
        }
      }
    }
  }

  const duplicateEmailGroupCount = [...normalizedEmailCounts.values()].filter((c) => c > 1).length;
  const duplicateVerifiedCanonicalGroupCount = [...verifiedCanonicalCounts.values()].filter((c) => c > 1).length;
  const unverifiedOrRawPhoneDupGroups = [...allRawPhoneCounts.values()].filter((c) => c > 1).length;

  const appDocs = await appsCol
    .find({}, { projection: { _id: 1, customer: 1, checkoutSessionId: 1, referenceNumber: 1, isDeleted: 1 } })
    .toArray();

  const checkoutPairCounts = new Map();
  let appsMissingCheckoutId = 0;
  for (const app of appDocs) {
    const cid = typeof app.checkoutSessionId === 'string' ? app.checkoutSessionId.trim() : '';
    if (!cid) {
      appsMissingCheckoutId++;
    } else if (!app.isDeleted) {
      const k = `${app.customer?.toString() || 'null'}::${cid}`;
      checkoutPairCounts.set(k, (checkoutPairCounts.get(k) || 0) + 1);
    }
  }
  const dupActiveCustomerCheckoutCount = [...checkoutPairCounts.values()].filter((c) => c > 1).length;

  const vcDocs = await vcCol
    .find({}, { projection: { _id: 1, target: 1, type: 1, purpose: 1, checkoutSessionId: 1, status: 1, expiresAt: 1 } })
    .toArray();

  const now = new Date();
  let expiredActiveOtpCount = 0;
  let finalizingOtpCount = 0;
  const activeOtpContextCounts = new Map();
  for (const v of vcDocs) {
    if (v.status === 'FINALIZING') finalizingOtpCount++;
    if (['PENDING', 'VERIFIED', 'FINALIZING'].includes(v.status)) {
      if (v.expiresAt && new Date(v.expiresAt) <= now) expiredActiveOtpCount++;
      const ctxKey = `${v.target}::${v.type}::${v.purpose || 'GENERAL'}::${v.checkoutSessionId || ''}`;
      activeOtpContextCounts.set(ctxKey, (activeOtpContextCounts.get(ctxKey) || 0) + 1);
    }
  }
  const dupActiveOtpContextCount = [...activeOtpContextCounts.values()].filter((c) => c > 1).length;

  const docDocs = await docsCol
    .find({}, { projection: { _id: 1, storageKey: 1, application: 1, stagingSessionHash: 1, checkoutSessionId: 1 } })
    .toArray();

  const paymentDocs = await payCol
    .find({}, { projection: { _id: 1, application: 1, paymentProvider: 1, paymentStage: 1, status: 1, providerOrderId: 1, metadata: 1 } })
    .toArray();
  const existingAppIds = new Set(appDocs.map((a) => a._id.toString()));
  let payExistingApp = 0;
  let payMissingApp = 0;
  let payWithoutApp = 0;
  const payProviders = {};
  const payStages = {};
  const payStatuses = {};
  for (const p of paymentDocs) {
    if (!p.application) payWithoutApp++;
    else if (existingAppIds.has(p.application.toString())) payExistingApp++;
    else payMissingApp++;
    payProviders[p.paymentProvider || 'UNSET'] = (payProviders[p.paymentProvider || 'UNSET'] || 0) + 1;
    payStages[p.paymentStage || 'UNSET'] = (payStages[p.paymentStage || 'UNSET'] || 0) + 1;
    payStatuses[p.status || 'UNSET'] = (payStatuses[p.status || 'UNSET'] || 0) + 1;
  }

  // 3. Conflict detection (never modify documents in non-destructive index mode)
  const dataConflicts = [];
  if (nullEmailCount + emptyEmailCount > 0) {
    dataConflicts.push(`users has ${nullEmailCount + emptyEmailCount} null/empty email values that require normalization before sparse email uniqueness.`);
  }
  if (duplicateEmailGroupCount > 0) {
    dataConflicts.push(`users has ${duplicateEmailGroupCount} duplicate normalized email group(s).`);
  }
  if (invalidVerifiedPhoneCount > 0) {
    dataConflicts.push(`users has ${invalidVerifiedPhoneCount} verified account(s) failing strict canonical phone validation.`);
  }
  if (duplicateVerifiedCanonicalGroupCount > 0) {
    dataConflicts.push(`users has ${duplicateVerifiedCanonicalGroupCount} duplicate verified canonicalPhone group(s).`);
  }
  if (verifiedMissingCanonicalCount > 0) {
    dataConflicts.push(`users has ${verifiedMissingCanonicalCount} verified user(s) missing canonicalPhone backfill.`);
  }
  if (dupActiveCustomerCheckoutCount > 0) {
    dataConflicts.push(`applications has ${dupActiveCustomerCheckoutCount} duplicate active (customer, checkoutSessionId) group(s).`);
  }
  if (dupActiveOtpContextCount > 0) {
    dataConflicts.push(`verificationcodes has ${dupActiveOtpContextCount} duplicate active context OTP record(s).`);
  }

  // 4. Plan non-destructive online index operations
  const plan = [];
  const legacyEmailIdx = originalIndexes.users.find((i) => i.name === 'email_1');
  const v2EmailIdx = originalIndexes.users.find((i) => i.name === TARGET_INDEX_SPECS.users.emailSparseUnique.name);
  const v2Matches = indexMatchesSpec(
    v2EmailIdx,
    TARGET_INDEX_SPECS.users.emailSparseUnique.key,
    TARGET_INDEX_SPECS.users.emailSparseUnique.options
  );

  if (v2Matches && !legacyEmailIdx) {
    plan.push({
      collection: 'users',
      op: 'ONLINE_CREATE_AND_VERIFY_EMAIL_SPARSE_V2_THEN_DROP_LEGACY',
      detail: 'users.email_unique_sparse_v2 already active and legacy email_1 already removed',
      status: 'NO_OP'
    });
  } else {
    plan.push({
      collection: 'users',
      op: 'ONLINE_CREATE_AND_VERIFY_EMAIL_SPARSE_V2_THEN_DROP_LEGACY',
      detail:
        'Create coexisting email_unique_sparse_v2 ({ email: 1 }, unique: true, sparse: true), verify live definition before dropping legacy email_1 (defer if MongoDB rejects coexistence)',
      status: 'PENDING'
    });
  }

  const existingCanonicalIdx = originalIndexes.users.find((i) => i.key && i.key.canonicalPhone === 1);
  plan.push({
    collection: 'users',
    op: 'CREATE_CANONICAL_PHONE_PARTIAL_UNIQUE',
    detail: indexMatchesSpec(
      existingCanonicalIdx,
      TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.key,
      TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.options
    )
      ? 'users.canonicalPhone_1 partial unique index already matches schema'
      : 'Create { canonicalPhone: 1 } partial unique index for verified phone accounts',
    deployedCompatibilityNote: 'HEAD on Render does not populate canonicalPhone yet; full enforcement starts on Phase 1.1 backend deployment.',
    status: indexMatchesSpec(
      existingCanonicalIdx,
      TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.key,
      TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.options
    )
      ? 'NO_OP'
      : 'PENDING'
  });

  const existingAppCheckoutIdx = originalIndexes.applications.find(
    (i) => i.key && i.key.customer === 1 && i.key.checkoutSessionId === 1
  );
  plan.push({
    collection: 'applications',
    op: 'CREATE_APP_CHECKOUT_IDEMPOTENCY_INDEX',
    detail: indexMatchesSpec(
      existingAppCheckoutIdx,
      TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.key,
      TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.options
    )
      ? 'applications (customer, checkoutSessionId) partial unique index already matches schema'
      : 'Create { customer: 1, checkoutSessionId: 1 } partial unique index (retaining checkoutSessionId_1 and referenceNumber_1)',
    deployedCompatibilityNote: 'HEAD does not populate checkoutSessionId; safe online creation with enforcement active upon Phase 1.1 deploy.',
    status: indexMatchesSpec(
      existingAppCheckoutIdx,
      TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.key,
      TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.options
    )
      ? 'NO_OP'
      : 'PENDING'
  });

  const existingVcCooldownIdx = originalIndexes.verificationcodes.find(
    (i) => i.key && i.key.target === 1 && i.key.type === 1 && i.key.lastSentAt === -1
  );
  plan.push({
    collection: 'verificationcodes',
    op: 'CREATE_VC_COOLDOWN_INDEX',
    detail: indexMatchesSpec(
      existingVcCooldownIdx,
      TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.key,
      TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.options
    )
      ? 'verificationcodes cooldown index already exists'
      : 'Create { target: 1, type: 1, lastSentAt: -1 } cooldown index (retaining expiresAt_1 TTL)',
    deployedCompatibilityNote: 'Pure query index; zero conflict with deployed HEAD.',
    status: indexMatchesSpec(
      existingVcCooldownIdx,
      TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.key,
      TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.options
    )
      ? 'NO_OP'
      : 'PENDING'
  });

  const existingVcCtxIdx = originalIndexes.verificationcodes.find(
    (i) => i.key && i.key.target === 1 && i.key.type === 1 && i.key.purpose === 1 && i.key.checkoutSessionId === 1
  );
  plan.push({
    collection: 'verificationcodes',
    op: 'CREATE_VC_CONTEXT_PARTIAL_UNIQUE',
    detail: indexMatchesSpec(
      existingVcCtxIdx,
      TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.key,
      TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.options
    )
      ? 'verificationcodes active context partial unique index already matches schema'
      : 'Create { target: 1, type: 1, purpose: 1, checkoutSessionId: 1 } partial unique index for active statuses',
    deployedCompatibilityNote: 'HEAD omits purpose/checkoutSessionId and upserts single { target, type } record safely; full multi-context isolation requires Phase 1.1 deploy.',
    status: indexMatchesSpec(
      existingVcCtxIdx,
      TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.key,
      TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.options
    )
      ? 'NO_OP'
      : 'PENDING'
  });

  const existingDocStagingIdx = originalIndexes.documents.find(
    (i) => i.key && i.key.stagingSessionHash === 1 && i.key.checkoutSessionId === 1 && i.key.application === 1 && i.key.isDeleted === 1
  );
  plan.push({
    collection: 'documents',
    op: 'CREATE_DOC_STAGING_CONTEXT_INDEX',
    detail: indexMatchesSpec(
      existingDocStagingIdx,
      TARGET_INDEX_SPECS.documents.stagingContextCompound.key,
      TARGET_INDEX_SPECS.documents.stagingContextCompound.options
    )
      ? 'documents staged context compound index already exists (storageKey_1 preserved)'
      : 'Create { stagingSessionHash: 1, checkoutSessionId: 1, application: 1, isDeleted: 1 } index (retaining storageKey_1 unique)',
    deployedCompatibilityNote: 'Non-unique lookup index; zero conflict with deployed HEAD.',
    status: indexMatchesSpec(
      existingDocStagingIdx,
      TARGET_INDEX_SPECS.documents.stagingContextCompound.key,
      TARGET_INDEX_SPECS.documents.stagingContextCompound.options
    )
      ? 'NO_OP'
      : 'PENDING'
  });

  const safetyBlockers = resolveOnlineSafetyChecks({
    execute,
    confirmMaintenance,
    backupVerifiedPath,
    acceptOnlineIndexRisk,
    serverVersion,
    repoRoot
  });

  const rollbackCommands = [
    'db.users.createIndex({ email: 1 }, { name: "email_1", unique: true, background: true }) // Only if rolling back BEFORE email-less users exist',
    'db.users.dropIndex("email_unique_sparse_v2") // Run ONLY after email_1 is restored and verified',
    'db.users.dropIndex("canonicalPhone_1")',
    'db.applications.dropIndex("customer_1_checkoutSessionId_1")',
    'db.verificationcodes.dropIndex("target_1_type_1_lastSentAt_-1")',
    'db.verificationcodes.dropIndex("target_1_type_1_purpose_1_checkoutSessionId_1")',
    'db.documents.dropIndex("stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1")'
  ];

  const completedOperations = [];
  const deferredOperations = [];
  let executionAbortedReason = '';

  if (!execute) {
    executionAbortedReason = 'DRY_RUN_MODE';
  } else if (dataConflicts.length > 0 || safetyBlockers.length > 0) {
    executionAbortedReason = [...safetyBlockers, ...dataConflicts].join(' | ');
  } else {
    for (const step of plan) {
      if (step.status === 'NO_OP') {
        completedOperations.push({ op: step.op, result: 'SKIPPED_ALREADY_COMPLIANT' });
        continue;
      }

      if (step.op === 'ONLINE_CREATE_AND_VERIFY_EMAIL_SPARSE_V2_THEN_DROP_LEGACY') {
        const currentUsersIdxs = await usersCol.indexes();
        let activeV2 = currentUsersIdxs.find((i) => i.name === TARGET_INDEX_SPECS.users.emailSparseUnique.name);

        if (!activeV2) {
          try {
            await usersCol.createIndex(
              TARGET_INDEX_SPECS.users.emailSparseUnique.key,
              TARGET_INDEX_SPECS.users.emailSparseUnique.options
            );
          } catch (coexistErr) {
            // MongoDB rejected coexistence of email_unique_sparse_v2 alongside email_1; never drop email_1 first!
            step.status = 'DEFERRED';
            const reason = `Deferred without dropping email_1 because MongoDB rejected coexisting index (${coexistErr?.codeName || coexistErr?.code || coexistErr?.message}).`;
            deferredOperations.push({ op: step.op, reason });
            completedOperations.push({ op: step.op, result: 'DEFERRED_LEGACY_PRESERVED', reason });
            continue;
          }
          activeV2 = (await usersCol.indexes()).find((i) => i.name === TARGET_INDEX_SPECS.users.emailSparseUnique.name);
        }

        const v2Verified = indexMatchesSpec(
          activeV2,
          TARGET_INDEX_SPECS.users.emailSparseUnique.key,
          TARGET_INDEX_SPECS.users.emailSparseUnique.options
        );

        if (!v2Verified) {
          throw new Error('Verification failed for users.email_unique_sparse_v2; legacy users.email_1 retained intact.');
        }

        // Only after email_unique_sparse_v2 is live and verified, drop legacy non-sparse email_1
        const currentLegacy = (await usersCol.indexes()).find((i) => i.name === 'email_1');
        if (currentLegacy) {
          await usersCol.dropIndex('email_1');
        }

        const afterDropIdxs = await usersCol.indexes();
        const postV2 = afterDropIdxs.find((i) => i.name === TARGET_INDEX_SPECS.users.emailSparseUnique.name);
        const postLegacy = afterDropIdxs.find((i) => i.name === 'email_1');
        if (
          !indexMatchesSpec(postV2, TARGET_INDEX_SPECS.users.emailSparseUnique.key, TARGET_INDEX_SPECS.users.emailSparseUnique.options) ||
          postLegacy
        ) {
          throw new Error('Post-drop verification failed on users.email_unique_sparse_v2 / email_1 state.');
        }

        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED_ZERO_GAP_REPLACED' });
      } else if (step.op === 'CREATE_CANONICAL_PHONE_PARTIAL_UNIQUE') {
        await usersCol.createIndex(
          TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.key,
          TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.options
        );
        const postIdx = (await usersCol.indexes()).find((i) => i.name === TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.name);
        if (
          !indexMatchesSpec(
            postIdx,
            TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.key,
            TARGET_INDEX_SPECS.users.canonicalPhonePartialUnique.options
          )
        ) {
          throw new Error('Post-create verification failed for users.canonicalPhone_1 partial unique index.');
        }
        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED' });
      } else if (step.op === 'CREATE_APP_CHECKOUT_IDEMPOTENCY_INDEX') {
        await appsCol.createIndex(
          TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.key,
          TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.options
        );
        const postIdx = (await appsCol.indexes()).find(
          (i) => i.name === TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.name
        );
        if (
          !indexMatchesSpec(
            postIdx,
            TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.key,
            TARGET_INDEX_SPECS.applications.customerCheckoutPartialUnique.options
          )
        ) {
          throw new Error('Post-create verification failed for applications (customer, checkoutSessionId) partial unique index.');
        }
        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED' });
      } else if (step.op === 'CREATE_VC_COOLDOWN_INDEX') {
        await vcCol.createIndex(
          TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.key,
          TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.options
        );
        const postIdx = (await vcCol.indexes()).find((i) => i.name === TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.name);
        if (
          !indexMatchesSpec(
            postIdx,
            TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.key,
            TARGET_INDEX_SPECS.verificationcodes.cooldownQuery.options
          )
        ) {
          throw new Error('Post-create verification failed for verificationcodes cooldown index.');
        }
        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED' });
      } else if (step.op === 'CREATE_VC_CONTEXT_PARTIAL_UNIQUE') {
        await vcCol.createIndex(
          TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.key,
          TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.options
        );
        const postIdx = (await vcCol.indexes()).find(
          (i) => i.name === TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.name
        );
        if (
          !indexMatchesSpec(
            postIdx,
            TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.key,
            TARGET_INDEX_SPECS.verificationcodes.contextPartialUnique.options
          )
        ) {
          throw new Error('Post-create verification failed for verificationcodes active context partial unique index.');
        }
        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED' });
      } else if (step.op === 'CREATE_DOC_STAGING_CONTEXT_INDEX') {
        await docsCol.createIndex(
          TARGET_INDEX_SPECS.documents.stagingContextCompound.key,
          TARGET_INDEX_SPECS.documents.stagingContextCompound.options
        );
        const postIdx = (await docsCol.indexes()).find(
          (i) => i.name === TARGET_INDEX_SPECS.documents.stagingContextCompound.name
        );
        if (
          !indexMatchesSpec(
            postIdx,
            TARGET_INDEX_SPECS.documents.stagingContextCompound.key,
            TARGET_INDEX_SPECS.documents.stagingContextCompound.options
          )
        ) {
          throw new Error('Post-create verification failed for documents staging context index.');
        }
        step.status = 'DONE';
        completedOperations.push({ op: step.op, result: 'VERIFIED' });
      }
    }
  }

  const finalIndexes = {
    users: await usersCol.indexes(),
    applications: await appsCol.indexes(),
    verificationcodes: await vcCol.indexes(),
    documents: await docsCol.indexes(),
    payments: await payCol.indexes()
  };

  let mode = 'DRY_RUN';
  if (execute) {
    if (executionAbortedReason) mode = 'BLOCKED';
    else if (deferredOperations.length > 0) mode = 'PARTIAL';
    else mode = 'EXECUTED';
  }

  const summary = {
    mode,
    database: { dbName, mongoVersion: serverVersion, userRoles, connectionsCurrent },
    safetyContext: {
      confirmMaintenance,
      fullDbBackupVerified: Boolean(backupVerifiedPath),
      backupPath: backupVerifiedPath || null,
      acceptOnlineIndexRisk,
      activeWritersPaused: confirmMaintenance,
      deployedBackendHealth
    },
    counts: {
      users: userDocs.length,
      applications: appDocs.length,
      documents: docDocs.length,
      verificationcodes: vcDocs.length,
      payments: paymentDocs.length
    },
    preChecks: {
      users: {
        missingEmailCount,
        nullEmailCount,
        emptyEmailCount,
        duplicateEmailGroupCount,
        verifiedPhoneCount,
        invalidVerifiedPhoneCount,
        verifiedMissingCanonicalCount,
        duplicateVerifiedCanonicalGroupCount,
        unverifiedOrRawPhoneDupGroups
      },
      applications: {
        appsMissingCheckoutId,
        dupActiveCustomerCheckoutCount
      },
      verificationcodes: {
        expiredActiveOtpCount,
        finalizingOtpCount,
        dupActiveOtpContextCount
      },
      paymentsReadOnlyAudit: {
        total: paymentDocs.length,
        withExistingApp: payExistingApp,
        withMissingApp: payMissingApp,
        withoutAppRef: payWithoutApp,
        byProvider: payProviders,
        byStage: payStages,
        byStatus: payStatuses
      }
    },
    safetyBlockers,
    dataConflicts,
    executionAbortedReason,
    plan,
    completedOperations,
    deferredOperations,
    originalIndexes,
    finalIndexes,
    rollbackCommands
  };

  if (recoveryLogDir) {
    fs.mkdirSync(recoveryLogDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(
      path.join(recoveryLogDir, `atlas_index_migration_${summary.mode.toLowerCase()}_${stamp}.json`),
      JSON.stringify(summary, null, 2)
    );
  }

  return summary;
}

async function probeDeployedBackendHealth(url = 'https://mrvisa.onrender.com/api/v1/health') {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { url, reachable: true, httpStatus: res.status, status: 'NON_200' };
    const body = await res.json().catch(() => ({}));
    return {
      url,
      reachable: true,
      httpStatus: res.status,
      status: body?.data?.status || 'UP',
      uptime: body?.data?.uptime || 'unknown',
      dbConnected: body?.data?.database?.connected ?? null
    };
  } catch (err) {
    return { url, reachable: false, status: 'UNREACHABLE', error: err?.message || 'timeout' };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const confirmMaintenance = args.includes('--confirm-maintenance');
  const acceptOnlineIndexRisk = args.includes('--accept-online-index-risk');
  const skipDeployedProbe = args.includes('--skip-deployed-probe');
  const backupArg = args.find((a) => a.startsWith('--backup-verified='));
  const backupVerifiedPath = backupArg ? backupArg.split('=').slice(1).join('=') : '';
  const expectedDbArg = args.find((a) => a.startsWith('--expected-db='));
  const expectedDbName = expectedDbArg ? expectedDbArg.split('=').slice(1).join('=') : '';
  const logDirArg = args.find((a) => a.startsWith('--log-dir='));
  const recoveryLogDir = logDirArg ? logDirArg.split('=').slice(1).join('=') : '';
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../..');

  await connectDatabase();
  try {
    const deployedBackendHealth = skipDeployedProbe ? null : await probeDeployedBackendHealth();
    const summary = await runPhase1IndexMigration({
      db: mongoose.connection.db,
      execute,
      confirmMaintenance,
      backupVerifiedPath,
      acceptOnlineIndexRisk,
      expectedDbName,
      repoRoot,
      deployedBackendHealth,
      recoveryLogDir
    });
    console.log(JSON.stringify(summary, null, 2));
    if (execute && summary.mode === 'BLOCKED') {
      process.exitCode = 2;
    }
  } finally {
    await disconnectDatabase();
  }
}

const isDirectEntry = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectEntry) {
  main().catch((err) => {
    console.error('Migration runner error:', err?.message || err);
    process.exit(1);
  });
}
