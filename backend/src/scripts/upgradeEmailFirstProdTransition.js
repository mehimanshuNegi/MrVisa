/**
 * Additive, Idempotent Migration Script — Email-First Production Transition
 *
 * Defaults to DRY-RUN mode (strictly read-only).
 * Execute ONLY with explicit owner approval:
 *   node backend/src/scripts/upgradeEmailFirstProdTransition.js --execute --expected-db=test
 *
 * Actions (idempotent):
 *   1. Creates collection `emailquotacounters` if absent.
 *   2. Creates required indexes on `emailquotacounters` (verifying zero conflicts):
 *        - `key_1`        : { key: 1 }, unique: true
 *        - `expiresAt_1`  : { expiresAt: 1 }, expireAfterSeconds: 0
 *   3. Transitions `notificationsettings` (`key: 'default'`):
 *        - Sets `deliveryMode: 'LIVE'`
 *        - Preserves exact 8 approved email events enabled (and 3 routine events disabled)
 *        - Disables ALL SMS automation rules (`smsEnabled: false`)
 *        - Preserves unrelated settings and metadata
 *   4. Sets `isEnabled: false` on all SMS `notificationtemplates` (preserving templates & DLT metadata).
 *   5. Leaves ALL other collections (`users`, `applications`, `documents`, `payments`, etc.) untouched.
 *
 * Rollback Plan:
 *   - Revert `notificationsettings.deliveryMode` to `'SIMULATION'` and restore backup values if needed.
 *   - `emailquotacounters` is additive and TTL-expiring; dropping it requires separate explicit approval.
 */

import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const APPROVED_EMAIL_EVENTS = Object.freeze([
  'APPLICATION_RECEIVED',
  'PAYMENT_SUCCESSFUL',
  'DOCUMENT_REUPLOAD_REQUIRED',
  'ADDITIONAL_INFO_REQUIRED',
  'VISA_APPROVED',
  'VISA_REJECTED',
  'VISA_ISSUED',
  'SERVICE_DELIVERABLE_AVAILABLE'
]);

const APPROVED_EMAIL_SET = new Set(APPROVED_EMAIL_EVENTS);

export const EMAIL_QUOTA_INDEX_PLAN = Object.freeze([
  {
    collection: 'emailquotacounters',
    name: 'key_1',
    keys: { key: 1 },
    options: { name: 'key_1', unique: true, background: true }
  },
  {
    collection: 'emailquotacounters',
    name: 'expiresAt_1',
    keys: { expiresAt: 1 },
    options: { name: 'expiresAt_1', expireAfterSeconds: 0, background: true }
  }
]);

function sameKeyPattern(a = {}, b = {}) {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => a[k] === b[k]);
}

function parseArgs(argv = []) {
  const execute = argv.includes('--execute');
  const expectedDbArg = argv.find((a) => a.startsWith('--expected-db='));
  const expectedDb = expectedDbArg ? expectedDbArg.split('=')[1]?.trim() : '';
  return { execute, expectedDb };
}

