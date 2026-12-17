# NimuFly — Phase 0 Stabilization & Regression Fixes Report

**Date:** December 8, 2026  
**Repository Root:** `c:\Users\Acer\Desktop\MRVisa`  
**Base Commit (`HEAD`):** `c9106e4` on `main` (no commits or pushes performed)  
**Scope:** Strictly **Phase 0 (Project Stabilization and Regression Fixes — Tasks 0.1–0.6)**

> [!IMPORTANT]
> **Mandatory Infrastructure & Phase Scope Guarantee:**
> - **Infrastructure Unchanged:** Existing MongoDB Atlas cluster, existing Cloudflare R2 bucket (`nimufly-documents`), existing credentials, `.env`, `.env.production`, and `backend/.env` were preserved without modification. No new databases, buckets, database users, or hosting resources were provisioned.
> - **Zero Destructive Writes:** No DB-mutating or R2-mutating test scripts were executed against live Atlas or Cloudflare R2.
> - **Strictly Phase 0 Only:** No Phase 1+ roadmap items (such as deleting `/api/create-order`, fixing guest IDORs, modifying `Admin` `localStorage` architecture, or adding Visa PDF issuance UI) were mixed into this stabilization pass.
> - **Git Hygiene:** No `git reset`, `git clean`, `git stash`, commits, or pushes were executed.

---

## 1. Executive Summary

All source-code fixes for **Phase 0 Tasks 0.1–0.5** were implemented and verified via automated offline/mocked regression tests, static validation, production bundling, and strict CORS tests:

| Phase 0 Task | Outcome | Primary Files | Verification |
| :--- | :--- | :--- | :--- |
| **0.1 Preserve Existing Work** | **COMPLETED & VERIFIED** | Local backup outside repo | **43/43** modified & untracked files SHA-256 verified; `0` secret/artifact leaks |
| **0.2 Admin Auth & Token Routing** | **FIXED & UNIT/MOCK VERIFIED** *(Browser check blocked)* | `src/services/apiClient.js`, `src/services/authService.js`, `src/services/*Service.js`, `src/pages/admin/AdminLayout.jsx`, `Admin*Page.jsx` | Verified via `verifyPhase0Regressions.js` (23 assertions in Suite A) + `npm run build` |
| **0.3 Customer Dashboard Session Restoration** | **FIXED & UNIT/MOCK VERIFIED** *(Browser check blocked)* | `src/services/authService.js`, `src/context/AuthContext.jsx`, `src/pages/customer/AccountPage.jsx` | StrictMode `/auth/refresh` coalescing + session wait verified in Suite B |
| **0.4 `VisaFilterBar` Regression Fix** | **FIXED & BUILD/STATIC VERIFIED** *(Browser check blocked)* | `src/components/visa/VisaFilterBar.jsx` | Obsolete `setDocOpen(false)` calls & unused imports removed; verified in Suite C + `vite build` |
| **0.5 Phone Validation Consistency** | **FIXED & VERIFIED** | `src/utils/phoneValidator.js`, `backend/src/scripts/testFlow.js` | **`testFlow.js` 105/105 passed** + **`verifyPhase0Regressions.js` Suite D 11/11 passed** |
| **0.6 Baseline Testing & Verification** | **AUTOMATED PASSED; BROWSER BLOCKED** | `backend/src/scripts/verifyPhase0Regressions.js` | `verifyPhase0Regressions.js` **39/39**, `testFlow.js` **105/105**, `verifyCorsSecurity.js` **25/25**, `oxlint` **0 errors**, `vite build` **exit 0**; Chrome DevTools UI check blocked (`DevToolsActivePort` ENOENT) |

---

## 2. Task 0.1 — Backup & Working Tree Preservation

Before modifying any source files, a full timestamped local backup was created outside the repository:

