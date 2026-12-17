# NIMUFLY — PHASE 5.1: FINAL RESOURCE STABILITY, SECURITY CLOSURE & PERFORMANCE CORRECTIONS REPORT

**Report Date:** December 11, 2026  
**Repository Root:** `c:\Users\Acer\Desktop\MRVisa`  
**Git Branch / HEAD:** `main` @ `c9106e4d80bc47898ab70a4401d212e53ebe204c` (uncommitted local Phase 0–5.1 implementation; no commits, pushes, or deployments performed)  
**Pre-Implementation Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase51_backup_20261211_203404` (`317` files verified; `LEAKS=0`; `git_status.txt` and `git_diff_head.patch` recorded)  
**Overall Readiness Verdict:** **`PHASE 5.1 IMPLEMENTED LOCALLY — ADDITIONAL VERIFICATION REQUIRED`**

> [!IMPORTANT]
> **Infrastructure & Test Scope Guardrail:** All changes remain strictly local (`HEAD` unchanged at `c9106e4d80bc47898ab70a4401d212e53ebe204c`). No `.env*` files, MongoDB Atlas data, Cloudflare R2 objects, Render services, or Vercel deployments were modified. All automated regression and performance runs executed strictly offline (`mongoose.connection.readyState === 0`) using synthetic fixtures, mocked Razorpay/R2/SMS/email providers, isolated loopback HTTP servers, and isolated Chrome CDP API interception (`apiExternalLeaks: 0`). Read-only dry-run checks ran cleanly against Atlas (`MIG_EXIT=0`, `CLEANUP_EXIT=0`). **Linux container OCR testing (`dockerDesktopLinuxEngine` unavailable) and live Render/Vercel/Atlas/Razorpay/R2/SMS staging runs remain pending.**

---

## A. Executive Verdict & Phase 5.1 Closure Summary

Phase 5.1 resolved every confirmed resource, security concurrency, performance, dependency, and browser-verification regression identified after Phase 5:

1. **ONNX Memory Spike Eliminated via Isolated Worker Subprocess:** Root-cause measurement established that `@arcships/light-ocr` retained **`+177.7 MB`** of native ONNX/C++ memory inside the Express parent process even after explicit engine cleanup. Phase 5.1 moved ONNX execution into [ocrWorker.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/workers/ocrWorker.js) (`--max-old-space-size=128`, clean minimal env, single-thread ONNX, `detection: { strategy: 'bounded', maxSide: 960 }`, `reducedLimits`, `recognitionBatchSize: 2`) under `OcrConcurrencyLock` + `AsyncLocalStorage` isolation in [passportOcr.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/passportOcr.service.js). Parent API RSS stayed flat/negative-delta (`parentDeltaMB: -29.3` in clean benchmark, `-37.3 MB` in stability test), while combined parent + single child RSS remained `< 433 MB` (`379.7 MB` single-pass, `432.8 MB` dual-pass MRZ benchmark; `lastChildRssMB: 208.7–278.7 MB`).
2. **Synchronous Gzip Throughput Regression & BREACH Exposure Resolved:** Controlled 5-repetition ablation proved synchronous `zlib.gzipSync` (`level 6`) caused the Phase 5 `Admin Queue` (`95.6 RPS`) and `Mixed Workload` (`46.6 RPS`) drop (`207.5 -> 259.5 RPS` and `179.9 -> 210.4 RPS` with gzip off). [security.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/security.middleware.js) (`gzipResponseMiddleware`) now skips all sensitive/private endpoints (`/auth`, `/payments`, `/applications`, `/documents`, `/admin`, `/support`, `/health/ocr-diagnostics`, or `no-store`) and compresses only public JSON (`2048 B .. 2 MB`) asynchronously via `zlib.gzip(..., { level: 3 })`. `Mixed Workload` 5-rep median rose to **`227.8 RPS`** (`P95 = 113.3 ms`) and `Admin Queue` 5-rep median rose to **`237.1 RPS`** (`P95 = 53.34 ms`).
3. **Mongoose 9 Dependency Remediation (`0` npm CVEs):** Upgraded [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) middleware hooks (`pre('validate')`/`pre('save')`) for Mongoose 9 compatibility and upgraded [backend/package.json](file:///c:/Users/Acer/Desktop/MRVisa/backend/package.json) to **`mongoose@9.13.4`** (`mongodb@7.9.1`), reducing frontend audit (`0`), backend production audit (`0`), and backend full audit (`0`) to **zero vulnerabilities**.
4. **Concurrency & Cutover Security Closure:** Hardened uncertain payment reconciliation (`reconciliationReason >= 10`, `providerEvidenceRef >= 6`, `15`-minute `UNCERTAIN_ABSENCE_MIN_AGE_MS` settlement cooldown, per-stage `reconcilingAt` mutex, paginated order completeness check, `uncertainHistory[]` & `AuditLog`), OTP TOCTOU lock-owner fencing (`finalizingEpoch`, idempotent `existingByCheckout` lock acquisition via `hasConsumedVerificationToken`, safe orphan retention for active `checkoutSessionId`), frontend out-of-order refresh protection (`customerAuthEpoch`/`adminAuthEpoch` in [apiClient.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiClient.js)), cache-invalidation version fencing in [publicCache.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/utils/publicCache.js), and pre-drop verification guards in [migratePhase3And4Indexes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/migratePhase3And4Indexes.js).
5. **Browser CDP & Complete Homepage Closure Verified:** Using headless `Chrome/159.0.8154.58` via native CDP with API interception ([verifyBrowserPhase51.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyBrowserPhase51.js)), caught and fixed a `24px` horizontal overflow at `1024px` in [Header.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Header.jsx), measured true homepage JS closure (`403.4 KiB` raw / `117.72 KiB` gzip), and verified `0` console/page errors and `0` horizontal overflow at `1440x900`, `1024px`, `1023px`, `768x1024`, and `390x844`.

---

## B. Root-Cause Findings (OCR Memory, Compression, Concurrency & Browser Overflow)

| Area | Root Cause Identified | Verification Evidence |
| :--- | :--- | :--- |
| **OCR Native Retention** | In-process `@arcships/light-ocr` `createEngine()` kept `+177.7 MB` native ONNX runtime memory permanently inside the Express process even after `engine.close()`, pushing local RSS from `320.7 -> 524.5 MB`. | Subprocess isolation exits after every scan: `parentDelta = -29.3 MB` (`benchmarkPhase5Performance.js`) and `-37.3 MB` (`verifyPhase51Stability.js`). |
| **Mixed Workload / Queue Drop** | Phase 5 synchronous `zlib.gzipSync({ level: 6 })` blocked the Express event loop on every `>1 KB` JSON payload (including 44 KB `/applications` responses) and exposed authenticated responses to BREACH. | 5-rep ablation: `CURRENT_SYNC_GZIP_L6` (`207.5` / `179.9 RPS`) vs `COMPRESSION_DISABLED` (`259.5` / `210.4 RPS`); fixed async L3 public-only (`237.1` / `227.8 RPS`). |
| **OTP / Worker Concurrency & Recovery** | On `existingByCheckout` idempotent retries, `applicationService` skipped acquiring/rotating the stale `VerificationCode` lock (`commitVerificationTokenLock` expected `VERIFIED`, leaving `FINALIZING` unlocked), and a stale worker throwing `409` soft-deleted the active `Application` even when a recovering worker had adopted `(customer, checkoutSessionId)`. Separately, `passportOcr.service.js` stored `_activeWorkerSession` on the singleton instance instead of `AsyncLocalStorage`, risking cross-request reuse after timeout, and started `sendRecognize` even if already aborted. | Reached cleanly and reproduced in `verifyPhase51Stability.js` Group C (deliberate mid-flight pause) and `verifyPhase5Performance.js` Group D (`timeoutMs: 120` abort & immediate recovery). |
| **1024px Header Overflow** | In `Header.jsx`, full desktop nav items + `px-3` padding + unhidden action spacing caused `scrollWidth: 1048` (`+24px` overflow) at `1024x900`. | Detected by Chrome CDP `1024x900` measurement; fixed (`scrollWidth: 1009 <= 1024`) with `lg:flex` / `px-2 xl:px-3` responsive compactness. |

---

## C. Controlled Performance & OCR Benchmarks (Windows Native Run vs Container Gap)

Command executed on final codebase: `node backend/src/scripts/benchmarkPhase5Performance.js --tag phase51 --reps 5` (Express on Node `v24.14.0`, `win32/x64`, `readyState: 0`):

### 1. Multi-Repetition Stability (5 Runs)

| Scenario | Metric | Phase 5 Regression Baseline | Phase 5.1 Median | Phase 5.1 Range (Min–Max) |
| :--- | :--- | :---: | :---: | :---: |
| **Admin Queue (1000rec, c=10)** | Throughput / P95 | `95.6 RPS` | **`237.1 RPS`** / **`53.34 ms`** | `194.2–325.7 RPS` / `41.2–80.58 ms` |
| **Mixed Workload (c=15)** | Throughput / P95 | `46.6 RPS` / `599.52 ms` | **`227.8 RPS`** / **`113.3 ms`** | `182.6–302.7 RPS` / `92.38–142.9 ms` |

### 2. Single-Pass Scenario Breakdown (`--tag phase51`)

| Scenario | Requests (Conc.) | RPS | Median / P95 Latency | Avg Payload (KB) | DB Queries / Req | Peak RSS (MB) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /countries (100rec, c=1)` | 30 (1) | `128.1` | `6.82 ms` / `11.03 ms` | `44.28` | `0.07` | `135.7` |
| `GET /countries (100rec, c=50)` | 100 (50) | `536.3` | `90.74 ms` / `93.01 ms` | `44.28` | `0` | `196.3` |
| `GET /visas?status=ACTIVE (100rec, c=25)` | 100 (25) | `477.2` | `45.85 ms` / `75.85 ms` | `42.44` | `0.02` | `221.2` |
| `GET /visas/search?query=Benchland` | 60 (10) | `128.1` | `74.11 ms` / `107.76 ms` | `60.44` | `2` | `292.8` |
| `GET /documentation-services (10rec, c=25)` | 100 (25) | `586` | `43.45 ms` / `51.25 ms` | `8.96` | `0.02` | `302.2` |
| `GET /dummy-tickets (c=25)` | 100 (25) | `802` | `27.09 ms` / `51.49 ms` | `0.43` | `0.02` | `302.8` |
| `POST /documentation-services/requests/quote` | 60 (10) | `540.4` | `10.71 ms` / `52.77 ms` | `0.61` | `1` | `303.9` |
| `GET /applications Customer (1000rec, c=10)` | 60 (10) | `142.8` | `67.05 ms` / `90.10 ms` | `35.47` | `3` | `310.4` |

