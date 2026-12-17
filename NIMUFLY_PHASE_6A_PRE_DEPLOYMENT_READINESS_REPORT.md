# NIMUFLY — PHASE 6A: PRE-DEPLOYMENT READINESS & FINAL INTEGRATION PREPARATION REPORT

**Report Date:** December 11, 2026  
**Repository Root:** `c:\Users\Acer\Desktop\MRVisa`  
**Git Branch / HEAD:** `main` @ `c9106e4d80bc47898ab70a4401d212e53ebe204c` (unchanged; zero commits, pushes, or deployments performed)  
**Pre-Implementation Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6a_backup_20261211_214718` (`327` files, `LEAKS=0`; `git_head.txt`, `git_status.txt`, `git_diff_stat.txt` captured)  
**Final Phase 6A Verdict:** **`PHASE 6A IMPLEMENTED LOCALLY — ADDITIONAL VERIFICATION REQUIRED`**

> [!IMPORTANT]
> **Compliance Statement:** No `.env*` files, MongoDB Atlas records/indexes, Cloudflare R2 objects, Render settings, Vercel settings, or Git history were modified. All Atlas checks (`MIG_EXIT=0`, `test` read-only queries) were strictly read-only. Automated tests ran strictly offline (`mongoose.connection.readyState === 0`) against mocked/loopback fixtures. **Linux 512 MiB Docker container OCR verification and Node.js 22 direct testing remain `BLOCKED` locally (`dockerDesktopLinuxEngine` stopped; local workstation runs Node `v24.14.0`).**

---

## 1. Executive Summary & Acceptance Criteria Matrix

Phase 6A audited the full NimuFly codebase, dependencies, container/deployment manifests, environment variables, MongoDB Atlas live data & indexes, payment/webhook atomicity, OTP/refresh cookie concurrency races, external provider transports, and customer-facing copy prior to controlled Phase 6B–6D cutover.

| Area | Verification Outcome | Summary |
| :--- | :---: | :--- |
| Repository Safety & Commit Inventory | **PASS** | `327`-file clean backup verified; `.gitignore` + `.dockerignore` verified; [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md) prepared (`114` modified, `57` untracked before final report files). |
| Clean Production Install (`npm ci --omit=dev`) | **PASS** | Executed in isolated `%TEMP%` workspace (`NPM_CI_EXIT=0`); zero runtime imports of `devDependencies` (`read-excel-file` confined to `seedExcelDatabase.js`). |
| Node.js 22 Runtime Execution | **BLOCKED** | Local host has Node `v24.14.0` (`NVM=NO`). Backend Dockerfile installs Node `22.x` (`Ubuntu 24.04`); requires Phase 6C/staging verification on Render. |
| Linux Container (`512 MiB`) OCR Verification | **BLOCKED** | `docker` CLI `29.4.3` present, `npipe:////./pipe/dockerDesktopLinuxEngine` offline (`DOCKER_EXIT=1`). Cannot claim OCR is Linux-512MB container-safe; recommend **`ENABLE_PASSPORT_OCR=false`** on initial Render cutover until monitored. |
| Payment Integrity & Webhook Atomicity | **PASS** | Fixed non-atomic `payment.failed` overwrite risk, added snapshot paise assertion in capture webhook, raised uncertain lookup ceiling (`count=20`, `<20` check). Verified (`7/7` in `verifyPhase6AReadiness.js`). |
| OTP Fencing & Refresh Cookie Concurrency | **PASS** | Fixed `E11000` lock-ownership checks in Documentation & DummyTicket services, added refresh replacement-chain revocation on expired-Bearer `logout`, added `AbortController` on in-flight FE refresh fetches; tested in real Chrome CDP without `navigator.locks`. |
| Production Env & Provider Transports | **PASS (with Operator Actions)** | Exposed `OTP_HMAC_SECRET` in `environment.js`, removed fake log-only SMTP `{ delivered: true }` branch in `email.service.js`, split primary origin on comma-separated `CLIENT_URL`, normalized Fast2SMS `+91` -> 10 digits, added `https://nimufly.vercel.app` to `render.yaml`. |
| Atlas Read-Only Migration & Catalogue Audit | **PASS** | Live Atlas (`MongoDB 8.0.40`, db `test`): `0` verified-phone accounts, `0` legacy active `refreshtokens`, exact Doc (`₹999/₹1,199/₹1,499/₹1,999/₹999`) & Flight (`₹499` active missing `pricingUnit`) verified read-only (`MIG_EXIT=0`). |
| Misleading Customer Copy Removal | **PASS** | Removed fake traveler reviews (`Rohan Sharma`, `4.9`, `1,840+`), fake customer count (`100,000+`), `"Official Government Approved Portal"`, `"Yes, 100%. NimuFly is an accredited..."`, and guaranteed consulate timeline claims in [CountryDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/CountryDetailPage.jsx) and [ContactPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/ContactPage.jsx). |
| Post-Final-Edit Regression & Build Suite | **PASS** | **360/360** assertions across **11 suites**, `oxlint` `0` errors (`260` warnings), `vite build` `1.67s` (`61` JS chunks), `node --check` `144/144`, **0** FE/BE `npm audit` vulnerabilities. |

