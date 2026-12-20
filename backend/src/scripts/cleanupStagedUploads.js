/**
 * Controlled Staged Upload Cleanup Utility
 *
 * Defaults to DRY-RUN mode (read-only) to prevent accidental deletions on shared resources.
 * Pass `--execute` ONLY with explicit operational approval to delete expired unclaimed staged documents.
 *
 * NOTE: Do NOT add a MongoDB TTL index on `Document.stagingExpiresAt` — deleting document metadata
 * before deleting its corresponding R2 object would create permanent orphaned storage objects.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { Document } from '../models/Document.js';
import { ApplicationDraft } from '../models/ApplicationDraft.js';
import { Application } from '../models/Application.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { storageService } from '../services/storage.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function recordProtectedMeta(meta, protectedKeys, protectedIds) {
  if (!meta || typeof meta !== 'object') return;
  if (meta.storageKey) protectedKeys.add(String(meta.storageKey).trim());
  const docId = meta.documentId || meta._id || meta.id;
  if (docId) protectedIds.add(String(docId).trim());
}

export async function cleanupExpiredStagedUploads({
  execute = false,
  now = new Date(),
  models = { Document, ApplicationDraft, Application, DocumentationRequest },
  storage = storageService,
  log = console
} = {}) {
  const DocumentModel = models.Document;
  const ApplicationDraftModel = models.ApplicationDraft;
  const ApplicationModel = models.Application;
  const DocumentationRequestModel = models.DocumentationRequest;

  const expiredQuery = {
    application: null,
    documentationRequest: null,
    dummyTicketRequest: null,
    hotelRequest: null,
    isDeleted: false,
    stagingExpiresAt: { $ne: null, $lte: now }
  };

  // Never delete staged documents still referenced by an active non-expired ApplicationDraft
  const protectedDraftKeys = new Set();
  const protectedDraftIds = new Set();
  const activeDrafts = await ApplicationDraftModel.find({
    status: 'ACTIVE',
    expiresAt: { $gt: now }
  }).select('travellers sharedDocs travellerOcrMap uploadedDocuments checkoutSessionId');

  for (const draft of activeDrafts || []) {
    for (const trav of draft.travellers || []) {
      for (const meta of Object.values(trav?.docs || {})) {
        recordProtectedMeta(meta, protectedDraftKeys, protectedDraftIds);
      }
    }
    for (const meta of Object.values(draft.sharedDocs || {})) {
      recordProtectedMeta(meta, protectedDraftKeys, protectedDraftIds);
    }
    for (const meta of Object.values(draft.uploadedDocuments || {})) {
      recordProtectedMeta(meta, protectedDraftKeys, protectedDraftIds);
    }
    for (const ocr of Object.values(draft.travellerOcrMap || {})) {
      for (const field of ['ocrUploadedDoc', 'ocrBackUploadedDoc', 'passportPhotoDoc']) {
        recordProtectedMeta(ocr?.[field], protectedDraftKeys, protectedDraftIds);
      }
    }
  }

  // Defensive cross-check: never delete any object still referenced by a finalized DocumentationRequest or Application
  const protectedRefKeys = new Set();
  const protectedRefIds = new Set();
  const protectedCheckoutSessionIds = new Set();

  if (DocumentationRequestModel) {
    const docRequests = await DocumentationRequestModel.find({ isDeleted: false }).select('documents deliverables checkoutSessionId status');
    for (const reqDoc of docRequests || []) {
      if (reqDoc.checkoutSessionId && String(reqDoc.status || '').toUpperCase() === 'PENDING_PAYMENT') {
        protectedCheckoutSessionIds.add(String(reqDoc.checkoutSessionId).trim());
      }
      for (const item of reqDoc.documents || []) {
        recordProtectedMeta(item, protectedRefKeys, protectedRefIds);
      }
      for (const item of reqDoc.deliverables || []) {
        recordProtectedMeta(item, protectedRefKeys, protectedRefIds);
      }
    }
  }

  if (ApplicationModel) {
    const applications = await ApplicationModel.find({ isDeleted: false }).select('passportOcr passportPhoto');
    for (const appDoc of applications || []) {
      for (const keyField of ['frontStorageKey', 'backStorageKey', 'photoStorageKey']) {
        const val = appDoc?.passportOcr?.[keyField];
        if (val) protectedRefKeys.add(String(val).trim());
      }
      if (appDoc?.passportPhoto?.storageKey) {
        protectedRefKeys.add(String(appDoc.passportPhoto.storageKey).trim());
      }
    }
  }

  const expiredDocs = await DocumentModel.find(expiredQuery).select(
    '_id storageKey documentType checkoutSessionId stagingExpiresAt createdAt'
  );

  const summary = {
    execute: Boolean(execute),
    scanned: expiredDocs.length,
    retainedActiveDraft: 0,
    retainedReferenced: 0,
    eligible: 0,
    skippedRace: 0,
    failedStorageDelete: 0,
    cleaned: 0
  };

  const purgeCandidates = [];
  for (const doc of expiredDocs) {
    const idStr = String(doc._id || '').trim();
    const keyStr = String(doc.storageKey || '').trim();
    const csIdStr = String(doc.checkoutSessionId || '').trim();
    if ((keyStr && protectedDraftKeys.has(keyStr)) || (idStr && protectedDraftIds.has(idStr))) {
      summary.retainedActiveDraft += 1;
      continue;
    }
    if (
      (keyStr && protectedRefKeys.has(keyStr)) ||
      (idStr && protectedRefIds.has(idStr)) ||
      (csIdStr && protectedCheckoutSessionIds.has(csIdStr))
    ) {
      summary.retainedReferenced += 1;
      continue;
    }
    purgeCandidates.push(doc);
  }

  summary.eligible = purgeCandidates.length;
  log.log(
    `Found ${summary.eligible} expired unclaimed staged document(s) safe to remove ` +
    `(${summary.retainedActiveDraft} retained for active drafts, ${summary.retainedReferenced} retained by finalized orders).`
  );

  if (!execute) {
    log.log('Dry-run complete. Re-run with --execute to purge expired orphaned objects.');
    return summary;
  }

  const CLEANUP_RESERVATION_TTL_MS = 15 * 60 * 1000;
  const staleReservationCutoff = new Date(now.getTime() - CLEANUP_RESERVATION_TTL_MS);

  const unclaimedGuard = (docId) => ({
    _id: docId,
    application: null,
    documentationRequest: null,
    dummyTicketRequest: null,
    hotelRequest: null,
    isDeleted: false,
    stagingExpiresAt: { $ne: null, $lte: now }
  });

  for (const doc of purgeCandidates) {
    // Atomically reserve the staged document BEFORE touching R2 so concurrent claim queries exclude it.
    // MongoDB and R2 are separate systems; if the process crashes after R2 deletion, the reservation
    // expires after 15 minutes so the next run can safely finish idempotent cleanup.
    const reserved = await DocumentModel.findOneAndUpdate(
      {
        ...unclaimedGuard(doc._id),
        $or: [
          { cleanupReservedAt: null },
          { cleanupReservedAt: { $exists: false } },
          { cleanupReservedAt: { $lte: staleReservationCutoff } }
        ]
      },
      { $set: { cleanupReservedAt: now } },
      { new: true }
    );
    if (!reserved) {
      summary.skippedRace += 1;
      continue;
    }

    const targetKey = reserved.storageKey || doc.storageKey;
    if (targetKey) {
      try {
        await storage.deleteFile(targetKey);
      } catch (err) {
        // Release reservation on R2 failure so this record remains eligible for safe retry.
        await DocumentModel.findOneAndUpdate(
          { _id: doc._id, isDeleted: false },
          { $set: { cleanupReservedAt: null } }
        ).catch(() => {});
        summary.failedStorageDelete += 1;
        log.warn(`Skipped DB soft-delete for ${doc._id}: R2 deletion failed (${err.message}); reservation released for retry.`);
        continue;
      }
    }

    // Atomically soft-delete only if still unclaimed, expired & reserved (idempotent on retries)
    const updated = await DocumentModel.findOneAndUpdate(
      { ...unclaimedGuard(doc._id), cleanupReservedAt: now },
      { $set: { isDeleted: true, stagingSessionHash: '', checkoutSessionId: '', cleanupReservedAt: null } },
      { new: true }
    );
    if (!updated) {
      summary.skippedRace += 1;
      continue;
    }
    summary.cleaned += 1;
  }

  log.log(
    `Cleanup completed: ${summary.cleaned} removed, ${summary.failedStorageDelete} deferred (R2 retry), ` +
    `${summary.skippedRace} skipped (concurrent claim/change).`
  );
  return summary;
}

async function runCleanup() {
  const execute = process.argv.includes('--execute');
  const expectedDbArg = process.argv.find((arg) => arg.startsWith('--expected-db='));
  const expectedDb = expectedDbArg ? expectedDbArg.split('=')[1]?.trim() : '';

  console.log(`\n=== NimuFly Expired Staged Upload Cleanup (${execute ? 'EXECUTE MODE' : 'DRY-RUN MODE'}) ===`);
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });

  try {
    const actualDb = mongoose.connection.name;
    if (expectedDb && actualDb !== expectedDb) {
      throw new Error(`Database mismatch: expected '${expectedDb}', connected to '${actualDb}'. Aborting cleanup.`);
    }
    await cleanupExpiredStagedUploads({ execute });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCleanup().catch((err) => {
    console.error('Cleanup failed:', err.message);
    process.exit(1);
  });
}

export default runCleanup;
