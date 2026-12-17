/**
 * Narrowly Scoped Additive Atlas Migration: ApplicationDraft Collection & Indexes (Phase 6C.3)
 *
 * SAFETY:
 * - Defaults strictly to READ-ONLY DRY-RUN mode (`--dry-run`; zero DB mutations).
 * - Requires `--execute` AND `--expected-db=<dbName>` (e.g. `test`) for any mutation.
 * - Creates ONLY the new `applicationdrafts` collection and its four indexes.
 * - Does NOT modify existing collections, drop any indexes, or execute Stage C.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const PHASE_6C3_DRAFT_COLLECTION = 'applicationdrafts';

export const PHASE_6C3_DRAFT_INDEXES = [
  {
    collection: PHASE_6C3_DRAFT_COLLECTION,
    name: 'draftKey_1',
    key: { draftKey: 1 },
    options: { unique: true, name: 'draftKey_1' },
    rationale: 'Unique server-issued draft lookup identifier'
  },
  {
    collection: PHASE_6C3_DRAFT_COLLECTION,
    name: 'customer_1_visaSlug_1_status_1_updatedAt_-1',
    key: { customer: 1, visaSlug: 1, status: 1, updatedAt: -1 },
    options: { name: 'customer_1_visaSlug_1_status_1_updatedAt_-1' },
    rationale: 'Authenticated customer active visa draft lookup'
  },
  {
    collection: PHASE_6C3_DRAFT_COLLECTION,
    name: 'guestTokenHash_1_visaSlug_1_status_1',
    key: { guestTokenHash: 1, visaSlug: 1, status: 1 },
    options: {
      name: 'guestTokenHash_1_visaSlug_1_status_1',
      partialFilterExpression: { guestTokenHash: { $type: 'string', $gt: '' } }
    },
    rationale: 'HttpOnly guest draft cookie lookup without null-key collisions'
  },
  {
    collection: PHASE_6C3_DRAFT_COLLECTION,
    name: 'expiresAt_1',
    key: { expiresAt: 1 },
    options: { expireAfterSeconds: 0, name: 'expiresAt_1' },
    rationale: 'Automatic 24-hour inactivity expiry cleanup for abandoned drafts'
  }
];

function parseCliArgs(argv = []) {
  const execute = argv.includes('--execute');
  const expectedDbArg = argv.find((a) => a.startsWith('--expected-db='));
  const expectedDb = expectedDbArg ? expectedDbArg.split('=')[1].trim() : '';
  return { execute, expectedDb };
}

function stableKeySig(key = {}) {
  return JSON.stringify(Object.entries(key));
}

function optionsMatch(existing, desired) {
  if (!existing) return false;
  if (Boolean(existing.unique) !== Boolean(desired.options?.unique)) return false;
  if (
    desired.options?.expireAfterSeconds !== undefined &&
    existing.expireAfterSeconds !== desired.options.expireAfterSeconds
  ) {
    return false;
  }
  if (desired.options?.partialFilterExpression) {
    if (
      JSON.stringify(existing.partialFilterExpression || {}) !==
      JSON.stringify(desired.options.partialFilterExpression)
    ) {
      return false;
    }
  }
  return stableKeySig(existing.key) === stableKeySig(desired.key);
}

export async function runPhase6c3DraftMigration({ execute = false, expectedDb = '' } = {}) {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    serverSelectionTimeoutMS: 10000
  });

  try {
    const db = mongoose.connection.db;
    const actualDbName = db.databaseName;

    if (execute) {
      if (!expectedDb) {
        throw new Error('--expected-db=<name> is required when passing --execute.');
      }
      if (actualDbName !== expectedDb) {
        throw new Error(`Database mismatch: connected to "${actualDbName}", expected "${expectedDb}". Aborting.`);
      }
    }

    const existingCollections = (await db.listCollections({ name: PHASE_6C3_DRAFT_COLLECTION }).toArray()).map(
      (c) => c.name
    );
    const collectionExists = existingCollections.includes(PHASE_6C3_DRAFT_COLLECTION);

    let existingIndexes = [];
    if (collectionExists) {
      existingIndexes = await db.collection(PHASE_6C3_DRAFT_COLLECTION).indexes();
    }

    const plan = [];
    if (!collectionExists) {
      plan.push({
        operation: 'CREATE_COLLECTION',
        collection: PHASE_6C3_DRAFT_COLLECTION,
        action: execute ? 'EXECUTED' : 'DRY_RUN_PLANNED'
      });
      if (execute) {
        await db.createCollection(PHASE_6C3_DRAFT_COLLECTION);
      }
    } else {
      plan.push({
        operation: 'COLLECTION_EXISTS',
        collection: PHASE_6C3_DRAFT_COLLECTION,
        action: 'NO_OP'
      });
    }

    for (const idxSpec of PHASE_6C3_DRAFT_INDEXES) {
      const current = existingIndexes.find((ix) => ix.name === idxSpec.name);
      if (current) {
        if (optionsMatch(current, idxSpec)) {
          plan.push({ operation: 'INDEX', name: idxSpec.name, action: 'NO_OP' });
        } else {
          throw new Error(`Conflict: existing index "${idxSpec.name}" options do not match expected Phase 6C.3 definition.`);
        }
      } else {
        if (execute) {
          await db.collection(PHASE_6C3_DRAFT_COLLECTION).createIndex(idxSpec.key, idxSpec.options);
        }
        plan.push({
          operation: 'CREATE_INDEX',
          name: idxSpec.name,
          key: idxSpec.key,
          options: idxSpec.options,
          action: execute ? 'EXECUTED' : 'DRY_RUN_PLANNED'
        });
      }
    }

    const finalIndexes = collectionExists || execute
      ? (await db.collection(PHASE_6C3_DRAFT_COLLECTION).indexes()).map((i) => ({
          name: i.name,
          key: i.key,
          unique: Boolean(i.unique),
          expireAfterSeconds: i.expireAfterSeconds,
          partialFilterExpression: i.partialFilterExpression
        }))
      : [];

    return {
      database: actualDbName,
      execute,
      collectionExistsBefore: collectionExists,
      plan,
      finalIndexes
    };
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { execute, expectedDb } = parseCliArgs(process.argv.slice(2));
  runPhase6c3DraftMigration({ execute, expectedDb })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error('Phase 6C.3 Draft migration failed:', err.message);
      process.exit(1);
    });
}

export default runPhase6c3DraftMigration;
