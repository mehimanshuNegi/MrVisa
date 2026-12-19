/**
 * Controlled Additive Migration & Safe Rollback Script: Phase 7 Dynamic Documentation & Legal Settings
 *
 * SAFETY & GUARANTEES:
 * - Defaults strictly to READ-ONLY `--dry-run` (zero DB writes, zero backups written).
 * - Requires `--execute --expected-db=test` for any live mutation.
 * - Automatically writes a timestamped BSON Extended JSON (EJSON) backup of all target records
 *   outside the repository (`C:\Users\Acer\NimuFly_Backups\phase7_migration_<ts>\`) before executing.
 * - Validates every template configuration for duplicate `fieldId`s, circular dependencies, or policy errors.
 * - Detects intervening admin edits (`configVersion >= 2`, custom `fieldId`/rules, or baseline timestamp drift)
 *   and skips conflicting records rather than overwriting admin work.
 * - Preserves existing `_id`, `slug`, `governmentFee`, `serviceFee`, `additionalCharges`, `currency`,
 *   `displayOrder`, `isActive`, and historical `documentationrequests`.
 * - Keeps `gst` inactive (`isComingSoon: true`, `isActive: false`, zero invented pricing/requirements).
 * - Creates ONLY `sitesettings` (`key_1` unique index + `default` doc) if absent; preserves existing settings.
 * - Supports targeted `--rollback=<backupDir> --expected-db=test` that verifies `updatedAt` timestamps and
 *   NEVER overwrites services or settings edited by an admin after migration.
 */

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { PHASE7_DOCUMENTATION_TEMPLATES } from '../constants/documentationTemplates.js';
import {
  normalizeDocumentationField,
  validateDocumentationConfig
} from '../utils/documentationEngine.js';
import { DEFAULT_BUSINESS_INFO, DEFAULT_LEGAL_POLICIES } from '../constants/legalDefaults.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const TARGET_SLUGS = ['cover-letter', 'travel-itinerary', 'gst', 'itr', 'import-export', 'msme'];
const DEFAULT_BACKUP_ROOT = path.resolve(process.env.USERPROFILE || path.dirname(path.resolve(__dirname, '../../..')), 'NimuFly_Backups');

function getEjson() {
  const EJSON = mongoose.mongo?.BSON?.EJSON;
  if (!EJSON) {
    throw new Error('BSON EJSON serializer is unavailable in current mongodb driver.');
  }
  return EJSON;
}

function parseArgs(argv = []) {
  const execute = argv.includes('--execute');
  const expectedDbArg = argv.find((a) => a.startsWith('--expected-db='));
  const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
  const baselineArg = argv.find((a) => a.startsWith('--baseline='));
  return {
    execute,
    expectedDb: expectedDbArg ? expectedDbArg.split('=')[1].trim() : '',
    rollbackDir: rollbackArg ? rollbackArg.split('=')[1].trim() : '',
    baselinePath: baselineArg ? baselineArg.split('=')[1].trim() : ''
  };
}

function hasCustomPhase7Overrides(doc) {
  if (!doc) return false;
  if (Number(doc.configVersion || 1) >= 2) return true;
  const reqs = Array.isArray(doc.requirements) ? doc.requirements : [];
  return reqs.some(
    (r) =>
      r &&
      (Boolean(r.fieldId) ||
        (Array.isArray(r.visibilityRules?.rules) && r.visibilityRules.rules.length > 0) ||
        (Array.isArray(r.requiredRules?.rules) && r.requiredRules.rules.length > 0))
  );
}

function buildValidatedTemplates() {
  const normalizedBySlug = {};
  for (const slug of TARGET_SLUGS) {
    const tpl = PHASE7_DOCUMENTATION_TEMPLATES[slug];
    if (!tpl) {
      throw new Error(`Missing Phase 7 template definition for '${slug}'.`);
    }
    const check = validateDocumentationConfig({
      requirements: tpl.requirements || [],
      sections: tpl.sections || []
    });
    if (!check.isValid) {
      throw new Error(`Template '${slug}' failed validation: ${check.errors.join(' ')}`);
    }
    normalizedBySlug[slug] = {
      tpl,
      normalizedReqs: (tpl.requirements || []).map((r, i) => normalizeDocumentationField(r, i))
    };
  }
  return normalizedBySlug;
}