### 3. Isolated Subprocess OCR Benchmark (`2400x1600 -> 1280x853` JPEG, `77,532 B`)

- **Run 1 (`processPassport`, 2 internal image passes):** `6,667.1 ms` | Child Pass 1: `240.5 MB`, Child Enhanced Pass: `272.9 MB` | MRZ parsed (`16` fields).
- **Run 2 (`processPassport`, 2 internal image passes):** `7,010.7 ms` | Child Pass 1: `245.7 MB`, Child Enhanced Pass: `278.7 MB` | MRZ parsed (`16` fields).
- **Parent Process Footprint:** `rssBeforeMB: 157.6 MB -> rssAfterMB: 128.3 MB` (`parentDeltaMB: -29.3 MB`); `peakCombinedRssMB: 432.8 MB`.
- **High-Load Admission Gate:** After 1,000-record dataset + HTTP load (`postLoadRssMB: 361.2 MB`), `checkAdmission()` blocked launch with `OCR_MEMORY_PRESSURE` (`postLoadAdmissionBlocked: true`), protecting a `512 MB` budget.
- **Standalone Sequential Test (`verifyPhase51Stability.js` single-pass `recognizeText`):** Pass 1 (`10,514 ms`, `childRssMB: 239.7 MB`), Pass 2 (`8,479 ms`, `childRssMB: 243.8 MB`), combined peak **`379.7 MB`**, parent delta **`-37.3 MB`**.