---

## 2. Backup Verification & Repository Inventory Summary (`Task 6A.1`)

- **Backup Directory:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6a_backup_20261211_214718` (`327` files copied cleanly, `LEAKS=0` secret files included; `.git`, `node_modules`, `.env*`, `dist`, `uploads`, `logs`, `tmp` excluded).
- **Git State:** `main` @ `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`114` modified tracked files + `57` untracked files before adding Phase 6A reports).
- **`.gitignore` / `.dockerignore` Audit:**
  - `.gitignore` safely blocks `.env*`, `uploads/`, `backend/uploads/`, `*.xlsx`, `*.sqlite*`, `*.log`, `dist/`.
  - `.dockerignore` excludes `.git`, `.env*`, `backend/.env*`, `node_modules`, `backend/node_modules`, `dist`, `uploads`, `backend/uploads`, `*.key`, `*.pem`, `NIMUFLY_*.md`, `*.xlsx` (preventing secrets, local spreadsheets, or report docs from bloating Docker image layers).
- **Root Config Findings Fixed / Flagged:**
  - `render.yaml` (`CLIENT_URL`) listed `https://mr-visa.vercel.app` but omitted **`https://nimufly.vercel.app`** — fixed locally in [render.yaml](file:///c:/Users/Acer/Desktop/MRVisa/render.yaml).
  - Full classification across all modified/untracked files is in [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md).

---

## 3. Confirmed Findings by Severity & Root Causes Fixes (`Tasks 6A.2–6A.10`)

| ID | Severity | Component | Root Cause | Local Fix Implemented | Verification |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **6A-F1** | **P0** | [email.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/email.service.js) | `SMTP_HOST && SMTP_USER` triggered a log-only branch returning `{ delivered: true, provider: 'smtp' }` without an SMTP client, AND comma-separated `CLIENT_URL` broke verification/reset URLs. | Removed fake SMTP transport (`_detectProvider` uses `'resend'` or `'none'`); split primary origin (`split(',')[0].trim()`) in `_getClientUrl()`. | **PASS** (`verifyPhase6AReadiness.js` Group 1) |
| **6A-F2** | **P1** | [environment.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/environment.js) | `OTP_HMAC_SECRET` was read by `verification.service.js` via `env.OTP_HMAC_SECRET` but omitted from `export const env` in `environment.js`. | Added `OTP_HMAC_SECRET` and `ALLOW_SMS_SIMULATION` explicitly to `env`. | **PASS** (subprocess `NODE_ENV=production` check in Group 1) |
| **6A-F3** | **P1** | [payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js) | `payment.failed` webhook handler used non-atomic `findOne + save` (`status !== SUCCESS`), risking late failure overwrite on `REFUNDED` or concurrent `SUCCESS` without event-ID atomicity; capture webhook skipped immutable `pricingSnapshot` paise check; `_reconcileUncertainReceiptOrder` capped `count=5` without truncation failure. | Switched `payment.failed` to atomic `findOneAndUpdate` guarding `$nin: ['SUCCESS', 'REFUNDED']` + `processedWebhookEventIds`; validated stored `Payment.amount` vs `getAuthoritativeStageAmount` on capture; raised `_reconcileUncertainReceiptOrder` to `count=20` failing `503` if `items.length >= 20`. | **PASS** (`verifyPhase6AReadiness.js` Group 2) |
| **6A-F4** | **P1** | [auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js), [apiClient.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiClient.js) | If `logout` arrived with an expired/missing Bearer (`userId=null`) and parent cookie `T1` already rotated to `T2` in an in-flight `/auth/refresh`, `T2` stayed valid; browser delayed `Set-Cookie` could overwrite logout or User B session. | Backend `logout` walks `replacedByTokenHash` chain (up to 10 hops) and revokes all descendant tokens + user/purpose family; FE `apiClient.js` aborts active refresh `AbortController` on `clearAuth()` / `setAuth()`. | **PASS** (`verifyPhase6AReadiness.js` Groups 4 & 5b in real Chrome CDP) |
| **6A-F5** | **P1** | [documentationRequest.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/documentationRequest.service.js), [dummyTicketRequest.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/dummyTicketRequest.service.js) | `E11000` duplicate-key catch block returned `raced` without checking `verificationService.assertLockOwnership(otpLockRecord)`. | Added mandatory `assertLockOwnership` gate before returning `raced` across both services. | **PASS** (`verifyPhase6AReadiness.js` Group 3) |
| **6A-F6** | **P2** | [sms.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/sms.service.js) | Fast2SMS passed raw digits (`919876543210`) from `+91`-prefixed `canonicalPhone` instead of 10-digit Indian domestic number required by `route: 'otp'`. | Normalized Indian 10-digit `replace(/^91(?=\d{10}$)/, '')` and rejected invalid non-Indian numbers cleanly. | **PASS** (`verifyPhase6AReadiness.js` Group 1) |
| **6A-F7** | **P1** | [CountryDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/CountryDetailPage.jsx), [ContactPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/ContactPage.jsx), [render.yaml](file:///c:/Users/Acer/Desktop/MRVisa/render.yaml) | Production UI contained fabricated testimonials (`Rohan Sharma`, `4.9`, `1,840+ verified ratings`), `"Why 100,000+ travelers"`, `"Official Government Approved Portal"`, `"accredited"`, and `"Guaranteed delivery"`. `render.yaml` missed `https://nimufly.vercel.app`. | Removed fabricated reviews/counts & government/accreditation claims; clarified upfront government fee + post-issuance service fee + embassy authority discretion; updated `render.yaml` origins. | **PASS** (verified in Chrome CDP rendered DOM) |

---

## 4. Production Runtime & Linux Container Memory Verification (`Tasks 6A.2–6A.3`)

- **Runtime Versions Verified:** Frontend `react@19.3.0`, `vite@8.4.2`; Backend `express@4.22.3`, `mongoose@9.13.4` (`mongodb@7.9.1`), `sharp@0.35.5`, `@arcships/light-ocr@0.5.8`, `joi@17.13.9`.
- **Clean Install Verification:** Isolated temporary `npm ci --omit=dev` exited `0` (`NPM_CI_EXIT=0`). Zero API runtime files import `devDependencies` (`read-excel-file` is used exclusively by offline CLI script [seedExcelDatabase.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/seedExcelDatabase.js)).
- **Mongoose 9 Hooks & Operations:** Only [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) defines schema `.pre(...)` hooks (`pre('validate')` and `pre('save')`), both already updated for Mongoose 9 Promise/sync hook signatures without legacy `next()` callbacks.
- **Node 22 Direct Execution (`BLOCKED` locally):** Local machine has Node `v24.14.0` (`NVM=NO`). Render deploys Node `22.x` via [Dockerfile](file:///c:/Users/Acer/Desktop/MRVisa/Dockerfile) (`Ubuntu 24.04`, GLIBC `2.39`).
- **Linux `512 MiB` Container OCR Testing (`BLOCKED` locally):** Docker daemon (`dockerDesktopLinuxEngine`) was offline (`DOCKER_EXIT=1`). Native Windows Phase 5.1 measurements (`432.8 MB` dual-pass / `379.7 MB` single-pass combined RSS) do **not** guarantee Linux `512 MiB` cgroup headroom under `glibc` malloc arenas.
  - **Required Operational Recommendation:** Deploy initially with **`ENABLE_PASSPORT_OCR=false`** on Render Starter (`512 MB`) so customers retain genuine R2 passport upload and manual entry cleanly without ONNX OOM risk, then test/enable OCR under real container memory monitoring in Phase 6C/6D.

---

## 5. Payment & Concurrency Verification Notes (`Tasks 6A.4–6A.5`)

- **Confirmed Payment Boundaries (`paymentPolicy.js` + `payment.service.js`):**
  - Stage 1 Government fee is collected upfront; Stage 2 Service fee requires `VISA_ISSUED`/`APPROVED` + signed PDF gating via `verifyPaymentSatisfactionWithRecord` (matching `resourceType`, linked resource ID, customer, `paymentStage`, currency, exact `amountPaise`, `providerOrderId`, and Razorpay `providerPaymentId`).
  - Zero-fee stages skip Razorpay **strictly** when `stageStatus === 'NO_PAYMENT_REQUIRED'` AND `pricingSnapshot` equals `0` (`ZERO_FEE_MISMATCH` fails closed otherwise).
  - **Uncertain Razorpay Receipt Recovery Limit Documented:** Razorpay's `GET /orders?receipt=...` provides no absolute guarantee against gateway indexing lag or multi-order race creation; therefore, 0 matches (`503`), `>= 20` truncated responses (`503`), and multi-order matches (`409`) all fail closed (`uncertainPendingReconciliation: true`). Admin `/payments/reconcile` (`confirmClearIfAbsent: true`) strictly logs an audit event & clears only the timeout lock after `15` minutes with evidence — it **never** marks an order `PAID` without gateway capture verification. Wait: if a customer somehow captured payment for an unrecorded timed-out order after lock clearing, manual reconciliation via explicit `orderId` recovers it.
- **Confirmed Database Concurrency Assumption (`verifyPhase6AReadiness.js` Group 3 vs Atlas):**
  - Mocked in-memory suites verify application-level `E11000` + `assertLockOwnership(otpLockRecord)` fencing, **but true multi-process atomicity depends on MongoDB Atlas partial unique indexes (`Stage A`) executing on live Atlas** rather than JS in-memory array checks.
- **Browser Cookie Jar Concurrency (`verifyPhase6AReadiness.js` Group 5b):**
  - Verified directly in headless `Chrome/159.0.8154.58` with `navigator.locks` disabled over loopback `HttpOnly; SameSite=Lax` cookies: aborting delayed in-flight `/auth/refresh` on logout (`clearAuth`) and server-side chain revocation (`T1 -> T2`) yielded HTTP `401` on subsequent reload refresh (zero resurrection) and kept Account B active on fast account switch.

---

## 6. Production Environment Variable Readiness Matrix (`Task 6A.6`)

*(Actual secret values intentionally omitted. Local presence checked against `.env`, `.env.production`, and `backend/.env` keys only; Render/Vercel dashboard values require operator inspection at Gate 1.)*

### Backend (`backend/src/config/environment.js` + Service Consumers)

| Variable | Req | Secret | Safe Format / Default | Local Key Present | Production Status | Behavior When Missing in Prod | Restart Needed |
| :--- | :---: | :---: | :--- | :---: | :--- | :--- | :---: |
| `NODE_ENV` | Req | No | `production` | Yes | Set in Dockerfile/`render.yaml` | Enforces production fail-closed checks | Yes |
| `PORT` | Opt | No | Integer (`5000`) | Yes | Verify Render (`5000` default) | Defaults `5000` | Yes |
| `TRUST_PROXY` | Rec | No | `true` or `1` | Yes | Active whenever `NODE_ENV=production` (`app.js:21`) | `app.js` auto-enables `trust proxy: 1` in prod | Yes |
| `CLIENT_URL` | Req | No | Comma-separated origins (1st = email link root) | Yes | **Operator Verify** (`render.yaml` updated with `nimufly.vercel.app`) | CORS blocks `nimufly.vercel.app` & falls back to localhost! | Yes |
| `MONGODB_URI` | Req | **Yes** | `mongodb+srv://...` | Yes | Operator Verify | **Startup throws Error (fail closed)** | Yes |
| `JWT_ACCESS_SECRET` | Req | **Yes** | Random `>= 32` chars | Yes | Operator Verify | **Startup throws Error (fail closed)** | Yes |
| `JWT_REFRESH_SECRET` | Req | **Yes** | Random `>= 32` chars | Yes | Operator Verify | **Startup throws Error (fail closed)** | Yes |
| `JWT_ACCESS_EXPIRY` | Opt | No | `15m` | Yes | Operator Verify | Defaults `15m` | Yes |
| `JWT_REFRESH_EXPIRY` | Opt | No | `7d` | Yes | Operator Verify | Defaults `7d` | Yes |
| `OTP_HMAC_SECRET` | Rec | **Yes** | Random `>= 32` chars | **No** | **Missing locally; set on Render** | Derives subkey from `JWT_ACCESS_SECRET` (fails if `<32` chars) | Yes |
| `TWILIO_ACCOUNT_SID` / `AUTH_TOKEN` / `PHONE_NUMBER` | Req* | **Yes** | `AC...`, token, E.164 | **No** | **Missing locally (or use Fast2SMS)** | SMS OTP refuses simulation in prod & returns `unconfigured` error | Yes |
| `FAST2SMS_API_KEY` | Alt* | **Yes** | API key string (Indian `+91` only) | **No** | **Missing locally** | Used if Twilio absent; fails cleanly if missing/foreign number | Yes |
| `ALLOW_SMS_SIMULATION` | Test | No | Must NOT enable SMS in prod | No | Ignored in `NODE_ENV=production` | Never simulates SMS in production (`sms.service.js:21`) | Yes |
| `RESEND_API_KEY` | Req | **Yes** | `re_...` | **No** | **Missing locally; set on Render** | Emails log simulation warning & return `{ delivered: false }` (`SMTP_*` not implemented) | Yes |
| `EMAIL_FROM` | Rec | No | Verified Resend sender (`noreply@nimufly.com`) | **No** | Operator Verify | Defaults `NimuFly <noreply@nimufly.com>` (requires verified Resend domain) | Yes |
| `GOOGLE_CLIENT_ID` | Req | No | `*.apps.googleusercontent.com` | Yes | Operator Verify | Google OAuth verification rejects tokens | Yes |
| `RAZORPAY_KEY_ID` / `KEY_SECRET` | Req | **Yes** | `rzp_test_...` + secret | Yes | Operator Verify (Test Mode) | Only ₹0 stages work; paid checkout fails | Yes |
| `RAZORPAY_WEBHOOK_SECRET` | Req | **Yes** | Random webhook signing secret | Yes | Operator Verify | `POST /payments/webhook` fails closed (`500`) | Yes |
| `STORAGE_PROVIDER` | Req | No | `s3` (Cloudflare R2) | Yes | Verify `s3` | Defaults `s3` in prod | Yes |
| `STORAGE_ENDPOINT` / `BUCKET` / `REGION` | Req | No | `https://<acct>.r2.cloudflarestorage.com`, `auto` | Yes | Operator Verify | R2 uploads/signed URLs fail | Yes |
| `STORAGE_ACCESS_KEY_ID` / `SECRET_ACCESS_KEY` | Req | **Yes** | Private R2 IAM keys | Yes | Operator Verify | R2 uploads/signed URLs fail | Yes |
| `SIGNED_URL_EXPIRY_SECONDS` | Opt | No | Integer seconds (`900`) | Yes | Operator Verify | Defaults `900` (15m) | Yes |
| `ENABLE_PASSPORT_OCR` / `OCR_MODE` | Opt | No | Recommended **`false`** initially on Render Starter | **No** | Set **`false`** initially | Defaults `true`/`subprocess`; setting `false` enables safe R2 manual fallback | Yes |
| `OCR_MEMORY_BUDGET_MB` / `CHILD_RESERVE_MB` | Opt | No | `512` / `260` (or `480`) | **No** | Operator Verify | Defaults `512` / `260` | Yes |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | Opt | No | `900000` / `1000` | Yes | Operator Verify | Defaults `15m` / `1000` | Yes |

### Frontend (`.env` / `.env.production` + Vercel Build Env)

| Variable | Req | Secret | Consuming File | Local Present | Production Status | Behavior When Missing | Rebuild Needed |
| :--- | :---: | :---: | :--- | :---: | :--- | :--- | :---: |
| `VITE_DATA_SOURCE` | Req | No | [apiConfig.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiConfig.js) (`api`) | Yes (`api`) | Operator Verify (`api`) | Defaults `'api'` (`isMockMode()` stays `false`) | Yes (Vite build) |
| `VITE_API_BASE_URL` | Req | No | [apiConfig.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiConfig.js) | Yes | Operator Verify (`https://mrvisa.onrender.com/api/v1`) | Defaults `https://mrvisa.onrender.com/api/v1` in `PROD` | Yes |
| `VITE_GOOGLE_CLIENT_ID` | Req | No | [GoogleSignInButton.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/auth/GoogleSignInButton.jsx) | Yes | Operator Verify | Google login button disabled/fails | Yes |
| `VITE_RAZORPAY_KEY_ID` | Req | No | `VisaApplicationPage.jsx`, `AccountPage.jsx`, `Documentation*`, `DummyTickets*` | `.env` only (**MISSING in `.env.production`**!) | **MUST SET on Vercel** | Checkout fails to load Razorpay key on Vercel builds unless configured in Vercel Env! | Yes |
| `VITE_SUPPORT_EMAIL` / `PHONE` / `OFFICE_*` / `MAPS_URL` | Opt | No | [contactConfig.js](file:///c:/Users/Acer/Desktop/MRVisa/src/constants/contactConfig.js) | **No** | Optional (`support@nimufly.com` email default; phone/address null-safe) | Hides unconfigured phone/office cards cleanly | Yes |

---

## 7. Atlas Migration & Live Catalogue Audit (`Tasks 6A.7 & 6A.9`)

- **Atlas Read-Only Inspection (`test`, MongoDB `8.0.40`):**
  - `counts`: `countries: 54` (`27` active), `visas: 30` (`27` active, `0` missing gov/service fee), `documentationservices: 21`, `dummyticketservices: 12`, `hotelservices: 0`, `users: 10`, `refreshtokens: 0`, `verificationcodes: 0`, `applications: 0`, `payments: 87`.
  - **Phone Canonicalization:** `users` contains `6` with missing `isPhoneVerified` and `4` with `isPhoneVerified: false` (`0` verified phones; zero phone backfill needed or run).
  - **Migration Dry-Run (`MIG_EXIT=0`):**
    - `STAGE_A`: `16 PLANNED_CREATE` + `1 NO_OP` (`applications.customer_1_createdAt_-1`). Additive and safe for old backend except verify `STAGE_B` before deploy!
    - `STAGE_B`: Creates sparse unique `refreshtokens.token_unique_sparse_v2` -> verifies -> drops non-sparse `token_1` **BEFORE** deploying backend (`activeLegacyRt=0, nullRtTokens=0`).
    - `STAGE_C`: Blocked (`PLANNED_DROP_POST_CUTOVER`) until `--confirm-backend-deployed` + `tokenHash_1` active + `0` legacy plaintext tokens + `hasNewServiceScopedOtpIdx` active.
- **Catalogue Pricing Audit (`test`):**
  - **Cover Letter (`cover-letter`):** Gov `₹0` + Service `₹999` = `₹999` (Active).
  - **Travel Itinerary (`travel-itinerary`):** Gov `₹0` + Service `₹1,199` = `₹1,199` (Active).
  - **ITR + Computation (`itr`):** Gov `₹0` + Service `₹1,499` = `₹1,499` (Active).
  - **IEC (`import-export`):** Gov `₹500` + Service `₹1,499` = `₹1,999` (Active).
  - **Udyam/MSME (`msme`):** Gov `₹0` + Service `₹999` = `₹999` (Active).
  - **Flight (`verified-flight-reservation`):** Active, `price: ₹499`, **`pricingUnit` UNSET (`undefined`)** — **Business Decision Required:** Owner must choose `PER_BOOKING` or `PER_PASSENGER` in `/admin/dummy-tickets` (checkout stays safely blocked `400` until set). Inactive `multi-city-flight-itinerary` (`₹899`, `isDeleted: true`) & `hotelservices` (`0` docs) stay disabled.
  - **Visas:** Configured `governmentFee`/`serviceFee` are commercial catalogue values in Atlas, **not** independently verified against live embassy websites during Phase 6A.

---

## 8. Provider Readiness Summary (`Task 6A.8`)

| Provider | Transport Code Status | Production Config Status | Operator Prerequisites for Phase 6D |
| :--- | :--- | :--- | :--- |
| **Razorpay (Test Mode)** | Verified offline (`createOrder`, `verifyPayment`, `handleRazorpayWebhook` rawBody HMAC, idempotent `x-razorpay-event-id`, fail-closed `_reconcileUncertainReceiptOrder`) | Local Test keys set; **Vercel lacks `VITE_RAZORPAY_KEY_ID` in `.env.production`** | Configure `VITE_RAZORPAY_KEY_ID` on Vercel + `RAZORPAY_*` Test Mode keys & webhook URL (`https://mrvisa.onrender.com/api/v1/payments/webhook`) on Render |
| **SMS (Twilio / Fast2SMS)** | Verified offline (`twilio` E.164, `fast2sms` 10-digit Indian `+91` normalized, `8s` timeout, production blocks simulation) | **Missing locally** | Set `TWILIO_*` or `FAST2SMS_API_KEY`; note Indian TRAI **DLT entity/template registration** for domestic transactional SMS |
| **Email (Resend)** | Verified offline (`RESEND_API_KEY` HTTP delivery, `8s` timeout; misleading log-only SMTP branch removed) | **Missing locally** | Provision `RESEND_API_KEY` + verify `nimufly.com` SPF/DKIM/DMARC sender domain for `EMAIL_FROM` |
| **Google OAuth** | Verified code path (`google-auth-library` `verifyIdToken` audience check) | Keys set locally; verify Cloud Console | Confirm `https://nimufly.vercel.app` & custom domains in Google Cloud OAuth Authorized JavaScript Origins |
| **Cloudflare R2** | Verified offline (`@aws-sdk/client-s3` + presigner `900s`, magic-byte + XSS screen, rollback on DB failure, cleanup dry-run `0` objects) | Keys set locally; verify Render R2 CORS/IAM | Verify Render bucket credentials & private bucket access; run controlled synthetic upload/download round-trip in Phase 6D |

---

## 9. Complete Post-Final-Edit Verification Ledger (`Task 6A.12`)

Every check below executed **after the final local code edit** (`zero` edits afterward):

| Check / Script | Classification | Result | Exact Detail / Caveat |
| :--- | :---: | :---: | :--- |
| `verifyPhase6AReadiness.js` | **PASS** | **7 / 7** | Env prod fail-closed, Fast2SMS `+91`, Email/CLIENT_URL, webhook atomicity & snapshot drift, E11000 fencing, refresh chain logout + Chrome CDP delayed-cookie & copy DOM check |
| `verifyPhase51Stability.js` | **PASS** | **10 / 10** | Offline mocked DB/R2 + real Sharp + isolated child ONNX (`combinedPeak=415MB`, `parentDelta=-36.8MB`) |
| `verifyBrowserPhase51.js` | **PASS** | **5 / 5** | Real `Chrome/159.0.8154.58` CDP on built `dist/`: **`403.77 KiB`** raw (`117.86 KiB` gzip) initial homepage JS closure, `0` overflow across 5 breakpoints, `0` console/page errors; mocked APIs (`apiExternalLeaks: 0`) |
| `verifyPhase5Performance.js` | **PASS** | **15 / 15** | Public cache, pricing snapshot `PRICE_CHANGED`, search compaction, async gzip, OCR timeout recovery, DB-backed payment evidence, salted OTP HMAC |
| `verifyPhase4SecurityHardening.js` | **PASS** | **26 / 26** | Payment policy gates, webhook security, RefreshToken hash + replay revocation, JWT/CSRF/XSS hardening |
| `verifyPhase3BusinessServices.js` | **PASS** | **40 / 40** | Authoritative pricing quotes, IEC fee split, Documentation + Multi-City Flight + Hotel gate + Support ticket inbox + IDOR |
| `verifyPhase2VisaWorkflow.js` | **PASS** | **26 / 26** | Multi-traveller (`1–8`), conditional & shared docs, Admin visa issuance PDF upload, Stage 2 gated download |
| `verifyPhase1Security.js` | **PASS** | **62 / 62** | Auto-OTP customer auth, IDOR blocking, staged upload ownership, OTP replay/lockout |
| `verifyPhase0Regressions.js` | **PASS** | **39 / 39** | Customer/Admin token isolation, AccountPage session restore, VisaFilterBar stability |
| `verifyCorsSecurity.js` | **PASS** | **25 / 25** | CORS origin allowlist & security headers |
| `testFlow.js` | **PASS** | **105 / 105** | FE/BE phone, name, passport date, and Joi validation parity |
| **Combined Suite Total** | **PASS** | **360 / 360** | Strictly offline (`readyState === 0`); mocked external providers |
| `npm run lint` (`oxlint`) | **PASS** | `0` err / `260` warn | 276 files scanned in `952ms` |
| `npm run build` (`vite build`) | **PASS** | `1.67s` / `1,971` mod | `61` JS chunks; entry `index-CUrsfYxc.js` `413.45 kB` (`121.73 kB` gzip); CSS `117.72 kB` (`17.71 kB` gzip); desktop hero `139.34 kB`; mobile hero `50.32 kB` |
| `node --check` (`backend/src/**/*.js`) | **PASS** | **144 / 144** | All backend JS files syntax-valid |
| `npm ci --omit=dev` (temp dir) | **PASS** | `EXIT=0` | Clean prod install verified |
| `npm audit` (FE / BE prod / BE all) | **PASS** | `0` / `0` / `0` | Zero known CVEs in lockfiles (not proof against logic flaws) |
| `migratePhase3And4Indexes.js` | **PASS** | `MIG_EXIT=0` | Read-only dry-run against Atlas `test` |
| `cleanupStagedUploads.js` | **PASS** | `CLEANUP_EXIT=0` | Dry-run (`0` expired unclaimed staged objects) |
| Docker Linux 512 MiB OCR test | **BLOCKED** | `DOCKER_EXIT=1` | `dockerDesktopLinuxEngine` offline locally |
| Node.js 22 direct runtime test | **BLOCKED** | `NVM=NO` | Workstation runs `v24.14.0`; production uses Node `22.x` |
| Live Atlas / R2 / Razorpay / SMS / Email | **PENDING APPROVAL** | Not executed | Intentionally deferred to approved Phase 6B–6D cutover gates |

---

## 10. Required User Decisions & Pre-Launch Blockers

1. **Gate Approval Required:** Approve [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md) and ordered execution in [NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md) (Stages A & B **before** Git push/deploy, Stage C only **after** backend deploy confirmation).
2. **Initial Render OCR Setting Decision:** Recommend setting **`ENABLE_PASSPORT_OCR=false`** on Render Starter (`512 MB`) at launch until Linux container RSS is observed safely under load (because Docker Linux container verification was blocked locally).
3. **Business Decisions Needed:**
   - **Flight Package Pricing Unit:** Set `pricingUnit` (`PER_BOOKING` or `PER_PASSENGER`) on `Verified Flight Reservation` (`₹499`) in `/admin/dummy-tickets` (`Multi-City ₹899` and `Hotel Services` remain inactive until approved).
   - **Legal & Refund Content:** Confirm official business legal entity name, refund/cancellation terms, retention timelines, and support phone/office details for [PrivacyPolicyPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/PrivacyPolicyPage.jsx), [TermsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/TermsPage.jsx), and Vercel `VITE_SUPPORT_*` env vars.
4. **Live Provider Secrets Needed:** Set `VITE_RAZORPAY_KEY_ID` on Vercel (`Production`), plus `CLIENT_URL` (`https://nimufly.vercel.app,...`), `OTP_HMAC_SECRET`, `TWILIO_*`/`FAST2SMS_API_KEY` (with Indian DLT registration if applicable), `RESEND_API_KEY` (+ verified domain `EMAIL_FROM`), `RAZORPAY_*`, and `GOOGLE_CLIENT_ID` on Render.