export async function runPhase7Migration({
  execute = false,
  expectedDb = '',
  rollbackDir = '',
  baselinePath = ''
} = {}) {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required');
  }

  const EJSON = getEjson();
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    serverSelectionTimeoutMS: 10000
  });

  try {
    const db = mongoose.connection.db;
    const actualDb = db.databaseName;
    if ((execute || rollbackDir) && (!expectedDb || actualDb !== expectedDb)) {
      throw new Error(`Refusing operation: database is '${actualDb}', expected '${expectedDb || '(missing --expected-db)'}'.`);
    }

    const docCol = db.collection('documentationservices');
    const settingsCol = db.collection('sitesettings');

    // =========================================================================
    // ROLLBACK MODE (Non-destructive to newer admin edits)
    // =========================================================================
    if (rollbackDir) {
      const backupFile = path.join(rollbackDir, 'documentationservices_backup.ejson');
      const receiptFile = path.join(rollbackDir, 'migration_receipt.json');
      if (!fs.existsSync(backupFile) || !fs.existsSync(receiptFile)) {
        throw new Error(`Rollback backup files not found in '${rollbackDir}'.`);
      }

      const preDocs = EJSON.parse(fs.readFileSync(backupFile, 'utf8'));
      const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
      const report = {
        database: actualDb,
        mode: 'ROLLBACK',
        rollbackDir,
        documentationServices: [],
        siteSettings: null
      };

      for (const origDoc of preDocs) {
        const slug = origDoc.slug;
        const live = await docCol.findOne({ _id: origDoc._id });
        const expectedPostIso = receipt.postUpdatedAtBySlug?.[slug];
        if (!live) {
          report.documentationServices.push({ slug, action: 'SKIP_MISSING_LIVE' });
          continue;
        }
        const liveIso = live.updatedAt ? new Date(live.updatedAt).toISOString() : '';
        if (expectedPostIso && liveIso && liveIso !== expectedPostIso && live.lastEditedBy !== 'migration-phase7') {
          report.documentationServices.push({
            slug,
            action: 'SKIP_NEWER_ADMIN_EDIT_PROTECTED',
            liveUpdatedAt: liveIso,
            migrationUpdatedAt: expectedPostIso
          });
          continue;
        }
        await docCol.replaceOne({ _id: origDoc._id }, origDoc);
        report.documentationServices.push({ slug, _id: origDoc._id.toString(), action: 'RESTORED_PRE_MIGRATION' });
      }

      const liveSettings = await settingsCol.findOne({ key: 'default' });
      if (liveSettings) {
        if (
          receipt.siteSettingsCreated &&
          liveSettings.updatedBy === 'migration-phase7' &&
          (!receipt.siteSettingsUpdatedAt || new Date(liveSettings.updatedAt).toISOString() === receipt.siteSettingsUpdatedAt)
        ) {
          await settingsCol.deleteOne({ _id: liveSettings._id });
          report.siteSettings = { action: 'DELETED_UNMODIFIED_DEFAULT_SETTINGS' };
        } else {
          report.siteSettings = { action: 'SKIP_SETTINGS_PRESERVED_ADMIN_EDITS_OR_PREEXISTING' };
        }
      } else {
        report.siteSettings = { action: 'NO_OP_NOT_PRESENT' };
      }

      return report;
    }

    // =========================================================================
    // DRY-RUN / EXECUTE MIGRATION MODE
    // =========================================================================
    const validatedTemplates = buildValidatedTemplates();
    let baselineTimestamps = {};
    if (baselinePath && fs.existsSync(baselinePath)) {
      baselineTimestamps = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    }

    const timestampTag = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(DEFAULT_BACKUP_ROOT, `phase7_migration_${timestampTag}`);
    const plan = {
      database: actualDb,
      mode: execute ? 'EXECUTE' : 'DRY_RUN',
      plannedBackupDir: backupDir,
      documentationServices: [],
      siteSettings: null,
      conflictsDetected: 0,
      otherCollectionsUntouched: [
        'countries',
        'visas',
        'applications',
        'applicationdrafts',
        'payments',
        'users',
        'documents',
        'documentationrequests',
        'dummyticketservices',
        'dummyticketrequests'
      ]
    };

    const existingTargetDocs = [];
    const postUpdatedAtBySlug = {};
    const pendingUpdates = [];

    for (const slug of TARGET_SLUGS) {
      const existing = await docCol.findOne({ slug });
      if (!existing) {
        plan.documentationServices.push({ slug, action: 'SKIP_NOT_FOUND' });
        continue;
      }
      existingTargetDocs.push(existing);

      const liveIso = existing.updatedAt ? new Date(existing.updatedAt).toISOString() : '';
      if (baselineTimestamps[slug] && liveIso && baselineTimestamps[slug] !== liveIso) {
        plan.conflictsDetected++;
        plan.documentationServices.push({
          slug,
          _id: existing._id.toString(),
          action: 'CONFLICT_INTERVENING_EDIT',
          expectedUpdatedAt: baselineTimestamps[slug],
          liveUpdatedAt: liveIso
        });
        continue;
      }

      if (Number(existing.configVersion || 1) >= 2) {
        plan.documentationServices.push({
          slug,
          _id: existing._id.toString(),
          action: 'NO_OP_ALREADY_V2',
          configVersion: existing.configVersion
        });
        continue;
      }

      if (hasCustomPhase7Overrides(existing)) {
        plan.conflictsDetected++;
        plan.documentationServices.push({
          slug,
          _id: existing._id.toString(),
          action: 'CONFLICT_CUSTOM_FIELDS_PRESENT',
          liveUpdatedAt: liveIso
        });
        continue;
      }

      const { tpl, normalizedReqs } = validatedTemplates[slug];
      const now = new Date();
      const updateFields = {
        sections: tpl.sections || [],
        requirements: normalizedReqs,
        requiredDocuments: normalizedReqs.map((r) => r.title),
        faqs: Array.isArray(existing.faqs) && existing.faqs.length > 0 ? existing.faqs : (tpl.faqs || []),
        eligibilityNotes: Array.isArray(existing.eligibilityNotes) && existing.eligibilityNotes.length > 0 ? existing.eligibilityNotes : (tpl.eligibilityNotes || []),
        disclaimers: Array.isArray(existing.disclaimers) && existing.disclaimers.length > 0 ? existing.disclaimers : (tpl.disclaimers || []),
        sensitiveDataNotice: existing.sensitiveDataNotice || tpl.sensitiveDataNotice || '',
        deliverablesHeader: existing.deliverablesHeader || tpl.deliverablesHeader || 'What NimuFly prepares for you',
        deliverables: Array.isArray(existing.deliverables) && existing.deliverables.length > 0 ? existing.deliverables : (tpl.deliverables || []),
        isComingSoon: slug === 'gst',
        isActive: slug === 'gst' ? false : existing.isActive,
        configVersion: 2,
        configPublishedAt: now,
        lastEditedBy: 'migration-phase7',
        updatedAt: now
      };

      pendingUpdates.push({ existing, slug, updateFields, normalizedReqs, now });
      plan.documentationServices.push({
        slug,
        _id: existing._id.toString(),
        action: execute ? 'UPDATED_TO_V2' : 'WOULD_UPDATE_TO_V2',
        liveUpdatedAt: liveIso,
        preservedPricing: {
          governmentFee: existing.governmentFee,
          serviceFee: existing.serviceFee,
          additionalCharges: existing.additionalCharges || 0
        },
        preservedIsActive: slug === 'gst' ? false : existing.isActive,
        newFieldCount: normalizedReqs.length
      });
    }

    const existingCols = (await db.listCollections({ name: 'sitesettings' }).toArray()).map((c) => c.name);
    const settingsExists = existingCols.includes('sitesettings');
    const existingSettingsDoc = settingsExists ? await settingsCol.findOne({ key: 'default' }) : null;
    const settingsIndexes = settingsExists ? await settingsCol.indexes() : [];
    const hasKeyIndex = settingsIndexes.some((idx) => idx.key?.key === 1 && idx.unique);

    if (!existingSettingsDoc) {
      plan.siteSettings = {
        action: execute ? 'CREATED_DEFAULT_AND_INDEX' : 'WOULD_CREATE_SITESETTINGS_DEFAULT_AND_INDEX',
        collectionExists: settingsExists,
        keyIndexExists: hasKeyIndex
      };
    } else {
      plan.siteSettings = {
        action: 'NO_OP_ALREADY_EXISTS',
        collectionExists: settingsExists,
        keyIndexExists: hasKeyIndex
      };
    }

    if (execute) {
      // 1. Write Timestamped BSON Extended JSON Backup BEFORE modifying Atlas
      fs.mkdirSync(backupDir, { recursive: true });
      fs.writeFileSync(
        path.join(backupDir, 'documentationservices_backup.ejson'),
        EJSON.stringify(existingTargetDocs, null, 2, { relaxed: false }),
        'utf8'
      );
      if (existingSettingsDoc) {
        fs.writeFileSync(
          path.join(backupDir, 'sitesettings_backup.ejson'),
          EJSON.stringify(existingSettingsDoc, null, 2, { relaxed: false }),
          'utf8'
        );
      }

      // 2. Apply non-conflicting documentationservices upgrades
      for (const item of pendingUpdates) {
        await docCol.updateOne(
          { _id: item.existing._id, slug: item.slug, configVersion: { $ne: 2 } },
          {
            $set: item.updateFields,
            $push: {
              configHistory: {
                version: 2,
                updatedAt: item.now,
                updatedBy: 'migration-phase7',
                summary: 'Phase 7 dynamic requirements & conditional configuration upgrade',
                fieldCount: item.normalizedReqs.length
              }
            }
          }
        );
        postUpdatedAtBySlug[item.slug] = item.now.toISOString();
      }

      // 3. Create sitesettings collection, key_1 unique index, and default doc if absent
      let siteSettingsCreated = false;
      let siteSettingsUpdatedAt = '';
      if (!settingsExists) {
        await db.createCollection('sitesettings');
      }
      if (!hasKeyIndex) {
        await settingsCol.createIndex({ key: 1 }, { unique: true, name: 'key_1' });
      }
      if (!existingSettingsDoc) {
        const sNow = new Date();
        await settingsCol.insertOne({
          key: 'default',
          businessInfo: { ...DEFAULT_BUSINESS_INFO },
          legalPolicies: {
            privacyPolicy: { draft: { ...DEFAULT_LEGAL_POLICIES.privacyPolicy, updatedAt: sNow }, published: null },
            termsAndConditions: { draft: { ...DEFAULT_LEGAL_POLICIES.termsAndConditions, updatedAt: sNow }, published: null },
            refundPolicy: { draft: { ...DEFAULT_LEGAL_POLICIES.refundPolicy, updatedAt: sNow }, published: null },
            disclaimer: { draft: { ...DEFAULT_LEGAL_POLICIES.disclaimer, updatedAt: sNow }, published: null }
          },
          updatedBy: 'migration-phase7',
          createdAt: sNow,
          updatedAt: sNow
        });
        siteSettingsCreated = true;
        siteSettingsUpdatedAt = sNow.toISOString();
      }

      const receipt = {
        executedAt: new Date().toISOString(),
        database: actualDb,
        postUpdatedAtBySlug,
        siteSettingsCreated,
        siteSettingsUpdatedAt
      };
      fs.writeFileSync(path.join(backupDir, 'migration_receipt.json'), JSON.stringify(receipt, null, 2), 'utf8');
      plan.backupWritten = backupDir;
    }

    return plan;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = parseArgs(process.argv.slice(2));
  runPhase7Migration(args)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration error:', err.message);
      process.exit(1);
    });
}