> [!WARNING]
> **Container / Production Environment Caveat:** All measurements above ran on native Windows `x64`, not inside a cgroup-capped `512 MB` Linux container (`dockerDesktopLinuxEngine` is offline locally). Linux `glibc`/ONNX arena behavior on Render Starter (`512 MB`) must be monitored post-deploy; if Render RSS spikes near `512 MB`, set `ENABLE_PASSPORT_OCR=false` or `OCR_MEMORY_BUDGET_MB=480` immediately as an environment-only Safe Degraded Mode without code changes or broken passport uploads.

---

## D. OCR Resource Controls & Manual Entry Degradation Behavior

1. **Process & Memory Bounds:**
   - Pre-upload route gate (`ocrPreUploadAdmissionMiddleware` on `/applications/passport-ocr` and `/documents/passport-ocr`) validates content-length & current `process.memoryUsage().rss` before buffering large multipart payloads into Express RAM.
   - `upload.middleware.js` caps passport OCR uploads at `10 MB` (`MAX_PASSPORT_UPLOAD_BYTES`), `validateImageBounds` rejects `> 6000px` single axis or `> 20 MP` images (`400`), and `pdfConverter.js` enforces `MAX_PDF_PAGES_FOR_OCR = 5` and `DEFAULT_PDF_OCR_SCALE = 1.4` sequentially.
   - Spawned [ocrWorker.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/workers/ocrWorker.js) receives only minimal safe OS env vars (zero `.env` secrets), `--max-old-space-size=128`, `intraOpThreads: 1`, `interOpThreads: 1`, `detection: { strategy: 'bounded', maxSide: 960 }`, and terminates cleanly via `shutdown` + `SIGKILL` timeout fallback.
   - `OcrConcurrencyLock` serializes `maxConcurrent: 1`, limits queue depth to `maxQueue = 2` and `MAX_OCR_QUEUED_BYTES = 12 MB`, listens to client HTTP socket disconnects (`AbortController`), preserves `error.middleware.js` `Retry-After` response headers on `503`/`429`, and isolates nested passes via `AsyncLocalStorage`.
