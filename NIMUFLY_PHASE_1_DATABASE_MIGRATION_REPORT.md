# NimuFly — Non-Destructive Online MongoDB Atlas Index Migration Report

**Date:** December 9, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa` (`main` @ `c9106e4`, uncommitted Phase 0 + Phase 1 + Phase 1.1 + migration updates)  
**Target Cluster / Database:** MongoDB Atlas `8.0.40-patch-1d3ae863dea` (`atlas-tvcp7g-shard-0`, database `test`)  
**Migration Scope:** User-approved non-destructive online index migration without full DB backup or Render maintenance downtime (user accepted residual risk; zero existing documents modified/deleted).  

---

## 1. Executive Summary

The non-destructive online MongoDB Atlas index migration executed cleanly on **`test`** (`MIGRATE_EXIT=0`, `mode: "EXECUTED"`), completing **6 of 6 planned index operations** with **0 deferred operations**, **0 record modifications**, and **0 interruptions to live uniqueness enforcement**:

- **Zero-Gap Email Index Replacement (`users.email_unique_sparse_v2`):** Confirmed MongoDB `8.0.40-patch-1d3ae863dea` allows coexisting sparse (`email_unique_sparse_v2`) and legacy non-sparse (`email_1`) unique indexes on `{ email: 1 }` with distinct names. Created and verified `email_unique_sparse_v2` **first**, and dropped legacy `email_1` **only after live verification succeeded**. Updated [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) schema index metadata to match `email_unique_sparse_v2` identically.
- **All Supporting Phase 1/1.1 Indexes Created & Verified Individually:** Created `users.canonicalPhone_1`, `applications.customer_1_checkoutSessionId_1`, `verificationcodes.target_1_type_1_lastSentAt_-1`, `verificationcodes.target_1_type_1_purpose_1_checkoutSessionId_1`, and `documents.stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1`.
- **Re-run Idempotency & Integrity Verified:** Post-migration dry-run reported **6 / 6 `NO_OP`** with identical pre/post collection counts (`users: 10`, `applications: 0`, `documents: 9`, `verificationcodes: 0`, `payments: 87`).

---

## 2. Pre-Migration Compatibility Audit (Read-Only Live State)

- **MongoDB Version:** `8.0.40-patch-1d3ae863dea` (replica set `atlas-tvcp7g-shard-0`, 3 hosts)
- **Database & Roles:** `test` (`atlasAdmin` on `admin`), active connections `9–10`
- **Deployed Backend Health Probed During Audit:** `https://mrvisa.onrender.com/api/v1/health` -> HTTP `200` (`status: "UP"`, `uptime: "74886s"`, `database.connected: true`)
- **Pre-Migration Conflict Metrics (Zero PII):**
  - `users` (`10`): `missingEmailCount: 0`, `nullEmailCount: 0`, `emptyEmailCount: 0`, `duplicateEmailGroupCount: 0`, `verifiedPhoneCount: 0`, `invalidVerifiedPhoneCount: 0`, `verifiedMissingCanonicalCount: 0`, `duplicateVerifiedCanonicalGroupCount: 0`, `unverifiedOrRawPhoneDupGroups: 1`.
  - `applications` (`0`): `appsMissingCheckoutId: 0`, `dupActiveCustomerCheckoutCount: 0`.
  - `verificationcodes` (`0`): `expiredActiveOtpCount: 0`, `finalizingOtpCount: 0`, `dupActiveOtpContextCount: 0`.
  - `documents` (`9`): `withApp: 0`, `stagedNoApp: 9`.
  - `payments` (`87`): `PENDING: 87` (`MOCK: 81`, `RAZORPAY: 6`; read-only details in Section 7).

---

## 3. Backup, Residual Risk Acceptance & Recovery Preservation

- **Local Source Backup Outside Repo:** Saved `284` workspace files, `git_status.txt`, and `git_diff_head.patch` to `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_migration_backup_20261209_000503`.
- **Original Index Definitions & Online Migration Artifacts Outside Repo:** Saved pre/post index definitions and operation logs to `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_online_migration\atlas_index_migration_dry_run_*.json` and `atlas_index_migration_executed_*.json`.
- **Full DB Backup & Active Writer Disclosure:** Consistent with your revised instructions, no `mongodump`, Atlas paid backup, or Render suspension was performed (`fullDbBackupVerified: false`, `activeWritersPaused: false`, `acceptOnlineIndexRisk: true`). [migratePhase1Indexes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/migratePhase1Indexes.js) records these booleans transparently rather than bypassing or falsifying safety status.
- **Rollback Procedure:** Original index definitions are preserved in the JSON artifacts above; rollback commands restore legacy `email_1` *before* dropping `email_unique_sparse_v2` (if no email-less user exists) and drop individual added indexes non-destructively.

