# NimuFly — Phase 1.1: Security Verification and Final Corrections Report

**Date:** December 8, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa` (`main` @ `c9106e4`, uncommitted Phase 0 + Phase 1 + Phase 1.1 local workspace)  
**Scope:** Strictly Phase 1.1 security verification and final corrections (no Phase 1 redesign or Phase 2 feature work)  

---

## 1. Executive Summary

Phase 1.1 audited and corrected six targeted security, database-compatibility, failure-recovery, and context-isolation risks identified after Phase 1:

1. **Database Index Compatibility & Startup Guard:** Read-only live MongoDB Atlas inspection caught a critical legacy `users.email_1` index (`unique: true, sparse: false`) that would fail on the second email-less passwordless customer, plus duplicate unverified `users.phone` values (`dupAnyPhones = 1`) that prohibit a naive non-partial unique `phone` index. Disabled automatic index creation on local startup ([database.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/database.js#L12-L18)), added `canonicalPhone` + partial unique index declarations on `User`, partial compound unique `(customer, checkoutSessionId)` on `Application`, context-scoped partial unique active OTP indexing on `VerificationCode`, and `checkoutSessionId` staging index support on `Document`. Live Atlas was **not** modified; an exact safe index migration plan is provided in Section 3.
2. **Historical Guest Application Recovery:** Tightened `claimGuestApplication` ([application.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/application.service.js)) and [application.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/application.validator.js#L159-L166) to reject passport-only claims, phone-only claims, unverified callers, conflicting email identities, and recycled carrier phone collisions, failing closed to manual support rather than auto-migrating `customer: null` applications.
3. **OTP & Checkout Failure Recovery:** Hardened `OTP -> User -> Session -> Application -> Docs -> Payment` with: (a) purpose/context-keyed active OTPs preserving global 60-second cooldown, (b) `verifyOtp` compensation (`VERIFIED -> PENDING`) when `User` or `RefreshToken` persistence fails transiently, (c) two-phase `VERIFIED -> FINALIZING -> CONSUMED` OTP lock in `createApplication` releasing back to `VERIFIED` on transient errors, (d) idempotent `existingByCheckout` + `E11000` race recovery that heals partially claimed `Document`s on retry, and (e) idempotent pending Razorpay/mock order reuse in [payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js).
4. **Passwordless Account & Email Security:** Fixed `linkGoogleAccount` crash on email-less phone accounts, tailored `loginWithGoogle` conflict code `PHONE_ACCOUNT_LINK_REQUIRED` (preserved cleanly via [error.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/error.middleware.js#L39-L46)) without silent account merges, blocked unauthenticated `resendVerification` / `forgotPassword` hijack via unverified checkout emails on passwordless `phone` accounts, and cleared `isPhoneVerified` / `canonicalPhone` when a profile phone is edited in [auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js). Additionally fixed a discovered checkout bug where `createApplication` stripped `travellers[i].docs` before `_collectSubmissionDocumentItems`.
5. **Temporary Upload Session Isolation:** Scoped upload session tokens per `checkoutSessionId` on both frontend ([documentService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/documentService.js), [applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js), [VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx)) and backend ([document.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/document.service.js), [passportOcr.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/passportOcr.service.js), [application.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/application.controller.js), [document.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/document.controller.js)), preventing same-browser/same-user cross-tab replacement or attachment.
6. **Regression Suite & Lint Cleanup:** Expanded [verifyPhase1Security.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase1Security.js) to **59/59 passing assertions** (`0 failed`), maintained Phase 0 (**39/39**), CORS (**25/25**), and validators (**105/105**), reduced `oxlint` warnings from **264 -> 255** (`0 errors`), and passed `vite build` cleanly after the final edit.

---

## 2. Database Index Compatibility & Live Atlas Findings

### 2.1 Read-Only Live Atlas Audit (Zero Mutations Performed)

A read-only diagnostic against MongoDB Atlas inspected existing indexes and cardinality without creating, dropping, or altering any documents or indexes:

| Collection | Doc Count | Observed Live Indexes | Phase 1.1 Compatibility Finding |
| :--- | :---: | :--- | :--- |
| **`users`** | **10** | `_id_`, `email_1` (**`unique: true, sparse: false`**), `phone_1` (`unique: false`), `googleId_1` (`unique: true, sparse: true`), `role_1`, `isActive_1`, `isEmailVerified_1`, `isPhoneVerified_1` | **BLOCKER FOR PROD:** `email_1` is non-sparse (`unique: true, sparse: false`), so the **2nd passwordless user lacking `email` would hit `E11000` on `email: null`**. Also `dupAnyPhones = 1` exists among unverified legacy `phone` records (`unverifiedPhone = 8`, `verifiedPhoneCount = 0`), so a global unique index on raw `phone` would fail. |
| **`applications`** | **0** | `_id_`, `referenceNumber_1` (`unique: true`), `checkoutSessionId_1` (`unique: false`), `customer_1`, `visa_1`, `country_1`, `status_1`, `requiredAction_1`, `paymentStatus_1`, `isDeleted_1`, `customer_1_createdAt_-1`, `status_1_createdAt_-1`, `governmentPaymentStatus_1`, `servicePaymentStatus_1` | Lacks partial compound unique index `{ customer: 1, checkoutSessionId: 1 }` (`isDeleted: false`, non-empty `checkoutSessionId`) to guarantee concurrent checkout idempotency at the database layer. (`guestApps = 0`, `noCheckoutIdApps = 0`.) |
| **`verificationcodes`** | **0** | `_id_`, `expiresAt_1` (`ttl: 7200s`), `target_1_type_1` (`unique: false`), `target_1`, `type_1`, `verificationToken_1`, `purpose_1` | Needs context-scoped unique guard `{ target: 1, type: 1, purpose: 1, checkoutSessionId: 1 }` on active records + `{ target: 1, type: 1, lastSentAt: -1 }` for fast 60s SMS throttling. |
| **`documents`** | **9** | `_id_`, `storageKey_1` (`unique: true`), `application_1`, `documentType_1`, `status_1`, `serviceType_1`, `serviceId_1`, `customer_1`, `stagingSessionHash_1` (`unique: false`) | Add `checkoutSessionId` field and compound index `{ stagingSessionHash: 1, application: 1, isDeleted: 1 }` for scoped staged-upload lookups. |
| **`refreshtokens`** | **0** | `_id_`, `token_1` (`unique: true`), `user_1`, `expiresAt_1` (`ttl: 0`) | Compatible (future Phase 2/hardening note: hash stored tokens). |
| **`payments`** | **87** | `_id_`, `providerOrderId_1` (`unique: true, sparse: true`), `application_1`, `customer_1`, `status_1`, `paymentProvider_1`, `providerPaymentId_1`, `paymentStage_1` | Compatible. |

### 2.2 Startup Auto-Index Disablement & Canonical Schema Changes

- **Startup Auto-Index Guard ([database.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/database.js#L12-L18)):** Previously set `autoIndex: env.NODE_ENV !== 'production'`, which caused local `development` startup/imports to silently create missing single-field Mongoose indexes (`purpose_1`, `checkoutSessionId_1`, `stagingSessionHash_1`) against shared Atlas. Changed to explicit `autoIndex: false`.
- **Canonical Phone Identity ([User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js)):** Added `canonicalPhone` populated strictly during `pre('validate')` when `isPhoneVerified && phone` (and cleared otherwise), plus partial unique index:
  `{ canonicalPhone: 1 }` with `{ unique: true, partialFilterExpression: { isPhoneVerified: true, canonicalPhone: { $type: 'string', $gt: '' } } }`.
  Stripped `ret.canonicalPhone` in `toJSON.transform`. Preserved `email: { unique: true, sparse: true }`.
- **Application Idempotency Index ([Application.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Application.js#L375-L387)):** Added partial unique index on `{ customer: 1, checkoutSessionId: 1 }` filtered to `{ checkoutSessionId: { $type: 'string', $gt: '' }, isDeleted: false }`.
- **OTP Context Index ([VerificationCode.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/VerificationCode.js)):** Added `'FINALIZING'` to `status` enum and declared `{ target: 1, type: 1, lastSentAt: -1 }` plus partial unique `{ target: 1, type: 1, purpose: 1, checkoutSessionId: 1 }` (`status: { $in: ['PENDING', 'VERIFIED', 'FINALIZING'] }`).
- **Document Staging Context ([Document.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Document.js)):** Added `checkoutSessionId` (omitted in `toJSON.transform`) and compound index `{ stagingSessionHash: 1, application: 1, isDeleted: 1 }`.

---

## 3. Safe Index Migration Plan (Not Executed Against Shared Atlas)

> [!WARNING]
> **Action Required Before Production Multi-Account Phone OTP Traffic:** Execute this migration during an approved maintenance window after taking a snapshot backup of the Atlas cluster. Do **not** run `initIndexes.js` automatically without first dropping non-sparse `email_1` / stale `target_1_type_1` or resolving duplicate unverified records if any future data changes occur.

### Prerequisites
1. Verify Atlas snapshot backup completed (`mongodump` or Atlas Cloud Backup snapshot).
2. Confirm zero active deployments are writing `email: null` while legacy `email_1` exists.
3. Run pre-flight duplicate/null verification (read-only) in `mongosh`:
   ```js
   // Verify no duplicate verified canonical phones or missing emails exist before swapping indexes
   db.users.find({ $or: [{ email: null }, { email: "" }] }).count();
   db.users.aggregate([
     { $match: { isPhoneVerified: true, phone: { $type: "string", $ne: "" } } },
     { $project: { canonical: { $replaceAll: { input: "$phone", find: " ", replacement: "" } } } },
     { $group: { _id: "$canonical", count: { $sum: 1 } } },
     { $match: { count: { $gt: 1 } } }
   ]).toArray();
   ```

### Exact Migration Commands (`mongosh`)
```js
// 1. Users: Replace legacy non-sparse unique email_1 with sparse unique email_1, unset null/empty emails
db.users.updateMany({ email: { $in: [null, ""] } }, { $unset: { email: "" } });
db.users.dropIndex("email_1");
db.users.createIndex({ email: 1 }, { unique: true, sparse: true, background: true });