2. **Safe Degraded Mode & Customer Manual Continuation:**
   - When `ENABLE_PASSPORT_OCR=false` (`OCR_MODE=disabled`), `passportOcrService` still saves the genuine uploaded document to Cloudflare R2 and returns `canContinueManually: true`, `manualEntryRequired: true`, and empty `extractedData` (never fabricates fields).
   - In [applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js) & [VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx), if `/applications/passport-ocr` returns `503`/`429`/`>=500`, the frontend automatically falls back to `documentService.uploadDocumentDirect` so the traveller's passport stays staged in R2 while opening editable manual fields cleanly.

---

## E. Payment Reconciliation Hardening & Concurrency Protections

Inspecting `payment.service.js`, `payment.validator.js`, and `payment.controller.js`:
- **Strict RBAC & Audit Trail:** `POST /api/v1/payments/reconcile` rejects customers (`403`) and logs every admin reconciliation into `AuditLog` plus non-overwritable `paymentLocks[stage].uncertainHistory[]`.
- **Mandatory Evidence & Settlement Cooldown:** Clearing an uncertain order without payment (`confirmClearIfAbsent: true`) requires `reconciliationReason` (`>= 10` chars), `providerEvidenceRef` (`>= 6` chars), and elapsed **`UNCERTAIN_ABSENCE_MIN_AGE_MS = 15 minutes`** since `uncertainAt` (inside 15 minutes fails closed with `409 UNCERTAIN_PROPAGATION_WINDOW`).
- **Stage & Pagination Safety:** Rejects invalid stage/resource combinations (`400`, e.g., `GOVERNMENT_FEE` on `DOCUMENTATION_REQUEST`) and refuses truncated Razorpay receipt pagination (`count >= 100`) instead of falsely assuming absence.
- **Stage Mutex & Replay Protection:** Acquires atomic per-stage `reconcilingAt` lock (`409` on concurrent `reconcile` or retry), clears/replays safely, and blocks replaying an already cleared lock (`400`).