---

## 4. Executed Migration Operations & Compatibility Review

All operations ran via `node src/scripts/migratePhase1Indexes.js --execute --accept-online-index-risk --expected-db=test --log-dir="C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_online_migration"`:

| Collection | Index / Operation | Result | Compatibility With Deployed `HEAD` (`c9106e4`) & Limitations |
| :--- | :--- | :---: | :--- |
| **`users`** | Create `email_unique_sparse_v2` (`{ email: 1 }`, `unique: true, sparse: true`), verify live index, then drop legacy `email_1` | **VERIFIED_ZERO_GAP_REPLACED** | **Compatible with `HEAD`:** `HEAD` enforces non-empty unique lowercase emails; uniqueness remained unbroken throughout migration. Enables multiple email-less phone customers once updated backend deploys. |
| **`users`** | Create `canonicalPhone_1` (`{ canonicalPhone: 1 }`, `unique: true`, `partialFilterExpression: { isPhoneVerified: true, canonicalPhone: { $type: 'string', $gt: '' } }`) | **VERIFIED** | **Compatible, Deferred Enforcement Until Deploy:** `HEAD` does not populate `canonicalPhone` in `VerificationService.verifyOtp`; DB uniqueness for verified phones applies once updated backend is deployed (any phones verified under `HEAD` before deploy will need canonical backfill). |
| **`applications`** | Create `customer_1_checkoutSessionId_1` (`{ customer: 1, checkoutSessionId: 1 }`, `unique: true`, `partialFilterExpression: { checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }`) | **VERIFIED** | **Compatible, Deferred Enforcement Until Deploy:** `HEAD` omits `checkoutSessionId`; `checkoutSessionId_1` and `referenceNumber_1` preserved. Idempotency enforcement activates once Phase 1.1 backend deploys. |
| **`verificationcodes`** | Create `target_1_type_1_lastSentAt_-1` (`{ target: 1, type: 1, lastSentAt: -1 }`) | **VERIFIED** | **Fully Compatible:** Pure query index accelerating cooldown lookups; `expiresAt_1` (`7200s`) TTL preserved. |
| **`verificationcodes`** | Create `target_1_type_1_purpose_1_checkoutSessionId_1` (`{ target: 1, type: 1, purpose: 1, checkoutSessionId: 1 }`, `unique: true`, `partialFilterExpression: { status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] } }`) | **VERIFIED** | **Compatible With Limitation:** `HEAD` upserts `{ target, type }` without `purpose`/`checkoutSessionId` (at most 1 doc per `(target, type)`). Context isolation activates on Phase 1.1 backend deploy. |
| **`documents`** | Create `stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1` | **VERIFIED** | **Fully Compatible:** Non-unique lookup index; `storageKey_1` (`unique: true`) preserved cleanly. |

**Deferred Operations:** **0** (all 6 operations were verified compatible online and executed safely).

---

## 5. Data Compatibility Changes & Post-Migration Live Index Verification

- **Database Records Modified:** **0** across all collections (`users: 10`, `applications: 0`, `documents: 9`, `verificationcodes: 0`, `payments: 87`, `refreshtokens: 0`).
- **Schema Alignment Updated:** Updated [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) so `email_unique_sparse_v2` (`{ name: 'email_unique_sparse_v2', unique: true, sparse: true }`) matches the live Atlas index definition cleanly alongside `canonicalPhone_1`.
- **Verified Live Post-Migration Indexes (`migratePhase1Indexes.js --expected-db=test` dry-run re-check):**
  - `users`: `_id_`, `phone_1`, `role_1`, `isActive_1`, `isEmailVerified_1`, `googleId_1` (`unique, sparse`), `isPhoneVerified_1`, **`email_unique_sparse_v2`** (`key: { email: 1 }, unique: true, sparse: true`), **`canonicalPhone_1`** (`key: { canonicalPhone: 1 }, unique: true, partialFilterExpression: { isPhoneVerified: true, canonicalPhone: { $type: "string", $gt: "" } }`). Legacy `email_1` confirmed removed.
  - `applications`: retained all 14 prior indexes (`referenceNumber_1`, `checkoutSessionId_1`, etc.) + **`customer_1_checkoutSessionId_1`** (`unique: true, partialFilterExpression: { checkoutSessionId: { $type: "string", $gt: "" }, isDeleted: false }`).
  - `verificationcodes`: retained all 7 prior indexes (`expiresAt_1` TTL `7200`, etc.) + **`target_1_type_1_lastSentAt_-1`** + **`target_1_type_1_purpose_1_checkoutSessionId_1`** (`unique: true, partialFilterExpression: { status: { $in: ["PENDING", "VERIFIED", "FINALIZING"] } }`).
  - `documents`: retained all 9 prior indexes (`storageKey_1` `unique`, etc.) + **`stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1`**.
  - Rerun check confirmed all **6 / 6 planned actions report `NO_OP`**.