- **Backup Directory:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase0_backup_20261208_211809`
- **Artifacts Recorded:**
  - `repo_snapshot\` (`276` tracked/untracked project files excluding build/cache/deps/secrets)
  - `changed_and_untracked\` (direct copies of all modified and untracked working-tree files)
  - `git-status.txt`
  - `git-diff-head.patch` (`162,459` bytes)
  - `git-diff-staged.patch`
  - `git-head-sha.txt`
  - `verification-manifest.txt`
- **Exclusions Enforced:** `node_modules`, build artifacts/caches, customer documents/passports, database exports, `.env*` secret files, credentials, and private keys.
- **Verification Results:**
  - `CHANGED_VERIFIED=43` (`32` modified + `11` untracked files present at backup time)
  - `CHANGED_MISMATCH=0` (all SHA-256 hashes matched)
  - `ENV_LEAKS=0`
  - `NODE_MODULES_LEAKS=0`

---

## 3. Task 0.2 — Admin Authentication & Explicit Token Routing

### Root Cause
1. `src/services/apiClient.js` previously attached `adminTokenStore.getToken()` only when `endpoint.includes('/admin')`, falling back to `customerTokenStore.getToken()` (in-memory only, `null` after browser reload) for shared administrative endpoints (`/applications`, `/visas`, `/countries`, `/documentation-services`, `/dummy-tickets`).
2. `src/pages/admin/AdminLayout.jsx` stored credentials only in `adminTokenStore` (`localStorage`) and called `window.location.reload()` after login, causing shared-endpoint admin requests to go out unauthenticated or fail after reload.
3. Secondary session-isolation bugs existed alongside this: `authService.login()` copied admin logins into `adminTokenStore`, legacy `tokenStore.clearToken()` wiped both customer and admin stores, `tokenStore.setAuth()` omitted `user?.role === 'SUPER_ADMIN'`, and admin HTTP 401 responses did not clear `adminTokenStore` or notify `AdminLayout`.

### Implemented Changes
- **`src/services/apiConfig.js`**: Guarded `import.meta.env` safely so frontend service modules execute cleanly in both Vite browser bundles and Node ESM regression tests.
- **`src/services/apiClient.js`**:
  - Added `AUTH_CONTEXTS` (`auto`, `customer`, `admin`, `none`) and `resolveAuthContext(endpoint, explicitContext)`.
  - Explicit `authContext` always wins; `auto` maps only `/admin` and `/admin/*` to `admin` and defaults shared endpoints to `customer` (never globally attaching admin tokens to shared endpoints).
  - Kept `customerTokenStore` and `adminTokenStore` strictly isolated, added `SUPER_ADMIN` support in `tokenStore` role checks, excluded `/auth/google` from 401 refresh retries, cleared `nimufly_has_session` when customer refresh fails, and handled expired admin `401` responses by clearing only `adminTokenStore` and dispatching the `admin:auth:expired` custom event without calling `/auth/refresh`.
- **`src/services/authService.js` & `src/services/index.js`**:
  - Removed cross-store `adminTokenStore` writes from customer `login()`, explicitly marked `/auth/refresh` as `AUTH_CONTEXTS.NONE` and `/auth/logout` as `AUTH_CONTEXTS.CUSTOMER`, and exported `AUTH_CONTEXTS` and `resolveAuthContext`.
- **Domain Services (`adminService.js`, `applicationService.js`, `documentService.js`, `visaService.js`, `countryService.js`, `documentationService.js`, `dummyTicketService.js`)**:
  - Added explicit `{ authContext }` option handling: shared/public reads (`getApplications`, `getApplicationById`, `getAllVisas`, `getAllCountries`, `getAllServices`) default to `AUTH_CONTEXTS.CUSTOMER`, `dummyTicketService.getAllRequests` defaults to `AUTH_CONTEXTS.ADMIN`, and administrative mutations default to `AUTH_CONTEXTS.ADMIN` (with `applicationService.updateApplication` accepting explicit `options.authContext`, passed as `'admin'` by `AdminApplicationsPage.jsx`).
- **Admin UI (`AdminLayout.jsx`, `AdminApplicationsPage.jsx`, `AdminVisasPage.jsx`, `AdminCountriesPage.jsx`, `AdminDocumentationPage.jsx`, `AdminDummyTicketsPage.jsx`)**:
  - Updated `AdminLayout.jsx` to read `adminTokenStore` cleanly, listen for `admin:auth:expired`, remove `window.location.reload()`, and revoke/clear only `adminTokenStore` via `POST /auth/logout` with `AUTH_CONTEXTS.ADMIN` on admin logout.
  - Updated all 5 admin pages to pass `{ authContext: 'admin' }` explicitly on administrative reads and mutations.

---

## 4. Task 0.3 — Customer Dashboard Session Restoration

### Root Cause
1. `src/pages/customer/AccountPage.jsx` destructured `useAuth()` without `isLoading` (`isAuthLoading`) and invoked `loadAccountData()` only inside a mount-only `useEffect(..., [])`, aborting early when in-memory `customerTokenStore` was still `null` during async `/auth/refresh` on page reload.
2. `src/main.jsx` wraps `<App />` in React `<StrictMode>`, causing `AuthContext`'s mount effect to fire twice in development. Uncoalesced `POST /auth/refresh` calls with the same HttpOnly refresh cookie risked backend token-rotation replay detection (`auth.service.js`).
3. `AccountPage.jsx` lacked a monotonic request-ID guard against out-of-order async responses during logout or session transitions and imported unused `tokenStore`.

### Implemented Changes
- **`src/services/authService.js`**: Coalesced concurrent `refreshSession()` calls onto a shared `this._pendingRefreshSession` in-flight promise cleared in `finally`, ensuring StrictMode double-mounts trigger only a single `POST /auth/refresh`.
- **`src/context/AuthContext.jsx`**: Deduplicated concurrent `initializeAuth()` executions via `initPromiseRef` and reused existing `customerTokenStore.getToken()` when already populated during StrictMode re-invocation.
- **`src/pages/customer/AccountPage.jsx`**:
  - Destructured `isLoading: isAuthLoading` from `useAuth()` and removed the unused `tokenStore` import.
  - Wrapped `loadAccountData` in `useCallback` with a monotonic `activeRequestIdRef` guard so stale responses cannot overwrite state after logout or user switch.
  - Triggered account data loading reactively on `[isAuthLoading, isAuthenticated, authUserId, loadAccountData]`, clearing local account arrays cleanly when unauthenticated.
  - Added dedicated loading UI (`"Restoring your account session..."`) while authentication/initial account data restores and a recoverable error state with a `Retry` button when `loadError` occurs.

---

## 5. Task 0.4 — `VisaFilterBar.jsx` Crash & Dead State Cleanup

### Root Cause
`src/components/visa/VisaFilterBar.jsx` previously had its document-category filter removed, leaving dangling calls to `setDocOpen(false)` inside the **Destination** (`L144`) and **Visa Type** (`L234`) dropdown click handlers, causing an immediate `ReferenceError: setDocOpen is not defined` on click. Dead imports (`FileCheck2`, `Calendar`, `FileText`, `Sparkles`), dead `searchCountries`, and dead `dateInputRef` also remained.

### Implemented Changes
- **`src/components/visa/VisaFilterBar.jsx`**: Removed both `setDocOpen(false)` calls, unused Lucide icon imports (`FileCheck2`, `Calendar`, `FileText`, `Sparkles`), unused `searchCountries` top-level constant, and unused `dateInputRef`, while preserving `E-Visa` filtering, hover/click dropdown toggles, outside-click dismissal, and `Clear All` filter resets.

---

## 6. Task 0.5 — Phone Validation Parity & OTP Invalidation

### Root Cause
Previously, `backend/src/utils/phoneValidator.js` had been patched locally to trim surrounding whitespace and whitespace after `+91` / `91` (tested by `verifyLocalCheckoutFailuresFix.js` using `"+91 9646399718"`), whereas `src/utils/phoneValidator.js` was not updated (`numberPart = rawStr` and `trimmed.slice(3)` without `.trim()`). Meanwhile `backend/src/scripts/testFlow.js` still tested the older strict-whitespace behavior (`" 9876543210 "` and `"+91 9876543210"` expected rejection), resulting in `2` failures (`99/101`).

### Implemented Changes
- **`src/utils/phoneValidator.js`**: Aligned the Indian number parsing block with `backend/src/utils/phoneValidator.js`:
  - Uses `trimmed` instead of `rawStr` for leading/trailing whitespace tolerance.
  - Strips optional spacing immediately following `+91` (`trimmed.slice(3).trim()`) and 12-digit `91...` prefixes (`trimmed.slice(2).trim()`).
  - Continues strictly rejecting internal spaces inside the 10-digit subscriber number (`"98765 43210"`, `"+91 98765 43210"`), hyphens, parentheses, letters, symbols, wrong lengths, and invalid Indian starting digits (`< 6`), as well as consistent international number rules (`>= 8` and `<= 15` digits).
- **`backend/src/scripts/testFlow.js`**: Updated Test 3 / Test 4 assertions to match the unified FE/BE contract (`"+91 9876543210"`, `" 9876543210 "`, and `"919876543210"` accepted; `"98765 43210"`, `"+91 98765 43210"`, hyphens, brackets, letters, and invalid prefixes rejected consistently on both FE and BE).
- **`src/pages/customer/VisaApplicationPage.jsx`**: Verified `handleFieldChange('phone', ...)` (`L1271-1280`) and input `onChange` (`L3679-3688`) both reset `isPhoneVerified`, `phoneVerificationToken`, `otpSessionPhone`, `otpValue`, `otpError`, and `otpSuccessMsg` whenever the primary phone number changes.

---

## 7. Task 0.6 — Verification Matrix & Blockers

### Safe Checks Executed After Final Code Edits

| Command | Scope | Result | Notes |
| :--- | :--- | :--- | :--- |
| `node backend/src/scripts/verifyPhase0Regressions.js` | Mocked `fetch`/`localStorage`/`window` regression suite covering Tasks 0.2–0.5 | **39 PASSED, 0 FAILED** | Zero Atlas DB or R2 calls |
| `node backend/src/scripts/testFlow.js` | Frontend vs Backend email, phone, name, date & Joi schema parity | **105 PASSED, 0 FAILED** | Reconciled FE/BE `phoneValidator.js` contract |
| `node backend/src/scripts/verifyCorsSecurity.js` | CORS normalization, allowlist, & live Express HTTP rejections | **25 PASSED, 0 FAILED** | Zero Atlas DB or R2 calls |
| `npm run lint` (`oxlint`) | Frontend & backend JS/JSX (`246` files, `104` rules) | **0 errors, 256 warnings** | Pre-existing warnings remain (zero errors) |
| `npm run build` (`vite build`) | Production React/Vite client build | **Succeeded (`1,965` modules)** | Emits `dist/` clean bundle (gitignored) |
| `node backend/src/server.js` + `npm run dev` | Local runtime startup verification (terminated after test) | **API :5000 & Vite :5173 started cleanly** | API logged initial Atlas warning then `"MongoDB connected successfully via background retry."`; no mutations performed |

### Browser Verification Status (`BLOCKED — External Tooling Prerequisite`)
- Delegated read-only UI checks (`/`, `/visas`, `VisaFilterBar`, `/account`, `/admin`, application step phone UI) to the Chrome DevTools browser subagent while local Vite (`http://localhost:5173/`) and Express (`http://localhost:5000`) servers were running.
- **Outcome:** Blocked because Chrome remote debugging was unavailable on the host (`Could not find DevToolsActivePort for chrome at C:\Users\Acer\AppData\Local\Google\Chrome\User Data\DevToolsActivePort (ENOENT)`).
- Both temporary local server daemons were stopped cleanly afterward.

### Existing Scripts Intentionally Not Executed (Live Infrastructure Protection)
Because `backend/.env` points directly to the shared/production MongoDB Atlas cluster and Cloudflare R2 bucket (`nimufly-documents`), the following repository scripts were verified statically and **intentionally NOT executed**:
- **MongoDB-mutating suites (15):** `testAllFeatures.js`, `testDocumentationServiceSystem.js`, `testFinalArchitectureAndDummyTickets.js`, `testOtpAndApplicationFlow.js`, `testPhase1Features.js`, `verifyAdminImprovements.js`, `verifyApplicationDocumentWorkflow.js`, `verifyComprehensiveSecurity.js` (also deletes `RefreshToken` collection), `verifyCustomerAuth.js`, `verifyGoogleAuthSecurity.js`, `verifyGuestAndAuthApplicationFlow.js`, `verifyLocalCheckoutFailuresFix.js`, `verifyPaymentCheckoutIntegration.js` (part of `backend/package.json` `npm test`), `verifySecurity.js`, `verifyTwoStageVisaPaymentModel.js`.
- **R2-mutating OCR suites (4):** `testIssueDateOcr.js`, `testMemoryOptimizedOcr.js`, `testPassportOcr.js`, `testPdfPassportOcr.js`.
- **External Razorpay / Remote Render suites (2):** `verifyStandardRazorpayCheckout.js` (creates live test-mode orders on Razorpay), `testLocalAndRender.js` (targets live Render production URL).
- **Seed/Migration scripts (5):** `initIndexes.js`, `migrateExcel.js`, `seed.js`, `seedExcelDatabase.js`, `seedServices.js`.

---

## 8. Handover to Phase 1

With Phase 0 regressions stabilized, the codebase is ready to transition into **Phase 1 — Critical Security & Core Integrity Fixes** (see [NIMUFLY_MASTER_PROJECT_STATUS_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_MASTER_PROJECT_STATUS_REPORT.md)):
1. Remove unauthenticated `/api/create-order`, `/api/verify-payment`, `standardPayment.controller.js`, and `RazorpayCheckoutButton.jsx`.
2. Close guest application IDOR (`GET /applications/:idOrRef`), `POST /applications` draft/paid overwrite, and unauthenticated `previousStorageKey` R2 deletion holes.
3. Build real Visa PDF issuance (`AdminApplicationsPage.jsx`) and real authenticated Customer Visa PDF download + payment-gate enforcement across all document endpoints (`AccountPage.jsx`, `document.service.js`, `document.controller.js`).
4. Run live browser verification via Chrome DevTools (`chrome://inspect/#remote-debugging` enabled) before committing and deploying.
