# NIMUFLY — DEPLOYMENT, DATABASE MIGRATION & ROLLBACK RUNBOOK

> [!CAUTION]
> **GATE 2 COMPLETE — GATE 3 BLOCKED ON DASHBOARD VERIFICATION & SEQUENCING APPROVAL:** MongoDB Atlas Stage A and Stage B migrations (`Gate 2`) are already completed and verified (`Stage A` & `Stage B` dry-runs return `NO_OP`). Git `HEAD` remains `c9106e4d80bc47898ab70a4401d212e53ebe204c`; **no staging, commit, push, or deployment has run** because live Render (`mrvisa`) / Vercel (`nimufly`) env settings cannot be verified without dashboard/CLI access and pushing to `main` triggers simultaneous auto-deploys (`vercel[bot]`).

---

## Gate 1 — Pre-Deployment Approval Checklist (Operator Verification)

1. Verify clean source backup exists outside Git:
   - `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6c_backup_20261211_2305` (`327` files, `LEAKS=0`; no `.env*`, no secrets, no customer documents, no `backend/uploads/`).
2. Review [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md) and verify staged file list before committing (`never stage .env*, *.xlsx, backend/uploads/, logs, or internal NIMUFLY_*.md security/runbook docs unless separately approved and sanitized`).
3. Verify Render Dashboard environment variables (`mrvisa`):
   - Confirm `NODE_ENV=production`, `MONGODB_URI` (existing Atlas DB `test`), `JWT_ACCESS_SECRET` (`>= 32` chars), `JWT_REFRESH_SECRET` (`>= 32` chars), `OTP_HMAC_SECRET` (`>= 32` chars), and `TRUST_PROXY=1`.
   - Confirm `CLIENT_URL` includes `https://nimufly.vercel.app` (first URL = primary email verification/reset domain), plus `https://nimufly.com,https://www.nimufly.com` as applicable.
   - Confirm live `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_PHONE_NUMBER` OR `FAST2SMS_API_KEY` (DLT-registered for India), `RESEND_API_KEY`, `EMAIL_FROM`, `GOOGLE_CLIENT_ID`, `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and Cloudflare R2 (`STORAGE_*`).
   - **Mandatory initial deployment requirement:** Set **`ENABLE_PASSPORT_OCR=false`** on Render Starter (`512 MB`) before triggering deployment (`environment.js` defaults `ENABLE_PASSPORT_OCR` to `true` when unset, and setting `OCR_MEMORY_BUDGET_MB=480` is **not** equivalent to disabling OCR).
4. Verify Vercel Dashboard environment variables (`nimufly`):
   - Confirm `VITE_DATA_SOURCE=api`, `VITE_API_BASE_URL=https://mrvisa.onrender.com/api/v1`, `VITE_GOOGLE_CLIENT_ID` (exact match to Render `GOOGLE_CLIENT_ID`), and **critically `VITE_RAZORPAY_KEY_ID`** (`rzp_test_...`, matching Render `RAZORPAY_KEY_ID` — missing from local `.env.production`).
5. **Gate 2 Status:** Already completed cleanly (`Stage A` & `Stage B` return `NO_OP`). Obtain operator approval + backend-first deployment coordination for **Gate 3** before committing or pushing.

---

## Gate 2 — Database Preparation (`Stages A & B` — COMPLETED & VERIFIED IN PHASE 6B)

> [!NOTE]
> **Gate 2 Completed (Dec 11, 2026):** Authorized Stage A (`16` indexes created, `3` empty collections created, `1` `NO_OP`) and Stage B (`refreshtokens.token_unique_sparse_v2` verified and `token_1` dropped) executed cleanly against Atlas `test`. Both `--stage=stage-a` and `--stage=stage-b` dry-runs now return `NO_OP`. Evidence stored at `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6b_migration_evidence_20261211_2250`. Proceed directly to Gate 3 once operator pre-deployment checks & backend-first sequencing are approved.

### Step 2.1: Fresh Read-Only Preflight
```powershell
node backend/src/scripts/migratePhase3And4Indexes.js --stage=all
```
- **Expected (Post-Phase 6B):** Exit code `0`, shows `17 NO_OP` (`Stage A`), `1 NO_OP` (`Stage B`, `Already swapped to token_unique_sparse_v2`), and `2 PLANNED_DROP_POST_CUTOVER` (`Stage C` blocked).
- **Pre-Flight & Cutover Evidence Recorded (`Phase 6B`):** All 7 sanitized JSON snapshots (`atlas_indexes_before.json`, `atlas_indexes_after.json`, `atlas_collection_counts_before.json`, `atlas_collection_counts_after.json`, `atlas_migration_preflight.json`, `atlas_migration_execution.json`, `atlas_migration_verification.json`) are stored outside Git at `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6b_migration_evidence_20261211_2250` (`fullDbBackupVerified: false`, `activeWritersPaused: false`). *(Earlier initial preflight dry-run snapshots prior to execution remain archived separately at `nimufly_phase6b_migration_evidence_20261211_223313`.)*
- **Stop Condition:** Any `OPTIONS_MISMATCH`, `BLOCKED_CONFLICT`, duplicate conflicting phone/session conflict, or non-zero exit code -> **STOP**.