// 2. Users: Backfill canonicalPhone ONLY on verified phone accounts, then create partial unique index
db.users.find({ isPhoneVerified: true, phone: { $type: "string", $ne: "" } }).forEach((u) => {
  const digits = String(u.phone).replace(/\D/g, "");
  const canonical = digits.length === 10 && /^[6-9]/.test(digits)
    ? "+91" + digits
    : (digits.length === 12 && digits.startsWith("91") ? "+" + digits : "+" + digits);
  db.users.updateOne({ _id: u._id }, { $set: { canonicalPhone: canonical } });
});
db.users.createIndex(
  { canonicalPhone: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isPhoneVerified: true,
      canonicalPhone: { $type: "string", $gt: "" }
    },
    background: true
  }
);

// 3. Applications: Add partial compound unique index for idempotent checkout submission
db.applications.createIndex(
  { customer: 1, checkoutSessionId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      checkoutSessionId: { $type: "string", $gt: "" },
      isDeleted: false
    },
    background: true
  }
);

// 4. VerificationCodes: Add cooldown query index and context-scoped partial unique index
db.verificationcodes.createIndex({ target: 1, type: 1, lastSentAt: -1 }, { background: true });
db.verificationcodes.createIndex(
  { target: 1, type: 1, purpose: 1, checkoutSessionId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["PENDING", "VERIFIED", "FINALIZING"] } },
    background: true
  }
);

