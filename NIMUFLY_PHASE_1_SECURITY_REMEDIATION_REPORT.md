# NimuFly — Phase 1: Critical Security Remediation & Automatic Customer Authentication Report

**Date:** December 8, 2026  
**Repository Root:** `c:\Users\Acer\Desktop\MRVisa`  
**Base Commit (`HEAD`):** `c9106e4` on `main` (zero commits, pushes, or deployments performed)  
**Pre-Phase 1 Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase1_backup_20261208_225451` (`280` snapshot files, `60/60` changed/untracked files SHA-256 verified, `0` `.env*` leaks, `0` `node_modules` leaks)

---

## 9.1 Executive Summary

Phase 1 implemented NimuFly's **automatic passwordless customer authentication via checkout mobile OTP**, **account-first application ownership**, **temporary cryptographic upload sessions for pre-auth uploads**, **server-authoritative R2/payment/visa-delivery enforcement**, and **OTP anti-replay/non-disclosure hardening**, while preserving NimuFly's zero-login-wall pre-checkout UX and Phase 0 stabilization fixes.

### Key Outcomes
- **Seamless Checkout Authentication (Zero Login Wall):** Anonymous customers continue browsing destinations, filling multi-traveller applications, and uploading passport scans/photographs before signing in. When clicking **Continue to Payment** and verifying the 6-digit mobile OTP in the existing OTP modal, the backend automatically authenticates an existing verified-phone customer or provisions a new passwordless `CUSTOMER` account, attaches an `HttpOnly` refresh cookie + JWT access token, atomically binds the temporary upload session documents and newly submitted application to that customer's immutable `_id`, and proceeds directly to Razorpay Checkout.
- **Returning Passwordless Login:** Auto-created customers can sign back in on [LoginPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/auth/LoginPage.jsx) via a dedicated **Continue with OTP** tab alongside Google Sign-In and Email/Password login.
- **Eliminated Critical Vulnerabilities:** Removed duplicate unauthenticated `/api/create-order` and `/api/verify-payment` endpoints (and `/api/v1/*` aliases), closed unauthenticated `POST /applications` overwrite and `DRAFT` OTP bypasses, sealed guest/unclaimed PII exposure (`GET /applications/:idOrRef`), secured `/actions` and `/feedback` with strict ownership checks, replaced client-trusted `previousStorageKey` R2 deletions with server-verified replacement ownership, fixed `document.controller.js` streaming, closed all issued-visa delivery bypasses, eliminated `POST /auth/verification/status` token disclosure, added atomic OTP replay/cooldown/purpose/checkout bindings, and locked SMS simulation out of `NODE_ENV=production`.
- **Remaining Risks / Pre-Live Prerequisites:** Real browser E2E checks, live Razorpay Test Mode & R2 round-trip checks, MongoDB Atlas index updates (`users.email` sparse, partial unique `users.phone` where `isPhoneVerified: true`), live SMS/Email credentials, and missing `/terms` and `/privacy` legal pages remain outside offline mocked verification.

---

## 9.2 Automatic Authentication Architecture

1. **New Customer Account Creation (`CHECKOUT_OTP`):**
   - Implemented in `AuthService.authenticateOrRegisterPhoneCustomer()` ([auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js)).
   - Requires verified mobile OTP (`status: 'PENDING' -> 'VERIFIED'`) before provisioning. OTP dispatch (`send-otp`) never creates a user record.
   - Provisions a `CUSTOMER` (`role: ROLES.CUSTOMER`, `authProvider: 'phone'`, `accountOrigin: 'CHECKOUT_OTP'`, `phone: normalizedPhone`, `isPhoneVerified: true`, `phoneVerifiedAt: new Date()`, `isActive: true`) with **no password** (`passwordHash` omitted; zero dummy passwords generated).
   - **Passport Name Handling:** Uses explicit booking contact name when provided, or the primary traveller's normalized passport name (`validateName`) for non-third-party bookings — preserving mononyms (e.g., `"Cher"`), Unicode accents (e.g., `"René"`), hyphens, and apostrophes (e.g., `"O'Connor"`) without fabricating surnames. Falls back to `"NimuFly Customer"` with `isProfileComplete: false` when unavailable.
   - **Optional Email & Conflict Safety:** Schema changes in [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) remove `required: true` on `email` and coerce blank `email`/`phone` strings to `undefined`. During checkout creation, `applicantEmail` is stored ONLY when unused (`isEmailVerified: false`); if another account already holds that email, no account merge occurs and `email` is omitted on the phone-first user without fabricating placeholder addresses. `forgotPassword` in [auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js) refuses password-reset dispatch when `user.passwordHash` is unset and `user.isEmailVerified` is false.
   - **Zero Passport/Photo Profile Contamination:** Passport images are never assigned as `avatar`, and passport numbers/DOBs are kept scoped to `Application.travellers`.
2. **Existing Customer Automatic Login:**
   - Normalized Indian phone lookup matches `{ phone: { $in: ['+91XXXXXXXXXX', 'XXXXXXXXXX', '91XXXXXXXXXX'] }, isPhoneVerified: true }`.
   - Accounts with an **unverified** `phone` (`isPhoneVerified: false`) are never authenticated via OTP.
   - Ambiguous multiple verified matches fail closed (`409 Conflict`); `ADMIN` / `SUPER_ADMIN` phone matches are strictly blocked (`403 Forbidden`); deactivated (`isActive: false`) users remain rejected (`403 Forbidden`).
   - Preserves existing `name`, `email`, `avatar`, `passwordHash`, `googleId`, and prior `Application` history while updating only `lastLoginAt`.
3. **Already-Authenticated Customers & Family Bookings:**
   - When `req.user` is already authenticated as a `CUSTOMER`, `verifyOtp` preserves their session and verified account phone even when the application booking contact is a family member's number — never switching accounts or overwriting profile identity.
4. **Duplicate Account Prevention:**
   - Concurrent `verifyOtp` requests race through an atomic `VerificationCode.findOneAndUpdate({ _id, status: 'PENDING', ... })` gate, allowing only one winner.
   - `authenticateOrRegisterPhoneCustomer()` catches MongoDB `E11000` duplicate-key races and recovers by returning the committed verified-phone record cleanly.
   - Production MongoDB index synchronization for partial phone uniqueness (`{ phone: 1 }, { unique: true, partialFilterExpression: { isPhoneVerified: true, phone: { $type: 'string', $gt: '' } } }`) is documented in Section 9.10.
5. **Google & Email/Password Compatibility:**
   - Existing `login`, `register`, `loginWithGoogle`, `linkGoogleAccount`, and password reset flows remain intact. Added passwordless **Continue with OTP** mode (`purpose: 'LOGIN_OTP'`) in [LoginPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/auth/LoginPage.jsx).

---

## 9.3 Customer Journey (End-to-End Flow)

1. **Browse & Select Visa (Anonymous):** `GET /api/v1/countries`, `GET /api/v1/visas` (`VisaPage.jsx`, `VisaDetailPage.jsx`).
2. **Stage Passport OCR / Photo / Supporting Docs (Temporary Session):**
   - `VisaApplicationPage.jsx` uploads files to `POST /api/v1/applications/passport-ocr`, `POST /api/v1/applications/passport-photo`, or `POST /api/v1/documents/upload`.
   - [document.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/document.service.js) mints a 32-byte `uploadSessionToken`, stores its SHA-256 hash (`stagingSessionHash`) and 24-hour TTL (`stagingExpiresAt`) on a staged `Document` (`application: null`), and returns `uploadSessionToken` (persisted by frontend [documentService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/documentService.js) via `sessionStorage` + `x-upload-session-token` header).
3. **Review & Trigger Checkout OTP:**
   - Clicking **Continue to Payment** opens the existing OTP modal in [VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx) containing the unobtrusive automatic-account notice (without broken or fabricated Terms/Privacy links).
   - `POST /api/v1/auth/verification/send-otp` dispatches OTP with `purpose: 'CHECKOUT_OTP'` and `checkoutSessionId`.
4. **Automatic OTP Auth + Session Establishment:**
   - `POST /api/v1/auth/verification/verify-otp` atomically verifies the OTP, runs `authenticateOrRegisterPhoneCustomer`, sets the `HttpOnly` `refreshToken` cookie, and returns `{ user, tokens: { accessToken, expiresIn }, verificationToken }`.
   - Frontend [authService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/authService.js) sets `customerTokenStore`, sets `nimufly_has_session`, and dispatches `'auth:session-updated'` so [AuthContext.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/context/AuthContext.jsx) becomes authenticated immediately.
5. **Idempotent Finalization & Direct Razorpay Checkout:**
   - `VisaApplicationPage.jsx` submits `POST /api/v1/applications` with `Bearer` JWT, `verificationToken`, `checkoutSessionId`, and `uploadSessionToken`.
   - Backend validates & atomically consumes the `CHECKOUT_OTP` token, verifies & atomically claims all staged `Document` rows for `customerUser._id`, freezes server-side `pricingSnapshot`, creates the `MV-XXXXXX` `Application`, and returns it.
   - `POST /api/v1/payments/create-order` creates a `GOVERNMENT_FEE` order -> opens `window.Razorpay` directly -> `POST /api/v1/payments/verify` confirms captured payment and advances application to `DOCUMENTS_UNDER_REVIEW` -> application appears in authenticated `AccountPage.jsx` history.

---

## 9.4 Vulnerability Remediation Matrix

| ID / Area | Severity | Original Vulnerability | Root Cause | Affected Endpoints | Implemented Fix | Files | Regression Verification | Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AUTH-OTP / ACCT** | **Critical** | No seamless checkout account linking; guests could pay anonymously | `POST /applications` set `customer: null` without OTP auth | `POST /auth/verification/verify-otp`, `POST /applications` | Auto find-or-create passwordless `CUSTOMER` inside verified OTP step; `HttpOnly` cookie + JWT session issued | `auth.service.js`, `verification.service.js`, `auth.controller.js`, `User.js` | Suite 1 (**14/14 assertions pass** offline HTTP) | Live SMS provider & cross-origin browser verification pending |
| **IDOR-APP-01** | **Critical** | Guest `MV-XXXXXX` application PII exposure | `GET /applications/:idOrRef` & `/status` used `optionalAuthenticate` and allowed `customer === null` | `GET /api/v1/applications/:idOrRef`, `/:idOrRef/status` | Required `authenticate`; reject `!currentUser` and reject `application.customer === null` (`403`) on direct lookup | `application.routes.js`, `application.controller.js`, `application.service.js` | Suite 2 (**pass** — anon `401`, non-owner `403`, unclaimed `MV-777888` `403`) | Mocked DB repos |
| **IDOR-APP-02** | **Critical** | `POST /applications` arbitrary `applicationId` overwrite & `DRAFT` OTP bypass | Client `id`/`applicationId` blindly overwrote `Application`; `status: 'DRAFT'` skipped OTP and could still be paid | `POST /api/v1/applications`, `POST /payments/create-order` | Required `authenticate`; rejected `DRAFT` bypass; blocked overwriting foreign/paid/active apps (`403`/`409`); required `CHECKOUT_OTP` consumption | `application.routes.js`, `application.service.js`, `payment.service.js` | Suite 2 (**pass** — anon `401`, `DRAFT` `400`, foreign ref `403`, paid app `409`) | Mocked DB repos |
| **R2-DEL-01** | **Critical** | Unauthenticated arbitrary R2 file delete & read via `previousStorageKey` / `frontStorageKey` | `document.service.js`, `passportOcr.service.js`, `application.controller.js` called `storageService.deleteFile(previousStorageKey)` before ownership checks | `/documents/upload`, `/applications/passport-ocr`, `/applications/passport-photo` | Added `authorizeReplacementTarget` & `assertCanAccessStorageKey` against DB `Document` + `stagingSessionHash`; delete old R2 key only after new DB record commits | `document.service.js`, `passportOcr.service.js`, `application.controller.js` | Suite 3 (**pass** — cross-session `403`, R2 key preserved, safe replacement works) | Mocked R2 (`r2Store` Map) |
| **PAY-DUP-01** | **Critical** | Unauthenticated arbitrary-amount Razorpay `/create-order` & `/verify-payment` | `app.js` & `routes/index.js` exposed unauthenticated `standardPayment.controller` trusting client `amount` | `POST /api/create-order`, `/verify-payment`, `/api/v1/create-order`, `/verify-payment` | Removed duplicate routes & retired `standardPayment.controller.js`, `RazorpayCheckoutButton.jsx`, `createStandardOrder`/`verifyStandardPayment` | `app.js`, `routes/index.js`, `paymentService.js` | Suite 4 (**pass** — `404` on `/api/create-order` & `/api/v1/verify-payment`) | `verifyStandardRazorpayCheckout.js` is now obsolete by design |
| **PAY-OWN-01** | **High** | Guest (`customer: null`) payments & client-side verification gaps | `payment.routes.js` used `optionalAuthenticate` and `payment.service.js` permitted `ownerId == null` | `/api/v1/payments/create-order`, `/initialize`, `/verify` | Switched payment routes to `authenticate`; enforced `ownerId === currentUser._id` (or admin), snapshot amount, stage lock, capture status & webhook HMAC | `payment.routes.js`, `payment.service.js` | Suite 4 (**pass** — anon `401`, non-owner `403`, forged HMAC/uncaptured `400`, capture `200`) | Mocked Razorpay `fetch` |
| **ACT-FB-01** | **High** | Missing ownership checks on `/actions` & `/feedback` | `updateApplicationAction` ignored `currentUser`; `submitFeedback`/`getFeedback` allowed `currentUser === null` and `customer === null` | `POST /applications/:idOrRef/actions`, `POST/GET /:idOrRef/feedback` | Required `authenticate`; enforced strict owner/admin checks and valid state gates in service & controller | `application.routes.js`, `application.controller.js`, `application.service.js` | Suite 2 (**pass** — non-owner actions `403`, anon feedback `401`, non-owner `403`) | Mocked DB repos |
| **VISA-GATE-01** | **Critical** | Multiple issued-visa delivery & unpaid download bypasses | `getDocumentById`, `getDocumentsByApplication`, `getDocumentForApplication`, `COMPLETED`/`APPROVED` `sanitizeApplicationForCustomer`, missing `storageService` import (`L64`) | `/documents/:id`, `/:id/{signed-url,url,download,preview,file}`, `/applications/:ref/documents*`, `GET /applications/:ref` | Centralized `assertDocumentAccessAllowed` & `evaluateVisaDeliveryPolicy` enforcing auth + ownership + actual issuance + `servicePaymentStatus === 'SUCCESS'` (or authoritative zero-fee `NO_PAYMENT_REQUIRED`); fixed `storageService` stream | `document.service.js`, `document.controller.js`, `sanitize.js` | Suite 5 (**pass** — all 6 unpaid endpoints `403`/redacted, admin `200`, paid owner `200`, non-owner `403`) | Full Visa PDF upload/download UI belongs to Phase 2 |
| **OTP-LEAK-01** | **High** | `POST /auth/verification/status` exposed active `verificationToken`; OTP replay & simulation risks | `checkVerificationStatus` returned `verificationToken` without requiring token; `verifyOtp`/`consumeVerificationToken` non-atomic; `ALLOW_SMS_SIMULATION` bypassed `NODE_ENV=production` | `/auth/verification/status`, `/verification/send-otp`, `/verification/verify-otp` | Never return `verificationToken` from status check (require token match); atomic `PENDING->VERIFIED` & `VERIFIED->CONSUMED`; purpose + `checkoutSessionId` binding; blocked SMS simulation in `production`; fixed magic-byte fallback; added `otpLimiter` + `uploadLimiter` | `verification.service.js`, `sms.service.js`, `auth.validator.js`, `auth.routes.js`, `upload.middleware.js`, `rateLimiter.middleware.js` | Suite 6 (**pass** — no token leak, spoofed JPEG `400`, prod sim lock `'none'`) | Live Twilio/Fast2SMS delivery pending provisioning |

---

## 9.5 Application Ownership & Order History

- **Customer ID Ownership:** All newly finalized applications bind strictly to `customer: customerUser._id` (never `null`, never keyed on mutable email/phone strings).
- **Server-Side Reference Allocation:** `_generateUniqueReference()` uses `crypto.randomInt(100000, 1000000)` to allocate `MV-XXXXXX` references server-side and rejects client-forged IDs or overwrite attempts (`403` for cross-customer ref, `409` for already paid/active apps).
- **Checkout Idempotency:** `Application.checkoutSessionId` scopes each checkout flow to `(customer, checkoutSessionId)`. Retries after OTP verification/finalization failure recover the existing unpaid application without double-charging, re-consuming OTP, or duplicating `MV-XXXXXX` references.
- **Pending / Failed Payment Retry:** Resuming via `AccountPage.jsx` (`/visa/.../apply?resumeRef=MV-...`) waits on `isAuthLoading`, loads only the owner's application via authenticated `GET /applications/:idOrRef`, reuses `createdApplicationRef`, and skips OTP/application re-creation cleanly.
- **Historical Guest Recovery:** Unclaimed legacy `customer: null` applications remain inaccessible anonymously (`401`/`403`) and can only be claimed via `POST /api/v1/applications/claim` using secret passport match OR phone match when the authenticated caller's account phone is ALSO `isPhoneVerified: true`.

---

## 9.6 Temporary Upload & Document Security

- **Pre-Auth Staging Token:** `uploadSessionToken` (`crypto.randomBytes(32).toString('hex')`) is issued on initial pre-submission upload (or `POST /api/v1/documents/session`), hashed via SHA-256 (`stagingSessionHash`) in MongoDB `Document`, and expires after 24 hours (`stagingExpiresAt`).
- **Atomic Ownership Transfer:** During `POST /api/v1/applications`, `_assertSubmissionDocumentsAuthorized` verifies every submitted `storageKey` (passport front, back, photo, supporting docs, `travellers[*].docs`) BEFORE `Application.create`, and `claimAndLinkStagedDocuments` atomically updates `{ storageKey, application: null, stagingSessionHash, stagingExpiresAt: { $gt: now } } -> { application: app._id, customer: user._id, stagingSessionHash: '' }`. Once bound, temporary upload tokens grant zero access to the submitted application.
- **Safe Document Replacement:** `authorizeReplacementTarget` authorizes the old document against DB records FIRST, uploads the new magic-byte-validated file, persists the new DB `Document` BEFORE deleting the old DB row (`isDeleted: true`) and R2 object, and preserves the original document if upload or DB write fails.
- **Strict Magic Bytes & Rate Limits:** Removed filename-extension fallback in `validateBufferMagicBytes`, limited single-file Multer uploads (`files: 1`), and applied `uploadLimiter` across document & OCR routes. Fixed missing `storageService` import and stream resolution in `document.controller.js:getDocumentFile`.

---

## 9.7 Payment Security

- **Removed Endpoints & Components:** Deleted `POST /api/create-order`, `POST /api/verify-payment`, `POST /api/v1/create-order`, `POST /api/v1/verify-payment`, `backend/src/controllers/standardPayment.controller.js`, `src/components/common/RazorpayCheckoutButton.jsx`, and client `createStandardOrder`/`verifyStandardPayment`.
- **Authenticated Two-Stage Flow:** `/api/v1/payments/initialize`, `/payments/create-order`, and `/payments/verify` enforce `authenticate` and strict `application.customer` ownership, reject `DRAFT` applications, lock amounts exclusively to `pricingSnapshot` (`totalGovernmentFee` / `totalServiceFee`), verify Razorpay HMAC-SHA256 signatures, confirm `status === 'captured'`, `order_id`, `amount`, and `currency` via Razorpay API, and handle webhooks via `rawBody` HMAC verification + idempotent state reconciliation.

---

## 9.8 Visa Delivery Security

All retrieval and serialization paths now enforce the same centralized policy (`assertDocumentAccessAllowed` + `evaluateVisaDeliveryPolicy` + `evaluateVisaIssuanceAccess`):
1. `GET /api/v1/documents/:id` (`documentService.getDocumentById`)
2. `GET /api/v1/documents/:id/signed-url`, `/url`, `/download`, `/preview` (`documentService.getDocumentSignedUrl`)
3. `GET /api/v1/documents/:id/file` (`documentController.getDocumentFile` -> `documentService.getAuthorizedDocumentForStream`)
4. `GET /api/v1/applications/:idOrRef/documents` (`documentService.getDocumentsByApplication` — omits `signedUrl`/`fileUrl` and marks `downloadLocked: true` when unpaid/unissued)
5. `GET /api/v1/applications/:idOrRef/documents/:docId`, `/url`, `/file`, `/download`, `/preview` (`documentService.getDocumentForApplication`)
6. `GET /api/v1/applications` & `GET /api/v1/applications/:idOrRef` (`sanitizeApplicationForCustomer` — redacts `visaDetails.downloadUrl` and `documents[*].signedUrl` across `VISA_ISSUED`, `APPROVED`, `COMPLETED`, etc.)

Customers must satisfy: (a) authenticated owner (`ADMIN`/`SUPER_ADMIN` exempt), (b) genuine issuance (`VISA_ISSUED` or `COMPLETED` with trusted issuance metadata — `APPROVED` alone is rejected), (c) valid document record, and (d) `servicePaymentStatus === 'SUCCESS'` (or authoritative zero-fee `NO_PAYMENT_REQUIRED` where `pricingSnapshot.totalServiceFee === 0`, never fabricating `PAYMENT_STATUS.SUCCESS`). Incomplete/legacy snapshots fail closed (`403`).

---

## 9.9 OTP & Session Security

- Fixed `crypto.randomInt(100000, 1000000)` range.
- Bound `VerificationCode` records by `purpose` (`GENERAL`, `CHECKOUT_OTP`, `LOGIN_OTP`, `PROFILE_VERIFY`) and `checkoutSessionId` (`CHECKOUT_OTP` mandatory).
- Made `verifyOtp` (`PENDING -> VERIFIED`) and `consumeVerificationToken` (`VERIFIED -> CONSUMED`) atomic via `findOneAndUpdate` to defeat concurrent OTP/token replay races.
- Removed token disclosure from `POST /api/v1/auth/verification/status` and added `otpLimiter` + Joi validation across all `/verification/*` routes.
- Disabled simulated SMS fallback unconditionally when `NODE_ENV === 'production'` and redacted cleartext OTP codes from SMS simulation logs.

---

## 9.10 Database Compatibility & Required Index Migrations *(Not Executed)*

> [!WARNING]
> **Zero DB index changes or record migrations were executed against MongoDB Atlas during Phase 1.** Do not claim production uniqueness guarantees until an administrator applies and verifies these index updates against existing Atlas data:

| Collection | Required Index / Change | Purpose | Compatibility & Duplicate Conflict Risks | Safe Deployment Approach |
| :--- | :--- | :--- | :--- | :--- |
| `users` | Update `email_1` to `{ unique: true, sparse: true }` (drop & recreate if non-sparse exists) | Allows multiple phone-first customers without `email` (`undefined`) while keeping non-empty emails unique | Non-sparse `email_1` rejects >=2 users missing `email` (stores `null` collision); legacy `email: ""` rows would collide | Run read-only audit query for `email: null` / `""` first; strip empty strings via controlled migration window; recreate `email_1` with `{ unique: true, sparse: true }` |
| `users` | Create partial unique index: `{ phone: 1 }, { unique: true, partialFilterExpression: { isPhoneVerified: true, phone: { $type: 'string', $gt: '' } } }` | Database-enforced uniqueness for verified customer phone logins while ignoring legacy unverified phone strings | Existing Atlas DB may already have duplicate unnormalized/verified phone formats (`9876543210` vs `+919876543210`) | Read-only duplicate audit before index creation; manually resolve/reconcile duplicate verified phones before creating index (`initIndexes.js` update for rollout window) |
| `verificationcodes` | Verify/sync `{ target: 1, type: 1 }` & `{ expiresAt: 1 }` TTL (`verificationcodes` currently absent from `initIndexes.js`) | Enforces atomic upsert target uniqueness & automatic TTL expiry | Duplicate historical `(target, type)` rows could block strict unique index if concurrent history existed | Deduplicate old expired `verificationcodes` in maintenance window before adding unique constraint |
| `applications` | Add index `{ customer: 1, checkoutSessionId: 1 }` | Fast idempotent checkout recovery | None (backward-compatible; legacy docs have `checkoutSessionId: ''`) | Create background index during release |
| `documents` | Add index `{ stagingSessionHash: 1, application: 1, isDeleted: 1 }` | Fast staged ownership & orphan audit queries | None (legacy docs default `stagingSessionHash: ''`) | Create background index during release |

---

## 9.11 Files Changed

### Created
- `backend/src/scripts/verifyPhase1Security.js` — Offline Express HTTP & mocked-repository Phase 1 security regression suite (`52` assertions).
- `NIMUFLY_PHASE_1_SECURITY_REMEDIATION_REPORT.md` — This Phase 1 report.

### Removed
- `backend/src/controllers/standardPayment.controller.js` — Removed unauthenticated arbitrary-amount Razorpay order/verify handlers.
- `src/components/common/RazorpayCheckoutButton.jsx` — Removed unused standard-payment frontend component.

### Modified (Backend)
- `backend/src/models/User.js` — Phone-first passwordless user support (`email` optional/sparse, `authProvider` includes `'phone'`, `isProfileComplete`, `accountOrigin`, empty-string guard).
- `backend/src/models/VerificationCode.js` — Added `purpose` and `checkoutSessionId` fields.
- `backend/src/models/Document.js` — Added `stagingSessionHash` and `stagingExpiresAt` (stripped in `toJSON`).
- `backend/src/models/Application.js` — Added `checkoutSessionId` for idempotent finalization.
- `backend/src/middleware/rateLimiter.middleware.js` — Added `otpLimiter` and `uploadLimiter`.
- `backend/src/middleware/upload.middleware.js` — Removed filename-extension fallback in magic-byte validation and capped `files: 1`.
- `backend/src/validators/auth.validator.js` — Added `sendOtpSchema`, `verifyOtpSchema`, `verificationStatusSchema`.
- `backend/src/validators/application.validator.js` — Added `checkoutSessionId` and `uploadSessionToken` (`stripUnknown: true`).
- `backend/src/routes/auth.routes.js` — Applied `otpLimiter` and Joi schemas on `/verification/*`.
- `backend/src/routes/application.routes.js` — Enforced `authenticate` on `POST /`, `GET /:idOrRef`, `GET /:idOrRef/status`, `POST /:idOrRef/documents`, `POST /:idOrRef/feedback`, plus `uploadLimiter` on upload routes.
- `backend/src/routes/document.routes.js` — Added `POST /session` and `uploadLimiter` on uploads.
- `backend/src/routes/payment.routes.js` — Switched `/initialize`, `/create-order`, `/verify` to `authenticate`.
- `backend/src/routes/index.js` & `backend/src/app.js` — Removed duplicate `/api/create-order`, `/api/verify-payment`, `/api/v1/create-order`, `/api/v1/verify-payment` endpoints.
- `backend/src/services/sms.service.js` — Blocked simulation in `NODE_ENV=production` and redacted OTP from logs.
- `backend/src/services/auth.service.js` — Added `issueSessionForUser`, `authenticateOrRegisterPhoneCustomer`, conflict/admin/disabled guards, and hardened `forgotPassword` against unverified emails.
- `backend/src/services/verification.service.js` — Hardened OTP range, atomic `PENDING->VERIFIED` & `VERIFIED->CONSUMED`, removed token leak in `checkVerificationStatus`, wired auto-auth session establishment.
- `backend/src/services/document.service.js` — Implemented temporary upload session authorization, safe ordered replacement, atomic staged-doc claiming, and centralized `assertDocumentAccessAllowed` / `evaluateVisaDeliveryPolicy`.
- `backend/src/services/passportOcr.service.js` — Replaced blind `cleanupOldFile` with pre-authorized staged replacement & `Document` tracking.
- `backend/src/services/application.service.js` — Secured `createApplication`, `getApplicationById`, `updateApplication`, `updateApplicationAction`, `submitFeedback`, `getApplicationFeedback`, `claimGuestApplication` (verified-phone requirement), `deleteApplication`, and `crypto.randomInt` refs.
- `backend/src/services/payment.service.js` — Rejected anonymous, unclaimed (`customer: null`), and `DRAFT` applications from order/verify flows.
- `backend/src/controllers/auth.controller.js` — Attached `HttpOnly` refresh cookies and returned auto-auth session payload on `verifyOtp`.
- `backend/src/controllers/document.controller.js` — Imported `storageService`, added `createUploadSession`, forwarded `uploadSessionToken`, and used `getAuthorizedDocumentForStream`.
- `backend/src/controllers/application.controller.js` — Enforced authenticated ownership checks and authorized temporary-session `previousStorageKey`/`frontStorageKey` handling.
- `backend/src/utils/sanitize.js` — Closed `visaDetails` & document URL bypasses across `VISA_ISSUED`, `APPROVED`, and `COMPLETED`.

### Modified (Frontend)
- `src/services/paymentService.js` — Removed `createStandardOrder` and `verifyStandardPayment`.
- `src/services/authService.js` — Added OTP purpose/checkout context parameters, auto-session token/flag sync + `'auth:session-updated'` event on `verifyOtp`, and `requestLoginOtp`/`verifyLoginOtp`.
- `src/context/AuthContext.jsx` — Added `'auth:session-updated'` listener and exposed `requestLoginOtp`/`verifyLoginOtp`.
- `src/services/documentService.js` — Persisted & attached `x-upload-session-token` across direct uploads.
- `src/services/applicationService.js` — Attached `x-upload-session-token` / `uploadSessionToken` on OCR, photo, and application submission requests.
- `src/pages/customer/VisaApplicationPage.jsx` — Generated `checkoutSessionId`, waited on `isAuthLoading` for `?resumeRef=`, sent checkout OTP context, cleared upload token post-payment, added unobtrusive auto-account notice in OTP modal, and removed `usr_mock_01`.
- `src/pages/auth/LoginPage.jsx` — Added **Continue with OTP** tab alongside Google and Email/Password sign-in.

---

## 9.12 Test Results

*(All backend test execution used mocked repositories, mocked R2 storage, mocked SMS/Email, and mocked Razorpay `fetch`; `mongoose.connection.readyState === 0` was verified throughout. No DB-writing, R2-writing, seed, or migration scripts were executed against shared Atlas/R2.)*

| Suite / Command | Verification Type | Pass / Fail | Notes |
| :--- | :--- | :---: | :--- |
| `node backend/src/scripts/verifyPhase1Security.js` | Offline HTTP Integration + Unit (Mocked Repos/R2/SMS/Razorpay) | **52 PASSED, 0 FAILED** | Covers automatic OTP registration/login, concurrency, IDORs, `DRAFT`/overwrite prevention, R2 temporary sessions, payment security, visa delivery gates, and frontend `authService` session sync |
| `node backend/src/scripts/verifyPhase0Regressions.js` | Offline Unit + Mocked `fetch` (`src/services/*`) | **39 PASSED, 0 FAILED** | Confirms zero regressions in admin token routing, customer/admin isolation, StrictMode refresh coalescing, `VisaFilterBar`, and phone validation |
| `node backend/src/scripts/testFlow.js` | Pure Validator & Joi Schema Suite | **105 PASSED, 0 FAILED** | Confirms FE/BE email, phone, name, date, and Joi schema parity |
| `node backend/src/scripts/verifyCorsSecurity.js` | Unit + Express HTTP Integration | **25 PASSED, 0 FAILED** | Zero DB/R2 access |
| `npm run lint` (`oxlint`) | Static Analysis (`245` files, `104` rules) | **0 errors, 264 warnings** | Zero lint errors introduced |
| `npm run build` (`vite build`) | Production Bundle Build (`1,965` modules) | **Succeeded (`966ms`, exit 0)** | Emits clean `dist/` assets (`1,081.84 kB` JS bundle) |
| Live Browser E2E Verification | Chrome DevTools (`browser` subagent) | **NOT EXECUTED (`BLOCKED` in Phase 0; postponed in Phase 1)** | Chrome remote debugging (`DevToolsActivePort`) unavailable on host |
| DB/R2/External Scripts (`verifyPaymentCheckoutIntegration.js`, `verifyTwoStageVisaPaymentModel.js`, OCR/Seed scripts, `verifyStandardRazorpayCheckout.js`) | Live Atlas / Live R2 / Live Razorpay API | **INTENTIONALLY SKIPPED** | Blocked by mandatory no-mutation policy against shared Atlas & R2 (`verifyStandardRazorpayCheckout.js` also targets removed `/api/create-order` route) |

---

## 9.13 Remaining Risks & Blockers

1. **Unverified Database Index Constraints (Atlas):** Partial unique verified-phone index and sparse `users.email` index are documented in Section 9.10 and NOT yet created on Atlas; legacy unnormalized/duplicate Atlas rows could block index creation without pre-audit cleanup.
2. **Legacy Historical Guest Applications:** `customer: null` applications remain inaccessible without valid `/applications/claim` proof (`passportNumber` or OTP-verified account phone matching traveller phone). Cases involving recycled phone numbers fail closed and require manual support intervention.
3. **Unconfigured Live SMS & Email Providers (`CONFIG-001`):** Production environment still lacks live Twilio/Fast2SMS SMS and Resend/SMTP credentials; Phase 1 locks simulation OFF in production so OTP dispatch will safely error (`500`/`400`) until live SMS credentials are provisioned.
4. **Cross-Origin Cookie Behavior (Vercel <-> Render):** `HttpOnly` refresh cookies (`sameSite: 'none', secure: true, path: '/api/v1/auth'`) can be restricted on browsers with aggressive third-party cookie blocking unless frontend and API share an eTLD+1 custom domain (e.g., `api.nimufly.com`).
5. **Missing Legal Policy Routes:** No `/terms` or `/privacy` pages exist in `src/App.jsx`; no legal links or consent checkboxes were fabricated in Phase 1, making legal-page authoring a **production-launch blocker**.
6. **External Integration & Live Browser Testing:** Real browser Razorpay Checkout walkthrough, live R2 uploads/presigned downloads, and Phase 0 deferred browser checks remain to be verified against isolated staging credentials with Chrome DevTools enabled.
7. **Postponed Phase 2 Items:** Multi-traveller document persistence per traveller, full Admin Visa PDF upload UI (`visaDetails`), Customer E-Visa PDF download button in `AccountPage.jsx` (`alert()` stub), Action Required file-upload modal, zero-fee stage completion in Razorpay checkout, Documentation/Dummy Ticket payments, and Contact form persistence.

---

## 9.14 Final Readiness Verdict

**Verdict: `PHASE 1 IMPLEMENTED — ADDITIONAL VERIFICATION REQUIRED.`**

**Justification:** All Phase 1 automatic customer authentication, application ownership, temporary R2 upload sessions, duplicate payment route removal, application action/feedback protections, centralized visa delivery gating, and OTP security remediations are implemented in code and pass **52/52** offline HTTP/unit assertions (`verifyPhase1Security.js`), **39/39** Phase 0 regressions, **105/105** validator assertions, **25/25** CORS tests, clean `oxlint` (`0` errors), and clean `vite build` (`966ms`). Full verification requires provisioning isolated staging DB/R2/SMS credentials, applying the required Atlas sparse/partial unique indexes safely, and completing live browser + real Razorpay Test Mode + real R2 E2E checks.

---

## 9.15 Infrastructure & Git Confirmation

- **Existing Database Records Modified:** **No.** (`mongoose.connection.readyState === 0` confirmed across all Phase 1 tests.)
- **Existing Cloudflare R2 Objects Modified/Deleted:** **No.** (`storageService` was mocked in-memory.)
- **New Infrastructure Provisioned:** **No.** (No new Atlas clusters, R2 buckets, DB users, or Redis instances were created.)
- **Environment Credentials Changed:** **No.** (`.env`, `.env.production`, and `backend/.env` were untouched.)
- **Database Migrations / Index Syncs Executed:** **No.**
- **Git Commits Created / Pushed / Deployed:** **No.** (Base commit remains `c9106e4` on `main`.)
