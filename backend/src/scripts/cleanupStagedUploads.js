/**
 * Controlled Staged Upload Cleanup Utility
 *
 * Defaults to DRY-RUN mode (read-only) to prevent accidental deletions on shared resources.
 * Pass `--execute` ONLY with explicit operational approval to delete expired unclaimed staged documents.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { Document } from '../models/Document.js';
import { ApplicationDraft } from '../models/ApplicationDraft.js';
import { storageService } from '../services/storage.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function runCleanup() {
  const execute = process.argv.includes('--execute');
  const now = new Date();

  console.log(`\n=== NimuFly Expired Staged Upload Cleanup (${execute ? 'EXECUTE MODE' : 'DRY-RUN MODE'}) ===`);
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });

  try {
    const expiredQuery = {
      application: null,
      documentationRequest: null,
      dummyTicketRequest: null,
      hotelRequest: null,
      isDeleted: false,
      stagingExpiresAt: { $ne: null, $lte: now }
    };

    // Never delete staged documents still referenced by an active non-expired ApplicationDraft
    const activeDrafts = await ApplicationDraft.find({
      status: 'ACTIVE',
      expiresAt: { $gt: now }
    }).select('travellers sharedDocs travellerOcrMap');

    const protectedKeys = new Set();
    for (const draft of activeDrafts) {
      for (const trav of draft.travellers || []) {
        for (const meta of Object.values(trav?.docs || {})) {
          if (meta?.storageKey) protectedKeys.add(meta.storageKey);
        }
      }
      for (const meta of Object.values(draft.sharedDocs || {})) {
        if (meta?.storageKey) protectedKeys.add(meta.storageKey);
      }
      for (const ocr of Object.values(draft.travellerOcrMap || {})) {
        for (const field of ['ocrUploadedDoc', 'ocrBackUploadedDoc', 'passportPhotoDoc']) {
          if (ocr?.[field]?.storageKey) protectedKeys.add(ocr[field].storageKey);
        }
      }
    }

    const expiredDocs = await Document.find(expiredQuery).select('_id storageKey documentType stagingExpiresAt createdAt');
    const purgeCandidates = expiredDocs.filter((doc) => !doc.storageKey || !protectedKeys.has(doc.storageKey));
    console.log(`Found ${purgeCandidates.length} expired unclaimed staged document(s) safe to remove (${expiredDocs.length - purgeCandidates.length} retained for active drafts).`);

    if (!execute) {
      console.log('Dry-run complete. Re-run with --execute to purge expired orphaned objects.');
      return;
    }

    let cleaned = 0;
    for (const doc of purgeCandidates) {
      if (doc.storageKey) {
        try {
          await storageService.deleteFile(doc.storageKey);
        } catch (err) {
          console.warn(`Skipped DB soft-delete for ${doc._id}: R2 deletion failed (${err.message})`);
          continue;
        }
      }
      await Document.findByIdAndUpdate(doc._id, {
        $set: { isDeleted: true, stagingSessionHash: '', checkoutSessionId: '' }
      });
      cleaned += 1;
    }

    console.log(`Cleanup completed: ${cleaned} expired staged record(s) removed.`);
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
