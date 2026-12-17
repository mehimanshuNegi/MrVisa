# NimuFly — Phase 4 Report: Advanced Security Hardening, Data Protection & Payment Integrity

**Date:** December 9, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa`  
**Git HEAD:** `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`main`, uncommitted local working tree across Phases 0–4; zero commits, pushes, or deployments executed)  
**Pre-Phase 4 Source Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase4_backup_20261209_225304` (`301` files excluding `node_modules`, `.env*`, `dist`, `.git`, `uploads`, `*.key`, `*.pem`; `git_head.txt`, `git_status.txt`, and `git_diff_head.patch` (`2,259,828` bytes) created and verified)

---

## A. Executive Summary & Readiness Verdict

Phase 4 hardened NimuFly's security posture, centralized zero-fee & payment satisfaction enforcement, eliminated admin `localStorage` tokens and plaintext MongoDB refresh tokens, mitigated gateway timeout duplicate-order creation, closed OCR/NoSQL/CSRF/XSS attack surfaces, removed unused vulnerable packages (`picojs` + transitive npm advisories), added `/privacy` and `/terms` legal coverage, hardened Docker & Vercel production configurations, and verified live Atlas schema compatibility cleanly with zero live mutations.

### Overall Verdict: **OFFLINE-VERIFIED LOCAL HARDENING COMPLETE — STAGING/PRODUCTION DEPLOYMENT CUTOVER PENDING**

1. **Completed Locally & Offline-Verified (`323/323` automated assertions, `0` errors):** All 7 offline suites (`Phase 4 Security Hardening 26/26`, `Phase 3 Business Services 40/40`, `Phase 2 Core Visa Workflow 26/26`, `Phase 1 & 1.1 Security 62/62`, `Phase 0 Regressions 39/39`, `CORS Security 25/25`, `Validation Flow Parity 105/105`), `oxlint` (`0` errors, `273` warnings), `vite build` (`1,204.74 kB` JS chunk, `1.22s`), `node --check` on all `38+` modified/new backend files, and live read-only Atlas migration/cleanup dry-runs passed after final edits.
2. **Remaining Blockers Before Live Production Traffic:**
   - **Code Deployment Cutover:** Render (`backend`) and Vercel (`frontend`) still serve baseline `c9106e4`. Phases 0–4 changes remain uncommitted locally.
   - **Post-Deployment Atlas Index Migration (Phase 3 & 4):** `node backend/src/scripts/migratePhase3And4Indexes.js --execute` (`12` `PLANNED_CREATE` indexes + `1` `PLANNED_DROP_POST_CUTOVER` `refreshtokens.token_1`) must run **after** deploying Phase 4 backend code so zero active writers rely on plaintext `RefreshToken.token`.
   - **Live Provider Verification & Config:** Live SMS (`TWILIO_*`/`FAST2SMS_API_KEY`), live Email (`RESEND_API_KEY`), `VITE_RAZORPAY_KEY_ID` on `.env.production`, live Razorpay `rzp_test_*` Checkout & webhook round-trip, Admin setting `pricingUnit` on active Atlas flight reservation package via `/admin/dummy-tickets`, and live Chrome DevTools browser verification remain pending post-deploy.
   - **Advisory Tradeoffs Remaining:** `mongoose@^8.12.1` (`mongodb` major v9 upgrade required for `GHSA-qmhq-mh7j-xr7c` / `GHSA-77w5-j825-v4qm`) and dev/seed-only `xlsx` (`seedExcelDatabase.js` only; `No fix available` on npm).

---

## B. Audit Methodology & Backup Verification

- **Infrastructure Constraints Honored:** Reused shared MongoDB Atlas (`test` DB), private Cloudflare R2 bucket (`nimufly-documents`), existing `.env` secrets, and Razorpay Test Mode. Executed zero live DB writes, zero R2 object mutations, zero seed scripts, zero `syncIndexes()`, zero external SMS/email/Razorpay calls, and zero Git commits/pushes/deployments.
- **Read-Only Live Atlas Snapshot Verified:**
  - Collections: `countries: 54`, `visas: 30` (`27` active, `3` inactive), `documentationservices: 21`, `dummyticketservices: 12`, `users: 10` (`verifiedPhone: 0`, `unverifiedPhone: 8`, `admins: 2`), `applications: 0`, `documents: 9`, `payments: 87`, `dummyticketrequests: 2`, `documentationrequests: 20`, `refreshtokens: 0` (`hasPlainTokenField: 0`, `hasTokenHashField: 0`), `verificationcodes: 0`, `feedbacks: 0`, `auditlogs: 1096`.

---

## C. Complete Cross-Service Endpoint Security Inventory

All active backend endpoints mounted under `/api/v1` (`backend/src/routes/*.js`):

| Router | Method & Route | Auth / RBAC | Rate Limit / CSRF | Validation / Protections | Phase 4 Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET /health` | Public | `standardLimiter` | Basic liveness JSON | Existing |
| **Health** | `GET /health/ocr-diagnostics` | `authenticate`, `ADMIN` | `standardLimiter` | Omits raw stack/paths in prod (`health.controller.js`) | **Hardened (P1 closed)** |
| **Media** | `GET /media/*` | Public catalog media | `standardLimiter` | Path traversal sanitized | Existing |
| **Auth** | `POST /auth/register`, `/login` | Public | `authLimiter` | Joi schemas; `/login` blocks Admin/SuperAdmin into customer cookie; strips raw `refreshToken` from JSON | **Hardened** |
| **Auth** | `POST /auth/admin/login` | Public (Admin cred) | `authLimiter` | Sets isolated `adminRefreshToken` HttpOnly cookie; no JSON `refreshToken` | **Added & Hardened** |
| **Auth** | `POST /auth/google` | Public (GIS ID token) | `authLimiter` | `googleAuthSchema`; conflict-safe passwordless guard (`409`) | Preserved + Hardened |
| **Auth** | `POST /auth/google/link` | `authenticate` | `authLimiter` + CSRF header | Requires existing valid user session + email match | Preserved |
| **Auth** | `POST /auth/refresh` | `refreshToken` HttpOnly cookie | `refreshLimiter` + `requireCsrfProtection` | SHA-256 `tokenHash` lookup, `purpose: 'CUSTOMER'`, atomic rotation & replay family revocation + `tokensInvalidatedAt` | **Hardened (P1/P2)** |
| **Auth** | `POST /auth/admin/refresh` | `adminRefreshToken` cookie | `refreshLimiter` + `requireCsrfProtection` | SHA-256 `tokenHash` lookup, `purpose: 'ADMIN'`, blocks customer tokens (`401`/`403`) | **Added & Hardened** |
| **Auth** | `POST /auth/logout`, `/admin/logout` | `optionalAuthenticate` | `requireCsrfProtection` | Revokes DB digest & clears role-specific cookie without cross-clearing | **Hardened** |
| **Auth** | `GET/PATCH/PUT /auth/me`, `/profile` | `authenticate` | `standardLimiter` | Resets `isPhoneVerified`/`canonicalPhone` on phone edit; strips sensitive fields | Preserved |
| **Auth** | `POST /auth/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` | Public | `authLimiter` | Unverified email reset/resend protections preserved; generic non-enumerating responses | Preserved |
| **Auth** | `POST /auth/verification/send-otp`, `/verify-otp`, `/status` | `optionalAuthenticate` / Public | `otpLimiter` + Mongo 15m target cap (`8`) | Atomic cooldown index + purpose fencing (blocks `GENERAL` -> `LOGIN_OTP`) + `finalizingOwnerToken` fencing | **Hardened (P1)** |
| **Countries** | `GET /countries`, `/:idOrSlug`, `/:countryId/visas` | Public | `standardLimiter` | Query validation; read-only | Existing |
| **Countries** | `POST/PUT/PATCH/DELETE /countries*` | `authenticate`, `ADMIN` | `standardLimiter` + explicit `ADMIN` FE ctx | Joi validation + RBAC | Preserved |
| **Visas** | `GET /visas`, `/visas/search`, `/visas/:idOrSlug` | Public | `standardLimiter` | Added `validate(visaQuerySchema, 'query')` on `/search` + string `escapeRegex` (`ReDoS`/NoSQL protection) | **Hardened (P2)** |
| **Visas** | `POST/PUT/PATCH/DELETE /visas*` | `authenticate`, `ADMIN` | `standardLimiter` | `pricingService` bounds validation + `AUDIT_ACTIONS.PRICE_UPDATE` | Preserved |
| **Apps** | `POST /applications/passport-ocr`, `/passport-photo` | `optionalAuthenticate` | `uploadLimiter` | Pre-Sharp magic-byte/XSS `validateFilePayload`, buffer cleared in `finally`, `limitInputPixels`, staged doc ownership check | **Hardened (P1/P2)** |
| **Apps** | `POST /applications`, `/claim`, `GET /`, `/:idOrRef*`, `PUT/PATCH /:idOrRef` | `authenticate` (+ ownership / `ADMIN`) | `standardLimiter` / `claimLimiter` | `updateApplicationSchema` strips client payment statuses; full DOB/passport validation; fail-closed guest claim | **Hardened (P0/P1)** |
| **Apps** | `POST /:idOrRef/documents`, `POST /:idOrRef/actions`, `POST /:idOrRef/feedback` | `authenticate` + Ownership | `uploadLimiter` / `standardLimiter` | Ownership + `stagingSessionHash`/`checkoutSessionId` scoping; R2 cleanup on rollback | Preserved + Hardened |
| **Apps** | `DELETE /:idOrRef`, `POST /:idOrRef/correction-requests`, `issued-visas`, `issue-visa` | `authenticate`, `ADMIN` | `standardLimiter` / `uploadLimiter` | Stage 1 gov-fee gate before processing; per-traveller PDF check before `VISA_ISSUED` | **Hardened (P1)** |
| **Documents** | `POST /documents/session`, `/passport-ocr`, `/`, `/upload` | `optionalAuthenticate` / Owner | `uploadLimiter` | Pre-process file scan, R2 upload rollback on staging DB error, staging hash scoped to `checkoutSessionId` | **Hardened (P1)** |
| **Documents** | `GET /documents/:id*`, `DELETE /:id`, `PATCH /:id/status` | `authenticate` + Ownership / `ADMIN` | `standardLimiter` | `paymentPolicy.js` delivery gates (`ISSUED_VISA` & `DELIVERABLE`); `serveLocalRawFile` disabled in prod (`404`) + `timingSafeEqual` | **Hardened (P0/P1)** |
| **Payments** | `POST /payments/initialize`, `/create-order`, `/verify` | `authenticate` + Ownership / `ADMIN` | `paymentLimiter` | `paymentLocks` + timeout `uncertainReceipt` reconciliation (`GET /v1/orders?receipt=`), blocks `CANCELLED`/`REJECTED` apps, HMAC + capture verify | **Hardened (P0/P1)** |
| **Payments** | `POST /payments/reconcile` | `authenticate`, `ADMIN` | `paymentLimiter` | Admin manual capture lookup & atomic reconciliation (`payment.service.js`) | **Added (Task 4.3)** |
| **Payments** | `POST /payments/webhook` | Razorpay HMAC signature | Raw body check (`typeof req.rawBody === 'string'`) | `x-razorpay-event-id` replay dedupe (`metadata.processedWebhookEventIds`), order/notes checks, out-of-order ignore | **Hardened (P0/P1)** |
| **Doc Svcs** | `GET /documentation-services*`, `POST /requests/quote` | Public | `standardLimiter` | Server-authoritative `pricingService` quote | Preserved |
| **Doc Svcs** | `POST/GET/PATCH /documentation-services/requests*`, `POST .../deliverable`, catalog CRUD | `authenticate` (+ Owner / `ADMIN`) | `standardLimiter` / `uploadLimiter` | Unpaid orders blocked from `ACTION_REQUIRED` & deliverable upload (`paymentPolicy.js`); safe prototype lookup | **Hardened (P0)** |
| **Dummy Tickets** | `GET /dummy-tickets*`, `POST /requests/quote`, CRUD & `requests*` | Public / `authenticate` (+ Owner / `ADMIN`) | `standardLimiter` / `uploadLimiter` | Explicit `DUMMY_TICKET_STATUS_TRANSITIONS` state machine blocks unpaid advance; `paymentPolicy.js` deliverable gate | **Hardened (P0)** |
| **Hotels** | `GET /hotel-services*`, `POST /requests/quote`, `requests*`, CRUD | Public / `authenticate` / `ADMIN` | `standardLimiter` | Safely gated (`isConfigured: false`, `isActive: false` by default); uses `paymentPolicy.js` | Preserved + Hardened |
| **Support** | `POST /support/requests`, `GET/PATCH /support/requests*` | `optionalAuthenticate` / `ADMIN` | `standardLimiter` | Joi schema + Admin management (`AdminSupportPage.jsx`) | Preserved |
| **Admin** | `GET /admin/dashboard-stats`, `/audit-logs`, `POST /admin/upload-image` | `authenticate`, `ADMIN` | `standardLimiter` + `uploadLimiter` on upload | Strict `ADMIN`/`SUPER_ADMIN` RBAC + upload rate limiter added | **Hardened (P2)** |

---

## D. Vulnerability Classification Matrix & Remediations (P0–P3)

| ID | Sev | Area | Confirmed Defect / Risk | Relevant Files | Remediation Implemented | Verification |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **P4-01** | **P0** | Zero-Fee Gate | `totalAmount === 0` alone authorized deliverables/downloads regardless of `paymentStatus` or missing snapshot | `paymentPolicy.js`, `document.service.js`, `sanitize.js` | Created centralized `paymentPolicy.js`; requires `SUCCESS` (plus verified `Payment` record for async downloads) OR `NO_PAYMENT_REQUIRED` + exact `0` valid `pricingSnapshot` | Group A (`[PASS] x2`) |
| **P4-02** | **P0** | Unpaid Fulfillment Bypass | `documentationRequest.service.js` & `dummyTicketRequest.service.js` allowed advancing status/corrections or deliverable upload on unpaid orders | `documentationRequest.service.js`, `dummyTicketRequest.service.js`, `statuses.js` | Added centralized payment gate before corrections & deliverable upload + `DUMMY_TICKET_STATUS_TRANSITIONS` matrix | Group A (`[PASS] x2`) |
| **P4-03** | **P0** | Client Field Injection | `updateApplicationSchema` / `updateApplication` lacked strict stripping of payment status fields & complete traveller date checks | `application.validator.js`, `application.service.js` | Stripped client payment status keys in validator + service, added DOB/passport/validity checks + `VISA_ISSUED` per-traveller PDF guard | Group A (`[PASS]`) |
| **P4-04** | **P1** | Payment Timeout Dupes | Razorpay order timeout dropped lock, allowing retry after cooldown to spawn duplicate orders | `payment.service.js`, `payment.routes.js`, `payment.validator.js` | Added `uncertainReceipt` + `_reconcileUncertainReceiptOrder` (`GET /v1/orders?receipt=`), cooldown `503`, `CANCELLED` block, Admin `/payments/reconcile` | Group B (`[PASS] x3`) |
| **P4-05** | **P1** | Webhook Spoof / Replay | No event-ID dedupe, out-of-order `payment.failed` could regress captured status, missing strict `rawBody` type guard | `payment.service.js`, `payment.controller.js` | Deduplicated `x-razorpay-event-id`, enforced `typeof req.rawBody === 'string'` in prod, validated `notes.resourceType` & ignored late failures | Group B (`[PASS]`) |
| **P4-06** | **P1** | Plaintext Refresh Tokens | `RefreshToken` stored raw refresh tokens in DB (`token_1`) | `RefreshToken.js`, `auth.service.js`, `User.js` | Replaced with SHA-256 `tokenHash`, `purpose`, family replay revocation setting `User.tokensInvalidatedAt`, stopped returning raw `refreshToken` in HTTP JSON | Group C (`[PASS] x2`) |
| **P4-07** | **P1** | Admin Token in `localStorage` | Admin JWT persisted in browser `localStorage` (`mrvisa_admin_token`), exposed to XSS | `apiClient.js`, `AdminLayout.jsx`, `authService.js`, `auth.controller.js`, `auth.routes.js` | Moved `adminTokenStore` to memory + isolated `adminRefreshToken` `HttpOnly` cookie (`/auth/admin/login`, `/refresh`, `/logout`); purged legacy `localStorage` keys & blocked Admin into customer login | Group A & C (`[PASS]`) |
| **P4-08** | **P1** | Auth Middleware & OTP Bypass | Legacy JWT claim fallback; `GENERAL` OTP usable across purposes; memory-only target rate limit; `FINALIZING` lock missing owner fencing | `auth.middleware.js`, `VerificationCode.js`, `verification.service.js` | Strict `issuer`/`audience`/`HS256`/`tokensInvalidatedAt`; removed `GENERAL` cross-purpose bypass; Mongo 15m target cap (`8`); `finalizingOwnerToken` fencing | Group D (`[PASS] x4`) |
| **P4-09** | **P1** | Public OCR Diagnostics & FileXSS | `/health/ocr-diagnostics` publicly exposed runtime diagnostics; SVG/HTML payloads passed into Sharp before signature scan; `/raw/*` accessible if misconfigured | `routes/index.js`, `health.controller.js`, `application.controller.js`, `document.controller.js`, `passportOcr.service.js`, `photoValidation.service.js`, `pdfConverter.js` | Locked `/health/ocr-diagnostics` to `ADMIN`; pre-Sharp `validateFilePayload` + `finally` buffer zeroing + R2 rollback + `limitInputPixels: 50000000` + `MAX_PDF_PAGES_FOR_OCR = 10`; disabled `serveLocalRawFile` in prod (`404`) + `timingSafeEqual` | Group E (`[PASS] x4`) |
| **P4-10** | **P1** | NoSQL, Prototype Pollution, CSRF & Headers | `/visas/search` skipped query Joi validation; `$` / `__proto__` keys not blocked cleanly; cookies lacked CSRF header check; missing CSP/no-store headers; PII in logs | `security.middleware.js`, `app.js`, `visa.routes.js`, `visa.service.js`, `logger.js`, `error.middleware.js`, `documentationRequest.service.js` | Added `sanitizeDangerousKeysMiddleware`, `requireCsrfProtection`, `noStoreSensitiveResponses`, Helmet CSP/deny framing, `visaQuerySchema`, redaction keys & masked prod 500/`E11000` errors | Group F (`[PASS] x4`) |
| **P4-11** | **P2** | Frontend Security, Legal & Containers | Broken `AccountPage.jsx` preview call, unsandboxed admin PDF iframe, missing `noreferrer` on `window.open`, no `/privacy` or `/terms`, unused `picojs` + npm CVEs, root containers | `AccountPage.jsx`, `AdminApplicationsPage.jsx`, `AdminDocumentationPage.jsx`, `AdminDummyTicketsPage.jsx`, `PrivacyPolicyPage.jsx`, `TermsPage.jsx`, `vercel.json`, `Dockerfile`, `backend/Dockerfile`, `package.json` | Fixed preview, sandboxed iframe, `noreferrer`, added legal pages & Register notice, removed `picojs`, `npm audit fix` (FE 0 vulns; BE 7->3), hardened `vercel.json` headers & Docker `npm ci --omit=dev` + `USER nimufly` | `oxlint`, `vite build`, `npm audit` |
| **P4-12** | **P3** | Orphaned Upload Cleanup | No safe dry-run CLI tool existed to inspect expired unclaimed staged uploads | `cleanupStagedUploads.js` | Created `cleanupStagedUploads.js` defaulting to `--dry-run` (exited 0, found 0 expired staged records) | Dry-run verified |

---

## E. Payment Policy, Timeout Reconciliation & Webhook Security (`paymentPolicy.js` & `payment.service.js`)

1. **Centralized Payment Satisfaction (`backend/src/constants/paymentPolicy.js`):**
   - `getAuthoritativeStageAmount(resourceType, resource, paymentStage)` reads immutable `pricingSnapshot` (or explicitly verified visa fields) and rejects missing, null, `NaN`, or negative values without coercing absent values to `0`.
   - `evaluatePaymentSatisfaction(...)` authorizes processing or delivery **only** when `status === 'SUCCESS'` OR `(status === 'NO_PAYMENT_REQUIRED' && authoritativeAmount === 0)`.
   - `verifyPaymentSatisfactionWithRecord(...)` additionally verifies a persisted `Payment` document matching `(resourceType, resourceId, paymentStage, status: 'SUCCESS', customerId)` before issuing signed document/visa download URLs.
2. **Timeout Recovery & Idempotency:**
   - Gateway timeouts persist `paymentLocks[stage].uncertainTimeout = true` + `uncertainReceipt` and return `502`, enforcing a 20s cooldown (`503`) before `_reconcileUncertainReceiptOrder()` queries Razorpay `GET /v1/orders?receipt=...` and reuses an already-created order instead of duplicating it.
   - `POST /api/v1/payments/reconcile` (`ADMIN`) provides audited recovery for interrupted client captures.
   - `handleRazorpayWebhook` tracks `x-razorpay-event-id` inside `metadata.processedWebhookEventIds`, rejects non-string raw payloads in production, enforces `notes.resourceType` consistency, and ignores late `payment.failed` events on captured orders.

---

## F. Authentication, Refresh Tokens, Admin Isolation & OTP Hardening

- **SHA-256 Refresh Token Storage & Replay Detection:** `RefreshToken` stores 64-char hex SHA-256 `tokenHash` + `purpose` (`'CUSTOMER' | 'ADMIN'`). Replaying an already-rotated token revokes the entire token family and updates `User.tokensInvalidatedAt`, immediately rejecting even unexpired access JWTs via `auth.middleware.js`. *(Verified: live Atlas currently has `refreshtokens: 0`, so zero active sessions are disrupted cleanly at cutover.)*
- **Zero-`localStorage` Admin Session:** `AdminLayout.jsx` and `apiClient.js` store admin access tokens strictly in JavaScript memory, backed by isolated `HttpOnly` cookie `adminRefreshToken` via `/auth/admin/login`, `/auth/admin/refresh`, and `/auth/admin/logout`. Customer login rejects `ADMIN`/`SUPER_ADMIN` accounts from entering customer session state, and `authService.logout` clears temporary upload `sessionStorage` tokens.
- **OTP Hardening:** Closed the `GENERAL` purpose loophole (OTPs must match their exact purpose context), added persistent MongoDB 15-minute target caps (`OTP_TARGET_MAX_PER_WINDOW = 8`), atomic cooldown upserts, and `finalizingOwnerToken` ownership fencing during `FINALIZING -> CONSUMED` transitions.

---

## G. Storage, File Validation, OCR & Infrastructure Security

- **Pre-Decode Payload Screening:** `application.controller.js` and `document.controller.js` invoke `validateFilePayload()` (magic-byte + SVG/HTML/script checks) before Sharp/OCR processing, zero uploaded memory buffers in `finally`, and roll back orphaned R2 objects if staging DB persistence fails.
- **DoS Bounds:** Added `limitInputPixels: 50000000`, `MAX_PDF_PAGES_FOR_OCR = 10`, `OcrConcurrencyLock` queue cap (`maxQueue = 4`), `uploadLimiter` on `POST /admin/upload-image`, and disabled `serveLocalRawFile` (`404`) when `NODE_ENV === 'production'`.
- **Docker, Headers & Legal:** Hardened root `Dockerfile` and `backend/Dockerfile` (`npm ci --omit=dev`, non-root `USER nimufly`, `.dockerignore`), expanded `vercel.json` CSP/security/no-cache headers, and added `PrivacyPolicyPage.jsx` (`/privacy`), `TermsPage.jsx` (`/terms`), and registration consent text (`RegisterPage.jsx`).

---

## H. Dependency Vulnerability Audit (Before vs After)

| Package Scope | Before Phase 4 | Phase 4 Actions Taken | After Phase 4 (Observed `npm audit`) | Remaining Risk & Rationale |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend (`package.json`)** | `4` high vulnerabilities | Ran non-breaking `npm audit fix` | **`0 vulnerabilities`** (`found 0 vulnerabilities`) | None |
| **Backend (`backend/package.json`)** | `7` vulnerabilities (incl. `picojs`, `body-parser`, `follow-redirects`, `joi`, `qs`, `mongodb`/`mongoose`, `xlsx`) | Uninstalled unused `picojs`; ran non-breaking `npm audit fix` | **`3 vulnerabilities` (`1` high, `2` critical)** | **`mongodb` (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`)**: upgrade requires `mongoose@9.13.3` breaking major bump — deferred with regression testing required. **`xlsx` (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`)**: `No fix available`; imported solely in manual CLI script `seedExcelDatabase.js` and never exposed on live HTTP routes. |

---

## I. Complete Atlas Visa Catalogue & Pricing Audit Matrix (All 30 Records — Read-Only)

Observed directly from live MongoDB Atlas (`visas: 30` = `27` active + `3` inactive; zero catalogue records modified):

| # | Atlas ID | Country | Title | Gov Fee | Service Fee | Total | Currency | Status (`isActive`) | Stage-1 / Zero-Fee Notes |
| :---: | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | `6ab911e52db5dec0e1b787a9` | Georgia | Georgia E-Visa | ₹3,500 | ₹1,200 | ₹4,700 | INR | `true` | Standard two-stage |
| 2 | `6ab911e62db5dec0e1b787af` | Russia | Russia E-Visa | ₹5,700 | ₹1,200 | ₹6,900 | INR | `true` | Standard two-stage |
| 3 | `6ab911e62db5dec0e1b787b5` | Azerbaijan | Azerbaijan E-Visa | ₹3,000 | ₹1,200 | ₹4,200 | INR | `true` | Standard two-stage |
| 4 | `6ab911e62db5dec0e1b787bb` | Thailand | Thailand Digital Arrival Card (TDAC) | **₹0** | ₹500 | ₹500 | INR | `true` | Stage 1 `NO_PAYMENT_REQUIRED`; Stage 2 ₹500 |
| 5 | `6ab911e72db5dec0e1b787c1` | Malaysia | Malaysia Digital Arrival Card (MDAC) | **₹0** | ₹500 | ₹500 | INR | `true` | Stage 1 `NO_PAYMENT_REQUIRED`; Stage 2 ₹500 |
| 6 | `6ab911e72db5dec0e1b787c7` | Vietnam | Vietnam E-Visa | ₹2,600 | ₹1,200 | ₹3,800 | INR | `true` | Standard two-stage |
| 7 | `6ab911e82db5dec0e1b787cd` | Cambodia | Cambodia E-Visa | ₹3,050 | ₹1,200 | ₹4,250 | INR | `true` | Standard two-stage |
| 8 | `6ab911e82db5dec0e1b787d3` | Bahrain | Bahrain E-Visa | ₹4,500 | ₹1,200 | ₹5,700 | INR | `true` | Standard two-stage |
| 9 | `6ab911e82db5dec0e1b787d9` | Indonesia | Indonesia Tourist Visa | ₹2,900 | ₹1,200 | ₹4,100 | INR | `true` | Standard two-stage |
| 10 | `6ab911e92db5dec0e1b787df` | Sri Lanka | Sri Lanka Electronic Travel Authorization (ETA) | **₹0** | ₹1,200 | ₹1,200 | INR | `true` | Stage 1 `NO_PAYMENT_REQUIRED`; Stage 2 ₹1,200 |
| 11 | `6ab911e92db5dec0e1b787e5` | Uzbekistan | Uzbekistan E-Visa | ₹2,150 | ₹1,200 | ₹3,350 | INR | `true` | Standard two-stage |
| 12 | `6ab911e92db5dec0e1b787eb` | Kenya | Kenya ETA | ₹3,450 | ₹1,200 | ₹4,650 | INR | `true` | Standard two-stage |
| 13 | `6ab911ea2db5dec0e1b787f1` | Egypt | Egypt E-Visa | ₹3,000 | ₹1,200 | ₹4,200 | INR | `true` | Standard two-stage |
| 14 | `6ab911ea2db5dec0e1b787f7` | Oman | Oman E-Visa | ₹1,650 | ₹1,200 | ₹2,850 | INR | `true` | Standard two-stage |
| 15 | `6ab911eb2db5dec0e1b787fd` | Maldives | Maldives Traveller Declaration arrival card | **₹0** | ₹500 | ₹500 | INR | `true` | Stage 1 `NO_PAYMENT_REQUIRED`; Stage 2 ₹500 |
| 16 | `6ab911eb2db5dec0e1b78803` | Mauritius | Mauritius All-in-One Travel Digital Form | **₹0** | ₹500 | ₹500 | INR | `true` | Stage 1 `NO_PAYMENT_REQUIRED`; Stage 2 ₹500 |
| 17 | `6ab911eb2db5dec0e1b78809` | Qatar | Qatar E-Visa | ₹900 | ₹1,200 | ₹2,100 | INR | `true` | Standard two-stage |
| 18 | `6ab911ec2db5dec0e1b7880f` | Jordan | Jordan E-Visa | ₹5,600 | ₹1,200 | ₹6,800 | INR | `true` | Standard two-stage |
| 19 | `6ab911ec2db5dec0e1b78815` | Philippines | Philippines E-Visa | ₹6,240 | ₹1,200 | ₹7,440 | INR | `true` | Standard two-stage |
| 20 | `6ab911ed2db5dec0e1b7881b` | Saudi Arabia | Saudi Arabia E-Visa | ₹10,650 | ₹1,200 | ₹11,850 | INR | `true` | Standard two-stage |
| 21 | `6ab911ed2db5dec0e1b78821` | Kyrgyzstan | Kyrgyzstan E-Visa | ₹14,000 | ₹1,200 | ₹15,200 | INR | `true` | Standard two-stage |
| 22 | `6ab911ee2db5dec0e1b78827` | Laos | Laos E-Visa | ₹4,950 | ₹1,200 | ₹6,150 | INR | `true` | Standard two-stage |
| 23 | `6ab911ee2db5dec0e1b7882d` | Mongolia | Mongolia E-Visa | ₹550 | ₹1,200 | ₹1,750 | INR | `true` | Standard two-stage |
| 24 | `6ab911ef2db5dec0e1b78833` | Ethiopia | Ethiopia E-Visa | ₹6,150 | ₹1,200 | ₹7,350 | INR | `true` | Standard two-stage |
| 25 | `6ab911ef2db5dec0e1b78839` | Tajikistan | Tajikistan E-Visa | ₹3,050 | ₹1,200 | ₹4,250 | INR | `true` | Standard two-stage |
| 26 | `6ab911f02db5dec0e1b7883f` | Madagascar | Madagascar E-Visa | ₹1,000 | ₹500 | ₹1,500 | INR | `true` | Standard two-stage |
| 27 | `6ab911f02db5dec0e1b78845` | United Arab Emirates | United Arab Emirates Tourist Visa | ₹7,100 | ₹900 | ₹8,000 | INR | `true` | Standard two-stage |
| 28 | `6ac23ea5c116a731c7cdcf5b` | Test Destination 1791114915694 | Tourist Visa 30 Days 1791114915694 | ₹0 | ₹1,500 | ₹1,500 | INR | **`false`** | Historical inactive test record |
| 29 | `6ac2516463ff1f29071db2d0` | Georgia | UK Standard Visitor Visa | ₹12,000 | ₹2,500 | ₹14,500 | INR | **`false`** | Historical inactive test record |
| 30 | `6ac2518f18b8ae54c39043fe` | Georgia | UK Standard Visitor Visa | ₹12,000 | ₹2,500 | ₹14,500 | INR | **`false`** | Historical inactive duplicate inactive record |

*(Non-visa reference pricing preserved intact: Cover Letter ₹999, Travel Itinerary ₹1,199, ITR + Computation ₹1,499, IEC ₹500 gov + ₹1,499 service = ₹1,999, Udyam/MSME ₹999, active flight package ₹499 with `pricingUnit` unset in Atlas, inactive multi-city flight ₹899, hotels disabled.)*

---

## J. Controlled Index Migration Plan (`migratePhase3And4Indexes.js` Dry-Run)

Executed `node backend/src/scripts/migratePhase3And4Indexes.js` (read-only dry-run default; `MIG_EXIT=0`, zero DB mutations):

| # | Collection | Index Name | Planned Action | Purpose |
| :---: | :--- | :--- | :--- | :--- |
| 0 | `refreshtokens` | `tokenHash_1` | `PLANNED_CREATE` | Phase 4 hashed refresh token lookup & uniqueness |
| 1 | `refreshtokens` | `user_1_purpose_1_isRevoked_1` | `PLANNED_CREATE` | Phase 4 purpose-isolated session revocation (`CUSTOMER` vs `ADMIN`) |
| 2 | `payments` | `application_1_paymentStage_1_status_1` | `PLANNED_CREATE` | Fast two-stage Visa payment lookup & reconciliation |
| 3 | `payments` | `resourceType_1_documentationRequest_1_paymentStage_1_status_1` | `PLANNED_CREATE` | Phase 3/4 Documentation payment verification & deliverable gating |
| 4 | `payments` | `resourceType_1_dummyTicketRequest_1_paymentStage_1_status_1` | `PLANNED_CREATE` | Phase 3/4 Flight itinerary payment verification & deliverable gating |
| 5 | `documentationrequests` | `customer_1_checkoutSessionId_1` | `PLANNED_CREATE` | Phase 3 Documentation checkout idempotency |
| 6 | `documentationrequests` | `customer_1_createdAt_-1` | `PLANNED_CREATE` | Customer unified order history query optimization |
| 7 | `dummyticketrequests` | `customer_1_checkoutSessionId_1` | `PLANNED_CREATE` | Phase 3 Flight reservation checkout idempotency |
| 8 | `dummyticketrequests` | `customer_1_createdAt_-1` | `PLANNED_CREATE` | Customer unified order history query optimization |
| 9 | `hotelservices` | `slug_1` | `PLANNED_CREATE` | Hotel catalog slug uniqueness |
| 10 | `hotelrequests` | `customer_1_checkoutSessionId_1` | `PLANNED_CREATE` | Hotel reservation checkout idempotency |
| 11 | `contactrequests` | `referenceNumber_1` | `PLANNED_CREATE` | Support ticket reference uniqueness |
| 12 | `refreshtokens` | `token_1` | `PLANNED_DROP_POST_CUTOVER` | Legacy plaintext `token_1` index (`0` plain records); drop **only after** deploying Phase 4 backend & verifying `tokenHash_1` |

---

## K. Complete Automated Verification Results (Final Post-Edit Pass)

| Check / Suite | Mode & Scope | Outcome | Details |
| :--- | :--- | :---: | :--- |
| `verifyPhase4SecurityHardening.js` | Offline Express + mocked Atlas/R2/Razorpay/SMS | **26 / 26 PASSED (`0` failed)** | Groups A–F: zero-fee gates, timeout reconciliation, admin `/payments/reconcile`, webhook replay, `tokenHash`, cookie+DB isolation, replay JWT revocation, OTP purpose+rate-limit+fencing, `/health/ocr-diagnostics`, XSS upload scan, raw block, NoSQL/`__proto__`, CSRF, headers, PII redaction |
| `verifyPhase3BusinessServices.js` | Offline Express + mocked stores/providers | **40 / 40 PASSED (`0` failed)** | Dynamic `pricingService`, IEC ₹1,999, documentation & multi-city flight checkout, `PRICE_CHANGED`, Hotel safety gate, deliverables, Travel Support |
| `verifyPhase2VisaWorkflow.js` | Offline Express + mocked stores/providers | **26 / 26 PASSED (`0` failed)** | 1–8 traveller docs, shared/conditional docs, OCR & photo validation, Stage 1 & Stage 2, PDF issuance/download |
| `verifyPhase1Security.js` | Offline Express + mocked stores (`readyState === 0`) | **62 / 62 PASSED (`0` failed)** | Phase 1 & 1.1 auth/OTP/guest/R2/migration safety assertions |
| `verifyPhase0Regressions.js` | Isolated mocked FE stores & validator parity | **39 / 39 PASSED (`0` failed)** | Admin token routing, session restore coalescing, `VisaFilterBar`, phone parity |
| `verifyCorsSecurity.js` | Real Express HTTP + strict allowlist unit checks | **25 / 25 PASSED (`0` failed)** | Production origins allowed; attacker/lookalike/null/plain HTTP rejected |
| `testFlow.js` | Shared FE/BE email, phone, name, passport & Joi | **105 / 105 PASSED (`0` failed)** | Zero FE/BE validation mismatches |
| **Combined Offline Suite Total** | **All 7 automated verification scripts** | **323 / 323 PASSED (`0` failed)** | Executed sequentially cleanly after final code edit (`exit 0`) |
| `oxlint` (`npm run lint -- --quiet`) | Static lint across `268` frontend files | **0 errors** (`273` warnings) | Exit `0` |
| `vite build` (`npm run build`) | Production client bundle (`1,970` modules) | **PASSED** (`1.22s`) | `index-wfEFqp1s.js` `1,204.74 kB` (`266.33 kB` gzip) |
| `node --check` | Syntax validation on Phase 4 scripts & backend files | **PASSED** (`exit 0`) | Zero syntax errors |
| `migratePhase3And4Indexes.js` | Read-only live Atlas dry-run | **PASSED** (`exit 0`) | `12` `PLANNED_CREATE`, `1` `PLANNED_DROP_POST_CUTOVER`, zero DB writes |
| `cleanupStagedUploads.js` | Read-only live Atlas dry-run | **PASSED** (`exit 0`) | Found `0` expired unclaimed staged records |
| Live Browser & Live External Providers | Real Chrome E2E, live Razorpay Checkout, R2 signed round-trip, SMS/Email delivery | **NOT EXECUTED LOCALLY** | Intentionally deferred until post-deployment cutover & provider env setup |

---

## L. Remaining Risk Register & Deployment Cutover Steps

1. **Deployment Cutover Sequence (Order Matters):**
   - Review `git status` & commit Phases 0–4 changes on `main`; push/deploy backend to Render and frontend to Vercel (set `VITE_RAZORPAY_KEY_ID` in Vercel/`.env.production`).
   - Configure live SMS (`TWILIO_*` or `FAST2SMS_API_KEY`) and Email (`RESEND_API_KEY`, `EMAIL_FROM`) credentials on Render.
   - **After** Render rolls over to the Phase 4 build, run `node backend/src/scripts/migratePhase3And4Indexes.js --execute` against Atlas to create the `12` new indexes and safely drop legacy `refreshtokens.token_1`.
   - Sign in as Admin at `/admin/dummy-tickets` and set `pricingUnit` (`PER_BOOKING` or `PER_PASSENGER`) on active Atlas flight reservation packages.
   - Run staging E2E tests (OTP auto-auth, Stage 1 & Stage 2 Razorpay `rzp_test_*` Checkout + webhook, Documentation & Flight checkout, Admin deliverable & visa PDF download).
2. **Deferred Optimizations & Long-Term Items (Out of Scope for Phase 4):**
   - Replace `seedExcelDatabase.js` dependency on `xlsx` (optional) and schedule planned major upgrade to `mongoose@9.x` to clear remaining 3 backend npm advisories.
   - Route-level `React.lazy()` code-splitting to bring `1,204.74 kB` main bundle under `500 kB`, compress `hero-bg.png` (`2,004.38 kB`), build dedicated Admin Customer/Notification/Reports dashboards, and resolve remaining tablet `768–1023px` nav polish.