export async function runEmailFirstProdMigration({ db, execute = false } = {}) {
  if (!db) throw new Error('MongoDB db handle is required.');

  const report = {
    mode: execute ? 'EXECUTE' : 'DRY_RUN',
    database: db.databaseName,
    collection: {
      name: 'emailquotacounters',
      existed: false,
      action: 'NONE'
    },
    indexes: [],
    notificationSettings: {
      found: false,
      previousDeliveryMode: null,
      nextDeliveryMode: 'LIVE',
      emailRulesEnabledAfter: 0,
      smsRulesDisabledBefore: 0,
      smsRulesEnabledBefore: 0,
      action: 'NONE'
    },
    smsTemplates: {
      total: 0,
      currentlyEnabled: 0,
      toDisable: 0,
      eventsToDisable: [],
      action: 'NONE'
    },
    conflicts: []
  };

  // 1. Collection & indexes for `emailquotacounters`
  const existingCols = await db.listCollections({ name: 'emailquotacounters' }).toArray();
  const colExists = existingCols.length > 0;
  report.collection.existed = colExists;

  if (!colExists) {
    report.collection.action = execute ? 'CREATED' : 'WOULD_CREATE';
    if (execute) {
      await db.createCollection('emailquotacounters');
    }
  }

  const quotaCol = db.collection('emailquotacounters');
  const existingIndexes = colExists ? await quotaCol.indexes() : [];

  for (const spec of EMAIL_QUOTA_INDEX_PLAN) {
    const byName = existingIndexes.find((idx) => idx.name === spec.name);
    const byKeys = existingIndexes.find((idx) => sameKeyPattern(idx.key, spec.keys));
    const existing = byName || byKeys;

    if (existing) {
      const uniqueMatch = Boolean(spec.options.unique) === Boolean(existing.unique);
      const ttlMatch =
        spec.options.expireAfterSeconds === undefined ||
        existing.expireAfterSeconds === spec.options.expireAfterSeconds;
      const keysMatch = sameKeyPattern(existing.key, spec.keys);

      if (!uniqueMatch || !ttlMatch || !keysMatch) {
        report.conflicts.push({
          collection: spec.collection,
          index: spec.name,
          reason: 'Existing index definition differs from required specification.',
          existing: { name: existing.name, key: existing.key, unique: existing.unique, expireAfterSeconds: existing.expireAfterSeconds }
        });
        report.indexes.push({ name: spec.name, status: 'CONFLICT' });
      } else {
        report.indexes.push({ name: spec.name, status: 'EXISTS_OK' });
      }
    } else {
      if (execute && report.conflicts.length === 0) {
        await quotaCol.createIndex(spec.keys, spec.options);
        report.indexes.push({ name: spec.name, status: 'CREATED' });
      } else {
        report.indexes.push({ name: spec.name, status: 'WOULD_CREATE' });
      }
    }
  }

  // 2. Notification settings inspection & transition
  const settingsCol = db.collection('notificationsettings');
  const settingsDoc = await settingsCol.findOne({ key: 'default' });
  if (!settingsDoc) {
    report.conflicts.push({
      collection: 'notificationsettings',
      reason: "Default settings document ({ key: 'default' }) not found. Run upgradeNotificationsModule.js first."
    });
  } else {
    report.notificationSettings.found = true;
    report.notificationSettings.previousDeliveryMode = settingsDoc.deliveryMode || null;
    const currentRules = Array.isArray(settingsDoc.automationRules) ? settingsDoc.automationRules : [];
    const nextRules = currentRules.map((r) => ({
      ...r,
      emailEnabled: APPROVED_EMAIL_SET.has(r.event),
      smsEnabled: false
    }));

    const smsEnabledBefore = currentRules.filter((r) => r.smsEnabled).length;
    const rulesChanged = currentRules.some(
      (r, idx) =>
        Boolean(r.emailEnabled) !== Boolean(nextRules[idx].emailEnabled) ||
        Boolean(r.smsEnabled) !== Boolean(nextRules[idx].smsEnabled)
    );
    const modeChanged = settingsDoc.deliveryMode !== 'LIVE';

    report.notificationSettings.smsRulesEnabledBefore = smsEnabledBefore;
    report.notificationSettings.smsRulesDisabledBefore = currentRules.length - smsEnabledBefore;
    report.notificationSettings.emailRulesEnabledAfter = nextRules.filter((r) => r.emailEnabled).length;

    if (!modeChanged && !rulesChanged) {
      report.notificationSettings.action = 'ALREADY_ALIGNED';
    } else if (execute && report.conflicts.length === 0) {
      await settingsCol.updateOne(
        { key: 'default' },
        {
          $set: {
            deliveryMode: 'LIVE',
            automationRules: nextRules,
            updatedBy: 'upgradeEmailFirstProdTransition',
            updatedAt: new Date()
          }
        }
      );
      report.notificationSettings.action = 'UPDATED';
    } else {
      report.notificationSettings.action = 'WOULD_UPDATE';
    }
  }

  // 3. SMS template flags inspection & disablement (preserving all templates & DLT metadata)
  const tplCol = db.collection('notificationtemplates');
  const smsTemplates = await tplCol
    .find({ channel: 'SMS' })
    .project({ event: 1, serviceType: 1, isEnabled: 1 })
    .toArray();
  const enabledSms = smsTemplates.filter((t) => t.isEnabled === true);
  report.smsTemplates.total = smsTemplates.length;
  report.smsTemplates.currentlyEnabled = enabledSms.length;
  report.smsTemplates.toDisable = enabledSms.length;
  report.smsTemplates.eventsToDisable = enabledSms.map((t) => t.event);

  if (enabledSms.length === 0) {
    report.smsTemplates.action = 'ALREADY_ALIGNED';
  } else if (execute && report.conflicts.length === 0) {
    await tplCol.updateMany(
      { channel: 'SMS', isEnabled: true },
      { $set: { isEnabled: false, updatedAt: new Date() } }
    );
    report.smsTemplates.action = 'UPDATED';
  } else {
    report.smsTemplates.action = 'WOULD_UPDATE';
  }

  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const { execute, expectedDb } = parseArgs(process.argv.slice(2));
  if (execute && !expectedDb) {
    console.error('ABORT: --execute requires --expected-db=<databaseName>.');
    process.exit(1);
  }
  if (!process.env.MONGODB_URI) {
    console.error('ABORT: MONGODB_URI is not set.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 12000
  });

  try {
    const actualDb = mongoose.connection.name;
    if (expectedDb && actualDb !== expectedDb) {
      console.error(`ABORT: Connected DB '${actualDb}' does not match --expected-db='${expectedDb}'.`);
      process.exitCode = 1;
    } else {
      const report = await runEmailFirstProdMigration({
        db: mongoose.connection.db,
        execute
      });
      console.log(JSON.stringify(report, null, 2));
      if (report.conflicts.length > 0) {
        process.exitCode = 1;
      }
    }
  } finally {
    await mongoose.disconnect();
  }
}