// 5. Documents: Add compound staged lookup index
db.documents.createIndex({ stagingSessionHash: 1, application: 1, isDeleted: 1 }, { background: true });
```

### Verification & Rollback
- **Post-Check:** Run `db.<col>.getIndexes()` on `users`, `applications`, `verificationcodes`, `documents` to confirm `email_1` has `sparse: true`, `canonicalPhone_1` has `unique: true` + `partialFilterExpression`, and `customer_1_checkoutSessionId_1` is `unique: true`.
- **Rollback Considerations:** Dropping newly added partial/compound indexes (`db.users.dropIndex("canonicalPhone_1")`, `db.applications.dropIndex("customer_1_checkoutSessionId_1")`, etc.) is instantaneous and non-destructive. Reverting `email_1` back to non-sparse would fail once more than one passwordless user without `email` exists, so `sparse: true` is strictly forward-compatible and should remain even on application rollback.

---

## 4. Historical Guest Application Recovery Security

Updated [application.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/application.service.js) (`claimGuestApplication`), [application.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/application.validator.js#L159-L166), [application.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/application.controller.js), [applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js), and [AccountPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/AccountPage.jsx):

- **Passport-Only Rejected:** Requiring only `passportNumber` is now denied (`403`) unless the signed-in caller **also** holds a verified matching email (`isEmailVerified`) OR verified matching canonical phone (`isPhoneVerified`) appearing on the guest application.
- **Phone-Only Rejected:** Supplying a phone number without a matching traveller `passportNumber` (6–12 alphanumeric chars containing at least 1 digit) is rejected (`400`).
- **Recycled Phone & Conflicting Identity Protections:**
  1. If the caller's `user.email` differs from the guest application's applicant email(s), automated claiming **fails closed (`403`)**.
  2. When proving ownership via verified phone without a verified email match, if any other `User` holds the application's applicant email OR multiple `User` accounts share the same normalized/canonical phone number, automated claiming **fails closed (`403`)** with instructions to contact manual customer support.
- **Role Boundary & Atomic Guard:** Only `ROLES.CUSTOMER` accounts may claim; updates use `findOneAndUpdate({ _id, customer: null, isDeleted: false }, { $set: { customer } })` and bind unclaimed `Document`s cleanly. Historical guest apps are **never** automatically migrated.

---

## 5. OTP & Checkout Failure Recovery & Idempotency Analysis

Implemented recovery across all six transition points in `OTP -> User -> Session -> Application -> Docs -> Payment`:

| Failure Scenario | Recovery Mechanism Implemented | Verified Result / Atomic Limit |
| :--- | :--- | :--- |
| **1. OTP succeeds, `User.create` or `RefreshToken.create` fails transiently** | [verification.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/verification.service.js) wraps session issuance in `try/catch`; non-policy errors (anything other than `403`/`404`) roll the OTP record back `VERIFIED -> PENDING` (clearing `verificationToken` & `verifiedAt`). (`E11000` on `User.create` recovers existing verified phone account.) | Verified via injected `RefreshToken.create` 500 error in Suite 7: OTP rolled back to `PENDING` and immediate retry returned `200` with JWT + HttpOnly cookie. Also caught & fixed real Mongoose query `.catch()` bug on `findOneAndUpdate`/`findByIdAndUpdate`. |
| **2. Multi-flow OTP collision (`LOGIN_OTP` vs `CHECKOUT_OTP` / multi-tab)** | Active OTPs keyed by `{ target, type, purpose, checkoutSessionId }` while 60s SMS throttle queries `{ target, type }` sorted by `lastSentAt`. | `CHECKOUT_OTP` and `LOGIN_OTP` for the same number no longer overwrite each other (verified in Suite 7). |
| **3. OTP consumed before `Application.create` succeeds** | [application.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/application.service.js) runs Visa/traveller validation and `_assertSubmissionDocumentsAuthorized` **before** acquiring `VERIFIED -> FINALIZING` lock via `acquireVerificationTokenLock`. If `Application.create` fails transiently, `releaseVerificationTokenLock` restores `VERIFIED`. | Verified via injected `Application.create` failure in Suite 7: subsequent `POST /applications` succeeded without re-verifying OTP. |
| **4. Concurrent `POST /applications` double-submit** | `createApplication` checks `existingByCheckout` at entry and catches `E11000` on `(customer, checkoutSessionId)` during `Application.create` to converge on the winning record. | Concurrent `Promise.all` requests create/return a single `MV-XXXXXX` reference (verified in Suite 7). |
| **5. `Application.create` succeeds, partial `Document` claim fails** | Both the catch handler (releasing OTP `FINALIZING -> VERIFIED` when interrupted) and step 0 `existingByCheckout` recovery **re-run `_assertSubmissionDocumentsAuthorized` + idempotent `claimAndLinkStagedDocuments`** and then `commitVerificationTokenLock` (`FINALIZING -> CONSUMED`). | Verified via injected 2nd-document claim failure: 1st retry returned `500`, follow-up retry returned `201` with the same `MV-XXXXXX`, healed all **2** documents, and moved OTP to `CONSUMED`. |
| **6. Repeated `createPaymentOrder` calls / modal re-open** | [payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js) reuses an active `PENDING` `Payment` matching `(application, paymentStage, paymentProvider, amount, currency)` within 24h (`reused: true`). | Verified in Suite 4: two Stage 1 `create-order` calls reuse the exact same `orderId`. |

**Honest Transaction Boundary Note:** Because the application executes multi-collection writes (`VerificationCode`, `Application`, `Document`) without requiring a MongoDB multi-document replica-set transaction, partial-claim recovery uses **compensating locks and idempotent retries** rather than single-step multi-collection ACID rollback. Unauthenticated abandoned staged uploads remain in R2/DB until their 24h `stagingExpiresAt` TTL cleanup window unless replaced or claimed.

---

## 6. Passwordless Account & Email Security

- **Google Login vs. Passwordless Phone Account ([auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js)):** `loginWithGoogle` now selects `+passwordHash`; if an existing account sharing Google's verified email has `authProvider === 'phone'` and no `passwordHash`, it rejects silent merge cleanly with `409` and `code: 'PHONE_ACCOUNT_LINK_REQUIRED'` (instructing OTP sign-in first instead of prompting for a non-existent password). [error.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/error.middleware.js#L39-L46) now forwards `error.code` and `error.data` in JSON responses.
- **Google Account Linking (`linkGoogleAccount`):** Fixed `TypeError` when `user.email` is `undefined` on email-less phone accounts; verifies neither `googleId` nor `cleanGoogleEmail` belongs to another account before attaching Google's verified email.
- **Unverified Email Isolation (`resendVerification` & `forgotPassword`):** Neither flow issues email verification or password reset tokens when a passwordless `phone` account holds an unverified checkout email without a local `passwordHash`.
- **Profile Update Protection (`updateProfile`):** Editing `phone` normalizes the number, checks validity, and resets `isPhoneVerified = false`, `phoneVerifiedAt = null`, and `canonicalPhone = undefined`. Attempts to change a verified or Google-linked `email` directly via `updateProfile` are rejected, and any unverified new email resets `isEmailVerified = false` after uniqueness verification.
- **Discovered & Fixed Document Collection Bug:** In `application.service.js`, normalizing `travellers` dropped `t.docs` before calling `_collectSubmissionDocumentItems`; preserved `docs` on `travellersForDocAttach` so per-traveller staged documents (front/back/photo/supporting docs across all travellers) are reliably validated and claimed.

---

## 7. Temporary Upload Session Isolation & Context Scoping

- **Frontend Context Scoping ([documentService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/documentService.js), [applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js), [VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx)):** Replaced the single global `nimufly_upload_session_token` key with context-scoped token storage (`nimufly_upload_session_token_<checkoutSessionId>` + in-memory `Map`). Every passport OCR upload, photo validation upload, supporting document upload, and checkout finalization passes `checkoutSessionId`, and `clearUploadSessionToken(checkoutSessionId)` clears only that context after successful payment verification.
- **Backend Context Enforcement ([document.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/document.service.js), [passportOcr.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/passportOcr.service.js), [application.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/application.controller.js), [document.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/document.controller.js)):** Added `checkoutSessionId` propagation (`x-checkout-session-id` / body) into staged `Document`s and enforced checkout-context matching in `authorizeReplacementTarget`, `assertCanAccessStorageKey`, `_assertSubmissionDocumentsAuthorized`, and `claimAndLinkStagedDocuments`. Even for the **same signed-in customer**, a staged upload from `chk_tab_A` cannot be replaced or attached inside `chk_tab_B`.

---

## 8. Test Suite Review, New Tests & Verification Results

### 8.1 Regression Suite Upgrades ([verifyPhase1Security.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase1Security.js))
- Upgraded in-memory Mongoose model uniqueness checks to match migrated partial/sparse index rules (`email_1` sparse, `canonicalPhone_1` verified partial, `Application` `(customer, checkoutSessionId)` partial, `VerificationCode` `(target, type, purpose, checkoutSessionId)` active partial).
- Updated `Suite 3` guest-claim test for multi-factor enforcement and `Suite 4` order check for idempotent `PENDING` order reuse (`reused: true`).
- Added `Suite 7` covering: startup `autoIndex: false` + schema indexes; email-less passwordless user coexistence & duplicate unverified phone tolerance; canonical verified dup rejection; recycled carrier phone conflict rejection; OTP purpose isolation + `RefreshToken.create` failure rollback; `Application.create` failure rollback; injected 2nd-document partial claim failure + concurrent retry healing; passwordless `PHONE_ACCOUNT_LINK_REQUIRED`, email-less `linkGoogleAccount`, unverified-email `resendVerification`/`forgotPassword` block, and `updateProfile` phone reset; and backend/frontend `checkoutSessionId` cross-tab upload isolation.

### 8.2 Verification Matrix (All Executed After Final Code Edit)

| Check | Command | Outcome | Notes / Environment |
| :--- | :--- | :---: | :--- |
| **Phase 1 & 1.1 Security Suite** | `node backend/src/scripts/verifyPhase1Security.js` | **59 PASSED, 0 FAILED** | Real Express `createApp()`, routes, middleware, controllers, services & frontend ESM modules against in-memory repo mocks; **`mongoose.connection.readyState === 0`** (Atlas, R2, SMS, Email, Razorpay API mocked). |
| **Phase 0 Regression Suite** | `node backend/src/scripts/verifyPhase0Regressions.js` | **39 PASSED, 0 FAILED** | Offline checks for admin token routing, refresh coalescing, `VisaFilterBar`, and FE/BE phone parity (mocked `fetch`/`window`/`localStorage`). |
| **Validation Suite** | `node backend/src/scripts/testFlow.js` | **105 PASSED, 0 FAILED** | Real FE/BE validators and Joi schema; zero DB/network calls. |
| **CORS Security Suite** | `node backend/src/scripts/verifyCorsSecurity.js` | **25 PASSED, 0 FAILED** | Real Express `createApp()` HTTP origin & preflight checks; zero DB mutations. |
| **Static Lint** | `npm run lint` | **0 ERRORS, 255 WARNINGS** | Reduced from **264 -> 255 warnings** across 245 files (`oxlint`), below the Phase 0 baseline of `256`. |
| **Production Bundle Build** | `npm run build` | **PASSED (1.49s)** | Vite `8.3.0` built `1,965` modules (`dist/`). (Note: 1082.86 kB main JS chunk size warning pre-exists.) |

*Note on Mock Boundaries:* Real MongoDB Atlas index builds, real Razorpay Test Mode checkout in a live browser, real Cloudflare R2 presigned object delivery, and live SMS/email delivery remain **unverified at runtime** in this environment to obey strict zero-mutation infrastructure rules and pending provider keys.

---

## 9. Changed Files Summary

| File | Purpose of Phase 1.1 Change |
| :--- | :--- |
| [backend/src/config/database.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/database.js) | Explicitly set `autoIndex: false` so local startup cannot auto-create indexes on shared Atlas. |
| [backend/src/models/User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) | Added `canonicalPhone`, verified-phone canonical normalization in `pre('validate')`, and verified partial unique index. |
| [backend/src/models/Application.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Application.js) | Added partial unique index on `{ customer: 1, checkoutSessionId: 1 }` for non-deleted active checkout IDs. |
| [backend/src/models/VerificationCode.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/VerificationCode.js) | Added `'FINALIZING'` status, `{ target, type, lastSentAt }` cooldown index, and context-scoped active partial unique index. |
| [backend/src/models/Document.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Document.js) | Added `checkoutSessionId` and `{ stagingSessionHash, application, isDeleted }` compound index. |
| [backend/src/middleware/error.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/error.middleware.js) | Preserved `error.code` and `error.data` in serialized JSON error responses. |
| [backend/src/validators/application.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/application.validator.js) | Updated `claimApplicationSchema` to accept explicit `passportNumber` (and backward-compatible `verificationKey`). |
| [backend/src/services/auth.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js) | Fixed `linkGoogleAccount` email-less user crash, added `PHONE_ACCOUNT_LINK_REQUIRED`, hardened `resendVerification`/`forgotPassword`/`updateProfile` phone & email rules, and synced canonical phone lookups. |
| [backend/src/services/verification.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/verification.service.js) | Keyed active OTPs per context while enforcing global cooldown; added `verifyOtp` transient failure rollback (`VERIFIED -> PENDING`), `FINALIZING` lock helpers, and query `.catch()` fix. |
| [backend/src/services/application.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/application.service.js) | Added multi-phase OTP lock/release/commit, partial doc claim retry healing, `E11000` concurrency recovery, preserved `travellers[i].docs`, context-scoped staging checks, and multi-factor + conflict-checked `claimGuestApplication`. |
| [backend/src/services/document.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/document.service.js) | Added `resolveCheckoutSessionId`, enforced `checkoutSessionId` scoping on staged replacement/access/claim, and cleaned ESLint warnings. |
| [backend/src/services/passportOcr.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/passportOcr.service.js) | Propagated `checkoutSessionId` through front & back OCR staging and replacement authorization. |
| [backend/src/services/payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js) | Reused active `PENDING` orders idempotently on retry/double-click and cleaned ESLint warnings. |
| [backend/src/controllers/application.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/application.controller.js) | Passed `checkoutSessionId` into OCR/photo/upload calls and `passportNumber` into `claimGuestApplication`. |
| [backend/src/controllers/document.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/document.controller.js) | Passed `checkoutSessionId` into `uploadDocument` and removed unused `catch (err)` lint warning. |
| [src/services/documentService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/documentService.js) | Replaced global upload token singleton with per-`checkoutSessionId` scoped `Map` + `sessionStorage` keys. |
| [src/services/applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js) | Propagated `checkoutSessionId` in OCR, photo, and `createApplication`; sent `passportNumber` in `claimGuestApplication`. |
| [src/pages/customer/VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx) | Scoped OCR, photo, supporting doc uploads, and post-payment cleanup to component `checkoutSessionId`. |
| [src/pages/customer/AccountPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/AccountPage.jsx) | Updated Link Application modal to prompt explicitly for Traveller Passport Number + verified account matching. |
| [backend/src/scripts/verifyPhase1Security.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase1Security.js) | Removed unused import, aligned mock indexes, updated claim/payment checks, and added Suite 7 (now 59/59). |

---

## 10. Infrastructure & Environment Integrity Verification

- **Atlas Connection Isolation:** Verified `mongoose.connection.readyState === 0` throughout `verifyPhase1Security.js`; zero live collections, documents, or indexes were modified during Phase 1.1.
- **R2 Bucket Isolation:** Zero uploads or deletes sent to Cloudflare R2 (`storageService` mocked in-memory during automated suites).
- **Clean Workspace Boundaries:** Zero `.env*` modifications, zero seed scripts executed, zero `git commit` / `git push` / deploy operations run.

---

## 11. Remaining Pre-Production Requirements & Phase 2 Readiness

Before production launch or Phase 2 feature work:
1. **Execute Approved Atlas Index Migration (Section 3)** in a maintenance window so `users.email_1` becomes `sparse: true` before multiple email-less checkout OTP users register in live production.
2. **External Provider Keys:** Configure live `TWILIO_*` / `FAST2SMS_API_KEY`, `RESEND_API_KEY`, and verified `GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID` in deployment environments.
3. **Browser & Gateway E2E Verification:** Run real browser verification covering Admin CRUD/reload (`Phase 0`), OTP checkout (`Phase 1` + `1.1`), multi-tab upload isolation, Razorpay Test Mode checkout + webhook, and Stage 2 Visa PDF issuance/download (`Phase 2`).
4. **Proceed to Phase 2 Scope:** Admin Visa PDF issuance UI, real customer E-Visa PDF download, Action Required document re-upload modal, `ContactPage` backend wiring, `0`-fee stage handling, and Documentation/Dummy Ticket payment flows.