### Step 2.2: Execute Stage A (Additive Online Indexes — Safe While Old Backend Runs)
```powershell
node backend/src/scripts/migratePhase3And4Indexes.js --stage=stage-a --execute --expected-db=test
```
- **Expected Indexes Created (`16`):**
  - `refreshtokens.tokenHash_1` (unique, partial `tokenHash: { $type: 'string', $gt: '' }`)
  - `refreshtokens.user_1_purpose_1_isRevoked_1`
  - `applications.status_1_governmentPaymentStatus_1_createdAt_-1`
  - `payments.application_1_paymentStage_1_status_1`
  - `payments.resourceType_1_documentationRequest_1_paymentStage_1_status_1`
  - `payments.resourceType_1_dummyTicketRequest_1_paymentStage_1_status_1`
  - `payments.resourceType_1_hotelRequest_1_paymentStage_1_status_1`
  - `documentationrequests`, `dummyticketrequests`, and `hotelrequests` (`customer_1_checkoutSessionId_1` partial unique `{ checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }` + `customer_1_createdAt_-1`)
  - `hotelservices.slug_1` (unique) & `contactrequests.referenceNumber_1` (unique) *(implicitly create missing empty collections)*
  - `verificationcodes.target_1_type_1_purpose_1_serviceType_1_checkoutSessionId_1` (partial unique `status: { $in: ['PENDING','VERIFIED','FINALIZING'] }`)
- **Rollback Caution (Do NOT Drop Automatically):** Dropping Stage A indexes is **NOT automatically safe** once the new backend runs (removing unique/partial indexes weakens checkout idempotency and OTP scoping and degrades queries to collection scans). Before dropping any Stage A index listed in `atlas_migration_preflight.json`, inspect live collection activity and obtain **explicit operator approval**.

### Step 2.3: Execute Stage B (Online RefreshToken Sparse Index Swap — Mandatory Before New Backend Deploy)
```powershell
node backend/src/scripts/migratePhase3And4Indexes.js --stage=stage-b --execute --expected-db=test
```
- **What Happens:** Creates sparse unique `refreshtokens.token_unique_sparse_v2` (`sparse: true, unique: true`), verifies uniqueness & `0` plaintext token conflicts, then drops legacy non-sparse `token_1` so new hashed logins (`tokenHash` without `token` field) do not fail with `E11000 token: null`.
- **Stop Condition:** If active plaintext `refreshtokens` (`token != null`) conflicts occur or `token_unique_sparse_v2` verification fails -> **STOP before touching Render/Git**.
- **Rollback Caution:** Reverting Stage B by creating `token_1` or dropping `token_unique_sparse_v2` is **NOT automatically safe** once hashed `tokenHash` rows (omitting `token`) exist; it would block logins with `E11000` (`{ token: null }`). Only consider reverting after separate explicit operator approval AND verified absence of hashed `tokenHash` records lacking `token`. **Any deletion or revocation of `refreshtokens` records always requires separate explicit operator approval first (never revoke or delete tokens automatically).**

---

## Gate 3 — Controlled Git Commit, Push & Deployment

> [!WARNING]
> Pushing to `main` (`git push`) will likely trigger automatic builds on Render (`mrvisa`) and Vercel (`nimufly`). **Verify Render/Vercel auto-deploy settings and confirm Gate 2 passed first!**

1. Stage strictly the production/config/manifest files from [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md) (check `git diff --cached --name-only` for zero secrets/`.xlsx`).
2. Commit and push to `main` (deploy Render backend **before** or cleanly alongside Vercel frontend; ensure `VITE_RAZORPAY_KEY_ID` is live in Vercel build).
3. Verify Render startup logs & health:
   - Check startup log confirms `MongoDB Connected`, `[SmsService]` live provider (`TWILIO` or `FAST2SMS`, not simulation), `[EmailService]` (`RESEND`), and `ENABLE_PASSPORT_OCR` mode.
   - `GET https://mrvisa.onrender.com/api/v1/health` -> HTTP `200`.
   - `GET https://mrvisa.onrender.com/api/v1/visas` & `countries` -> HTTP `200` (existing prices intact; `verified-flight-reservation` active; hotel inactive).
   - `GET https://nimufly.vercel.app/` -> renders updated copy (no mock reviews, no "Official Government Approved Portal") with HTTP `200` assets.

