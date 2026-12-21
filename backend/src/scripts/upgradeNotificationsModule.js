/**
 * Additive, Idempotent Migration Script — Centralized Notification Module
 *
 * Defaults to DRY-RUN mode (read-only). Pass `--execute --expected-db=<name>` ONLY with explicit owner approval.
 *
 * Creates (if absent):
 *   - Collections: `notificationtemplates`, `notificationsettings`, `notificationlogs`
 *   - 7 Indexes:
 *       1. notificationtemplates: event_1_serviceType_1_channel_1 (unique)
 *       2. notificationsettings:  key_1 (unique)
 *       3. notificationlogs:      idempotencyKey_1 (unique)
 *       4. notificationlogs:      createdAt_-1
 *       5. notificationlogs:      applicationRef_1_createdAt_-1
 *       6. notificationlogs:      status_1_isRetryable_1
 *       7. notificationlogs:      retry_queue_poll_idx (bounded retry claim polling)
 *   - Seeds via `$setOnInsert` ONLY (never overwrites existing admin edits):
 *       - Default `notificationsettings` (`key: 'default'`, `deliveryMode: 'SIMULATION'`, `PAYMENT_SUCCESSFUL` email-only)
 *       - 22 default `notificationtemplates` (11 EMAIL + 11 SMS drafts, zero DLT approvals)
 *
 * Rollback Plan (if reverting the module):
 *   - Stop the backend or revert to the previous Git commit.
 *   - This migration makes ZERO edits to existing collections (`users`, `applications`, `documents`, `payments`, etc.).
 *   - If removal is explicitly approved after backing up logs/templates, drop only:
 *     `notificationtemplates`, `notificationsettings`, and `notificationlogs`.
 */

import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import {
  DEFAULT_AUTOMATION_RULES,
  DEFAULT_NOTIFICATION_TEMPLATES
} from '../constants/notifications.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const NOTIFICATION_INDEX_PLAN = Object.freeze([
  {
    collection: 'notificationtemplates',
    name: 'event_1_serviceType_1_channel_1',
    keys: { event: 1, serviceType: 1, channel: 1 },
    options: { unique: true, name: 'event_1_serviceType_1_channel_1' }
  },
  {
    collection: 'notificationsettings',
    name: 'key_1',
    keys: { key: 1 },
    options: { unique: true, name: 'key_1' }
  },
  {
    collection: 'notificationlogs',
    name: 'idempotencyKey_1',
    keys: { idempotencyKey: 1 },
    options: { unique: true, name: 'idempotencyKey_1' }
  },
  {
    collection: 'notificationlogs',
    name: 'createdAt_-1',
    keys: { createdAt: -1 },
    options: { name: 'createdAt_-1' }
  },
  {
    collection: 'notificationlogs',
    name: 'applicationRef_1_createdAt_-1',
    keys: { applicationRef: 1, createdAt: -1 },
    options: { name: 'applicationRef_1_createdAt_-1' }
  },
  {
    collection: 'notificationlogs',
    name: 'status_1_isRetryable_1',
    keys: { status: 1, isRetryable: 1 },
    options: { name: 'status_1_isRetryable_1' }
  },
  {
    collection: 'notificationlogs',
    name: 'retry_queue_poll_idx',
    keys: { status: 1, isRetryable: 1, nextRetryAt: 1, processingLockedUntil: 1 },
    options: { name: 'retry_queue_poll_idx' }
  }
]);

const TARGET_COLLECTIONS = ['notificationtemplates', 'notificationsettings', 'notificationlogs'];

function sameKeys(a = {}, b = {}) {
  return JSON.stringify(Object.entries(a)) === JSON.stringify(Object.entries(b));
}