---

## F. OTP TOCTOU Fencing, Refresh Isolation & Cache Race Fixes

1. **OTP Check-to-Mutation Fencing (`verification.service.js` & `application.service.js`):**
   - `acquireVerificationTokenLock` atomically transitions `VERIFIED` or stale `FINALIZING` locks (`> FINALIZING_LOCK_STALE_MS`) while issuing a fresh `finalizingOwnerToken` and incrementing `finalizingEpoch`.
   - Idempotent retry path (`existingByCheckout`) checks `hasConsumedVerificationToken`; if unconsumed, it acquires and commits the verification lock cleanly instead of silently ignoring `FINALIZING` locks, and throws `409` if another active worker still holds a fresh lock.
   - Any late/paused worker resumes into `assertLockOwnership` -> throws `409` and preserves `(customer, checkoutSessionId)` applications adopted by recovering workers rather than deleting them out from under concurrent winners.
2. **Refresh Token Isolation & Frontend Epoch Guard (`auth.service.js` & `apiClient.js`):**
   - Purpose-scoped sessions (`CUSTOMER` vs `ADMIN`) isolate logout and revocation across contexts; cross-purpose refresh attempts remain `401`.
   - Added monotonic `customerAuthEpoch` and `adminAuthEpoch` counters in [apiClient.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiClient.js); `refreshSession` captures the starting epoch and discards delayed in-flight refresh tokens if `clearAuth()` or `setToken()` executed while `/auth/refresh` was in flight.
3. **Cache Invalidation Race Guard (`publicCache.js`):**
   - Added monotonic `namespaceVersions` and `globalVersion`; `getOrFetch` captures the version snapshot before awaiting its loader and skips populating the cache if an admin mutation invalidated the namespace while the read was slow/in flight (`verifyPhase51Stability.js` Group E).

---

## G. Dependency Audit & Mongoose 9 Compatibility Remediation

| Package Scope | Audit Result Before Phase 5.1 | Phase 5.1 Change | Final Verified `npm audit` Result |
| :--- | :---: | :--- | :---: |
| Frontend Root (`package.json`) | `0` vulns | Unchanged (`vite build` + `oxlint` verified) | **`0` vulnerabilities** (`info:0 low:0 moderate:0 high:0 critical:0`) |
| Backend Prod (`--omit=dev`) | `2 critical` (`mongodb` SRV advisory) | Removed `"overrides": { "mongodb": "^6.22.0" }`, upgraded `mongoose` to `^9.13.4` (`mongodb@7.9.1`), updated Mongoose 9 hooks in [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js) | **`0` vulnerabilities** (`total: 0`) |
| Backend Full (`dev` + `prod`) | `3` vulns | Same upgrade & clean lockfile | **`0` vulnerabilities** (`total: 0`) |

---

## H. Frontend Bundle Closure, Lint Diagnostics & Headless Browser CDP Verification

