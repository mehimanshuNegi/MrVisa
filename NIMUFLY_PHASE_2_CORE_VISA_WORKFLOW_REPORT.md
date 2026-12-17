# NimuFly — Phase 2 Report: Complete Core Visa Application, Processing, Payment & Delivery Workflow

**Date:** December 9, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa`  
**Git HEAD:** `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`main`, uncommitted working tree preserved)  
**Pre-Phase 2 Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase2_backup_20261209_190744` (`283` files backed up excluding `node_modules`, `.env*`, `dist`, `.git`; `git_status.txt` and `git_diff_head.patch` saved)

---

## 1. Executive Summary

Phase 2 completed the core end-to-end visa application, review, correction loop, payment, official visa issuance PDF upload, and gated customer delivery workflow locally across backend and frontend, while keeping all existing infrastructure (`MongoDB Atlas`, `Cloudflare R2`, `Razorpay Test Mode`, `.env*`) unchanged and untouched.

### Key Outcomes
- **Multi-Traveller & Document Pipeline (1–8 Travellers):** Applications now bind per-traveller documents (`travellerId`, `requirementKey`, `TRAVELLER`), application-wide shared documents (`documentCategory: 'SHARED_APPLICATION'`, `travellerId: 'SHARED'`), and conditional documents (`previousVisaRefusal`) independently on backend and frontend (`application.service.js`, `document.service.js`, `VisaApplicationPage.jsx`). Also resolved a critical matching defect in `application.service.js` where `'Passport Front & Back Scan'` could satisfy `'Passport Size Photo'` via substring fallback.
- **OCR, Photograph & Form Integrity:** Removed `readOnly` OCR name locks in `VisaApplicationPage.jsx`, added `'Edited by you'` vs OCR attribution badges, disabled simulated sample/QR phone-upload controls and hardcoded fallback strings, switched `PassportPhotoUploadCard.jsx` messaging from `"AI Quality Verified"` to `"Non-Biometric Quality Check"`, and fixed `URL.createObjectURL` cleanup and `previousVisaRefusalReason` validation.
- **Admin Review, Correction Requests & Visa Issuance:** Upgraded `AdminApplicationsPage.jsx` and backend routes with operational queues (`active`, `unpaid`, `service_due`, `all`), full multi-traveller + customer-owner display, grouped customer documents vs `ISSUED_VISA` PDFs, structured `correctionRequests` (`POST /api/v1/applications/:idOrRef/correction-requests`), `NEEDS_REUPLOAD` status parity, transition guards (`canTransitionApplicationStatus`), official PDF upload (`POST /api/v1/applications/:idOrRef/issued-visas`), and multi-traveller issuance confirmation (`POST /api/v1/applications/:idOrRef/issue-visa`).
- **Two-Stage & Zero-Fee Payments + Real Visa PDF Delivery:** Added `PAYMENT_STATUS.NO_PAYMENT_REQUIRED` for ₹0 government-fee and ₹0 service-fee visas across backend (`application.service.js`, `payment.service.js`) and frontend (`VisaApplicationPage.jsx`, `AccountPage.jsx`); removed `APPROVED` from Stage 2 unlock criteria; added atomic `paymentLocks` stage concurrency control and timeout uncertainty cooldowns; replaced fake `alert()` / hardcoded mock visa data in `AccountPage.jsx` with live API-backed `ISSUED_VISA` PDF downloads (`documentService.downloadDocument`) and multi-request `<input type="file">` correction uploads.
- **Verification Baseline:** **257/257** offline automated assertions pass (**26/26** new Phase 2 end-to-end assertions + **62/62** Phase 1/1.1 + **39/39** Phase 0 + **105/105** validation + **25/25** CORS), `oxlint` reports **0 errors** (`256` pre-existing-pattern warnings), and `vite build` succeeds in **1.42s**. Live browser DevTools E2E and live Razorpay Test Mode / live SMS / live Atlas/R2 round-trips remain unexecuted in this workspace (`DevToolsActivePort` missing on host; live DB/R2 mutations prohibited during automated runs).

---

## 2. Infrastructure & Constraints Compliance

Confirmed against the current environment and tool outputs:
- **Existing MongoDB Atlas & Cloudflare R2 unchanged:** `database.js` retains `autoIndex: false`. No new databases, clusters, database users, Redis instances, paid services, or R2 buckets were provisioned.
- **Zero destructive live operations:** All Phase 0/1/2 automated suites assert `mongoose.connection.readyState === 0` using in-memory Mongoose model repositories and mocked R2/SMS/Email/Razorpay providers. No live Atlas records or R2 objects were modified or deleted.
- **Zero Git commits/pushes/deployments:** Repository remains on `c9106e4` (`main`) without commits, pushes, or deployments.
- **Secrets untouched:** No `.env*` credentials were altered or exposed.

---

## 3. Defects Found & Fixed During Phase 2 Implementation and Verification

| # | Defect Identified | Impact Before Fix | Resolution & File(s) | Verification |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `Passport Size Photo` requirement matched `PASSPORT_FRONT` scan via `'passport size photo'.includes('passport')` (`application.service.js:93`) | A secondary traveller uploading only a passport bio scan bypassed the missing photo check cleanly (`201`) | Evaluated `reqIsPhoto` strictly against photo markers **before** generic substring rules in `isDocumentFulfilled()` (`backend/src/services/application.service.js`) | `verifyPhase2VisaWorkflow.js` Suite 1 (`400 Missing required documents: Passport Size Photo`) |
| 2 | `Application.findOneAndUpdate(...).catch` / `Visa.findById(...).catch` called `.catch()` directly on Mongoose `Query` objects (`payment.service.js`, `application.service.js`) | Threw `TypeError: ...catch is not a function` at runtime (`500` error) | Replaced query `.catch()` chains with `try { await ... } catch { ... }` blocks (`payment.service.js`, `application.service.js`) | `verifyPhase1Security.js` (**62/62**) & `verifyPhase2VisaWorkflow.js` (**26/26**) |
| 3 | `ApiError.serviceUnavailable` called at `payment.service.js:238` did not exist in `backend/src/utils/apiError.js` | Threw `TypeError: ApiError.serviceUnavailable is not a function` during uncertain-timeout cooldown retries (`500`) | Added `static serviceUnavailable(msg)` returning HTTP `503` in `backend/src/utils/apiError.js` | `verifyPhase2VisaWorkflow.js` Suite 2 (`502` then `503`) |
| 4 | `supersedesDocumentId` sent by `AccountPage.jsx` was ignored by upload controllers expecting `previousDocumentId` (`document.controller.js`, `application.controller.js`) | Customer uploading replacement docs did not supersede old versions cleanly or enforce `VERIFIED` immutability checks | Mapped `previousDocumentId: previousDocumentId || supersedesDocumentId` in both controllers | `verifyPhase2VisaWorkflow.js` Suite 3 (`VERIFIED` replacement blocked + old doc preserved) |
| 5 | `AdminApplicationsPage.jsx` sent invalid `CORRECTION_TARGET_TYPE` (`'DOCUMENT'`/`'SHARED_DOCUMENT'`) and `AccountPage.jsx` sent `responses` instead of `correctionResponses` | Joi schema rejected correction creation (`400`) and customer multi-request submit bypassed structured resolution | Standardized on `CORRECTION_TARGET_TYPE.DOCUMENT_REPLACEMENT` and `{ correctionResponses: [{ requestId, replacementDocumentId, note }] }` across `AdminApplicationsPage.jsx` and `AccountPage.jsx` | Verified against Joi schemas in `verifyPhase2VisaWorkflow.js` Suite 3 |
| 6 | `APPLICATION_STATUS_TRANSITIONS` mismatch (`AdminApplicationsPage` offered `ACTION_REQUIRED` instead of `NEEDS_REUPLOAD` and invalid `REQUIRED_ACTION` enums like `CLARIFY_INFO`); Visa Viewer showed hardcoded placeholder `SG-EV-2026-99214` + `alert()` | Broken admin saves and fake customer visa download | Aligned frontend status/action dropdowns to backend enums, gated `APPROVED` out of Stage 2, and connected real `ISSUED_VISA` PDF listing + stream download | `verifyPhase2VisaWorkflow.js` Suite 4 + `npm run build` |

---

## 4. Files Modified and Created in Phase 2

### Backend Changes
- `backend/src/constants/statuses.js` — Added `PAYMENT_STATUS.NO_PAYMENT_REQUIRED`, `DOCUMENT_CATEGORY`, `ISSUANCE_OUTCOME`, `CORRECTION_REQUEST_STATUS`, `CORRECTION_TARGET_TYPE`, `APPLICATION_STATUS_TRANSITIONS`, `canTransitionApplicationStatus()`, and issuance/correction audit actions.
- `backend/src/models/Application.js` — Extended `travellerSchema` (`fatherName`, `motherName`, `spouseName`, `address`, `fileNumber`, `issuanceStatus`, `rejectionReason`), bounded `travellers` `1..8`, expanded `visaDetails` (`issueDate`, `expiryDate`, `validity`, `remarks`, `issuedBy`, `issuances[]`), added `correctionRequests[]` and internal `paymentLocks` (stripped in `toJSON`).
- `backend/src/models/Document.js` — Added `applicableTravellerIds`, `documentCategory`, `requirementKey`, `supersedesDocumentId`, `supersededBy`, `correctionRequestId`, `reviewHistory[]`.
- `backend/src/models/Payment.js` — Added `amountPaise`.
- `backend/src/models/VerificationCode.js` — Added `finalizingOwnerToken`.
- `backend/src/utils/apiError.js` — Added `ApiError.serviceUnavailable()`.
- `backend/src/utils/sanitize.js` — Updated `evaluateVisaIssuanceAccess()` (`issuances[]` + `NO_PAYMENT_REQUIRED`) and `sanitizeApplicationForCustomer()` (redacts locked `visaDetails`, `docNumber`, `downloadUrl`, `paymentLocks`).
- `backend/src/services/verification.service.js` — Added `finalizingOwnerToken` + `verifyLockOwnership()` split-brain guard for `FINALIZING` lock recovery.
- `backend/src/validators/application.validator.js` & `backend/src/validators/document.validator.js` — Enforced 8-traveller max, added `createCorrectionRequestsSchema`, `confirmVisaIssuanceSchema`, `queue` query filter, `limit` default 50, and document category/correction metadata schemas.
- `backend/src/services/document.service.js` — Strictly gated `ISSUED_VISA` uploads to admins, prevented non-admin overwrite of `VERIFIED` or `ISSUED_VISA` docs, added `uploadIssuedVisaPdf()` with `%PDF` signature verification, fixed staged `deleteDocument` bug, recorded `reviewHistory`, and enforced delivery payment gates.
- `backend/src/services/application.service.js` — Added server-side per-traveller + shared + conditional document verification (`findMissingRequiredDocuments`), strict `reqIsPhoto` isolation, zero-gov-fee `NO_PAYMENT_REQUIRED` fast-path to `DOCUMENTS_UNDER_REVIEW`, `FINALIZING` lock ownership verification, `queue` filtering (`active`/`unpaid`/`service_due`), fixed missing `currentUser` args on internal lookups, enforced valid status transitions & PDF-backed `VISA_ISSUED`, added `requestCorrections()`, `confirmVisaIssuance()`, and multi-request `updateApplicationAction()`.
- `backend/src/services/payment.service.js` — Added ₹0 `NO_PAYMENT_REQUIRED` idempotent handling for Stage 1 and Stage 2, blocked `APPROVED`-only Stage 2 orders, enforced required-doc presence before Stage 1, added atomic `paymentLocks` concurrency reservation + timeout `uncertainAt` cooldown, integer paise tracking, and safe `application` summary on `verifyPayment`.
- `backend/src/controllers/{application.controller.js, document.controller.js, payment.controller.js, admin.controller.js}` & `backend/src/routes/application.routes.js` — Wired queue filters, `NO_PAYMENT_REQUIRED` counts/200 responses, `supersedesDocumentId` mapping, and `correction-requests` / `issued-visas` / `issue-visa` routes.

### Frontend Changes
- `src/constants/status.js` & `src/components/admin/AdminStatusBadge.jsx` — Synchronized `PAYMENT_STATUS.NO_PAYMENT_REQUIRED`, `DOCUMENT_STATUS`, `CANCELLED`, `NEEDS_REUPLOAD`.
- `src/components/visa/PassportPhotoUploadCard.jsx` — Replaced `"AI Quality Verified"` with `"Non-Biometric Quality Check"`, disabled confirm on invalid/error state, reset file input on selection.
- `src/services/{paymentService.js, documentService.js, applicationService.js}` — Fixed duplicate Razorpay `<script>` listener hang, passed headers/`authContext` on uploads/deletes, propagated real OCR/photo upload errors instead of mock fallbacks, forwarded `queue`/`limit`, added `requestCorrections`, `uploadIssuedVisaPdf`, `confirmVisaIssuance`, and `updateDocumentStatus`.
- `src/pages/customer/VisaApplicationPage.jsx` — Added Shared Application Document upload/review UI, multi-traveller aggregated submission across Travellers `1..8`, `isZeroEmbassyFee` ₹0 confirmation bypass of Razorpay, unlocked OCR name inputs with edit-tracking badges, PDF preview cards on passport review, refusal reason validation, and removed `"Use sample"` and `"Simulate Instant Phone Upload"` mock flows.
- `src/pages/customer/AccountPage.jsx` — Replaced fake `alert()` Visa Viewer with live `ISSUED_VISA` document fetching and real PDF stream downloads gated on payment/zero-fee satisfaction, replaced fake click-box Action Required modal with real per-request `<input type="file">` uploads + multi-request submission, separated Gov Fee vs Service Fee UI, and restricted Service Fee due callouts strictly to `VISA_ISSUED` / `COMPLETED`.
- `src/pages/admin/AdminApplicationsPage.jsx` — Added queue tabs (`Active Processing Queue`, `Awaiting Gov Payment`, `Service Fee Due`, `All Records`), fixed backend status filter enums, displayed Customer Account Owner + ALL Travellers (`1..N`), grouped documents by Traveller & Shared vs Issued Visa PDFs, replaced fake fallback PII (`customer@example.com`) and `alert()` dialogs, added per-doc `NEEDS_REUPLOAD` + Correction Request sender, and added the Official Visa PDF Upload & `Confirm Visa Issuance` panel with valid transition filtering.

### Verification Suites Updated / Created
- `backend/src/scripts/verifyPhase1Security.js` — Updated checkout test payloads to stage required `PASSPORT_PHOTO` alongside `PASSPORT_FRONT` and added regression assertion for `finalizingOwnerToken` split-brain lock revocation.
- `backend/src/scripts/verifyPhase2VisaWorkflow.js` — Created new 26-assertion isolated integration suite covering multi-traveller 1/2/8, conditional & shared docs, cross-traveller rejection, admin queues, correction requests, partial/full customer re-upload, customer `ISSUED_VISA` upload block, PDF issuance & mixed outcome rejection, `APPROVED` Stage 2 block, Stage 1/2 zero-fee flows, Stage 1 concurrency & timeout locks, and gated PDF streaming.

---

## 5. Verification Results (Run After Final Code Edit)

| Command | Scope / Environment | Result | Notes |
| :--- | :--- | :---: | :--- |
| `node backend/src/scripts/verifyPhase2VisaWorkflow.js` | Isolated in-memory repos, mocked R2/SMS/Email/Razorpay (`readyState === 0`) | **26 PASSED, 0 FAILED** | Covers all Phase 2 end-to-end backend/API contracts |
| `node backend/src/scripts/verifyPhase1Security.js` | Isolated in-memory repos & mocked providers (`readyState === 0`) | **62 PASSED, 0 FAILED** | Expanded from 59 with `finalizingOwnerToken` + Phase 2 photo parity |
| `node backend/src/scripts/verifyPhase0Regressions.js` | Isolated in-memory / mock globals (`readyState === 0`) | **39 PASSED, 0 FAILED** | Admin/customer token isolation, session restore, `VisaFilterBar`, phone parity |
| `node backend/src/scripts/testFlow.js` | Pure offline unit & Joi schema validation | **105 PASSED, 0 FAILED** | Shared validator parity + schema bounds |
| `node backend/src/scripts/verifyCorsSecurity.js` | Isolated Express server (`app.js`) + HTTP tests | **25 PASSED, 0 FAILED** | Strict origin allowlist checks |
| `npm run lint` (`oxlint`) | All **247** frontend + backend JS/JSX files | **PASSED (0 errors)** | `256 warnings` (zero new lint errors introduced) |
| `npm run build` (`vite build`) | Frontend production bundle (`1965` modules) | **PASSED (1.42s)** | Clean production build (`dist/assets/index-TI4bSdXB.js`, `1,119.69 kB` / `249.41 kB` gzip) |

### Skipped / Blocked Checks & Honest Limitations
1. **Live Browser Verification (`BLOCKED`):** `C:\Users\Acer\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` does not exist (`Test-Path` returned `False`), so Chrome DevTools MCP browser inspection could not attach to verify React UI flows (`VisaApplicationPage`, `AccountPage`, `AdminApplicationsPage`) in a live Chromium browser.
2. **DB-Mutating Scripts (`INTENTIONALLY SKIPPED`):** `verifyTwoStageVisaPaymentModel.js`, `verifyGuestAndAuthApplicationFlow.js`, `verifyPaymentCheckoutIntegration.js`, `verifyLocalCheckoutFailuresFix.js`, `verifyStandardRazorpayCheckout.js` (references deleted legacy `/api/create-order` route), seed scripts, and live R2/OCR scripts were intentionally skipped because local `backend/.env` connects to shared MongoDB Atlas and Cloudflare R2.
3. **Mocked vs Live External Behavior:** Razorpay API calls, Cloudflare R2 signed URLs/streams, SMS OTP delivery (`SIMULATION` mode), and MongoDB atomic transactions/indexes were exercised via local Express HTTP + in-memory repository mocks; real cross-origin Render/Vercel cookie persistence, real Razorpay Checkout browser popups, and webhook round-trips remain unverified against live staging/production deployments.

---

## 6. Schema Compatibility & Deployment Notes (Post-Phase 2)

1. **No New Atlas Indexes Required Beyond Existing Phase 1.1 Migration:** New Phase 2 fields on `Application`, `Document`, `Payment`, and `VerificationCode` (`paymentLocks`, `correctionRequests`, `issuances`, `documentCategory`, `finalizingOwnerToken`, `amountPaise`) do not introduce additional unique indexes; `autoIndex: false` remains active cleanly.
2. **Pending Code Deployment (Critical Before Live Traffic):** Live Render and Vercel deployments still serve legacy `HEAD` (`c9106e4`). Phase 0, Phase 1, Phase 1.1, and Phase 2 code all reside locally on `main` uncommitted and must be committed, pushed, and deployed cleanly together alongside the already-migrated MongoDB Atlas indexes.

---

## 7. Remaining Launch Blockers (Out of Phase 2 Scope — Target Phase 3+)

1. **Git Commit, Staging Deploy & Live Browser / Razorpay Test-Mode E2E Verification** (with Chrome DevTools enabled and isolated staging/test Razorpay credentials + webhooks).
2. **External Provider Configuration & Fail-Closed Production Guards:** Live SMS provider (`TWILIO_*` / `FAST2SMS_API_KEY`), live Email provider (`RESEND_API_KEY`; nodemailer SMTP stub replacement), Google OAuth (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`), and `VITE_RAZORPAY_KEY_ID` in `.env.production`.
3. **Legal & Compliance Pages:** `/terms` and `/privacy` routes do not exist in `src/App.jsx`.
4. **Pending Core/Business Features Deferred to Phase 3:** Documentation Services payment checkout & admin/customer request management, Dummy Flight Ticket payment integration & dynamic catalog pricing, Dummy Hotel Booking service, Contact form backend persistence, Customer & Reports admin pages, Admin Notifications, RefreshToken DB hashing, Admin JWT cookie migration (out of `localStorage`), `/health/ocr-diagnostics` lockdown, and dependency CVE audit/remediation.

---

## 8. Final Verdict

**PHASE 2 COMPLETE (OFFLINE VERIFIED) — PENDING LIVE BROWSER & STAGING VERIFICATION BEFORE DEPLOYMENT**