---

## 6. Historical Payment Record Investigation (Read-Only Aggregate Findings)

| Metric | Count / Breakdown | Observation |
| :--- | :---: | :--- |
| **Total `payments`** | **87** | Unmodified (`0` edited/deleted; Razorpay API not contacted). |
| **Application Reference State** | Existing: **0** / Missing: **87** / Null: **0** | All 87 `application` IDs reference deleted/absent application documents. |
| **Provider / Stage / Status** | `MOCK`: **81**, `RAZORPAY`: **6** / `UNSET`: **66**, `GOVERNMENT_FEE`: **21** / `PENDING`: **87** | Test/pending historical rows only (`0` settled payments); safe to retain untouched. |

---

## 7. Regression, Lint & Build Verification (Isolated Offline Suites)

*Important Scope Distinction:* Live Atlas indexes above were verified directly on MongoDB `8.0.40-patch-1d3ae863dea`. Functional security and concurrency tests below executed against isolated in-memory mocks (`mongoose.connection.readyState === 0`), not live production traffic.

| Check | Command | Result | Notes |
| :--- | :--- | :---: | :--- |
| **Phase 1 & 1.1 Security + Migration Suite** | `node backend/src/scripts/verifyPhase1Security.js` | **62 PASSED, 0 FAILED** | Covers `email_unique_sparse_v2` online flow, `canonicalizeVerifiedPhone`, expired/stale OTP lock recovery, context upload isolation, and `readyState === 0`. |
| **Phase 0 Regression Suite** | `node backend/src/scripts/verifyPhase0Regressions.js` | **39 PASSED, 0 FAILED** | Offline admin auth routing, refresh coalescing, `VisaFilterBar`, phone parity. |
| **Validation Suite** | `node backend/src/scripts/testFlow.js` | **105 PASSED, 0 FAILED** | Shared FE/BE email, phone, name, date, and Joi validation. |
| **CORS Security Suite** | `node backend/src/scripts/verifyCorsSecurity.js` | **25 PASSED, 0 FAILED** | HTTP origin & preflight enforcement. |
| **Static Lint** | `npm run lint` | **0 errors, 255 warnings** | `oxlint` across `246` files. |
| **Production Build** | `npm run build` | **PASSED (1.34s)** | Vite `8.3.0`, `1,965` modules (`dist/`). |

**Total Offline Assertions Passed:** **231 / 231 (0 failed)**.

---

## 8. Infrastructure Integrity & Remaining Production Limitations

- **Infrastructure Unchanged Beyond Approved Indexes:** Zero DB documents modified/deleted, zero R2 operations, zero `.env*` changes, zero seed runs, zero Git commits/pushes/deploys, and `autoIndex: false` remains active in [database.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/database.js#L12-L18).
- **Remaining Production Limitations Before Full Launch (Out of Scope for Migration):**
  1. Deployed Render backend still runs legacy `HEAD` (`c9106e4`); Phase 0 + 1 + 1.1 security controls, passwordless account provisioning, `canonicalPhone` writes, `checkoutSessionId` idempotency, and OTP context binding take effect only once reviewed, committed, and deployed (if any phones verify on `HEAD` prior to deploy, run a quick backfill before cutover).
  2. Live SMS (`TWILIO_*` / `FAST2SMS_API_KEY`), Email (`RESEND_API_KEY`), Google OAuth Client IDs, Razorpay Test Mode browser E2E, and Phase 2 UI features (Visa PDF issuance/download UI, Action Required upload UI, Contact/Documentation/Dummy Ticket payments, zero-fee handling) remain pending.

---

## 9. Final Verdict

**DATABASE MIGRATION COMPLETE — READY FOR PHASE 2 DEVELOPMENT.**