### Gate 3 Rollback Instructions
- **Backend Startup Crash:** Inspect Render logs (`MISSING ENV SECRET` or Docker build failure). Fix the misconfigured env var or push a narrowly scoped forward fix.
  - **CRITICAL Rollback Caution (Old Backend Is NOT Safe to Revert Automatically):** Reverting to the old backend image (`c9106e4`) is **NOT automatically safe** once deployed: `c9106e4` only reads plaintext `token` refresh tokens, lacks Phase 2–6B security/payment/pricingSnapshot guards, and can reject or corrupt post-upgrade sessions and service orders. Prefer a scoped forward fix; if an emergency downgrade is ever considered, stop, verify live records, and obtain **separate explicit operator approval** (never delete or revoke `refreshtokens` automatically).
- **OCR OOM / 5xx Memory Spikes:** **Do NOT roll back code** — immediately set **`ENABLE_PASSPORT_OCR=false`** on Render and restart web service; passport upload and manual entry continue working safely with zero ONNX RAM usage.

---

## Gate 4 — Controlled Integration Verification (`Shared Live Resources — Approval Per Step`)

Because shared Atlas, R2, and Razorpay Test Mode are used:
1. Configure `pricingUnit` (`PER_BOOKING` or `PER_PASSENGER`) on active flight package in `/admin/dummy-tickets` (`Admin` approval required).
2. Test in real browser (`https://nimufly.vercel.app`) using synthetic non-PII test data:
   - Email/password & Google OAuth login + `/account` reload + cross-origin cookie refresh + logout isolation vs Admin `/admin` login.
   - SMS OTP delivery (`+91` test number) & Verify-Email link (Resend live check).
   - Visa application submission -> Stage 1 `rzp_test_*` Checkout + webhook capture confirmation -> Admin review -> E-Visa PDF upload & Issuance -> Stage 2 `rzp_test_*` Checkout -> verified R2 signed PDF download.
   - Documentation service (e.g., IEC `₹500 + ₹1,499 = ₹1,999`) & Flight reservation `rzp_test_*` checkout + deliverable PDF download.
   - Observe Render Starter live `RSS` metrics (`/api/v1/admin/metrics`) for 10+ minutes; only consider enabling `ENABLE_PASSPORT_OCR=true` if baseline RSS + `278 MB` child peak stays comfortably below `440 MB` under load.

---

## Gate 5 — Post-Deployment Database Cleanup (`Stage C` AFTER Gate 4 & Separate Approval)

Run **only after** Gate 4 integration verification completes cleanly, old backend instances are confirmed retired, and **separate explicit operator approval** is granted:
1. Confirm read-only precondition check:
   ```powershell
   node backend/src/scripts/migratePhase3And4Indexes.js --stage=stage-c
   ```
   Wait until report shows `tokenHash_1` active, `hasNewServiceScopedOtpIdx` active, `unhashedActive === 0`, and `legacyOtpMissingSvcCount === 0`.
2. Execute approved Stage C:
   ```powershell
   node backend/src/scripts/migratePhase3And4Indexes.js --stage=stage-c --execute --confirm-backend-deployed --expected-db=test
   ```
   *(Drops legacy `refreshtokens.token_1`/`token_unique_sparse_v2` and legacy `verificationcodes.target_1_type_1_purpose_1_checkoutSessionId_1`.)*
3. **Rollback Caution:** Stage C drops legacy compatibility indexes and is **not automatically reversible**. Reverting to legacy indexes or the old backend (`c9106e4`) after Stage C is **NOT automatically safe**; legacy clients cannot read `tokenHash` sessions and dropping service-scoped constraints risks duplicate/colliding records. Require separate explicit operator approval and full data-compatibility inspection before any index restoration or downgrade.

---

## Gate 6 — Public Launch & Incident Response

1. Replace Razorpay Test Mode keys (`rzp_test_*`) on Render & Vercel with **Live Mode keys (`rzp_live_*`)** ONLY after business registration/KYC, legal policy approval (`PrivacyPolicyPage` / `TermsPage` / refund terms), and verified service pricing sign-off.
2. Monitor `/api/v1/admin/metrics` (error rate, `memoryMB.rss`, `ocrStats.memoryRejections`), Render logs (`5xx` alerts), and Razorpay Dashboard webhooks (`uncertainPendingReconciliation` queue).
3. **Incident Playbooks:**
   - **High OCR Memory / 503:** Toggle `ENABLE_PASSPORT_OCR=false` (preserves all R2 uploads + manual entry).
   - **Razorpay / Network Timeout:** Keep `uncertainPendingReconciliation: true` fail-closed; reconcile strictly from verified Razorpay Dashboard/API payment evidence (`/payments/reconcile`).
   - **R2 Signed URL Errors:** Verify `STORAGE_ENDPOINT`/`STORAGE_BUCKET` credentials & system clock drift; do not weaken private bucket ACLs.