export async function runNotificationMigration({ db, execute = false, log = console } = {}) {
  if (!db) throw new Error('Database handle is required.');

  const existingCols = new Set((await db.listCollections().toArray()).map((c) => c.name));
  const report = {
    mode: execute ? 'EXECUTE' : 'DRY_RUN',
    database: db.databaseName,
    collectionsCreated: [],
    collectionsExisting: [],
    indexesCreated: [],
    indexesExisting: [],
    indexConflicts: [],
    settingsSeeded: false,
    templatesSeeded: 0
  };

  for (const colName of TARGET_COLLECTIONS) {
    if (existingCols.has(colName)) {
      report.collectionsExisting.push(colName);
    } else if (execute) {
      await db.createCollection(colName);
      existingCols.add(colName);
      report.collectionsCreated.push(colName);
    } else {
      report.collectionsCreated.push(`[WOULD_CREATE] ${colName}`);
    }
  }

  for (const idx of NOTIFICATION_INDEX_PLAN) {
    if (!existingCols.has(idx.collection)) {
      report.indexesCreated.push(`[WOULD_CREATE] ${idx.collection}.${idx.name}`);
      continue;
    }
    const col = db.collection(idx.collection);
    const currentIndexes = await col.indexes();
    const match = currentIndexes.find((i) => i.name === idx.name);
    if (match) {
      if (!sameKeys(match.key, idx.keys) || Boolean(match.unique) !== Boolean(idx.options.unique)) {
        report.indexConflicts.push(`${idx.collection}.${idx.name}`);
      } else {
        report.indexesExisting.push(`${idx.collection}.${idx.name}`);
      }
      continue;
    }
    if (execute) {
      await col.createIndex(idx.keys, idx.options);
      report.indexesCreated.push(`${idx.collection}.${idx.name}`);
    } else {
      report.indexesCreated.push(`[WOULD_CREATE] ${idx.collection}.${idx.name}`);
    }
  }

  if (report.indexConflicts.length > 0) {
    throw new Error(`Conflicting index definitions found: ${report.indexConflicts.join(', ')}. Aborting without mutation.`);
  }

  const now = new Date();
  if (execute) {
    const settingsRes = await db.collection('notificationsettings').updateOne(
      { key: 'default' },
      {
        $setOnInsert: {
          key: 'default',
          deliveryMode: 'SIMULATION',
          automationRules: DEFAULT_AUTOMATION_RULES.map((r) => ({
            event: r.event,
            emailEnabled: Boolean(r.emailEnabled),
            smsEnabled: Boolean(r.smsEnabled)
          })),
          updatedBy: 'migration',
          createdAt: now,
          updatedAt: now
        }
      },
      { upsert: true }
    );
    report.settingsSeeded = Boolean(settingsRes.upsertedCount);

    for (const tpl of DEFAULT_NOTIFICATION_TEMPLATES) {
      const tplRes = await db.collection('notificationtemplates').updateOne(
        { event: tpl.event, serviceType: tpl.serviceType, channel: tpl.channel },
        {
          $setOnInsert: {
            ...tpl,
            versionHistory: [],
            updatedBy: 'migration',
            createdAt: now,
            updatedAt: now
          }
        },
        { upsert: true }
      );
      report.templatesSeeded += tplRes.upsertedCount ? 1 : 0;
    }
  } else {
    const hasSettings = existingCols.has('notificationsettings')
      ? await db.collection('notificationsettings').countDocuments({ key: 'default' })
      : 0;
    report.settingsSeeded = hasSettings === 0 ? '[WOULD_SEED_DEFAULT]' : false;
    report.templatesSeeded = `[UP_TO_${DEFAULT_NOTIFICATION_TEMPLATES.length}_IF_ABSENT]`;
  }

  log.log(JSON.stringify(report, null, 2));
  return report;
}

async function main() {
  const execute = process.argv.includes('--execute');
  const expectedDbArg = process.argv.find((a) => a.startsWith('--expected-db='));
  const expectedDb = expectedDbArg ? expectedDbArg.split('=')[1]?.trim() : '';

  if (!expectedDb) {
    throw new Error('Explicit --expected-db=<databaseName> flag is required.');
  }
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required.');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
  try {
    const actualDb = mongoose.connection.name;
    if (actualDb !== expectedDb) {
      throw new Error(`Database mismatch: expected '${expectedDb}', connected to '${actualDb}'. Aborting.`);
    }
    const report = await runNotificationMigration({ db: mongoose.connection.db, execute });
    if (execute) {
      const receiptPath = path.resolve(__dirname, `notification_migration_receipt_${Date.now()}.json`);
      fs.writeFileSync(receiptPath, JSON.stringify({ ...report, timestamp: new Date().toISOString() }, null, 2));
      console.log(`Receipt written to: ${receiptPath}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error('Notification migration aborted:', err.message);
    process.exit(1);
  });
}