1. **Focused Lint & Production Build:**
   - Resolved React immutability/TDZ and hook dependency warnings in [VerifyEmailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/auth/VerifyEmailPage.jsx), [AirportAutocomplete.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/AirportAutocomplete.jsx), and [DocumentationApplyPlaceholderPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationApplyPlaceholderPage.jsx), plus script lint cleanups.
   - `npm run lint`: **`0` errors, `258` warnings** (`275` pre-Phase 5.1; `oxlint`, 275 files, `2.2s`).
   - `npm run build`: **`1,971` modules -> `61` JS chunks** in **`4.39s`**. Main entry chunk `dist/assets/index-Dg5R24fi.js` = **`413.08 kB` (`121.60 kB` gzip)**; CSS `index-BZeaBt4j.css` = **`117.75 kB` (`17.72 kB` gzip)**; Desktop hero `.webp` = **`139.34 kB`**; Mobile hero `.webp` = **`50.32 kB`**.
2. **Real Browser CDP Results ([verifyBrowserPhase51.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyBrowserPhase51.js), Chrome `159.0.8154.58`):**
   - **Complete Homepage JS Network Closure:** Only `/assets/index-Dg5R24fi.js` fetched (`403.4 KiB` raw / `117.72 KiB` gzip `< 500 KiB` target, `1` CSS file, desktop WebP loaded, `apiExternalLeaks: 0`).
   - **Responsive Breakpoints (`0` Horizontal Overflow):**
     - `1440x900`: Desktop nav active, toggle hidden, desktop WebP hero naturalWidth `> 0`.
     - `1024x900`: `scrollWidth: 1009 <= innerWidth: 1024`, desktop nav visible, toggle hidden (fixed `+24px` overflow).
     - `1023x900` & `768x1024`: `scrollWidth <= innerWidth`, desktop nav hidden, tablet hamburger & drawer interactive.
     - `390x844`: `scrollWidth: 390 <= innerWidth: 390`, mobile WebP (`hero-bg-mobile-C-6F9diP.webp`) loaded.
   - **Lazy Routes & Auth Portals:** `/visa`, `/documentation`, `/dummy-tickets`, `/contact`, `/privacy`, `/terms`, `/visa/uae/uae-tourist/apply`, `/account`, and Admin `/admin/applications`, `/admin/documentation`, `/admin/dummy-tickets` rendered cleanly with isolated sessions and **`consoleErrors: 0, pageErrors: 0`**. *(Note: External network API calls were fulfilled by local CDP `Fetch.enable` mocks, not live Render/Vercel.)*

---

## I. Files Changed or Added in Phase 5.1

### New Source & Verification Files
- [backend/src/workers/ocrWorker.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/workers/ocrWorker.js) — isolated bounded child OCR worker
- [backend/src/scripts/verifyPhase51Stability.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase51Stability.js) — 10-check stability, concurrency & security suite
- [backend/src/scripts/verifyBrowserPhase51.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyBrowserPhase51.js) — Chrome CDP responsive, closure & multi-route browser suite
- [NIMUFLY_PHASE_5_1_STABILITY_SECURITY_CLOSURE_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_5_1_STABILITY_SECURITY_CLOSURE_REPORT.md) — this Phase 5.1 report

### Modified Files (Verified Cleanly Post-Edit)
- Backend OCR & Memory Guardrails: [passportOcr.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/passportOcr.service.js), [application.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/application.controller.js), [application.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/application.routes.js), [document.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/document.routes.js), [upload.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/upload.middleware.js), [error.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/error.middleware.js), [pdfConverter.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/utils/pdfConverter.js), [environment.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/environment.js), [metrics.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/utils/metrics.js)
- Backend Compression, Caching, Concurrency & Dependency Security: [security.middleware.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/security.middleware.js), [publicCache.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/utils/publicCache.js), [payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js), [payment.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/payment.controller.js), [payment.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/payment.validator.js), [verification.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/verification.service.js), [application.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/application.service.js), [User.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/User.js), [backend/package.json](file:///c:/Users/Acer/Desktop/MRVisa/backend/package.json), [backend/package-lock.json](file:///c:/Users/Acer/Desktop/MRVisa/backend/package-lock.json), [migratePhase3And4Indexes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/migratePhase3And4Indexes.js)
- Frontend Resilience, Header Fix & Lint Cleanups: [apiClient.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiClient.js), [applicationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/applicationService.js), [VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx), [Header.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Header.jsx), [VerifyEmailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/auth/VerifyEmailPage.jsx), [AirportAutocomplete.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/AirportAutocomplete.jsx), [DocumentationApplyPlaceholderPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationApplyPlaceholderPage.jsx)
- Benchmark & Regression Harnesses: [benchmarkPhase5Performance.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/benchmarkPhase5Performance.js), [verifyPhase5Performance.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase5Performance.js)

*(Working tree count after report addition: `112` modified tracked files, `56` untracked files; `git rev-parse HEAD` = `c9106e4d80bc47898ab70a4401d212e53ebe204c`.)*

---

## J. Complete Post-Final-Edit Verification Results (**353 / 353 Passing**)

All 10 verification scripts, syntax checks, lint, build, dry-run migrations, and audits executed **after the final code edit**:

| Suite / Command | Outcome | Assertions / Metrics | Scope & Caveats |
| :--- | :---: | :---: | :--- |
| `node backend/src/scripts/verifyPhase51Stability.js` | **PASS (`0`)** | **10 / 10** | Offline mocked DB/R2; real sharp + child ONNX OCR |
| `node backend/src/scripts/verifyBrowserPhase51.js` | **PASS (`0`)** | **5 / 5** | Real Chrome CDP on `dist/`; API mocked via `Fetch.enable` |
| `node backend/src/scripts/verifyPhase5Performance.js` | **PASS (`0`)** | **15 / 15** | Offline Express + mocked DB/Razorpay/R2; real child timeout recovery |
| `node backend/src/scripts/verifyPhase4SecurityHardening.js` | **PASS (`0`)** | **26 / 26** | Offline mocked Express security suite |
| `node backend/src/scripts/verifyPhase3BusinessServices.js` | **PASS (`0`)** | **40 / 40** | Offline mocked Express business services suite |
| `node backend/src/scripts/verifyPhase2VisaWorkflow.js` | **PASS (`0`)** | **26 / 26** | Offline mocked Express visa lifecycle suite |
| `node backend/src/scripts/verifyPhase1Security.js` | **PASS (`0`)** | **62 / 62** | Offline mocked Express auth/IDOR/upload security suite |
| `node backend/src/scripts/verifyPhase0Regressions.js` | **PASS (`0`)** | **39 / 39** | Offline regression suite |
| `node backend/src/scripts/verifyCorsSecurity.js` | **PASS (`0`)** | **25 / 25** | Offline CORS allowlist & header suite |
| `node backend/src/scripts/testFlow.js` | **PASS (`0`)** | **105 / 105** | Pure FE/BE phone, name, date & Joi validators |
| **Combined Suite Total** | **ALL PASS** | **353 / 353** | `readyState === 0` (zero Atlas mutations) |
| `npm run lint` (`oxlint`) | **PASS (`0`)** | `0` err / `258` warn | 275 files scanned (`2.2s`) |
| `npm run build` (`vite build`) | **PASS (`0`)** | `4.39s` / `1,971` mod | `61` chunks; entry `413.08 kB` (`121.60 kB` gzip) |
| `node --check` (`23` BE files) | **PASS (`0`)** | `23 / 23 OK` | Syntax validated post-final edit |
| `migratePhase3And4Indexes.js` | **PASS (`0`)** | Dry-run read-only | `16` Stage A creates + `1` NO_OP, `1` Stage B, `2` Stage C planned |
| `cleanupStagedUploads.js` | **PASS (`0`)** | Dry-run read-only | `0` expired unclaimed staged objects found |
| `npm audit` (FE / BE prod / BE all) | **PASS (`0`)** | `0` / `0` / `0` vulns | Zero known CVEs across all dependency trees |

---

## K. Ordered Cutover Plan & Safe Degraded Flags

Before promoting this branch in **Phase 6** (after user review and approval):

1. **Step 1 — Pre-Deploy Online Database Index Cutover (`Stages A & B`):**
   - Re-audit any legacy `isPhoneVerified: true` accounts before any backfill (`Stage A` does **not** backfill unverified records).
   - Execute `node backend/src/scripts/migratePhase3And4Indexes.js --stage=A --execute --expected-db=test` (`16` additive indexes across `refreshtokens`, `applications`, `payments`, `documentationrequests`, `dummyticketrequests`, `hotelservices`, `hotelrequests`, `contactrequests`, `verificationcodes`).
   - Execute `node backend/src/scripts/migratePhase3And4Indexes.js --stage=B --execute --expected-db=test` **BEFORE** deploying the new backend so `refreshtokens.token_unique_sparse_v2` replaces non-sparse `token_1` cleanly with zero `E11000 token:null` collision.
2. **Step 2 — Deploy Updated Backend (Render) & Frontend (Vercel) + Required Secrets:**
   - Ensure Render sets `OTP_HMAC_SECRET`, live SMS provider (`TWILIO_*` or `FAST2SMS_API_KEY`), `RESEND_API_KEY` (or SMTP), `GOOGLE_CLIENT_ID`, and `RAZORPAY_*` Test Mode keys (`VITE_RAZORPAY_KEY_ID` on Vercel).
   - Safe Degraded Mode rollback switch (runtime env only): `ENABLE_PASSPORT_OCR=false` (or `OCR_MEMORY_BUDGET_MB=480`) keeps passport R2 staging and manual entry 100% functional without ONNX memory usage.
3. **Step 3 — Post-Deploy Cleanup (`Stage C`) & Catalogue Config:**
   - Execute `node backend/src/scripts/migratePhase3And4Indexes.js --stage=C --execute --confirm-backend-deployed --expected-db=test` (only succeeds once `tokenHash_1` and service-scoped OTP indexes are live and `0` conflicting active legacy records remain).
   - Configure `pricingUnit` (`PER_BOOKING` or `PER_PASSENGER`) on active flight package(s) in Atlas via `/admin/dummy-tickets` (`₹499` default active package; keep inactive multi-city `₹899` and unconfigured Hotel packages disabled).

---

## L. Honest Remaining Risks & Production Blockers

1. **Docker / Linux 512 MB cgroup Benchmark Not Executed:** `dockerDesktopLinuxEngine` is offline on the local Windows workstation; actual Render Starter Linux container behavior (`glibc` arenas + single ONNX worker) remains unverified until staging deployment.
2. **Staging End-to-End External Providers Pending (Phase 6):** Live `rzp_test_*` Checkout + webhook signatures against Razorpay servers, live SMS OTP (`TWILIO_*`/`FAST2SMS`), live Resend email delivery, live R2 signed upload/download round-trips, Google OAuth, and real MongoDB Atlas concurrency on `migratePhase3And4Indexes.js` execution remain pending.
3. **Repository Hygiene Before Commit/Push:** `112` modified files + `56` untracked files remain uncommitted cleanly at `HEAD = c9106e4d80bc47898ab70a4401d212e53ebe204c` alongside legacy/historical helper scripts; review and stage intentionally when ready for Phase 6.
4. **Backlog Modules Outside Phase 5.1 Scope:** Dedicated Admin Customer Management, Notifications Center, and Reports/Analytics dashboards remain for a future feature phase, as do replacing `CountryDetailPage` static mock customer testimonials.

**Final Phase 5.1 Readiness Verdict:** **`PHASE 5.1 IMPLEMENTED LOCALLY — ADDITIONAL VERIFICATION REQUIRED`** (Cleared for controlled **Phase 6** staging cutover, container/live-provider integration testing, and index execution.)
