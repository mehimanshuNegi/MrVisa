# NimuFly — Complete Project Status Audit & Development Handover Report

**Audit / Update Status:** Historical Baseline Audit (Dec 8, 2026) — **Updated through Phase 0–6B, Linux 512 MB Container OCR Verification, & Phase 6C.1 Frontend Audit/Polish (Dec 13, 2026)** (see [NIMUFLY_PHASE_0_STABILIZATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_0_STABILIZATION_REPORT.md), [NIMUFLY_PHASE_1_SECURITY_REMEDIATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_1_SECURITY_REMEDIATION_REPORT.md), [NIMUFLY_PHASE_1_1_SECURITY_VERIFICATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_1_1_SECURITY_VERIFICATION_REPORT.md), [NIMUFLY_PHASE_1_DATABASE_MIGRATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_1_DATABASE_MIGRATION_REPORT.md), [NIMUFLY_PHASE_2_CORE_VISA_WORKFLOW_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_2_CORE_VISA_WORKFLOW_REPORT.md), [NIMUFLY_PHASE_3_BUSINESS_SERVICES_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_3_BUSINESS_SERVICES_REPORT.md), [NIMUFLY_PHASE_4_SECURITY_HARDENING_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_4_SECURITY_HARDENING_REPORT.md), [NIMUFLY_PHASE_5_PERFORMANCE_SCALABILITY_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_5_PERFORMANCE_SCALABILITY_REPORT.md), [NIMUFLY_PHASE_5_1_STABILITY_SECURITY_CLOSURE_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_5_1_STABILITY_SECURITY_CLOSURE_REPORT.md), [NIMUFLY_PHASE_6A_PRE_DEPLOYMENT_READINESS_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6A_PRE_DEPLOYMENT_READINESS_REPORT.md), [NIMUFLY_PHASE_6B_DATABASE_CUTOVER_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6B_DATABASE_CUTOVER_REPORT.md), [NIMUFLY_PHASE_6C_CONTROLLED_DEPLOYMENT_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6C_CONTROLLED_DEPLOYMENT_REPORT.md), [NIMUFLY_OCR_LINUX_CONTAINER_VERIFICATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_OCR_LINUX_CONTAINER_VERIFICATION_REPORT.md), and [NIMUFLY_PHASE_6C1_FRONTEND_AUDIT_AND_POLISH_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6C1_FRONTEND_AUDIT_AND_POLISH_REPORT.md))  
**Repository Root:** `c:\Users\Acer\Desktop\MRVisa`  
**Git Branch / HEAD:** `main` @ `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`done` remote match on `origin/main`) — latest sanitized backup captured (`C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6c1_backup_20261213_152030`, `332` files, `LEAKS=0`); **Gate 2 Atlas Stage A & Stage B COMPLETE (`NO_OP` on re-run)**; **Phase 6C.1 Frontend Audit & Polish COMPLETE (ready for owner visual review)**; **Gate 3 (Git commit, push, Render/Vercel deploy) BLOCKED** pending owner UI sign-off and Render/Vercel dashboard env verification (`ENABLE_PASSPORT_OCR=false` on initial deploy, `VITE_RAZORPAY_KEY_ID`, SMS/Resend/OTP secret checks) and backend-first auto-deploy coordination
**Audit Date:** December 8, 2026  

> [!IMPORTANT]
> **Read-Only Audit Guarantee (Dec 8, 2026 Baseline) + Phase 6B Authorized Gate 2 Note:** No source files or production records were altered during the original Dec 8 audit. Subsequent approved Phase 1 and Phase 6B controlled online index migrations ran strictly against MongoDB Atlas `test` (`Stage A` & `Stage B` verified; `Stage C` intentionally deferred post-deploy; zero customer, payment, pricing, OTP, or refresh-token record mutations; R2 untouched).

---

## Executive Summary & Final Project Status Dashboard

NimuFly (internally still named `mrvisa` in `package.json`, `render.yaml`, and legacy comments) is a full-stack visa assistance, travel documentation, and dummy flight ticket platform built on **React 19 + Vite 8 + Tailwind CSS v4** (frontend) and **Node.js + Express 4 + MongoDB/Mongoose 9 + Cloudflare R2 + Razorpay** (backend).

### Module Status Dashboard *(Updated Dec 11, 2026 Post-Phase 6C Pre-Deployment Gate Check; Historical Baseline Rows Preserved in Sections 2–11 Below)*

| Module | Current Local Status *(Through Phase 6C Check)* | Verified Functionality | Remaining Work *(Pre-Live Production)* | Priority |
| :--- | :--- | :--- | :--- | :--- |
| **Customer Landing, Catalog & Discovery** | `IMPLEMENTED — CDP POLISHED` | Code-split `1971` modules (`413.89 kB` / `121.86 kB` gzip entry), Hero WebP (`139.34 kB` / `50.32 kB`), Phase 6C.1 polish (6-card popular row, `<Link>` semantic cards, multi-visa tier switcher on `CountryDetailPage`, honest two-stage mobile bottom fee label, Dummy Tickets `<h1>` + package picker, `prefers-reduced-motion` + `:focus-visible`, `36/36` Chrome CDP route/viewport checks `0` overflow `320px–1440px` & `0` broken images) | Owner UI sign-off & live Render/Vercel staging check; confirm business legal/policy copy | **P2 — Medium** |
| **Passport OCR & Photo Validation** | `LINUX 512 MB CONTAINER VERIFIED (PROD DEFAULT OFF)` | **Linux Docker 512 MB Verified (`Ubuntu 24.04` / `Node v22.24.0`):** `MALLOC_ARENA_MAX=2`, worker-side `sharp` & sequential `pdfRasterWorker.js`, `cgroupPeakMB = 367.89 MB / 512 MB`, `0` OOMs across Scenarios A–L + 30-min Scenario M stability (`164/164` OCR, `10/10` front & `6/6` back accuracy); Phase 6C.1 added `ocrRunIdRef` skip race guard + degraded notice inside `passport_review` | **`ENABLE_PASSPORT_OCR=false` remains default on initial deploy** until explicit deploy approval; live R2 + Render runtime staging check | **P1 — High** |
| **Visa Application Wizard & OTP** | `IMPLEMENTED BUT NOT VERIFIED` | 1–8 traveller stable IDs, shared & conditional docs, keyed per-record salted OTP HMAC + fencing (`verification.service.js`), auto-auth OTP (`Phase 1–2`), FE/BE `phoneValidator` (`105/105`) | Configure live SMS provider (`TWILIO_*`/`FAST2SMS_API_KEY`) & `OTP_HMAC_SECRET`; test in live browser | **P0 — Critical** |
| **Razorpay Payments (Visa Two-Stage + Doc/Flight Upfront)** | `IMPLEMENTED BUT NOT VERIFIED` | DB-backed `verifyPaymentSatisfactionWithRecord` (`7` invariants), fail-closed `_reconcileUncertainReceiptOrder` (`503`/`409`) & admin `/payments/reconcile`, webhook `x-razorpay-event-id` dedupe | Live `rzp_test_*` Checkout & webhook verification in staging; set `VITE_RAZORPAY_KEY_ID` on Vercel; Admin must set `pricingUnit` on Atlas flight package | **P0 — Critical** |
| **Customer Account & Unified Order Delivery** | `IMPLEMENTED — CDP POLISHED` | Reload race fixed (`Phase 0`), unified Visas + Documentation + Flight orders in `AccountPage.jsx`, DB-payment-gated E-Visa & deliverable PDFs; Phase 6C.1 fixed `Action Needed` KPI to include pending Stage-2 service fees | Live browser verification of E-Visa & Service Deliverable R2 signed downloads | **P1 — High** |
| **Documentation Services (5 Services)** | `IMPLEMENTED — CDP POLISHED` | Slugs/ITR fixed, IEC `₹500 + ₹1,499 = ₹1,999`, OTP + Razorpay + unpaid correction/deliverable DB evidence gates; internal storage wording cleaned up | Live staging verification; deploy updated build | **P1 — High** |
| **Flight & Hotel Reservation Services** | `IMPLEMENTED — CDP POLISHED` | Dynamic packages, `PER_BOOKING`/`PER_PASSENGER` quotes, Multi-City IATA, OTP + Razorpay + deliverables; `HotelService` gated (`isConfigured: false`); Phase 6C.1 added top `<h1>` header & package selector UI | Configure `pricingUnit` on Atlas flight package via `/admin/dummy-tickets`; configure hotel pricing only if business approves | **P1 — High** |
| **Contact & Travel Support** | `IMPLEMENTED BUT NOT VERIFIED` | `ContactPage.jsx` submits to `/api/v1/support/requests` with `SUP-` reference; managed in `AdminSupportPage.jsx`; `8s` `AbortSignal.timeout` on Resend | Configure `RESEND_API_KEY` for live email delivery | **P1 — High** |
| **Authentication & Session Security** | `IMPLEMENTED BUT NOT VERIFIED` | In-memory Customer & Admin JWTs, isolated HttpOnly cookies, `RefreshToken.tokenHash` + cross-tab `navigator.locks` & backend `inFlightRefreshOperations` coalescing + replay revocation | Configure Google OAuth Client ID & verify cross-origin cookies in Vercel/Render staging | **P1 — High** |
| **Admin Portal & Operations** | `IMPLEMENTED — CDP POLISHED` | Zero `localStorage` tokens, `/auth/admin/refresh`, `GET /admin/metrics` observability + `X-Request-Id`, `/payments/reconcile`, Support/Hotel/Doc/Flight UIs; Phase 6C.1 fixed `768px`/`1024px` header nav overflow, balanced 5-card KPI row, and replaced all 13 `alert()` dialogs with inline banners | Live browser verification; build Admin Customer/Notifications/Reports views | **P1 — High** |
| **Cloudflare R2 Storage & Security** | `IMPLEMENTED BUT NOT VERIFIED` | Private R2 bucket, pre-Sharp magic-byte + XSS validation, R2 rollback on DB fail, `cleanupStagedUploads.js`, DB-payment-verified downloads | Verify real R2 upload/download round-trip in staging | **P1 — High** |
| **Database, Infra & DevOps** | `IMPLEMENTED AND DATABASE CUTOVER VERIFIED` | **Gate 2 Executed & Verified (Phase 6B):** `16` Stage A indexes + `3` empty collections (`contactrequests`, `hotelrequests`, `hotelservices`) created + `applications.customer_1_createdAt_-1` retained (`NO_OP`); Stage B online swap created & verified `refreshtokens.token_unique_sparse_v2` then dropped legacy `token_1`; Stage A & Stage B dry-runs return `NO_OP`; zero SHA-256 record fingerprint diffs (`87` payments preserved); `mongoose@9.13.4` (`0/0/0` CVEs), `oxlint` (`0` err, `262` warn), `vite build` (`2.85s`) pass | Verify Render/Vercel dashboard envs + backend-first deploy sequence, deploy Gate 3 (`ENABLE_PASSPORT_OCR=false`), complete Gate 4 checks, then obtain separate approval for **Stage C** (`--stage=stage-c --execute --confirm-backend-deployed --expected-db=test`) | **P1 — High** |

> *(Note: The original Dec 8, 2026 baseline feature counts in the Historical Audit Metrics below are preserved unmodified as evidence of initial repository state prior to Phases 0–6B remediation.)*

### Feature Audit Metrics (47 Inspected Features — Exact Counts from Section 2)

| Metric | Count | Calculation / Notes |
| :--- | :---: | :--- |
| **Total Features Inspected** | **47** | 24 Customer-facing + 5 Documentation Services + 18 Administrator features |
| `COMPLETED AND VERIFIED` | **6** | Visa types & pricing, Application review, Admin Visa CRUD, Fee management, Dynamic doc requirements, Required/optional field config (12.8% of 47) |
| `IMPLEMENTED BUT NOT VERIFIED` | **6** | Passport photo validation, Mobile OTP, Stage 1 Gov payment, Stage 2 Service payment, Admin fee tracking, Admin dummy ticket queue (12.8% of 47) |
| `PARTIALLY IMPLEMENTED` | **24** | Core flows present but missing payments, multi-traveller links, real uploads, conditional fixes, or polish (51.1% of 47) |
| `MOCK / PLACEHOLDER` | **1** | Travel support services (`/travel-support` routes to `ContactPage`; `TravelSupportSection.jsx` unused) (2.1% of 47) |
| `BROKEN` | **6** | `VisaFilterBar` (`setDocOpen` crash), Visa download (`alert()` stub), Contact form (no-op), Admin auth (`apiClient` token routing bug), Admin Visa issuance (no PDF upload UI), Admin Documentation Request management (missing UI) (12.8% of 47) |
| `NOT IMPLEMENTED` | **4** | Dummy hotel booking, Admin customer management, Admin notifications, Admin reports & analytics (8.5% of 47) |
| **Security Findings (Section 6)** | **23** | **6 P0 Critical**, **8 P1 High**, **6 P2 Medium**, **3 P3 Low** |

> **Remaining Priority Launch Blockers *(Phase 6C Verdict: `PHASE 6C BLOCKED — PRECONDITIONS NOT SATISFIED`)*:**
> 1. **Render & Vercel Dashboard Access / Env Audit (`NOT VERIFIED`):** Neither `render` nor `vercel` CLI is installed locally (`DOT_VERCEL=False`), so live Render (`mrvisa`) and Vercel (`nimufly`) env vars, auto-deploy settings, and current Render deployment revision cannot be inspected. `backend/src/config/environment.js` now defaults `ENABLE_PASSPORT_OCR` to `false` in production and `render.yaml` sets `ENABLE_PASSPORT_OCR="false"`, while local `.env.production` lacks `VITE_RAZORPAY_KEY_ID` and local `backend/.env` lacks `OTP_HMAC_SECRET`, SMS, and Resend keys (dashboard configuration handled manually by operator).
> 2. **Simultaneous Auto-Deployment Risk (`vercel[bot]`):** `gh api repos/mehimanshuNegi/MrVisa/deployments` confirms `vercel[bot]` automatically deploys pushes to `main` (current deployment `6999362296` at `c9106e4`). Operator must confirm Render auto-deploy / maintenance controls or approve backend-first deploy sequence before pushing.
> 3. **Gate 2 Already Complete / Stage C Still Blocked:** Atlas **Stage A** & **Stage B** are complete (`NO_OP` on re-run; `0` record diffs; `87` payments intact). **Stage C** stays blocked until after Gate 3 deploy, Gate 4 live integration checks, and separate explicit operator approval.
> 4. **Live Provider Verification (`ENABLE_PASSPORT_OCR=false` Initial Default):** Linux 512 MB container stability (`Ubuntu 24.04` / `Node v22.24.0`, `367.89 MB` peak, `0` OOMs across Scenarios A–M) is **verified** in isolated Docker (`NIMUFLY_OCR_LINUX_CONTAINER_VERIFICATION_REPORT.md`); `ENABLE_PASSPORT_OCR` stays `false` in production defaults until explicit deployment approval. Live Razorpay Test Mode, SMS (DLT), Resend, Google OAuth, R2, and flight `pricingUnit` configuration remain unverified end-to-end pending Gate 4.
> *(Verified Dec 13, 2026 — **368/368** assertions across **12 canonical suites** (`testFlow` 105, `verifyCorsSecurity` 25, `verifyPhase0Regressions` 39, `verifyPhase1Security` 62, `verifyPhase2VisaWorkflow` 26, `verifyPhase3BusinessServices` 40, `verifyPhase4SecurityHardening` 26, `verifyPhase5Performance` 15, `verifyPhase51Stability` 10, `verifyPhase6AReadiness` 7, `verifyPhase6BMigrationReadiness` 8, `verifyBrowserPhase51` 5), plus **36/36** Phase 6C.1 Chrome CDP route/viewport checks with `0` errors & `<=0` overflow, **148/148** backend syntax checks, `oxlint` **0** errors / **249** warnings, `vite build` clean (`3.74s`, `413.89 kB`), `git diff --check` clean; see [NIMUFLY_PHASE_6C1_FRONTEND_AUDIT_AND_POLISH_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6C1_FRONTEND_AUDIT_AND_POLISH_REPORT.md), [NIMUFLY_OCR_LINUX_CONTAINER_VERIFICATION_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_OCR_LINUX_CONTAINER_VERIFICATION_REPORT.md), [NIMUFLY_PHASE_6C_CONTROLLED_DEPLOYMENT_REPORT.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PHASE_6C_CONTROLLED_DEPLOYMENT_REPORT.md), [NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md), and [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md).)*

---

## 1. Project Overview

### 1.1 Project Purpose and Business Model
NimuFly is an online visa processing and travel-documentation concierge platform targeting Indian outbound travellers and businesses:
- **Core Visa Processing (Two-Stage Fee Model):**
  - **Stage 1 — Government / Embassy Fee (Upfront):** Collected at application submission after passport OCR/entry, document upload, review, and mandatory mobile OTP verification.
  - **Stage 2 — NimuFly Service Fee (Post-Issuance):** Held at ₹0 upfront and collected only after the consulate issues the visa (`status === 'VISA_ISSUED'` with actual issuance metadata and uploaded visa PDFs; `'APPROVED'` without issuance stays strictly blocked), unlocking electronic visa download/delivery.
- **Value-Add Documentation Services (5 Offerings):** Cover Letter (₹999), Travel Itinerary (₹1,199), Income Tax Return + Computation (₹1,499), Import Export Code / IEC (₹500 gov + ₹1,499 service), and Udyam Registration / MSME (₹999). *(Currently lacks payment integration.)*
- **Dummy Flight Ticket Services (2 Catalog Packages):** Verified Round-Trip Flight Reservation (₹499) and Multi-City Flight Itinerary (₹899). *(UI currently hardcodes ₹499 and lacks payment integration.)*

### 1.2 Technology Stack & Dependency Versions

**Frontend (`package.json`):**
- `react`: `^19.2.8`, `react-dom`: `^19.2.8`
- `react-router-dom`: `^7.18.4`
- `lucide-react`: `^1.47.0`
- `vite`: `^8.3.0`, `@vitejs/plugin-react`: `^6.1.1`
- `tailwindcss`: `^4.3.3`, `@tailwindcss/vite`: `^4.3.3`, `postcss`: `^8.5.28`, `autoprefixer`: `^10.6.1`
- `oxlint`: `^1.81.0`

**Backend (`backend/package.json`, `"engines": { "node": "22.x" }`):**
- `express`: `^4.21.2`, `mongoose`: `^8.12.1`, `joi`: `^17.13.3`
- Auth & Security: `jsonwebtoken` `^9.0.2`, `bcryptjs` `^2.4.3`, `google-auth-library` `^11.2.0`, `helmet` `^8.0.0`, `cors` `^2.8.5`, `cookie-parser` `^1.4.7`, `express-rate-limit` `^7.5.0`
- Storage & Files: `@aws-sdk/client-s3` `^3.758.0`, `@aws-sdk/s3-request-presigner` `^3.758.0`, `multer` `^1.4.5-lts.1`, `xlsx` `^0.18.5`
- OCR & Image/PDF Processing: `@arcships/light-ocr` `^0.5.8` (optional native binaries `linux-x64-gnu` & `win32-x64` `0.5.8`), `sharp` `^0.35.5`, `pdf-to-img` `^7.0.0`, `picojs` `^1.0.0` (note: `picojs` is installed in `backend/package.json:48` and unused in source code)
- Payments & Infra: `razorpay` `^2.9.8` (uncommitted addition), `dotenv` `^16.4.7`, `morgan` `^1.10.0`

### 1.3 Frontend & Backend Architecture
- **Frontend:** Single-Page Application (SPA) with `BrowserRouter` (`src/App.jsx`), `AuthProvider` (`src/context/AuthContext.jsx`), `FilterProvider` (`src/context/FilterContext.jsx`), and an `apiClient` wrapper (`src/services/apiClient.js`) over `fetch` supporting dual-mode (`VITE_DATA_SOURCE=api` vs `mock`).
- **Backend:** Modular monolith REST API under `/api/v1` (`backend/src/app.js`, `backend/src/routes/index.js`) following `Route -> Middleware (Auth/RBAC/RateLimit/Joi/Multer) -> Controller -> Service -> Mongoose Model`. Also exposes two unversioned root endpoints `POST /api/create-order` and `POST /api/verify-payment` (`backend/src/app.js:45-46`).

### 1.4 Complete Project Directory Structure
```text
MRVisa/
├── .env, .env.production, .gitignore, .oxlintrc.json, Dockerfile, render.yaml, vercel.json
├── index.html, package.json, package-lock.json, tailwind.config.js, vite.config.js
├── NIMUFLY_COMPREHENSIVE_SECURITY_AUDIT.md (untracked prior audit)
├── NimuFly_Visa_Database.xlsx, NimuFly_Visa_Database_Government_Fees_Matched.xlsx
├── public/                               # Static images, hero/mascot assets (includes unused files)
├── src/
│   ├── App.jsx, main.jsx, index.css
│   ├── assets/                           # hero-bg.png (2MB), hero.png, react.svg, vite.svg
│   ├── components/
│   │   ├── *.jsx (19 legacy 1-line re-export shims — unused)
│   │   ├── admin/                        # AdminDropdown, AdminStatusBadge, DeleteConfirmationModal, RequirementsBuilder
│   │   ├── auth/                         # GoogleSignInButton
│   │   ├── common/                       # Header, Hero, Footer, FloatingBottomNav, AirportAutocomplete, VerifiedFieldBadge, RazorpayCheckoutButton (unused), etc.
│   │   ├── documentation/                # DocumentationHomeSection
│   │   ├── dummyTickets/                 # DummyTicketsHomeSection (unused)
│   │   └── visa/                         # DestinationSection, DestinationCard, PassportPhotoUploadCard, VisaCard, VisaFilterBar, VisaGrid, VisaSearch (unused)
│   ├── constants/                        # contactConfig.js, entities.js (unused), index.js, status.js
│   ├── context/                          # AuthContext.jsx, FilterContext.jsx
│   ├── data/                             # airports.js, mock*.js, destinations.js (unused), visas.js (unused)
│   ├── models/                           # entities.js (unused), status.js
│   ├── pages/
│   │   ├── *.jsx (14 legacy 1-line re-export shims — unused)
│   │   ├── admin/                        # AdminLayout, AdminApplicationsPage, AdminCountriesPage (orphaned), AdminVisasPage, AdminDocumentationPage, AdminDummyTicketsPage
│   │   ├── auth/                         # LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage
│   │   └── customer/                     # HomePage, VisaPage, CountryDetailPage, VisaApplicationPage, AccountPage, DocumentationPage, DocumentationDetailPage, DocumentationApplyPlaceholderPage, DummyTicketsPage, DummyTicketApplyPlaceholderPage, AboutPage, ContactPage
│   ├── services/                         # apiClient, apiConfig, api, authService, applicationService, countryService, visaService, documentService, documentationService, dummyTicketService, paymentService, adminService, userService, destinationFilter, index
│   └── utils/                            # dateValidator, emailValidator, nameValidator, phoneValidator, passportFlow, destinationFilter, index
└── backend/
    ├── .env, .gitignore, Dockerfile, package.json, package-lock.json, README.md
    ├── uploads/                          # Dev local storage fallback (contains 1 leftover PDF)
    └── src/
        ├── app.js, server.js
        ├── config/                       # database.js, environment.js, storage.js
        ├── constants/                    # roles.js, statuses.js
        ├── controllers/                  # 14 controllers (incl. uncommitted standardPayment.controller.js)
        ├── middleware/                   # auth, error, rateLimiter, security, upload, validate
        ├── models/                       # 14 Mongoose models
        ├── routes/                       # index.js + 9 resource routers
        ├── scripts/                      # 5 seed/index scripts + 23 test/verify scripts
        ├── services/                     # 19 business logic & integration services
        ├── utils/                        # apiError, apiResponse, asyncHandler, logger, mrzParser, pdfConverter, sanitize, *Validator
        └── validators/                   # 8 Joi schema files
```

### 1.5 Database, External Services, Hosting & Environments
- **Database Architecture:** MongoDB Atlas replica set (`ac-yzh9aqc-shard-*`, Mongoose 8.12.1, `maxPoolSize: 10`, `autoIndex: env.NODE_ENV !== 'production'`). 14 collections (`applications`, `auditlogs`, `countries`, `documents`, `documentationrequests`, `documentationservices`, `dummyticketrequests`, `dummyticketservices`, `feedbacks`, `payments`, `refreshtokens`, `users`, `verificationcodes`, `visas`).
- **External Services:**
  1. **Cloudflare R2** (`@aws-sdk/client-s3` + `s3-request-presigner`): Private object bucket (`nimufly-documents`), 15-minute presigned URLs.
  2. **Razorpay (`rzp_test_*`)**: Test Mode only. `payment.service.js` calls Razorpay REST API directly via `fetch`; `standardPayment.controller.js` uses `razorpay` SDK `^2.9.8`.
  3. **Google Identity Services:** Client GSI button + backend `google-auth-library` (`^11.2.0`) ID token verification.
  4. **SMS Providers (Twilio / Fast2SMS):** Code implemented in `sms.service.js`, **unconfigured** in `backend/.env` (falls back to `'simulation'` when `NODE_ENV !== 'production'`, returns HTTP 400 error in production).
  5. **Email Providers (Resend / SMTP):** `email.service.js` implements live HTTP calls only for `RESEND_API_KEY`; **SMTP branch is a simulated logger stub** (`nodemailer` is not installed). Neither is configured in `backend/.env`.
- **Hosting Configuration:**
  - **Frontend:** Vercel (`vercel.json` SPA rewrite `/(.*) -> /index.html`). `.env.production` targets `https://mrvisa.onrender.com/api/v1`.
  - **Backend:** Render Starter plan (`render.yaml`, Docker runtime via root `Dockerfile` on **Ubuntu 24.04 + Node 22 LTS** for GLIBC 2.39 compatibility required by `@arcships/light-ocr`).
- **Environment Variable Requirements (Secret Values Redacted):**
  - **Frontend (`.env` / `.env.production`):** `VITE_DATA_SOURCE` (`api`), `VITE_API_BASE_URL` (local `http://localhost:5000/api/v1`; prod `https://mrvisa.onrender.com/api/v1`), `VITE_GOOGLE_CLIENT_ID` (placeholder in `.env`, set in `.env.production`), `VITE_RAZORPAY_KEY_ID` (`rzp_test_*` in `.env`, **missing from `.env.production`**). Optional: `VITE_SUPPORT_PHONE`, `VITE_SUPPORT_WHATSAPP`, `VITE_SUPPORT_ADDRESS`, `VITE_SUPPORT_MAPS_URL`.
  - **Backend (`backend/.env`):** `NODE_ENV` (currently `development`), `PORT` (`5000`), `CLIENT_URL` (currently `https://nimufly.com` even in local `.env` — should include localhost or comma-separated list in prod), `TRUST_PROXY`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRY`, `JWT_REFRESH_EXPIRY`, `DEFAULT_ADMIN_NAME`, `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD`, `STORAGE_PROVIDER` (`s3`), `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `SIGNED_URL_EXPIRY_SECONDS`, `RAZORPAY_KEY_ID` (`rzp_test_*`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `GOOGLE_CLIENT_ID`. **Missing:** `TWILIO_*` or `FAST2SMS_API_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`.

### 1.6 End-to-End Perspective (Customer & Administrator)
- **Customer Flow:** Browse countries/visas -> select visa & traveller count -> upload passport front/back (OCR auto-fills MRZ/VIZ + PDF support) -> upload portrait photo (quality/face-presence check) -> edit traveller forms -> upload visa-specific docs -> review summary -> click `"Continue to Payment"` -> Mobile OTP modal -> create application (`POST /applications`) -> Stage 1 Razorpay Checkout (`GOVERNMENT_FEE`) -> backend signature + Razorpay payment status verification -> application advances to `DOCUMENTS_UNDER_REVIEW` -> track in `/account` -> when Admin marks `VISA_ISSUED`, Stage 2 Razorpay Checkout (`SERVICE_FEE`) unlocks in `/account` -> (intended) download issued visa PDF.
- **Admin Flow:** Sign in at `/admin` -> review submitted applications, view presigned R2 documents, verify/flag docs, transition statuses (`DOCUMENTS_UNDER_REVIEW` -> `PROCESSING` -> `VISA_ISSUED`) -> manage visas/fees/dynamic document checklists (`RequirementsBuilder`) -> manage documentation catalog & dummy flight ticket requests.

---

## 2. Complete Feature Inventory

Allowed Statuses: `COMPLETED AND VERIFIED` | `IMPLEMENTED BUT NOT VERIFIED` | `PARTIALLY IMPLEMENTED` | `MOCK / PLACEHOLDER` | `BROKEN` | `NOT IMPLEMENTED`.

### 2.1 Customer-Facing Features (24 Features)

1. **Landing page and navigation** — `PARTIALLY IMPLEMENTED`
   - *Files:* `src/pages/customer/HomePage.jsx`, `src/components/common/Header.jsx`, `Hero.jsx`, `FloatingBottomNav.jsx`, `Footer.jsx`.
   - *APIs / Models:* `GET /visas`, `GET /countries`, `GET /documentation-services?status=ACTIVE` (`Country`, `Visa`, `DocumentationService`).
   - *Functionality & Issues:* Renders Hero, Popular Visas, and Documentation Services. **Issues:** At `768px–1023px` (`md`), `Header.jsx:341` (`hidden lg:flex`) and `Header.jsx:510` (`md:hidden`) hide *both* desktop nav and mobile drawer; `HomePage.jsx` omits `DummyTicketsHomeSection`, `TravelSupportSection`, and `ServiceHighlights`; `FloatingBottomNav.jsx:15` misses `/dummy-ticket` singular route.
2. **Visa country listing** — `PARTIALLY IMPLEMENTED`
   - *Files:* `src/components/visa/DestinationSection.jsx`, `DestinationCard.jsx`, `src/pages/customer/VisaPage.jsx`, `src/services/countryService.js`, `visaService.js`.
   - *APIs / Models:* `GET /visas`, `GET /countries` (`Visa`, `Country`).
   - *Functionality & Issues:* Live DB-driven cards. **Issues:** `DestinationSection.jsx:74,158` uses 6-col desktop grid (`lg:grid-cols-6`) but `.slice(0, 5)` leaves an empty 6th slot; `"View All Visas"` (`L122`) uses `<a href="/visa">` causing full reload that wipes in-memory customer JWT; `DestinationSection.jsx:26-28` swallows API errors without retry UI; `DestinationCard.jsx:27-35` hardcodes badge labels for Thailand/UAE.
3. **Country search and filters** — `BROKEN`
   - *Files:* `src/components/visa/VisaFilterBar.jsx`, `Header.jsx`, `Hero.jsx`, `src/utils/destinationFilter.js`, `src/context/FilterContext.jsx`.
   - *APIs / Models:* `GET /visas`, `GET /visas/search`, `GET /countries`.
   - *Functionality & Issues:* Header autocomplete and Hero dropdown work, **but `VisaFilterBar.jsx:144,234` calls undefined `setDocOpen(false)` on Destination/Visa Type button click**, throwing an uncaught `ReferenceError` (blocking mobile/touch filter usage). `selectedDate` is stored in `FilterContext` but never filters visas; `sortBy = 'Popular'` is a no-op (`VisaPage.jsx:120-142`); `visaService.getVisaTypeOptions()` (`L426-430`) returns only `E-Visa` (no reset option).
4. **Country-specific visa details** — `PARTIALLY IMPLEMENTED`
   - *Files:* `src/pages/customer/CountryDetailPage.jsx`.
   - *APIs / Models:* `GET /visas/:idOrSlug`, `GET /countries/:idOrSlug`, `GET /countries/:countryId/visas` (`Visa`, `Country`).
   - *Functionality & Issues:* Displays processing times, validity, entry type, fee split, required documents, FAQs, and multi-visa switcher. **Issues:** No `countryData?.image` fallback when `destination.image` is empty (`L545-550`); hardcoded `4.9` rating, `1,840+ ratings`, and 3 mock reviews (`L284-306,876-888`); unreachable dead `isApplyModalOpen` code; misleading copy (`L530` *"Settle fees only after visa is approved"*); sticky nav overlaps ~82px header (`L386`).
5. **Visa types and pricing** — `COMPLETED AND VERIFIED`
   - *Files:* `backend/src/models/Visa.js`, `backend/src/services/visa.service.js`, `backend/src/services/application.service.js:223-241`, `CountryDetailPage.jsx`, `VisaApplicationPage.jsx`.
   - *APIs / Models:* `Visa` (`governmentFee`, `serviceFee`, virtual `totalFee`), `Application.pricingSnapshot`.
   - *Functionality & Issues:* Server-authoritative fee calculation multiplied by `travellerCount` and frozen into `pricingSnapshot`. Verified in `testFlow.js` and codebase inspection.
6. **Multi-traveller visa applications** — `PARTIALLY IMPLEMENTED`
   - *Files:* `src/pages/customer/VisaApplicationPage.jsx:112,236-254,1230-1286`, `backend/src/models/Application.js:4-74`.
   - *APIs / Models:* `POST /applications` (`Application.travellers`).
   - *Functionality & Issues:* Supports 1–8 travellers with per-traveller tabs and error badges. **Issues:** `VisaApplicationPage.jsx:1786-1798` only maps `newApp.documents` from `primaryTraveller` (`travellers[0]`), and `Application.js` `travellerSchema` omits `docs` so secondary travellers' non-passport documents are stripped by Mongoose strict mode on save.
7. **Application form validation** — `PARTIALLY IMPLEMENTED`
   - *Files:* `src/utils/{nameValidator,emailValidator,phoneValidator,dateValidator}.js`, `backend/src/utils/*Validator.js`, `backend/src/validators/application.validator.js`, `VisaApplicationPage.jsx`.
   - *APIs / Models:* `POST /applications`, `PUT/PATCH /applications/:idOrRef`.
   - *Functionality & Issues:* Unicode name validation, email typo rejection, and 10-year passport date validation work on both tiers. **Issues:** Uncommitted edit to `backend/src/utils/phoneValidator.js:51-56` trims whitespace around `+91`, breaking parity with frontend `src/utils/phoneValidator.js` and causing **2 failures in `testFlow.js`**; `previousVisaRefusalReason` is marked required (`*`) in UI (`L3920-3936`) but never validated before continuing; OCR-populated names become `readOnly` (`L3055,3493,3536`), blocking user typo fixes.
8. **Passport and personal information** — `PARTIALLY IMPLEMENTED`
   - *Files:* `VisaApplicationPage.jsx`, `src/utils/passportFlow.js`, `backend/src/services/passportOcr.service.js`, `backend/src/utils/mrzParser.js`, `pdfConverter.js`.
   - *APIs / Models:* `POST /applications/passport-ocr` (`Application.passportOcr`).
   - *Functionality & Issues:* Full front/back image & 2-page PDF OCR with ICAO 9303 MRZ check-digit verification and non-blocking manual fallback. **Issues:** `readOnly` name lock when OCR succeeds; OCR endpoint is unauthenticated and un-rate-limited beyond `standardLimiter`; live OCR scripts not run in read-only audit due to R2 writes.
9. **Document uploads** — `PARTIALLY IMPLEMENTED`
   - *Files:* `VisaApplicationPage.jsx:1293-1516`, `src/services/documentService.js`, `backend/src/controllers/document.controller.js`, `backend/src/services/document.service.js`, `storage.service.js`, `upload.middleware.js`.
   - *APIs / Models:* `POST /documents`, `POST /documents/upload`, `POST /applications/:idOrRef/documents` (`Document`, R2).
   - *Functionality & Issues:* 25 MB memory upload with magic-byte + HTML/SVG XSS checks stored in R2. **Issues:** `"Use sample"` (`L1473,4325`) and `"Simulate Instant Phone Upload"` (`L1967,5084`) buttons remain active in production UI and pass plain `{name, size}` objects that fail upload; unauthenticated `previousStorageKey` R2 delete vulnerability (`document.service.js:110-116`); `URL.createObjectURL` leaks memory (`L771,892,1129`).
10. **Passport photograph validation** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `src/components/visa/PassportPhotoUploadCard.jsx`, `backend/src/controllers/application.controller.js:277-372`, `backend/src/services/photoValidation.service.js`, `faceConsistency.service.js`.
    - *APIs / Models:* `POST /applications/passport-photo` (`Application.passportPhoto`).
    - *Functionality & Issues:* Checks size, dimensions, orientation, luminance, Laplacian blur, skin-tone face count/centering, and border background; non-biometric `faceConsistencyService` flags `REVIEW_NEEDED` without automated facial recognition. **Issues:** Unauthenticated R2 staging + arbitrary `previousStorageKey` R2 deletion; `PassportPhotoUploadCard.jsx:217` reads undefined `destination?.country?.name`; not verified end-to-end against live R2/Atlas.
11. **Application review** — `COMPLETED AND VERIFIED`
    - *Files:* `VisaApplicationPage.jsx:4450-4651`.
    - *APIs / Models:* Client state prior to OTP.
    - *Functionality & Issues:* Renders all travellers, uploaded docs, declarations, edit links, and triggers mobile OTP only on clicking `"Continue to Payment"`.
12. **Mobile OTP verification** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `VisaApplicationPage.jsx:1596-1729,5108-5259`, `src/components/common/VerifiedFieldBadge.jsx`, `backend/src/services/verification.service.js`, `sms.service.js`, `backend/src/models/VerificationCode.js`.
    - *APIs / Models:* `POST /auth/verification/send-otp`, `POST /auth/verification/verify-otp`, `POST /auth/verification/status` (`VerificationCode`).
    - *Functionality & Issues:* 6-digit `crypto.randomInt`, HMAC-SHA256 hashed, 60s cooldown, max 5 attempts, timing-safe comparison, single-use `verificationToken` consumed on submit. **Issues:** No live SMS provider configured (`TWILIO_*`/`FAST2SMS_API_KEY` absent -> fails in production); `/verification/status` without `verificationToken` leaks active tokens (`verification.service.js:220-236`); `DummyTicketsPage` uses `VerifiedFieldBadge` without enforcing verification.
13. **Government/embassy fee payment** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `VisaApplicationPage.jsx:1732-1946,4656-4833`, `src/services/paymentService.js`, `backend/src/routes/payment.routes.js`, `backend/src/controllers/payment.controller.js`, `backend/src/services/payment.service.js`, `backend/src/models/Payment.js`.
    - *APIs / Models:* `POST /applications`, `POST /payments/create-order`, `POST /payments/verify`, `POST /payments/webhook` (`Application`, `Payment`).
    - *Functionality & Issues:* Uncommitted code wires Stage 1 Razorpay Checkout directly (custom payment-method screen removed), charges `totalGovernmentFee` from server snapshot, verifies HMAC + Razorpay `GET /payments/:id` `captured` status. **Issues:** Zero-government-fee visas fail with HTTP 400 (`payment.service.js:104-106`); guest orders lack ownership token; uncommitted & untested against live Razorpay Checkout UI.
14. **Post-issuance service-fee payment** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `src/pages/customer/AccountPage.jsx:87-182,1343-1368,1784-1805,1956-1968`, `backend/src/services/payment.service.js:89-102,287-335,499-512`.
    - *APIs / Models:* `POST /payments/create-order` (`paymentStage: 'SERVICE_FEE'`), `POST /payments/verify` (`Application`, `Payment`).
    - *Functionality & Issues:* Strictly blocked until `status` is `VISA_ISSUED`/`APPROVED`/`COMPLETED` and Stage 1 is paid; collects `totalServiceFee` in a separate `Payment` record. **Issues:** Zero-service-fee fails HTTP 400; uncommitted & unverified in browser.
15. **Application tracking** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/customer/AccountPage.jsx`, `backend/src/controllers/application.controller.js:15-98`.
    - *APIs / Models:* `GET /applications`, `GET /applications/:idOrRef`, `GET /applications/:idOrRef/status` (`Application`).
    - *Functionality & Issues:* Shows 4-stage timeline, admin messages, and required actions. **Issues:** `AccountPage.jsx:214-218,290-292` runs `loadAccountData()` only on mount before `AuthContext` finishes silent cookie refresh, rendering blank state on page reload; no public/guest tracking UI with verification key.
16. **Customer account dashboard** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/customer/AccountPage.jsx` (2,173 lines).
    - *APIs / Models:* `GET /auth/me`, `PATCH /auth/me`, `POST /applications/claim`, `GET /dummy-tickets/requests/my`.
    - *Functionality & Issues:* Tabs for Overview, Visas, Profile, Dummy Tickets + Guest Claim modal. **Issues:** Reload race condition; Action Required re-upload modal (`L1990-2069`) has no `<input type="file">` and fakes upload (`setInfoUploaded(true)`); Documentation Requests not shown (`documentationService.getMyRequests()` never called); silent profile save errors.
17. **Visa download and delivery** — `BROKEN`
    - *Files:* `src/pages/customer/AccountPage.jsx:1869-1985`, `backend/src/utils/sanitize.js:29-38`, `backend/src/services/document.service.js:385-624`.
    - *APIs / Models:* `GET /documents/:id/signed-url`, `GET /applications/:idOrRef/documents/:docId/*` (`Application.visaDetails`, `Document`).
    - *Functionality & Issues:* `AccountPage.jsx:1973` executes `alert('E-Visa PDF download will be connected to storage backend. Verified on screen.')`; modal shows hardcoded fallback mock data (`'SG-EV-2026-99214'`, `'M8921456'`, `'10 Dec 2026'`); backend `getDocumentById`, `getDocumentsByApplication`, and `getDocumentForApplication` bypass the `servicePaymentStatus === 'SUCCESS'` gate.
18. **Dummy flight ticket services** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/customer/DummyTicketsPage.jsx`, `DummyTicketApplyPlaceholderPage.jsx`, `src/components/common/AirportAutocomplete.jsx`, `backend/src/routes/dummyTicket.routes.js`, `dummyTicketRequest.service.js`.
    - *APIs / Models:* `POST /dummy-tickets/requests`, `GET /dummy-tickets/requests/my` (`DummyTicketService`, `DummyTicketRequest`).
    - *Functionality & Issues:* Trip selector, multi-passenger form, airport autocomplete, WhatsApp/Email delivery choice, submits to MongoDB. **Issues:** Ignores backend catalog packages (hardcodes ₹499 & `'Verified Flight Reservation'`, making Multi-City ₹899 unreachable); no payment flow; backend trusts client `price`; `Book Another` leaves stale IATA codes (`L334-339`); `VerifiedFieldBadge` OTP optional.
19. **Dummy hotel booking services** — `NOT IMPLEMENTED`
    - *Files:* None (mentioned only as optional visa/itinerary attachment in `seedServices.js` / `mockDocuments.js`).
    - *APIs / Models:* None.
20. **Travel support services** — `MOCK / PLACEHOLDER`
    - *Files:* `src/App.jsx:96` (`/travel-support` -> `ContactPage`), `src/components/common/TravelSupportSection.jsx` (unused).
    - *APIs / Models:* None.
21. **Documentation services (overall workflow)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/customer/DocumentationPage.jsx`, `DocumentationDetailPage.jsx`, `DocumentationApplyPlaceholderPage.jsx`, `src/components/documentation/DocumentationHomeSection.jsx`, `backend/src/routes/documentation.routes.js`, `documentationRequest.service.js`.
    - *APIs / Models:* `GET /documentation-services`, `POST /documentation-services/requests`, `POST /documents/upload` (`DocumentationService`, `DocumentationRequest`, `Document`).
    - *Functionality & Issues:* Dynamic 4-step wizard renders admin-configured fields & uploads to R2 with server-side required/conditional checks. **Issues:** Zero payment checkout; no customer request-tracking page; `DocumentationPage.jsx:17-43` style-map keys don't match seeded slugs (`itr`, `import-export`, `msme`); `DocumentationDetailPage.jsx:118-123` filter bug hides ITR conditionals; `Document` rows without `application` fail `/api/v1/documents/:id*` retrieval.
22. **Contact and support functionality** — `BROKEN`
    - *Files:* `src/pages/customer/ContactPage.jsx`, `src/constants/contactConfig.js`.
    - *APIs / Models:* None.
    - *Functionality & Issues:* `ContactPage.jsx:84-87` `"Ask a Question"` `handleSubmit` only calls `setFormSubmitted(true)` locally—zero API request, DB storage, or email notification; `SUPPORT_CONFIG` phone/address are `null` unless `VITE_SUPPORT_*` env vars are set.
23. **Mobile responsiveness** — `PARTIALLY IMPLEMENTED`
    - *Files:* `Header.jsx:341,510`, `VisaFilterBar.jsx:144,234`, `PassportPhotoUploadCard.jsx:396`, `VisaApplicationPage.jsx`.
    - *Issues:* Tablet `768–1023px` loses all Header navigation; `VisaFilterBar` crashes on tap/click (`setDocOpen`); `PassportPhotoUploadCard` action buttons don't stack on mobile.
24. **Loading, error, and empty states** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/components/common/EmptyState.jsx`, `ErrorBoundary.jsx`, customer pages.
    - *Issues:* `DestinationSection.jsx:26-28` and `DummyTicketsHomeSection.jsx` swallow fetch errors silently; `AccountPage.jsx:358-360` silently swallows profile save errors.

### 2.2 Documentation Services — Individual Inspection (5 Services)

All 5 services share `DocumentationApplyPlaceholderPage.jsx`, `documentationService.js`, `documentationRequest.service.js`, `DocumentationService`, and `DocumentationRequest`. None have payment checkout, customer status tracking, or admin request-processing UI.

25. **Cover Letter (`cover-letter`)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `seedServices.js:8-47`, `DocumentationDetailPage.jsx`, `DocumentationApplyPlaceholderPage.jsx`.
    - *Requirements & Fields:* 6 required (`Passport copy` [file], `Visa application form / visa type` [text], `Travel dates` [text], `Purpose of travel` [select], `Destination and cities` [text], `Employment/business details` [textarea]); 5 optional (`Hotel booking`, `Flight reservation`, `Bank/financial details`, `Previous travel/visa history`, `Specific information`); 4 conditional optional fields when `purpose === 'Business Travel'` (`Invitation letter`, `Company details`, `Meeting/event details`, `Meeting/event dates and location`).
    - *Pricing & Issues:* `₹999` (`serviceFee: 999`, `governmentFee: 0`). Uploads & backend validation work; **no payment checkout, no customer tracking, no admin request queue**.
26. **Travel Itinerary (`travel-itinerary`)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `seedServices.js:49-90`, `DocumentationDetailPage.jsx`, `DocumentationApplyPlaceholderPage.jsx`.
    - *Requirements & Fields:* 6 required (`Passport copy` [file], `Destination country` [text], `Travel dates` [text], `Cities to be visited` [text], `Purpose of travel` [select], `Number of travellers` [number]); 4 optional (`Preferred hotels`, `Existing flight details`, `Preferred places and activities`, `Fixed appointments`); renders 5 `deliverables`.
    - *Pricing & Issues:* `₹1,199` (`serviceFee: 1199`). Same missing payment, tracking, and admin request queue.
27. **ITR and Computation (`itr`)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `seedServices.js:92-135`, `DocumentationDetailPage.jsx:118-123`, `DocumentationPage.jsx:17-43`, `DocumentationApplyPlaceholderPage.jsx`.
    - *Requirements & Fields:* 5 required (`Income Category` [select], `PAN card` [file], `Aadhaar card` [file], `Mobile number` [text], `Assessment Year` [select]); conditional optional fields for Salaried (`Employer details`, `Form 16 / Salary slips`), Business (`Business/firm details`, `Business bank statements`), Other/Multiple (`Details of income sources`), plus optional `Bank statement`.
    - *Pricing & Issues:* `₹1,499` (`serviceFee: 1499`). **Issues:** `DocumentationDetailPage.jsx:118-123` compares `req.condition` (`'for salaried individual'`) against `conditionOptions` (`'Salaried individual'`), hiding conditional items on the detail page; `DocumentationPage.jsx` style key `'income-tax-return'` mismatches `'itr'`; questionnaire mobile field only checks non-empty; no payment/tracking/admin UI.
28. **IEC — Import Export Code (`import-export`)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `seedServices.js:137-172`, `DocumentationPage.jsx:17-43`, `DocumentationApplyPlaceholderPage.jsx:701-703`, `documentationRequest.service.js:49`.
    - *Requirements & Fields:* 8 required (`Entity Type` [select], `PAN card` [file], `Aadhaar/identity proof` [file], `Mobile number` [text], `Email ID` [text], `Business/proprietorship/company details` [text], `Business address proof` [file], `Bank account details` [text]); 1 optional (`Cancelled cheque`); 2 conditional optional (`Company/LLP incorporation documents`, `DSC`).
    - *Pricing & Issues:* Seed defines `governmentFee: 500` + `serviceFee: 1499` (`₹1,999` total), **but both `DocumentationApplyPlaceholderPage.jsx:701-703` and `documentationRequest.service.js:49` ignore `governmentFee` and only display/store `₹1,499`**! Style key `'import-export-code'` mismatches `'import-export'`; questionnaire email/mobile lack format validation; no payment/tracking/admin UI.
29. **Udyam/MSME (`msme`)** — `PARTIALLY IMPLEMENTED`
    - *Files:* `seedServices.js:174-205`, `DocumentationPage.jsx:17-43`, `DocumentationApplyPlaceholderPage.jsx`.
    - *Requirements & Fields:* 8 required (`Aadhaar` [file], `PAN` [file], `Mobile number` [text], `Business name` [text], `Business address` [textarea], `Business activity` [select], `Bank account details` [text], `Number of employees` [number]); 2 optional (`Investment/turnover information`, `Additional business document`).
    - *Pricing & Issues:* `₹999` (`serviceFee: 999`). Style key `'udyam-registration'` mismatches `'msme'`; questionnaire mobile lacks format validation; no payment/tracking/admin UI.

### 2.3 Administrator Features (18 Features)

30. **Admin authentication** — `BROKEN`
    - *Files:* `src/pages/admin/AdminLayout.jsx:32-84`, `src/services/apiClient.js:42-104,143-146`.
    - *APIs / Models:* `POST /auth/login` (`User`).
    - *Functionality & Issues:* `AdminLayout` stores JWT in `localStorage` (`mrvisa_admin_token`), reloads page (`L70`), and does **not** set `nimufly_has_session`. Because `apiClient.js:144-146` only attaches `adminTokenStore.getToken()` when `endpoint.includes('/admin')` and uses `customerTokenStore.getToken()` (which is `null` after reload!) for `/applications`, `/visas`, `/countries`, `/documentation-services`, and `/dummy-tickets`, **signing in directly at `/admin` leaves admin CRUD requests unauthenticated after reload**. `handleAdminLogout` (`L79-84`) never calls `POST /auth/logout`.
31. **Dashboard and statistics** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/admin/AdminApplicationsPage.jsx:300-317,396-432`, `backend/src/controllers/admin.controller.js:11-44`.
    - *APIs / Models:* `GET /admin/dashboard-stats` (`Application`, `Visa`, `Country`, `User`).
    - *Functionality & Issues:* `AdminApplicationsPage` displays 4 KPI cards (`Total`, `Docs Under Review`, `In Processing`, `Approved / Completed`) computed client-side from paid apps. No dedicated `/admin` Dashboard page exists (`App.jsx:113` redirects to `/admin/applications`), `/admin/dashboard-stats` is never called by the frontend, and no revenue/fee totals exist.
32. **Visa country management** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/admin/AdminCountriesPage.jsx` (orphaned), `src/pages/admin/AdminVisasPage.jsx`, `src/App.jsx:116`, `backend/src/routes/country.routes.js`.
    - *APIs / Models:* `/api/v1/countries/*` (`Country`).
    - *Functionality & Issues:* Full `AdminCountriesPage.jsx` exists but `/admin/countries` redirects to `/admin/visas` and is omitted from `AdminLayout` nav; country fields are edited inline inside `AdminVisasPage` modals.
33. **Visa type management** — `COMPLETED AND VERIFIED`
    - *Files:* `src/pages/admin/AdminVisasPage.jsx`, `src/services/visaService.js`, `backend/src/routes/visa.routes.js`, `visa.service.js`.
    - *APIs / Models:* `GET/POST/PUT/PATCH/DELETE /visas/*` (`Visa`, `Country`).
    - *Functionality & Issues:* Full CRUD, status & popular toggles, country image upload, soft delete. Minor bug: `AdminVisasPage.jsx:1320-1328` passes `message`/`error` props ignored by `DeleteConfirmationModal`.
34. **Government and service-fee management** — `COMPLETED AND VERIFIED`
    - *Files:* `AdminVisasPage.jsx:827-846,1182-1201`, `AdminDocumentationPage.jsx:695-723,1029-1057`, `AdminDummyTicketsPage.jsx:891-900,978-987`.
    - *APIs / Models:* `Visa`, `DocumentationService`, `DummyTicketService`.
    - *Functionality & Issues:* Separate numeric `governmentFee` and `serviceFee` inputs in Visas & Documentation Services; `price` in Dummy Tickets.
35. **Dynamic document requirements** — `COMPLETED AND VERIFIED`
    - *Files:* `src/components/admin/RequirementsBuilder.jsx`, `AdminVisasPage.jsx`, `AdminDocumentationPage.jsx`.
    - *APIs / Models:* `Visa.requiredDocuments`, `DocumentationService.requirements`.
    - *Functionality & Issues:* Add, edit, remove, reorder, configure formats (`PDF/JPG/PNG/WEBP/DOC/DOCX`), max file size (`1–50 MB`), and conditional visibility rules.
36. **Required/optional field configuration** — `COMPLETED AND VERIFIED`
    - *Files:* `src/components/admin/RequirementsBuilder.jsx:27-36,219-232,537-595`, `backend/src/services/documentationRequest.service.js:76-141`.
    - *APIs / Models:* `DocumentationService.requirements`, `Visa.requiredDocuments`.
    - *Functionality & Issues:* Supports 8 `inputType`s (`file`, `text`, `textarea`, `date`, `number`, `select`, `multi-select`, `checkbox`), dropdown options, and inline/modal Required vs Optional toggles.
37. **Application management** — `PARTIALLY IMPLEMENTED`
    - *Files:* `src/pages/admin/AdminApplicationsPage.jsx`, `backend/src/routes/application.routes.js`.
    - *APIs / Models:* `GET /applications`, `GET /applications/:idOrRef`, `PATCH /applications/:idOrRef`, `DELETE /applications/:idOrRef` (`Application`).
    - *Functionality & Issues:* Search, status/country filter, detail modal, delete modal. **Issues:** Detail modal displays only `travellers?.[0]` (`L717-740`), hiding additional co-travellers; no guest vs registered customer badge or filter.
38. **Document review** — `PARTIALLY IMPLEMENTED`
    - *Files:* `AdminApplicationsPage.jsx:169-238,914-1021,1131-1291`, `src/services/documentService.js`, `backend/src/services/document.service.js`.
    - *APIs / Models:* `GET /applications/:idOrRef/documents`, `GET .../url`, `PATCH /documents/:id/status` (`Document`).
    - *Functionality & Issues:* Authenticated R2 signed preview (PDF iframe + image viewer) and download work. **Issues:** UI buttons set `'ACTION_REQUIRED'` (`L1006`), which mismatches backend `DOCUMENT_STATUS.NEEDS_REUPLOAD` (`statuses.js:49`) so `updateApplicationAction` fails to clear them; no per-document rejection reason input.
39. **Application status transitions** — `PARTIALLY IMPLEMENTED`
    - *Files:* `AdminApplicationsPage.jsx:240-284,1024-1121`, `backend/src/services/application.service.js:653-712`.
    - *APIs / Models:* `PATCH /applications/:idOrRef` (`Application`).
    - *Functionality & Issues:* Unpaid guard blocks advancing unpaid apps (`L244-257` & backend `L655-665`). **Issues:** Admin dropdown offers `CLARIFY_INFO`/`CONTACT_SUPPORT` (`L1060-1061`) not in backend `REQUIRED_ACTION` enum (`statuses.js:19-26`), causing Joi 400 validation errors; `AdminStatusBadge.jsx:7` checks `'ADDITIONAL_INFO_REQUIRED'` instead of `'ADDITIONAL_INFORMATION_REQUIRED'`.
40. **Visa issuance** — `BROKEN`
    - *Files:* `AdminApplicationsPage.jsx:1035-1045`, `backend/src/models/Application.js:228-234`, `backend/src/services/application.service.js:680-689`.
    - *APIs / Models:* `PATCH /applications/:idOrRef` (`Application.visaDetails`), `Document`.
    - *Functionality & Issues:* Backend schema has `visaDetails: { docNumber, validUntil, entryType, issuedAt, downloadUrl }` and sets `requiredAction: 'PAY_SERVICE_FEE'` on `VISA_ISSUED`. **Broken:** `AdminApplicationsPage.jsx` has **zero UI** to upload an issued visa PDF or enter `docNumber`, `validUntil`, `entryType`, or `downloadUrl`.
41. **Government-fee and service-fee tracking** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `AdminApplicationsPage.jsx:600-625,774-817` (uncommitted).
    - *APIs / Models:* `Application` (`governmentPaymentStatus`, `servicePaymentStatus`, `pricingSnapshot`).
    - *Functionality & Issues:* Table and modal show `Gov: Paid/Unpaid` and `Srv: Paid/Due/Pending` plus separate rupee totals. **Issues:** No Razorpay order/payment IDs, timestamps, or refund status visible; unverified in live browser.
42. **Customer management** — `NOT IMPLEMENTED`
    - *Files / APIs:* None (no admin customer list/detail routes or UI).
43. **Documentation request management** — `BROKEN`
    - *Files:* `src/pages/admin/AdminDocumentationPage.jsx`, `src/services/documentationService.js`, `backend/src/routes/documentation.routes.js`.
    - *APIs / Models:* `GET /documentation-services/requests`, `PATCH /documentation-services/requests/:id/status` (`DocumentationRequest`).
    - *Functionality & Issues:* Backend endpoints exist, **but `AdminDocumentationPage.jsx` only manages the 5 service definitions** and `documentationService.js` has no `getAllRequests()` or `updateRequestStatus()` methods. Admins cannot view or process customer documentation requests in the UI.
44. **Dummy ticket request management** — `IMPLEMENTED BUT NOT VERIFIED`
    - *Files:* `src/pages/admin/AdminDummyTicketsPage.jsx`, `src/services/dummyTicketService.js`, `backend/src/routes/dummyTicket.routes.js`.
    - *APIs / Models:* `GET /dummy-tickets/requests`, `PATCH /dummy-tickets/requests/:id/status`, `DELETE /dummy-tickets/requests/:id` (`DummyTicketRequest`, `DummyTicketService`).
    - *Functionality & Issues:* Dual-tab UI (`Customer Requests` + `Service Packages`), search, status filter, detail modal, status + `adminNotes` save, quick `"Mark Completed"`. **Issues:** `deleteRequest` is not wired to any UI button; not verified end-to-end live.
45. **Notifications** — `NOT IMPLEMENTED`
    - *Files / APIs:* None (no admin notification feed, nor automated email/SMS notifications on application submission, status change, or visa issuance).
46. **Reports and analytics** — `NOT IMPLEMENTED`
    - *Files / APIs:* None (no charts, financial reports, or CSV/PDF exports).
47. **Admin roles and permissions** — `PARTIALLY IMPLEMENTED`
    - *Files:* `backend/src/constants/roles.js`, `backend/src/middleware/auth.middleware.js:78-95`, `AdminLayout.jsx:34,57`, `backend/src/services/application.service.js:568`.
    - *Functionality & Issues:* Backend defines 7 hierarchical roles (`SUPER_ADMIN`, `ADMIN`, `VISA_OPERATOR`, `APPLICATION_OPERATOR`, `FINANCE`, `SUPPORT`, `CUSTOMER`). **Issues:** UI only checks `ADMIN || SUPER_ADMIN`; `application.service.js:568` & `document.service.js:135,274,422,529,586,638` check `role === 'CUSTOMER'` / `role !== 'ADMIN'` inconsistently (if a `SUPPORT` user existed, `application.service.js:568` would treat them as full Admin!). No role-management UI exists.

---

## 3. Authentication and Authorization Audit

### 3.1 Implemented Auth Architecture
- **Customer Registration (`POST /api/v1/auth/register`):** `auth.validator.js:22-41` strips unknown fields (`role` omitted), `auth.service.js:42-103` normalizes email, assigns `ROLES.CUSTOMER` server-side, hashes password via `User` pre-save hook (`User.js:135-142`, `bcryptjs` cost 12), generates SHA-256 hashed 24h email verification token, issues 15m JWT access token + 7d refresh token, sets HttpOnly cookie, and logs audit event.
- **Email/Password Login (`POST /api/v1/auth/login`):** `auth.service.js:108-150` uses `User.findOne(...).select('+passwordHash')`, verifies `user.isActive` and `bcrypt.compare()`, returns generic `'Invalid email or password'` against enumeration, rate-limited by `authLimiter` (30 / 15m).
- **Google OAuth (`POST /api/v1/auth/google` & `/google/link`):** `googleAuth.service.js:45-121` verifies signature, `aud === env.GOOGLE_CLIENT_ID`, `iss` (`accounts.google.com` / `https://accounts.google.com`), `exp`, `sub`, and `email_verified === true`. `auth.service.js:178-180,224-226` blocks `ADMIN`/`SUPER_ADMIN` from Google login; `L235-240` rejects silent account merge with `409 ACCOUNT_EXISTS_LINK_REQUIRED`, requiring password login before `/google/link` (`L307-357`) verifies exact email match.
- **Email Verification & Password Reset:** `verifyEmail` (`auth.service.js:450-483`), `resendVerification` (`L488-511`), `forgotPassword` (`L516-540`), `resetPassword` (`L545-580`) all store SHA-256 token hashes (`select: false`), enforce expiry (24h verify / 1h reset), clear tokens on use, and `resetPassword` revokes all user `RefreshToken`s (`L567`). Frontend pages (`VerifyEmailPage`, `ForgotPasswordPage`, `ResetPasswordPage`) are wired to these APIs, **but live email delivery is unconfigured** (only Resend works; SMTP is a stub).
- **JWT Access Tokens & HttpOnly Cookies:**
  - Access tokens signed with HS256 (`issuer: 'nimufly-api'`, `audience: 'nimufly-client'`, `15m`). *Note:* `authenticate` (`auth.middleware.js:29-30`) still includes a legacy fallback `jwt.verify(token, env.JWT_ACCESS_SECRET)` without `issuer`/`audience`, and `optionalAuthenticate` (`L60`) never checks `issuer`/`audience`.
  - Refresh tokens: 40-byte `crypto.randomBytes(40).toString('hex')`, sent via `HttpOnly`, `secure: isProd`, `sameSite: isProd ? 'none' : 'lax'`, `path: '/api/v1/auth'` (`auth.controller.js:12-21`).
  - **Customer access tokens** live strictly in-memory (`customerTokenStore` in `apiClient.js:22-40`). **Admin access tokens** live in `localStorage` (`mrvisa_admin_token`, `mrvisa_auth_token` in `apiClient.js:42-83`).
- **Refresh-Token Rotation & Session Persistence:** `auth.service.js:363-432` performs atomic `RefreshToken.findOneAndUpdate({ token, isRevoked: false, expiresAt: { $gt: new Date() } }, { $set: { isRevoked: true, replacedByToken } })`. Reuse of a revoked token revokes all tokens for that `user` (`L394`). `AuthContext.jsx:12-38` recovers sessions on page reload via `POST /auth/refresh`.
- **Logout:** Customer `authService.logout()` (`authService.js:240-254`) calls `POST /auth/logout`, clears `customerTokenStore`, and removes `nimufly_has_session`. Admin `AdminLayout.jsx:79-84` only calls `tokenStore.clearToken()` without calling `POST /auth/logout`.
- **Guest Checkout & Claiming:** Guests can apply, verify mobile OTP, create applications (`customer: null`), and pay Stage 1 without logging in. Authenticated customers claim guest apps via `POST /api/v1/applications/claim` (`claimLimiter` 15/15m, atomic `{ _id, customer: null }` update requiring matching passport number or 10-digit phone).
- **Protected Routes & RBAC:** Backend admin routes use `authenticate` + `authorize(ROLES.ADMIN)` (`ROLE_HIERARCHY` grants `SUPER_ADMIN` inheritance). Frontend `/admin` is gated by `AdminLayout.jsx`.

### 3.2 Audit of Previously Reported Issues & New Vulnerabilities Introduced
1. **Unnecessary `/auth/refresh` requests returning HTTP 401 — FIXED (with minor gap):**
   - Uncommitted edits in `AuthContext.jsx:13-19`, `authService.js:374-392`, and `apiClient.js:194-208` introduce `localStorage.getItem('nimufly_has_session') === 'true'`, preventing guest users from triggering 401 refresh calls on startup or 401 responses.
   - *Remaining gap:* `apiClient.js:269` does not clear `nimufly_has_session` when a refresh attempt fails in the 401 interceptor.
2. **Missing or invalid authentication tokens — FIXED FOR CUSTOMER, BROKEN FOR ADMIN:**
   - Removing `customerTokenStore || adminTokenStore` fallback in `apiClient.js:143-146` prevents stale admin tokens from being sent on customer requests, **but introduced a severe regression**: `apiClient.js:144-146` only sends `adminTokenStore.getToken()` when `endpoint.includes('/admin')`. Because `AdminLayout` does not populate `customerTokenStore` across reloads (or set `nimufly_has_session`), **admin API requests to `/applications`, `/visas`, `/countries`, `/documentation-services`, and `/dummy-tickets` are sent without any `Authorization` header after reload**.
3. **Stale admin tokens interfering with customer requests — PARTIALLY FIXED:**
   - `apiClient.js:144-146` isolates `adminTokenStore` away from non-`/admin` endpoints, **but** `authService.login()` (`authService.js:72-87`) still writes an `ADMIN` login into **both** `customerTokenStore` and `adminTokenStore`, and `tokenStore.getToken()`/`getUser()` (`apiClient.js:87-93`) and `tokenStore.clearToken()` (`L101-104`) still mix both stores.
4. **Guest checkout failures — FIXED IN CODE, INTRODUCED CRITICAL AUTHZ REGRESSIONS:**
   - Uncommitted fixes in `backend/src/utils/phoneValidator.js:51-56`, `application.validator.js:53`, `application.service.js:147-153`, `sms.service.js:20`, and `VisaApplicationPage.jsx` unblocked local guest checkout.
   - **New/Remaining AuthZ Vulnerabilities:**
     - **Guest Application PII Exposure (IDOR):** `GET /api/v1/applications/:idOrRef` (`application.controller.js:40-58`) and `GET /api/v1/applications/:idOrRef/status` (`L80-98`) skip auth checks whenever `application.customer` is `null`! Guessing a 6-digit `MV-XXXXXX` reference leaks full traveller names, emails, phones, DOBs, passport numbers, and OCR data to any unauthenticated caller (explicitly asserted as expected in `verifyGuestAndAuthApplicationFlow.js:176-199`).
     - **Application Overwrite & OTP Bypass (`POST /api/v1/applications`):** `application.service.js:262-326` skips OTP if `status === 'DRAFT'` and overwrites **any** existing application matching `data.applicationId` (`MV-XXXXXX`) **without checking ownership, `customer`, or `paymentStatus`**.
     - **Unauthenticated Guest Payment Access:** `payment.service.js:62-67,272-276` allows any unauthenticated caller knowing `MV-XXXXXX` to create orders or verify payments for guest apps.
     - **`POST /api/v1/applications/:idOrRef/actions` Missing Ownership Check:** `application.service.js:885-917` never verifies `req.user` owns the application.
     - **`POST /api/v1/applications/:idOrRef/feedback` Unauthenticated Overwrite:** `application.service.js:1009-1016` skips ownership checks when `currentUser === null`.
     - **Verification Token Leak:** `POST /api/v1/auth/verification/status` (`verification.service.js:220-236`) returns active `verificationToken` without requiring the caller to already possess it.
     - **Untested Auth Flows:** `verifyCustomerAuth.js` requires a live server; `verifyComprehensiveSecurity.js` fails on step 1 (outdated schema) and destructively calls `RefreshToken.deleteMany({})`; `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`, and live Google Sign-In in the browser have no automated E2E tests.

---

## 4. Complete Razorpay Payment Audit

*(Note: Most two-stage Razorpay integration in `VisaApplicationPage.jsx`, `AccountPage.jsx`, `payment.service.js`, `AdminApplicationsPage.jsx`, and `standardPayment.controller.js` exists in the **uncommitted working tree** — not yet committed or pushed.)*

### 4.1 Stage 1 — Government / Embassy Fee Audit
Expected flow: `Application Form -> Review Application -> Phone OTP Verification -> Razorpay Checkout -> Government Fee Verification -> Application Processing`.

| Check | Status / Evidence | Findings |
| :--- | :--- | :--- |
| **OTP verification works** | `IMPLEMENTED (SIMULATED)` | `VisaApplicationPage.jsx:1596-1729` triggers OTP strictly from Review `"Continue to Payment"`. `verification.service.js` generates 6-digit HMAC-hashed OTP, enforces 60s cooldown & 5 attempts, consumes single-use token in `application.service.js:266-305`. |
| **OTP delivery simulated vs real** | **SIMULATED IN DEV / UNCONFIGURED FOR PROD** | `backend/.env` has no `TWILIO_*` or `FAST2SMS_API_KEY`. `sms.service.js:20-22` logs OTP to console in non-prod; in `NODE_ENV=production`, `sendOtpSms` returns `unconfigured: true` -> HTTP 400 error. |
| **Razorpay Checkout opens directly** | **YES (Uncommitted)** | `VisaApplicationPage.jsx:1717-1718,1845-1917` loads `checkout.razorpay.com/v1/checkout.js` and opens `new window.Razorpay(razorpayOptions)` immediately after OTP verification (or on clicking `"Pay Government Fee ... with Razorpay"`). |
| **Redundant custom payment-method screen removed** | **YES (Uncommitted)** | Step 4 (`VisaApplicationPage.jsx:4656-4833`) renders only Application Summary, Stage 1 Fee Summary, and the Razorpay Checkout CTA; the old UPI/Card selector screen was removed. |
| **Only government/embassy fees collected** | **YES** | `payment.service.js:82-88` sets `payableAmount = totalGovFee` (`governmentFee * travellerCount`). Service fee is shown as `₹0 due now` (`VisaApplicationPage.jsx:4739`). |
| **Backend calculates authoritative amount** | **YES** | `application.service.js:223-241` computes `pricingSnapshot` from `Visa` DB record; `payment.service.js:70-102` reads `pricingSnapshot` and ignores any client amount. *(Exceptions: `POST /api/create-order` and `/api/v1/create-order` accept client `amount`!)* |
| **Razorpay order creation works** | **CODE VERIFIED / UNTESTED END-TO-END** | `payment.service.js:118-179` calls `POST https://api.razorpay.com/v1/orders` in paise and persists `Payment` (`status: PENDING`, `paymentStage: 'GOVERNMENT_FEE'`). |
| **Payment signatures verified securely** | **YES** | `payment.service.js:221-234` computes `HMAC-SHA256(orderId|paymentId, RAZORPAY_KEY_SECRET)` and compares with `crypto.timingSafeEqual`. |
| **Captured payment status confirmed** | **YES** | `payment.service.js:408-461` calls `GET https://api.razorpay.com/v1/payments/:paymentId` (5s timeout), rejecting non-`captured`, mismatched `order_id`, mismatched `amount` (paise), or mismatched `currency`. |
| **Payment records saved correctly** | **YES** | `Payment` stores `application`, `customer`, `paymentStage`, `amount`, `currency`, `status`, `paymentProvider`, `providerOrderId`, `providerPaymentId`, `providerSignature`, `metadata`. |
| **Unpaid applications blocked from processing** | **YES (with caveats)** | `application.service.js:655-665` & `AdminApplicationsPage.jsx:244-257` block advancing unpaid apps into `DOCUMENTS_UNDER_REVIEW`, `PROCESSING`, `APPROVED`, `VISA_ISSUED`, `COMPLETED`. *Caveat:* `POST /applications` creates the `Application` record (`APPLICATION_RECEIVED`, `paymentStatus: PENDING`) *before* Razorpay opens, so abandoned checkouts leave unpaid `APPLICATION_RECEIVED` rows in DB. |
| **Cancellation, failure, and retry work** | **YES (Code Verified)** | `modal.ondismiss` (`L1869-1873`) sets `paymentStatus='cancelled'`; `payment.failed` (`L1908-1916`) sets `'failed'`; `createdAppRefStore.current` reuses `finalRef` on retry (`L1752`) and `AccountPage.jsx:1398-1441` links `"Complete Payment ->"` via `?resumeRef=`. |
| **Zero-government-fee visas handled** | **NO — BROKEN** | `payment.service.js:104-106` throws `400 Payable amount must be greater than zero` when `payableAmount <= 0`, and `VisaApplicationPage.jsx:1838` unconditionally calls `createPaymentOrder` even if `totalEmbassyFee === 0`. |

### 4.2 Stage 2 — NimuFly Service Fee Audit
Expected flow: `Visa Issued -> Customer Notified -> Pay Service Fee -> Razorpay Checkout -> Backend Verification -> Visa Download/Delivery Enabled`.

| Check | Status / Evidence | Findings |
| :--- | :--- | :--- |
| **Service fees collected separately** | **YES (Uncommitted)** | `AccountPage.jsx:97-182` initiates `paymentStage: 'SERVICE_FEE'` via `POST /payments/create-order`; backend charges `totalSrvFee` (`payment.service.js:89-102`). |
| **Strictly unavailable before visa issuance** | **YES** | `payment.service.js:90-97` requires `governmentPaymentStatus === 'SUCCESS'` AND `status` in `['VISA_ISSUED', 'APPROVED', 'COMPLETED']`, rejecting premature attempts with HTTP 400. |
| **Separate Razorpay order created** | **YES** | `receipt` uses `_SRV` suffix (`L121-122`); persists a separate `Payment` doc with `paymentStage: 'SERVICE_FEE'`. |
| **Payment records distinguish both stages** | **YES** | `Payment.paymentStage` enum `['GOVERNMENT_FEE', 'SERVICE_FEE']`; `Application` tracks separate `governmentPaymentStatus` and `servicePaymentStatus` (verified in `verifyTwoStageVisaPaymentModel.js` inspection). |
| **Visa downloads restricted until payment** | **PARTIALLY (BYPASSABLE)** | `sanitizeApplicationForCustomer` (`sanitize.js:30-38`) clears `visaDetails.downloadUrl` on `VISA_ISSUED` (not `APPROVED`/`COMPLETED`!). `documentService.getDocumentSignedUrl` (`L595-598`) blocks `visa`/`issued_visa` when `servicePaymentStatus !== 'SUCCESS'`. Frontend `AccountPage.jsx:1956-1980` gates download button—**but clicking it only triggers a placeholder `alert()`**. |
| **Direct document URLs bypass payment restriction?** | **YES — VULNERABLE** | `documentService.getDocumentById` (`L550`), `getDocumentsByApplication` (`L386`), and `getDocumentForApplication` (`L408-509`, powering `/applications/:idOrRef/documents/:docId/url` and `/file`) **do NOT check `servicePaymentStatus`**! Also `document.service.js:596` only checks `docTypeLower === 'visa' || 'issued_visa'` (case-insensitive exact match). |
| **Zero-service-fee applications handled** | **NO — BROKEN** | `payment.service.js:104-106` rejects `payableAmount <= 0` with HTTP 400; `application.service.js:682-688` still sets `requiredAction: 'PAY_SERVICE_FEE'` on `VISA_ISSUED` even when `serviceFee === 0`. |
| **Both payment statuses visible in Admin** | **YES (Uncommitted)** | `AdminApplicationsPage.jsx:600-625,774-817` displays `Gov: Paid/Unpaid` and `Srv: Paid/Due/Pending` badges and rupee totals. *(Untested in live UI; customer notification on visa issuance is NOT implemented.)* |

### 4.3 Payment Security and Reliability Assessment
- **Razorpay Test Mode Config:** `backend/.env` and `.env` contain `rzp_test_*` keys (`RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` set in `backend/.env`; `VITE_RAZORPAY_KEY_ID` missing from `.env.production`, though `payment.service.js:171` returns `keyId` dynamically).
- **Duplicate Payment Endpoints (CRITICAL):** `backend/src/app.js:45-46` (`POST /api/create-order`, `/api/verify-payment`) and `backend/src/routes/index.js:18-19` (`POST /api/v1/create-order`, `/api/v1/verify-payment`) expose `standardPayment.controller.js` **without authentication, without `paymentLimiter`, without `Application` binding, without DB persistence, and accepting arbitrary client `amount`**. Meanwhile `/api/v1/payments/initialize` and `/api/v1/payments/create-order` are aliases on `payment.routes.js:18-19`.
- **Order-to-Application Binding & Concurrency:** `verifyPayment` checks `appIdStr === targetStr || refNum === targetStr` (`payment.service.js:256`), uses atomic `Payment.findOneAndUpdate({ _id, status: { $ne: 'SUCCESS' } })` (`L479-492`) and `Application.findOneAndUpdate` (`L500-529`), and `Payment.providerOrderId` has a unique sparse index (`Payment.js:83`).
- **Duplicate Application / Payment Prevention & Race Conditions:**
  - `VisaApplicationPage.jsx:1752` caches `createdAppRefStore.current` to update idempotently on retry.
  - **Concurrency Gap:** Two concurrent `createPaymentOrder` requests before verification can create two pending Razorpay orders for the same application/stage (`Payment` has no unique index on `{ application, paymentStage, status: 'SUCCESS' }`), and `verifyPayment` does not prevent a second order from later verifying if `isFirstTimePaymentSuccess` only checks `payment._id` rather than other orders for the same stage (though `reconciledApp` checks `governmentPaymentStatus !== 'SUCCESS'`, `Payment` status would still flip to `SUCCESS`!).
  - **Guest Authorization Gap:** For `customer === null` guest apps, anyone with `MV-XXXXXX` can call `/payments/create-order` and `/payments/verify`.
- **Webhook Security & Reconciliation:** `app.js:34-36` captures `req.rawBody` via `express.json({ verify })`. `handleRazorpayWebhook` (`payment.service.js:567-733`) fails closed if `RAZORPAY_WEBHOOK_SECRET` is missing, checks `x-razorpay-signature` with `timingSafeEqual`, checks `payment.captured` / `order.paid`, validates captured status, amount (paise), and currency, and reconciles interrupted `Payment -> Application` state transitions.
  - **Webhook Payload Edge Case:** In `order.paid` events where `payload.payment.entity` might be absent, `paymentEntity?.status` is skipped cleanly, and `paymentEntity?.amount` check is skipped if undefined.
- **Payment Recovery & Refunds:** Browser refresh loses in-memory React state, but `AccountPage.jsx:1398-1441` lets logged-in customers resume via `?resumeRef=MV-XXXXXX` (or webhooks reconcile asynchronously). **Guest users** have no recovery URL if they close the tab before payment. **Refund handling** (`PAYMENT_STATUS.REFUNDED` exists in enum) is **not implemented** (no refund API, no webhook handler for `refund.*`).

### 4.4 Evidence Classification: Mocked vs Integration vs Live Test-Mode vs Production Readiness

| Verification Level | Evidence in Codebase / Observed Execution | Verified? |
| :--- | :--- | :---: |
| **1. Mocked Automated Tests** | `verifyPaymentCheckoutIntegration.js` (26 scenarios, sets `env.RAZORPAY_KEY_ID=''` to use `MOCK` + stubs `globalThis.fetch`), `verifyTwoStageVisaPaymentModel.js` (12 scenarios, mocks `globalThis.fetch` for Razorpay capture), `verifyLocalCheckoutFailuresFix.js` (8 scenarios, mocks `globalThis.fetch`). | **Code inspected only** (not executed here due to Atlas `MONGODB_URI` writes). |
| **2. HTTP Integration Tests** | `verifyGuestAndAuthApplicationFlow.js` (12 HTTP tests against local Express + Atlas), `verifyStandardRazorpayCheckout.js` (7 HTTP tests against `/api/create-order` & `/api/verify-payment`). | **Code inspected only** (DB/external writes avoided). |
| **3. Genuine Razorpay Test-Mode Order Creation** | `backend/.env` has `rzp_test_*` keys configured; `standardPayment.controller.js` & `payment.service.js` call `api.razorpay.com/v1/orders`. No saved logs or CI artifacts confirm `verifyStandardRazorpayCheckout.js` output in repo. | **Not verified in this audit.** |
| **4. Genuine Successful Razorpay Checkout Transactions** | **No evidence** in the repository of a completed browser Razorpay Checkout (`checkout.razorpay.com/v1/checkout.js`) payment verified via live `GET /v1/payments/:id` (`status: 'captured'`) and live Razorpay webhook delivery. | **NOT VERIFIED — No evidence.** |
| **5. Production Payment Readiness** | **NOT READY.** Blocked by uncommitted code, unauthenticated `/api/create-order` exposure, `0`-fee stage errors, broken visa PDF delivery after Stage 2, missing Documentation/Dummy Ticket payments, missing `VITE_RAZORPAY_KEY_ID` in `.env.production`, and pending Razorpay KYC / live activation. | **NO-GO for Production.** |

---

## 5. Database and Storage Audit

### 5.1 MongoDB Collections, Relationships, Indexes & Risks
- **Connection & Pooling:** `backend/src/config/database.js:12-17` sets `maxPoolSize: 10`, `serverSelectionTimeoutMS: 5000`, `socketTimeoutMS: 45000`, `autoIndex: env.NODE_ENV !== 'production'`.
- **Critical Index Sync Gap:** `backend/src/scripts/initIndexes.js:16-25` only calls `syncIndexes()` on **8 of 14 models**. It omits `DocumentationService`, `DocumentationRequest`, `DummyTicketService`, `DummyTicketRequest`, `Feedback`, and `VerificationCode`. Because `autoIndex` is `false` in production, indexes on those 6 collections will not exist in prod unless manually created.

| Collection (`Model`) | Purpose & Key Relationships | Existing Indexes (Unique / TTL) | Missing Indexes / Risks / Migrations |
| :--- | :--- | :--- | :--- |
| `applications` (`Application`) | Visa apps; refs `User`, `Visa`, `Country`; virtual `documents` | `referenceNumber` (unique), `customer`, `visa`, `country`, `status`, `requiredAction`, `*PaymentStatus`, `isDeleted`, `{customer:1,createdAt:-1}`, `{status:1,createdAt:-1}` | Missing `{isDeleted:1, createdAt:-1}`, `{customer:1, isDeleted:1, createdAt:-1}`. `travellers` omits `docs` field read by legacy code (`application.service.js:366`). Duplicates `feedback` with `Feedback` collection. |
| `users` (`User`) | Customers & admins | `email` (unique), `googleId` (unique, sparse), `phone`, `role`, `isActive`, `isEmailVerified`, `isPhoneVerified` | Missing indexes on `emailVerificationTokenHash`, `passwordResetTokenHash`. `phone` is non-unique; `verifyOtp` sets `isPhoneVerified=true` without matching `user.phone`. |
| `visas` (`Visa`) | Visa products; refs `Country` | `slug` (unique), `country`, `visaType`, `documentCategory`, `isPopular`, `displayOrder`, `isActive`, `isDeleted`, `{country:1, isActive:1, isDeleted:1}` | Missing `{isDeleted:1, isActive:1, displayOrder:1}`. `requiredDocuments` is unvalidated `[Mixed]`. `entryType` retains `'Single'`/`'Multiple'` legacy enums. |
| `countries` (`Country`) | Destination countries; virtual `visas` | `name` (unique), `slug` (unique), `code`, `isActive`, `isDeleted` | Unique `name` blocks re-creating soft-deleted countries. `code` is non-unique. Missing `{isDeleted:1, isActive:1, name:1}`. |
| `documents` (`Document`) | File metadata; refs `Application`, `User` | `storageKey` (unique), `application`, `serviceType`, `serviceId`, `customer`, `documentType`, `status` | `isDeleted` not indexed! Missing `{application:1, isDeleted:1, createdAt:1}` & `{serviceType:1, serviceId:1}`. `DOCUMENTATION` docs lack `application`, breaking `/documents/:id*` routes. |
| `payments` (`Payment`) | Stage 1 & Stage 2 payment records; refs `Application`, `User` | `providerOrderId` (unique, sparse), `application`, `paymentStage`, `customer`, `status`, `paymentProvider`, `providerPaymentId` | Missing `{application:1, paymentStage:1, status:1}` and unique partial index preventing multiple `SUCCESS` payments per `(application, paymentStage)`. |
| `refreshtokens` (`RefreshToken`) | Session refresh tokens; refs `User` | `token` (unique), `user`, TTL `{expiresAt:1}` (`expireAfterSeconds:0`) | **Plaintext tokens stored** (`AUTH-002`). Missing `{user:1, isRevoked:1}`. |
| `verificationcodes` (`VerificationCode`) | Email/Phone OTPs & tokens | `target`, `type`, `verificationToken`, `{target:1,type:1}`, TTL `expiresAt` (`expires:'2h'`) | **Not in `initIndexes.js`**. `{target:1, type:1}` is non-unique -> concurrent `sendOtp` race condition can insert duplicates. |
| `auditlogs` (`AuditLog`) | Immutable audit trail; refs `User` | `actor`, `action`, `entity`, `entityId` | Missing `{entity:1, entityId:1, createdAt:-1}` & TTL/archival index. Missing `DOCUMENTATION_REQUEST` & `DUMMY_TICKET_REQUEST` in `AUDIT_ENTITIES` enum. |
| `documentationservices` (`DocumentationService`) | 5 doc service definitions | `slug` (unique), `displayOrder`, `isActive`, `isDeleted` | **Not in `initIndexes.js`**. `inputType` lacks enum; missing `{isDeleted:1, isActive:1, displayOrder:1}`. |
| `documentationrequests` (`DocumentationRequest`) | Customer doc orders; refs `User`, `DocumentationService` | `requestId` (unique), `user`, `service`, `serviceSlug`, `status` | **Not in `initIndexes.js`**. Missing `applicant.email` & `{createdAt:-1}` indexes; lacks `isDeleted` & `paymentStatus`. `documents.status` enum mismatches `DOCUMENT_STATUS`. |
| `dummyticketservices` (`DummyTicketService`) | 2 dummy flight packages | `slug` (unique), `displayOrder`, `isActive`, `isDeleted` | **Not in `initIndexes.js`**. Missing `{isDeleted:1, isActive:1, displayOrder:1}`. |
| `dummyticketrequests` (`DummyTicketRequest`) | Customer flight ticket orders; refs `User`, `DummyTicketService` | `requestId` (unique), `user`, `status`, `isDeleted`, `{createdAt:-1}` | **Not in `initIndexes.js`**. Missing `contact.email` & `service` indexes; lacks `paymentStatus`. |
| `feedbacks` (`Feedback`) | Post-submission ratings; refs `Application`, `User` | `application` (unique), `referenceNumber`, `customer` | **Not in `initIndexes.js`**. |

- **Migrations, Backups & Storage Limits:** Migration/seed scripts exist (`initIndexes.js`, `seed.js`, `seedServices.js`, `seedExcelDatabase.js`, `migrateExcel.js`). **Historical schema migration needed:** Existing `Application` docs created before two-stage payments may lack `governmentPaymentStatus`, `servicePaymentStatus`, `pricingSnapshot.totalGovernmentFee`, and `pricingSnapshot.totalServiceFee` (`payment.service.js:75-84` includes fallback calculations for `totalGovernmentFee`/`totalServiceFee`, but legacy `Application` records with `paymentStatus: 'SUCCESS'` before two-stage rollout treat Stage 1 as paid if `status !== VISA_ISSUED && status !== COMPLETED`). Automated Atlas backups, PITR, and cluster tier storage limits **cannot be verified** from the local codebase.

### 5.2 Cloudflare R2 Document Storage Audit
- **Upload Pipeline:** `upload.middleware.js` (`multer.memoryStorage()`, 25 MB limit) -> `validateBufferMagicBytes` -> `storage.service.js:27` (`validateFilePayload` strictly validates magic bytes + scans first 1024 bytes for `<script`, `<html`, `<svg`, `onload=`, `onerror=`) -> `PutObjectCommand` to R2 (`nimufly-documents`) under randomized keys (`${folder}/${Date.now()}-${16-byte-hex}${ext}`). Local disk fallback (`backend/uploads/`) only runs outside production (`storage.service.js:51-53`).
- **Private Bucket & Signed URLs:** Customer documents go to `documents/` or `applications/<appId>/`; admin public images go to `images/` (served unauthenticated via `GET /api/v1/media/*` with prefix check `normalizedKey.startsWith('images/')`, `media.controller.js:13`). Signed URLs expire in 15 minutes (`900s`). *Note:* Live Cloudflare R2 dashboard public-access toggle cannot be verified statically.
- **Ownership & Passport Privacy:** Authenticated endpoints check `application.customer === req.user._id`. Guest uploads (`POST /applications/:idOrRef/documents` or `POST /documents`) require `verificationKey` when attaching to an existing guest app (`document.service.js:159-193`), **but** `GET /applications/:idOrRef` leaks `passportOcr` & `passportPhoto` metadata without auth!
- **Visa Download Restrictions:** Broken/bypassable (see Section 4.2 & Security Finding `AUTHZ-03`).
- **Orphaned Files & Arbitrary Deletion:** Pre-submission `/passport-ocr`, `/passport-photo`, and `/documents` stage files directly in R2 with no MongoDB `Document` row and **no TTL/cleanup cron** for abandoned drafts. Worse, `previousStorageKey` deletion has **zero ownership validation** (`SEC-P0-02`). `applicationService.deleteApplication` misses unlinked `passportOcr.*StorageKey` and `passportPhoto.storageKey` (`L1097-1114`).

---

## 6. Security Audit

### 6.1 Revisit of Previously Identified Issues (from Prior Audit & Prompt)

| Prior Issue | Current Status | Verification Evidence |
| :--- | :--- | :--- |
| **Broad CORS origin matching (`CORS-001`)** | **REMEDIATED IN UNCOMMITTED CODE** (Not yet committed/deployed) | `backend/src/middleware/security.middleware.js:11-182` replaced `.endsWith('.vercel.app')` with strict `DEFAULT_PRODUCTION_ORIGINS` exact matching. `verifyCorsSecurity.js` passed **25/25**. |
| **Payment gateway disconnected (`PAY-001`)** | **REMEDIATED IN UNCOMMITTED CODE** (Partial edge cases remain) | `VisaApplicationPage.jsx:1732-1946` & `AccountPage.jsx:97-182` now invoke `/payments/create-order`, Razorpay Checkout, and `/payments/verify`. Zero-fee visas & unauthenticated `/api/create-order` remain unaddressed. |
| **Admin tokens stored in `localStorage` (`AUTH-001`)** | **STILL PRESENT** (+ broken token routing) | `src/services/apiClient.js:42-83` still persists `mrvisa_admin_token` & `mrvisa_admin_user` in `localStorage`, and `L144-146` broke admin CRUD calls after reload. |
| **Refresh tokens stored in plaintext (`AUTH-002`)** | **STILL PRESENT** | `backend/src/models/RefreshToken.js:5-10` & `auth.service.js:77-82,125-130,417-422` still store raw 40-byte refresh tokens in MongoDB. |
| **Large in-memory file uploads (`DOS-001`)** | **STILL PRESENT** | `backend/src/middleware/upload.middleware.js:78-81` still uses `multer.memoryStorage()` with `25 MB` limit. |
| **Missing upload-specific rate limits** | **STILL PRESENT** | `/documents`, `/passport-ocr`, `/passport-photo` have no dedicated `uploadLimiter` (only global 1000/15m `standardLimiter`). |
| **Unconfigured SMS/email providers (`CONFIG-001`)** | **STILL PRESENT** (+ SMTP stub trap) | `backend/.env` has no SMS or Email keys; `environment.js:18-33` does not validate them; `email.service.js:114,187,244` SMTP branch is a simulated logger stub without `nodemailer`. |
| **Public OCR diagnostic endpoint (`INFO-001`)** | **STILL PRESENT** | `backend/src/routes/index.js:23` & `health.controller.js:28-123` remain completely unauthenticated, exposing `bucket`, `CLIENT_URL`, `glibcVersion`, stacks, and running Sharp/OCR on demand. |
| **Sensitive development logs (`LOG-001`)** | **STILL PRESENT** | `sms.service.js:46` logs plaintext OTPs in simulation mode; `email.service.js:56,131` logs full verification & reset URLs/tokens. |
| **Vulnerable dependencies (`DEP-001`)** | **STILL PRESENT & EXPANDED** | `npm audit` found **6** backend vulns (5 High, 1 Moderate: `xlsx`, `mongoose`, `body-parser`, `joi`, `follow-redirects`, `qs`) and **4** root high vulns (`react-router`, `source-map-js`, `vite`). |
| **Payment verification & reconciliation failures** | **MOSTLY REMEDIATED (UNCOMMITTED)** | `payment.service.js:296-376,404-462,656-697` added direct `GET /v1/payments/:id` capture check & interrupted-state reconciliation; `api/create-order` bypass endpoints were newly added in uncommitted code. |

---

### 6.2 Security Findings Register (Classified P0–P3)

#### P0 — Critical

1. **[SEC-P0-01] Unauthenticated Application Overwrite & OTP Bypass via `POST /api/v1/applications`**
   - *Location:* `backend/src/services/application.service.js:262-326`, `backend/src/validators/application.validator.js:80-87`
   - *Evidence:* `initialStatus` allows `DRAFT`; `if (initialStatus !== APPLICATION_STATUS.DRAFT)` (`L267`) skips OTP verification. At `L310-325`, `Application.findOne({ referenceNumber: clientRef.trim().toUpperCase() })` overwrites `status`, `pricingSnapshot`, `travellers`, `passportOcr`, and `passportPhoto` **without verifying `application.customer`, `paymentStatus`, or current `status`**.
   - *Impact:* Any unauthenticated attacker knowing `MV-XXXXXX` can downgrade a paid/issued application to `DRAFT` and overwrite applicant PII and passport keys.
   - *Recommended Fix:* Never allow `POST /applications` to mutate an existing `MV-XXXXXX` unless `req.user` owns it (or holds a signed guest-session token) AND `status === 'DRAFT'` AND `paymentStatus !== 'SUCCESS'`.

2. **[SEC-P0-02] Unauthenticated Arbitrary File Deletion in Cloudflare R2 via `previousStorageKey`**
   - *Location:* `backend/src/controllers/application.controller.js:296-302`, `backend/src/services/document.service.js:110-116`, `backend/src/services/passportOcr.service.js:579-581,929-931`
   - *Evidence:* `POST /api/v1/applications/passport-photo`, `POST /api/v1/applications/passport-ocr`, and `POST /api/v1/documents` all use `optionalAuthenticate` and immediately invoke `storageService.deleteFile(req.body.previousStorageKey)` without checking ownership, prefix, or valid session binding.
   - *Impact:* Any unauthenticated attacker can delete any file in Cloudflare R2 (`applications/*`, `documents/*`, `images/*`).
   - *Recommended Fix:* Remove client-supplied `previousStorageKey` deletion on unauthenticated endpoints (or bind keys to an HMAC-signed upload session token / verified ownership).

3. **[SEC-P0-03] Unauthenticated Guest Application PII Exposure (IDOR via 6-Digit Reference)**
   - *Location:* `backend/src/controllers/application.controller.js:40-58,80-98`, `backend/src/routes/application.routes.js:54,57`
   - *Evidence:* `if (application.customer)` skips auth when `customer === null`. Unauthenticated requests to `GET /api/v1/applications/MV-XXXXXX` return full `travellers` (names, emails, phones, DOBs, passport numbers, issue/expiry dates) and `passportOcr` data.
   - *Impact:* Enumeration of the 900,000-code `MV-100000..999999` space exposes sensitive passport PII of all guest applicants.
   - *Recommended Fix:* Require an `x-verification-key` (passport or verified phone) or a short-lived cryptographic guest-access token issued at application creation for all guest `GET`, `PATCH`, and payment operations.

4. **[SEC-P0-04] Unauthenticated Razorpay Order Creation & Signature Oracle Endpoints**
   - *Location:* `backend/src/app.js:45-46`, `backend/src/routes/index.js:18-19`, `backend/src/controllers/standardPayment.controller.js:49-168`
   - *Evidence:* `POST /api/create-order`, `/api/verify-payment`, `/api/v1/create-order`, and `/api/v1/verify-payment` have **no `authenticate`, no `paymentLimiter`, no Joi validation, no DB record creation**, and accept arbitrary client `amount` (`>= 100` paise).
   - *Impact:* Allows unauthenticated attackers to spam Razorpay API order creation using NimuFly's merchant credentials and probe signature verification; creates confusion with `/api/v1/payments/*`.
   - *Recommended Fix:* Delete `standardPayment.controller.js`, unused `RazorpayCheckoutButton.jsx`, and the 4 unauthenticated routes.

5. **[SEC-P0-05] Missing Ownership Checks on `POST /applications/:idOrRef/actions` and `POST /applications/:idOrRef/feedback`**
   - *Location:* `backend/src/services/application.service.js:885-917,1005-1017`, `backend/src/routes/application.routes.js:79,82`
   - *Evidence:* `updateApplicationAction` calls `this.getApplicationById(idOrRef)` without passing `req.user` and never checks `application.customer`; `submitFeedback` skips ownership check when `currentUser === null` (`optionalAuthenticate`).
   - *Impact:* Any logged-in customer can force any paid application into `DOCUMENTS_UNDER_REVIEW` and reset `NEEDS_REUPLOAD` documents; any unauthenticated caller can overwrite customer feedback.
   - *Recommended Fix:* Pass `req.user` to `getApplicationById` in `updateApplicationAction` and enforce ownership; require `authenticate` + ownership (or guest verification key) for `submitFeedback`.

6. **[SEC-P0-06] Visa Issuance Download Payment-Gate Bypass in Document Endpoints**
   - *Location:* `backend/src/services/document.service.js:385-395,408-509,514-560`, `backend/src/utils/sanitize.js:30`
   - *Evidence:* Only `getDocumentSignedUrl` (`document.service.js:595-598`) blocks `visa`/`issued_visa` docs before `servicePaymentStatus === 'SUCCESS'`. `getDocumentsByApplication` (`L386`), `getDocumentForApplication` (`L408-509`, powering `/applications/:idOrRef/documents/:docId/url` and `/file`), and `getDocumentById` (`L550`) return presigned URLs/streams without checking `servicePaymentStatus`. `sanitize.js:30` also only clears `downloadUrl` for `VISA_ISSUED` (missing `APPROVED`/`COMPLETED`).
   - *Impact:* Authenticated customers can download issued visa PDFs without paying the Stage 2 NimuFly service fee.
   - *Recommended Fix:* Centralize issued-visa payment-gate enforcement inside `storageService` / `documentService` for **all** document read/URL/stream paths.

#### P1 — High

7. **[SEC-P1-01] Verification Token Leak via `POST /api/v1/auth/verification/status`**
   - *Location:* `backend/src/services/verification.service.js:209-237`
   - *Evidence:* When `verificationToken` is omitted, `checkVerificationStatus({ target, type: 'PHONE' })` queries `{ target, type, status: 'VERIFIED' }` and **returns `record.verificationToken`**.
   - *Impact:* Anyone knowing a phone number verified in the last 10 minutes can steal its `verificationToken` and submit applications under that phone.
   - *Recommended Fix:* Require `verificationToken` in the query and never return the raw `verificationToken` from status checks.

8. **[SEC-P1-02] RBAC Bypass on Non-Customer Roles in Application & Document Services**
   - *Location:* `backend/src/services/application.service.js:568,653`, `backend/src/controllers/application.controller.js:23`, `backend/src/services/document.service.js:135,274,422,529,586,638`
   - *Evidence:* Code checks `currentUser?.role === ROLES.CUSTOMER` or `role !== 'ADMIN'`. In `application.service.js:568`, any future `SUPPORT` or `FINANCE` user has `isCustomer === false` and gains full Admin mutation rights (`status`, `paymentStatus`, `visaDetails`).
   - *Recommended Fix:* Explicitly check `hasRole(user.role, ROLES.ADMIN)` for admin privileges instead of negating `CUSTOMER`.

9. **[SEC-P1-03] Unauthenticated OCR / Photo Upload DoS & Heap Exhaustion (`25 MB` Multer MemoryStorage)**
   - *Location:* `backend/src/middleware/upload.middleware.js:77-81`, `backend/src/routes/application.routes.js:39,42`, `backend/src/services/passportOcr.service.js:49-83`
   - *Evidence:* `multer.memoryStorage()` buffers up to `25 MB` in V8 RAM without an upload rate limiter; `/passport-ocr` and `/passport-photo` accept unauthenticated traffic, and `OcrConcurrencyLock(1)` globally serializes all OCR jobs.
   - *Impact:* Concurrent uploads easily OOM-crash the 512 MB Render Starter container or stall OCR for all legitimate users.
   - *Recommended Fix:* Add strict `uploadLimiter` (e.g., 10 req/15m per IP), reduce upload ceiling to `10 MB`, and move OCR/uploads behind rate-limited or session-token checks.

10. **[SEC-P1-04] Client-Controlled Pricing & Unverified-Email Takeover in Documentation & Dummy Ticket Requests**
    - *Location:* `backend/src/services/dummyTicketRequest.service.js:40,46,146`, `backend/src/services/documentationRequest.service.js:49,218`, `backend/src/routes/documentation.routes.js:32,34,36`, `backend/src/routes/dummyTicket.routes.js:33,35,37`
    - *Evidence:* `dummyTicketRequestService.createRequest` trusts client `data.price`; `documentationRequestService.createRequest` ignores `governmentFee` (IEC ₹500) and falls back to `data.price`; `getMyRequests` matches `applicant.email`/`contact.email` without requiring `user.isEmailVerified === true`; request POST/PATCH/GET routes have no Joi validators.
    - *Recommended Fix:* Compute authoritative prices from DB service records only, add Joi schemas, and only match guest requests by email if `user.isEmailVerified === true` (or via explicit claim flow).

11. **[SEC-P1-05] Unauthenticated R2 Uploads & Missing `paymentStage` Integrity in Guest Payments**
    - *Location:* `backend/src/services/payment.service.js:62-67,272-276`, `backend/src/routes/document.routes.js:24-25`
    - *Evidence:* Unauthenticated users can upload arbitrary files to R2 `documents/` (`POST /documents`) and initiate/verify payments for any guest `MV-XXXXXX` without a verification key.
    - *Recommended Fix:* Require guest verification/session token for guest payment initialization/verification and cap pre-submission R2 staging per IP/session.

12. **[SEC-P1-06] ReDoS Risk in Documentation Request Admin Search**
    - *Location:* `backend/src/services/documentationRequest.service.js:249-256`
    - *Evidence:* Passes raw `query` directly to MongoDB `$regex` without `escapeRegex()` (unlike `application.service.js:486` and `dummyTicketRequest.service.js:106`).
    - *Recommended Fix:* Wrap `query` with `escapeRegex(query.trim())`.

13. **[SEC-P1-07] Legacy JWT Verification Fallback Skips Issuer/Audience Validation**
    - *Location:* `backend/src/middleware/auth.middleware.js:29-31,60`
    - *Evidence:* `authenticate` falls back to `jwt.verify(token, env.JWT_ACCESS_SECRET)` without `issuer`/`audience`; `optionalAuthenticate` never checks `issuer`/`audience`.
    - *Recommended Fix:* Enforce `issuer: 'nimufly-api'` and `audience: 'nimufly-client'` uniformly once legacy tokens expire.

14. **[SEC-P1-08] Known High-Severity Dependency Vulnerabilities (`npm audit`)**
    - *Location:* `package.json`, `backend/package.json`
    - *Evidence:* Backend `npm audit` reports **5 High, 1 Moderate** (`mongoose` `8.12.1` `sanitizeFilter`/prototype/discriminator CVEs, `body-parser`, `joi`, `follow-redirects`, `qs`, `xlsx`); Frontend reports **4 High** (`react-router` `7.18.4` SSR DoS/prototype pollution, `source-map-js`, `vite` dev server CVEs).
    - *Recommended Fix:* Upgrade `mongoose` (`>=8.25+`), `express`/`body-parser`, `joi`, `react-router-dom`, and move/replace `xlsx` with `exceljs`.

#### P2 — Medium

15. **[SEC-P2-01] Admin Access Tokens Stored in `localStorage` (`AUTH-001`)**
    - *Location:* `src/services/apiClient.js:42-83`, `src/pages/admin/AdminLayout.jsx:61-65`
    - *Evidence:* `mrvisa_admin_token` and `mrvisa_auth_token` are written to `localStorage`, exposing admin JWTs to any XSS payload.
    - *Recommended Fix:* Store admin access tokens in memory and use the same HttpOnly refresh cookie mechanism (or isolate admin refresh path).

16. **[SEC-P2-02] Refresh Tokens Stored Unhashed in MongoDB (`AUTH-002`)**
    - *Location:* `backend/src/models/RefreshToken.js:5-10`, `backend/src/services/auth.service.js:77-82,125-130,374-422`
    - *Evidence:* Plaintext 40-byte refresh tokens are persisted in `refreshtokens`.
    - *Recommended Fix:* Hash with SHA-256 before storing and look up by `tokenHash`.

17. **[SEC-P2-03] Public `/api/v1/health/ocr-diagnostics` Information Disclosure & On-Demand CPU Trigger (`INFO-001`)**
    - *Location:* `backend/src/routes/index.js:23`, `backend/src/controllers/health.controller.js:28-123`
    - *Evidence:* Unauthenticated GET returns `bucket`, `CLIENT_URL`, `glibcVersion`, error stack traces, and executes Sharp + Light-OCR recognition.
    - *Recommended Fix:* Gate with `authenticate, authorize(ROLES.ADMIN)`.

18. **[SEC-P2-04] Unconfigured Live SMS/Email Providers & Simulated SMTP Trap (`CONFIG-001`)**
    - *Location:* `backend/src/config/environment.js:18-33`, `backend/src/services/email.service.js:114,187,244`, `backend/src/services/sms.service.js:13-24`
    - *Evidence:* Missing `TWILIO_*`/`FAST2SMS_*` & `RESEND_API_KEY` in `backend/.env`; `email.service.js` returns `{ delivered: true, provider: 'smtp' }` without sending mail if `SMTP_HOST` is set.
    - *Recommended Fix:* Configure `RESEND_API_KEY` + Twilio/Fast2SMS, implement real `nodemailer` or remove fake SMTP branch, and validate in `environment.js`.

19. **[SEC-P2-05] Missing CSRF / Custom-Header Guard on Cross-Origin Refresh Cookie (`AUTH-003`)**
    - *Location:* `backend/src/routes/auth.routes.js:41`, `backend/src/controllers/auth.controller.js:12-21`
    - *Evidence:* `sameSite: 'none'` refresh cookie is accepted on `POST /auth/refresh` without requiring a custom header (e.g., `X-Requested-With`) or CSRF token.
    - *Recommended Fix:* Require custom header verification on `/auth/refresh` and `/auth/logout`.

20. **[SEC-P2-06] Missing `upload.middleware` Magic-Byte Rejection Fallback & MIME OR-Check**
    - *Location:* `backend/src/middleware/upload.middleware.js:65-69,85`
    - *Evidence:* `fileFilter` allows `ALLOWED_MIME_TYPES || hasAllowedExt` and `validateBufferMagicBytes` has an extension fallback at `L66-69` (mitigated inside `storageService.uploadFile` via `fileValidator.js`, though OCR/photo run before storage!).
    - *Recommended Fix:* Enforce strict magic-byte validation inside `upload.middleware.js` before passing buffers to `sharp`/`light-ocr`.

#### P3 — Low

21. **[SEC-P3-01] Cleartext OTPs and Reset/Verification Links Logged in Simulation Mode (`LOG-001`)**
    - *Location:* `backend/src/services/sms.service.js:46`, `backend/src/services/email.service.js:56,131`
    - *Recommended Fix:* Redact codes and token query params in logs.

22. **[SEC-P3-02] Non-Constant-Time Truncated HMAC in Local Dev File Endpoint**
    - *Location:* `backend/src/controllers/document.controller.js:96-97`
    - *Evidence:* `token !== expectedToken` uses `!==` on a 16-hex-char (64-bit) HMAC with no expiration timestamp (dev-only).
    - *Recommended Fix:* Add expiry and `crypto.timingSafeEqual`.

23. **[SEC-P3-03] `document.controller.js:64` Missing `storageService` Import (Silent Redirect Fallback)**
    - *Location:* `backend/src/controllers/document.controller.js:64`
    - *Evidence:* `storageService.getObjectStream` throws `ReferenceError`, masked by `catch` redirecting to presigned R2 URL.
    - *Recommended Fix:* Import `storageService` (and fix `doc.storageKey` stripping).

---

## 7. UI/UX and Frontend Quality Audit

- **Broken Interactive Controls & Bugs:**
  - `VisaFilterBar.jsx:144,234`: Clicking Destination/Visa Type throws `ReferenceError: setDocOpen is not defined`.
  - `AccountPage.jsx:1973`: `"Download E-Visa PDF"` executes `alert('E-Visa PDF download will be connected to storage backend...')`; modal (`L1906-1943`) falls back to hardcoded mock strings (`'SG-EV-2026-99214'`, `'M8921456'`, `'10 Dec 2026'`).
  - `AccountPage.jsx:2017-2050`: Action Required re-upload modal has no `<input type="file">`; `"Attach Document"` only flips `setInfoUploaded(true)`.
  - `AccountPage.jsx:214-218,290-292`: Reloading `/account` aborts `loadAccountData()` before `AuthContext` completes silent refresh, leaving empty dashboard.
  - `ContactPage.jsx:84-87`: `"Ask a Question"` form submit is a UI-only `setFormSubmitted(true)` no-op.
  - `VisaApplicationPage.jsx:1473-1483,4325-4332,5084-5098`: `"Use sample"` & `"Simulate Instant Phone Upload"` test helpers remain visible in production UI and send non-`File` objects.
  - `DestinationSection.jsx:122`: `<a href="/visa">` triggers full page reload, wiping in-memory customer JWT.
  - `DocumentationPage.jsx:17-43`: Style map keys (`income-tax-return`, `import-export-code`, `udyam-registration`) mismatch seeded slugs (`itr`, `import-export`, `msme`).
  - `DocumentationDetailPage.jsx:118-123`: Conditional filter compares `req.condition` against `conditionOptions`, hiding conditional ITR items.
  - `DummyTicketsPage.jsx:334-339`: `Book Another Ticket` omits resetting `fromIata`/`toIata`.
  - `AdminLayout.jsx` + `apiClient.js:144-146`: Admin CRUD fails after page reload when logged in via `/admin`.
- **Placeholder / Mock Data Exposed in Active UI:**
  - `CountryDetailPage.jsx:284-306,876-888`: Hardcoded `4.9` rating, `1,840+ ratings`, and 3 static reviews.
  - `DummyTicketsPage.jsx:255,281`: Hardcoded `₹499` and `'Verified Flight Reservation'` instead of backend packages.
  - `VisaApplicationPage.jsx:1954`: Feedback sends hardcoded `userId: 'usr_mock_01'`.
- **Responsive, Design & Accessibility Issues:**
  - `Header.jsx:341,510`: Tablet (`768px–1023px`) hides all nav links and mobile menu button.
  - `CountryDetailPage.jsx:386`: Sticky tab bar `top-[74px]` overlaps header.
  - `PassportPhotoUploadCard.jsx:396`: Buttons don't stack cleanly on small mobile screens.
  - `tailwind.config.js` is an unreferenced Tailwind v3 config (`src/index.css` uses Tailwind v4 `@import "tailwindcss"`), and `animate-in`/`fade-in` classes are used without `tailwindcss-animate` installed.
- **Duplicate / Unused Code & Bundle Size:**
  - `npm run build` outputs **`1,069.26 kB`** monolithic JS (`238.15 kB` gzip) with zero `React.lazy()` code-splitting, plus a **`2,004.38 kB` (`2.0 MB`)** `hero-bg.png` asset and ~2.6 MB of unused assets (`public/hero-panorama.jpg`, `hero-bg.jpg`, `mrvisa-mascot-raw.png`, `logo.png`, `src/assets/hero.png`).
  - **33 unused 1-line re-export shims** (`14` in `src/pages/*.jsx`, `19` in `src/components/*.jsx`) + **7 unused components** (`CTASection`, `QuerySupportCard`, `ServiceHighlights`, `TravelSupportSection`, `RazorpayCheckoutButton`, `VisaSearch`, `DummyTicketsHomeSection`) + **2 unused data adapters** (`destinations.js`, `visas.js`) + **2 unused entity files**.
  - **API Connection Verification:** Core catalog, auth, visa applications, payments, document uploads, dummy ticket requests, and documentation requests **are** connected to real backend APIs (with mock mode gated behind `VITE_DATA_SOURCE=mock`), except for Contact form, Visa PDF download, Action Required re-upload, CountryDetail reviews, and Dummy Ticket package pricing.

---

## 8. Backend Architecture and API Audit

### 8.1 Complete API Endpoint Inventory (Summary of All 65+ Route Handlers)

*(All `/api/*` routes use `standardLimiter`: 1000 req / 15 min per IP.)*

| Group | Method & Path | Auth / RBAC | Validation | Controller -> Service | Status / Issues |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Root / Legacy Pay** | `GET /` | Public | None | Inline (`app.js:52`) | OK |
| | `POST /api/create-order`, `/api/v1/create-order` | **Public (None)** | None | `standardPayment:createOrder` | **Broken/Insecure** (No auth, client amount, no DB) |
| | `POST /api/verify-payment`, `/api/v1/verify-payment` | **Public (None)** | None | `standardPayment:verifyPayment` | **Broken/Insecure** (No auth, no DB update) |
| **Health & Media** | `GET /api/v1/health` | Public | None | `health:getHealth` | OK |
| | `GET /api/v1/health/ocr-diagnostics` | **Public** | None | `health:getOcrDiagnostics` | **Security/DoS** (Leaks bucket/config, runs OCR) |
| | `GET /api/v1/media/*` | Public | `images/` prefix | `media:servePublicMedia` -> `storageService` | OK |
| **Auth (`/auth` & `/user`)** | `POST /register`, `/login`, `/google` | Public + `authLimiter` | Joi | `auth` -> `authService` / `googleAuthService` | OK |
| | `POST /google/link` | `authenticate` | `googleAuthSchema` | `auth:linkGoogle` -> `authService` | OK |
| | `POST /refresh` | Cookie/body + `refreshLimiter` | `refreshTokenSchema` | `auth:refreshToken` -> `authService` | Plaintext DB tokens; unused temp token at `L371` |
| | `POST /logout` | `optionalAuthenticate` | None | `auth:logout` -> `authService` | Weak `optionalAuthenticate` JWT check |
| | `GET/PATCH/PUT /me`, `/profile` | `authenticate` | `updateProfileSchema` | `auth` -> `authService` | Duplicate aliases; `email` accepted in Joi, ignored in service |
| | `POST /verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` | Public + `authLimiter` | Joi | `auth` -> `authService` | Email delivery unconfigured / SMTP stub |
| | `POST /verification/send-otp`, `/verify-otp` | `optionalAuthenticate` + `authLimiter` | **None (manual)** | `auth` -> `verificationService` | SMS unconfigured; `verifyOtp` sets `isPhoneVerified` without phone match |
| | `POST /verification/status` | Public + `authLimiter` | **None** | `auth` -> `verificationService` | **Leaks active `verificationToken`** if token omitted |
| **Countries** | `GET /countries`, `/:idOrSlug`, `/:countryId/visas` | Public | Query Joi (`GET /`) | `country` -> `countryService` / `visaService` | `getAllCountries` populates inactive/deleted `visas` |
| | `POST /countries`, `PUT /:id`, `PATCH /:id/status`, `DELETE /:id` | `ADMIN` | Joi (`POST`, `PUT`) | `country` -> `countryService` | OK |
| **Visas** | `GET /visas`, `/search`, `/:idOrSlug` | Public | Query Joi (`/` only) | `visa` -> `visaService` | Pagination bug when filtering active countries (`L115-125`); `/search` unvalidated |
| | `POST /visas`, `PUT /:id`, `PATCH /:id/status`, `DELETE /:id` | `ADMIN` | Joi (`POST`, `PUT`) | `visa` -> `visaService` | OK |
| **Applications** | `POST /applications/passport-ocr`, `/passport-photo` | `optionalAuthenticate` | **None (Multer)** | `application` -> `passportOcr` / `photoValidation` / `faceConsistency` | Unauth DoS + arbitrary `previousStorageKey` R2 delete |
| | `POST /applications` | `optionalAuthenticate` | `createApplicationSchema` | `application` -> `applicationService` | **IDOR overwrite** on existing `applicationId` + `DRAFT` OTP bypass |
| | `GET /applications` | `authenticate` | `applicationQuerySchema` | `application` -> `applicationService` | Only filters `customerId` if `role === 'CUSTOMER'` |
| | `POST /applications/claim` | `authenticate` + `claimLimiter` | `claimApplicationSchema` | `application` -> `applicationService` | OK |
| | `GET /applications/:idOrRef`, `/:idOrRef/status` | `optionalAuthenticate` | None | `application` -> `applicationService` | **Guest PII IDOR** via `MV-XXXXXX` only |
| | `PUT/PATCH /applications/:idOrRef` | `authenticate` | `updateApplicationSchema` | `application` -> `applicationService` | Non-`CUSTOMER` roles get admin privileges |
| | `DELETE /applications/:idOrRef` | `ADMIN` | None | `application` -> `applicationService` | Broken `auditService.log` call (`L1138`); misses OCR R2 cleanup |
| | `POST /applications/:idOrRef/submit` | `authenticate` | `submitApplicationSchema` | `application` -> `applicationService` | OK |
| | `GET /applications/:idOrRef/documents`, `/:docId/{file,download,preview,url}` | `authenticate` | None | `application` -> `documentService` | **Bypasses `servicePaymentStatus` visa download gate**; redundant path aliases |
| | `POST /applications/:idOrRef/documents` | `optionalAuthenticate` | **None (Multer)** | `application` -> `documentService` | Guest requires `verificationKey` |
| | `POST /applications/:idOrRef/actions` | `authenticate` | `updateActionSchema` | `application` -> `applicationService` | **Missing ownership check** |
| | `POST/GET /applications/:idOrRef/feedback` | `optionalAuthenticate` / `authenticate` | `submitFeedbackSchema` | `application` -> `applicationService` | **Unauthenticated overwrite** when `req.user === null` |
| **Documents** | `POST /documents/passport-ocr` | `optionalAuthenticate` | **None** | `application:processPassportOcr` | Duplicate of `/applications/passport-ocr` |
| | `POST /documents`, `/documents/upload` | `optionalAuthenticate` | **None** (`documentUploadQuerySchema` unused) | `document` -> `documentService` | Arbitrary `previousStorageKey` R2 delete; unauth R2 staging |
| | `GET /documents/:id` | `authenticate` | None | `document` -> `documentService` | **Bypasses visa payment gate**; fails on `DOCUMENTATION` docs |
| | `GET /documents/:id/{signed-url,url,download,preview}` | `authenticate` | None | `document` -> `documentService` | 4 redundant aliases; payment gate enforced here |
| | `GET /documents/:id/file` | `authenticate` | None | `document` -> `documentService` | Missing `storageService` import (`L64`) |
| | `DELETE /documents/:id`, `PATCH /documents/:id/status` | `authenticate` / `ADMIN` | Joi (`PATCH`) | `document` -> `documentService` | OK |
| | `GET /documents/raw/*` | HMAC query token | None | `document:serveLocalRawFile` | Non-constant-time `!==` (dev only) |
| **Payments** | `POST /payments/{initialize,create-order}` | `optionalAuthenticate` + `paymentLimiter` | `createPaymentOrderSchema` | `payment` -> `paymentService` | Duplicate alias; guest orders unprotected; `0`-fee fails |
| | `POST /payments/verify` | `optionalAuthenticate` + `paymentLimiter` | `verifyPaymentSchema` | `payment` -> `paymentService` | Blocks `ADMIN` verify; guest unprotected |
| | `POST /payments/webhook` | Public (HMAC signature) | Raw body HMAC | `payment` -> `paymentService` | OK |
| **Admin** | `GET /admin/dashboard-stats`, `/audit-logs`, `POST /admin/upload-image` | `ADMIN` | **None** | `admin` -> `auditService` / `storageService` | `/audit-logs` returns `[]` unless both `entity` & `entityId` supplied |
| **Documentation** | `GET /documentation-services`, `/:idOrSlug` | Public | Query Joi | `documentation` -> `documentationService` | OK |
| | `POST/PUT/PATCH/DELETE /documentation-services/*` | `ADMIN` | Joi (`POST`, `PUT`) | `documentation` -> `documentationService` | OK |
| | `POST /documentation-services/requests` | `optionalAuthenticate` | **None** | `documentationRequest` | Ignores `governmentFee`, falls back to `data.price`; no payment |
| | `GET /documentation-services/requests/my`, `/:id` | `authenticate` | None | `documentationRequest` | Matches unverified `applicant.email` |
| | `GET /documentation-services/requests`, `PATCH /:id/status` | `ADMIN` | **None** | `documentationRequest` | Unescaped regex ReDoS (`L251`); no audit log |
| **Dummy Tickets** | `GET /dummy-ticket[s]`, `/:idOrSlug` | Public | Query Joi | `dummyTicket` -> `dummyTicketService` | Dual mount (`/dummy-ticket-services` & `/dummy-tickets`) |
| | `POST/PUT/PATCH/DELETE /dummy-ticket[s]/*` | `ADMIN` | Joi (`POST`, `PUT`) | `dummyTicket` -> `dummyTicketService` | OK |
| | `POST /dummy-ticket[s]/requests` | `optionalAuthenticate` | **None** | `dummyTicketRequest` | Trusts client `price` & `serviceTitle`; no payment |
| | `GET /dummy-ticket[s]/requests/my`, `/:id` | `authenticate` | None | `dummyTicketRequest` | Matches unverified `contact.email` |
| | `GET /dummy-ticket[s]/requests`, `PATCH /:id/status`, `DELETE /:id` | `ADMIN` | **None** | `dummyTicketRequest` | `GET` uses `ApiResponse.success` instead of `ApiResponse.paginated` |

### 8.2 Architectural & Maintainability Concerns
- **Inconsistent Response Formats:** `standardPayment.controller.js` returns `{ success, order_id, amount, currency, key_id }` instead of `ApiResponse` `{ success, data, message }`; `dummyTicketRequest.controller.js:24` wraps paginated `{ items, pagination }` in `ApiResponse.success` instead of `ApiResponse.paginated`.
- **Redundant/Dead Code:** `document.validator.js` `documentUploadQuerySchema` is unused; `picojs` dependency is unused; `/user` alias duplicates `/auth`; `/api/create-order` duplicates/conflicts with `/api/v1/payments/create-order`.
- **Enum Drift:** `AdminApplicationsPage` uses `'ACTION_REQUIRED'` vs backend `DOCUMENT_STATUS.NEEDS_REUPLOAD`, and `'CLARIFY_INFO'`/`'CONTACT_SUPPORT'` vs `REQUIRED_ACTION`; `DocumentationRequest` uses `'REJECTED'` vs `'NEEDS_REUPLOAD'`.

---

## 9. Performance, Scalability and Infrastructure

- **Database Indexing & Queries:** `autoIndex: false` in prod + `initIndexes.js` missing 6 models means production queries on `VerificationCode`, `DocumentationRequest`, `DummyTicketRequest`, etc. may perform collection scans. `getAllVisas` (`visa.service.js:115-125`) and `getAllCountries` (`country.service.js:42`) fetch/filter relations suboptimally.
- **Caching & Redis:** **No caching layer or Redis** exists. Rate limiters (`express-rate-limit`), OCR concurrency lock (`OcrConcurrencyLock(1)`), and catalogs all run per-process in-memory.
- **Connection Pooling:** `maxPoolSize: 10` configured in `database.js:13`.
- **Horizontal Scaling & Concurrency:** Currently **single-instance constrained** — scaling beyond 1 Render instance splits `express-rate-limit` counters and `OcrConcurrencyLock`. A single Render Starter container (512 MB RAM) runs Sharp (`cache(false)`, `concurrency(1)`) + ONNX `@arcships/light-ocr` + `pdf-to-img` + 25 MB Multer memory buffers, creating high OOM risk under concurrent uploads.
- **Background Jobs & Queues:** **None.** Email, SMS, OCR, and R2 cleanup execute synchronously inside HTTP request lifecycles.
- **Load Testing:** **None performed** in the repository. *(Per audit discipline, no speculative capacity/RPS numbers are claimed.)*
- **Frontend Optimization & CDN:** Vercel serves SPA static assets, **but** JS bundle is `1,069.26 kB` (`238.15 kB` gzip) with no route-level code-splitting, and `hero-bg.png` is `2.0 MB`.
- **Monitoring, Logging, Backups & DR:** Custom `logger.js` outputs to stdout only (no Sentry, Datadog, OpenTelemetry, or Prometheus). `GET /api/v1/health` checks MongoDB `readyState === 1`. Automated Atlas backup schedules, R2 versioning, and DR runbooks are **not configured in code** and cannot be verified from the repo.

---

## 10. Deployment and Git Status

- **Current Branch & Remote:** `main` @ `c9106e4` (`done`), tracking `origin/main` (`https://github.com/mehimanshuNegi/MrVisa.git`). Local `HEAD` matches `origin/main`.
- **Working Tree State (HUGE UNCOMMITTED DELTA):**
  - **32 modified uncommitted files** (`+1,825 / -523` lines): includes `backend/package.json` (`razorpay ^2.9.8`), `backend/src/app.js`, `backend/src/constants/statuses.js`, `backend/src/middleware/security.middleware.js` (CORS fix), `backend/src/models/{Application,Payment}.js`, `backend/src/services/{application,document,payment,sms}.service.js`, `backend/src/controllers/{admin,application,payment}.controller.js`, `backend/src/routes/{application,index}.js`, `backend/src/utils/{apiError,phoneValidator,sanitize}.js`, `backend/src/validators/{application,payment}.validator.js`, `index.html`, `src/App.jsx`, `src/constants/status.js`, `src/context/AuthContext.jsx`, `src/pages/admin/AdminApplicationsPage.jsx`, `src/pages/customer/{AccountPage,VisaApplicationPage}.jsx`, `src/services/{apiClient,applicationService,authService,index}.js`.
  - **10 untracked files**: `NIMUFLY_COMPREHENSIVE_SECURITY_AUDIT.md`, `backend/src/controllers/standardPayment.controller.js`, 6 `backend/src/scripts/verify*.js` scripts, `src/components/common/RazorpayCheckoutButton.jsx`, `src/services/paymentService.js`.
- **Deployment Configs:**
  - **Vercel:** `vercel.json` SPA rewrites; `.env.production` sets `VITE_API_BASE_URL=https://mrvisa.onrender.com/api/v1` and `VITE_GOOGLE_CLIENT_ID`, omits `VITE_RAZORPAY_KEY_ID`.
  - **Render:** `render.yaml` (`mrvisa`, Docker `./Dockerfile`, `starter`, `oregon`, `CLIENT_URL=https://mr-visa.vercel.app,https://nimufly.com,https://www.nimufly.com`).
  - **CI/CD:** **None** (`.github/workflows/` does not exist).

### Deployment Feature Matrix

| Feature / Change | Implemented Locally? | Committed? | Pushed to `origin/main`? | Confirmed Deployed? |
| :--- | :---: | :---: | :---: | :---: |
| Core Website, Catalog, Passport/PDF OCR, Auth, Google OAuth, OTP, Admin Catalog, Doc & Dummy Ticket Forms (`<= c9106e4`) | Yes | Yes | Yes | **Cannot verify** (no live Render/Vercel access in read-only audit; Dockerfile + render.yaml exist) |
| **Strict CORS Origin Allowlist (`CORS-001` fix)** | Yes | **NO** | **NO** | **NO (Not Deployed)** |
| **Two-Stage Razorpay Checkout (Stage 1 Gov + Stage 2 Service Fee)** | Yes | **NO** | **NO** | **NO (Not Deployed)** |
| **Admin Fee Tracking UI & Unpaid App Status Guard** | Yes | **NO** | **NO** | **NO (Not Deployed)** |
| **Guest Refresh 401 Suppression (`nimufly_has_session`)** | Yes | **NO** | **NO** | **NO (Not Deployed)** |
| **Unauthenticated `/api/create-order` & `RazorpayCheckoutButton`** | Yes | **NO** | **NO** | **NO (Not Deployed)** |

---

## 11. Testing and Verification

### 11.1 Executed Safe Read-Only Checks (Observed Results)

| Check / Command | Scope | Result | Notes |
| :--- | :--- | :--- | :--- |
| `npx oxlint` (`npm run lint`) | 245 files, 104 rules | **0 errors, 264 warnings** (exit 0, Phase 1 re-run) | Historical baseline: 245 files, 0 errors, 266 warnings. Remaining pre-existing warnings do not block build |
| `npm run build` (`vite build`) | 1,965 modules | **Build succeeded (`966ms`, exit 0, Phase 1 re-run)** | Emits `dist/assets/index-DtDtey2t.js` (`1,081.84 kB`), `index-DPGSm-MO.css` (`116.09 kB`); warns chunk `>500 kB` |
| `node backend/src/scripts/verifyPhase1Security.js` | 52 offline HTTP & mocked repo assertions | **52 PASSED, 0 FAILED** (exit 0, Phase 1 added) | Tests automatic OTP auth, concurrency, ownership, IDORs, `DRAFT`/overwrite blocking, temporary upload sessions, R2 safety, payment security, visa delivery gates (`mongoose.connection.readyState === 0`) |
| `node backend/src/scripts/verifyCorsSecurity.js` | 25 tests (unit + local Express HTTP) | **25 PASSED, 0 FAILED** (exit 0) | Proves uncommitted `security.middleware.js` strict CORS allowlist works |
| `node backend/src/scripts/testFlow.js` | 105 validator/schema assertions | **105 PASSED, 0 FAILED** (exit 0, Phase 0 fixed) | *Historical baseline was 99/101 fail on 2 phone checks;* resolved in Phase 0 by aligning FE/BE `phoneValidator.js` |
| `node backend/src/scripts/verifyPhase0Regressions.js` | 39 mocked HTTP/unit/source assertions | **39 PASSED, 0 FAILED** (exit 0) | Confirms admin token routing, customer/admin isolation, StrictMode refresh coalescing, `VisaFilterBar`, and phone parity remain green |
| `npm audit` (root & `backend/`) | Dependency manifests | **Root: 4 High**; **Backend: 6 (5 High, 1 Mod)** | Historical read-only lockfile audit |

### 11.2 Existing Scripts NOT Executed (Read-Only Safety Reasons)
`backend/src/scripts/` contains **28 scripts** total (`5` seed/index scripts, `23` test/verify scripts). The following were inspected and **intentionally NOT executed**:
- **MongoDB-writing suites (15 scripts):** `testDocumentationServiceSystem.js`, `testOtpAndApplicationFlow.js`, `testPhase1Features.js`, `verifyApplicationDocumentWorkflow.js`, `verifyComprehensiveSecurity.js` (also runs destructive `RefreshToken.deleteMany({})` at `L50`!), `verifyGoogleAuthSecurity.js`, `verifyGuestAndAuthApplicationFlow.js`, `verifyLocalCheckoutFailuresFix.js`, `verifyPaymentCheckoutIntegration.js`, `verifyTwoStageVisaPaymentModel.js`, plus live-server+DB scripts `testAllFeatures.js`, `testFinalArchitectureAndDummyTickets.js`, `verifyAdminImprovements.js`, `verifyCustomerAuth.js`, `verifySecurity.js`. *Reason:* `backend/.env` `MONGODB_URI` points directly to the **MongoDB Atlas cluster**, and these scripts insert/delete `User`, `Application`, `Payment`, `Country`, `Visa`, `Document`, `RefreshToken`, and `VerificationCode` records.
- **R2-writing OCR suites (4 scripts):** `testIssueDateOcr.js`, `testMemoryOptimizedOcr.js`, `testPassportOcr.js`, `testPdfPassportOcr.js`. *Reason:* `passportOcrService.processPassport` uploads test images/PDFs to `storageService` (`backend/.env` targets live Cloudflare R2 `nimufly-documents`).
- **External Razorpay API / Live Server suites (2 scripts):** `verifyStandardRazorpayCheckout.js` (creates live test-mode orders on `api.razorpay.com` via `rzp_test_*`), `testLocalAndRender.js` (requires running localhost + live Render HTTP servers).
- **Seed/Migration scripts (5 scripts):** `initIndexes.js`, `migrateExcel.js`, `seed.js`, `seedExcelDatabase.js`, `seedServices.js`.
- **Coverage Limitations:** Zero frontend unit/component/E2E tests (no Vitest/Jest/Playwright/Cypress); `npm test` in `backend/package.json` only runs `verifyCorsSecurity.js && verifyPaymentCheckoutIntegration.js`; zero tests cover `AccountPage`, `AdminVisasPage`, `ContactPage`, or real browser Razorpay Checkout.

---

## 12. Previous Development Progress

Reconstructed from `git log` (31 commits), `NIMUFLY_COMPREHENSIVE_SECURITY_AUDIT.md`, and uncommitted edits:

1. **Initial Frontend & Rebrand (`103e6c2` -> `29edee6`):** Scaffolded React + Vite MrVisa UI, Vercel SPA routing (`e920574`), rebrand to NimuFly (`d44a2ff`, `29edee6`), mobile view polish (`d233c39`).
2. **Backend, MongoDB & Excel Seed (`8f19cfd`, `643f094`, `2ed8abf`):** Built Express 4 modular monolith, 14 Mongoose models, Excel visa migration (`27` visa offerings), removed `.env.example`/Excel artifacts from git tracking.
3. **Admin Portal & R2 Storage (`32391ef`, `1b2e6a4`, `5e03c39`):** Built Admin Visas/Applications/Documentation/Dummy Tickets consoles, `RequirementsBuilder`, authenticated R2 presigned URL preview/download, dynamic format detection.
4. **Passport-First OCR & PDF Support (`bb1230e`, `b967481`, `0084cd0`, `24a8d63`, `95ca245`, `7aaa3df`):** Added `@arcships/light-ocr`, ICAO MRZ parsing, `pdf-to-img` multi-page PDF OCR, issue-date extraction, 512 MB RAM optimizations, and Ubuntu 24.04 + Node 22 Dockerfiles for GLIBC 2.39.
5. **Dummy Tickets, Documentation Services & Security/Auth (`ebb508d`, `08ef9a4`, `d6168d3`, `8243974`, `8333a5c`, `db53b07`, `08d630c`, `c9106e4`):** Implemented dynamic 5-service documentation system, dummy flight ticket requests, Google OAuth (`google-auth-library`), in-memory customer JWT + HttpOnly refresh rotation, cryptographic mobile OTP verification, and Unicode/phone/email validators.
6. **Prior Security Audit (`NIMUFLY_COMPREHENSIVE_SECURITY_AUDIT.md`, Oct 11 2026 — untracked):** Flagged `PAY-001` (payment disconnected), `CORS-001` (wildcard `.vercel.app`), `AUTH-001` (admin `localStorage`), `AUTH-002` (unhashed refresh tokens), `DOS-001` (25 MB RAM), `CONFIG-001` (missing SMS/email), `INFO-001` (public OCR diagnostics).
7. **Latest Uncommitted Work (after `c9106e4`):** Built **two-stage Razorpay payment model** (`GOVERNMENT_FEE` in `VisaApplicationPage.jsx`, `SERVICE_FEE` in `AccountPage.jsx`, `payment.service.js` direct capture verification & webhook reconciliation, `AdminApplicationsPage.jsx` dual-fee badges), fixed `CORS-001` (`verifyCorsSecurity.js`), suppressed guest `/auth/refresh` 401s (`nimufly_has_session`), loosened backend `phoneValidator.js` whitespace trimming (breaking 2 `testFlow.js` checks), and added standalone `standardPayment.controller.js` / `RazorpayCheckoutButton.jsx`. **None of this post-`c9106e4` work is committed or pushed.**

---

## 13. Remaining Development Roadmap

### Phase 0 — Stabilization & Regression Fixes *(Completed in Code + Mocked Automation; Live Browser Verification Blocked by Chrome Remote Debugging ENOENT)*
- **0.1 Timestamped Backup:** Captured outside repo (`C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase0_backup_20261208_211809`; **43/43** modified/untracked files SHA-256 verified, `0` leaks).
- **0.2 Admin Auth & Token Routing (`apiClient.js`, `authService.js`, services, `AdminLayout.jsx`, 5 Admin pages):** Replaced endpoint-substring heuristic on shared endpoints with explicit `AUTH_CONTEXTS`, isolated customer/admin stores, handled `SUPER_ADMIN` and admin 401 expiry cleanly, and wired `POST /auth/logout` on admin sign-out (**verified in mocked Suite A, live browser verification still pending**).
- **0.3 Customer Dashboard Session Restoration (`authService.js`, `AuthContext.jsx`, `AccountPage.jsx`):** Coalesced StrictMode `/auth/refresh`, made `AccountPage` wait on `isAuthLoading` with `activeRequestIdRef` stale-response protection + explicit loading/retry UI (**verified in mocked Suite B, live browser verification still pending**).
- **0.4 `VisaFilterBar.jsx` Fix:** Removed undefined `setDocOpen(false)` calls and unused imports/refs (**verified via static check + `vite build`, live click check pending**).
- **0.5 Phone Validation Parity (`src/utils/phoneValidator.js`, `testFlow.js`):** Aligned frontend and backend trimming/country-code behavior (`testFlow.js` **105/105 passed**).

### Phase 1 — Critical Security Remediation & Automatic Customer Authentication *(Implemented & Offline HTTP/Unit Verified — Atlas Index Migration & Live E2E Verification Pending)*
- **1.1 Automatic Passwordless Customer Auth & Mobile OTP Login (`auth.service.js`, `verification.service.js`, `User.js`, `VisaApplicationPage.jsx`, `LoginPage.jsx`):** Verifying checkout OTP automatically logs in existing verified-phone customers or provisions passwordless accounts, establishes `HttpOnly` refresh + JWT sessions, prevents silent merges/overwrites, and supports returning **Continue with OTP** sign-in.
- **1.2–1.5 Application Ownership, Temporary Upload Sessions, R2 & Payment Hardening (`application.*`, `document.*`, `payment.*`, `passportOcr.service.js`, `app.js`, `routes/index.js`):** Removed `/api/create-order` and `/api/verify-payment` (and `/api/v1/*` aliases + `standardPayment.controller.js` + `RazorpayCheckoutButton.jsx`), sealed guest IDORs (`GET /:idOrRef`), `DRAFT` OTP bypass, foreign `applicationId` overwrite, `/actions` & `/feedback` IDORs, `previousStorageKey` R2 arbitrary delete, and strict magic-byte checks via SHA-256 temporary `uploadSessionToken`s.
- **1.6–1.7 Visa Delivery Gate & OTP Hardening (`document.service.js`, `document.controller.js`, `sanitize.js`, `sms.service.js`):** Enforced actual issuance + `servicePaymentStatus === 'SUCCESS'` (or authoritative zero-fee `NO_PAYMENT_REQUIRED`) across every document/serialization path, fixed `storageService` stream import, removed `/verification/status` token disclosure, atomic OTP transitions, and disabled production SMS simulation fallback.

### Phase 1 Remaining Deployment / Phase 2 Prerequisites
1. *(Fixed in Phase 0, pending browser confirmation)* **Admin Token Routing & Logout (`apiClient.js`, `AdminLayout.jsx`):** Admin sessions now pass explicit `authContext: 'admin'` across shared endpoints and call `POST /auth/logout`; migrating admin token out of `localStorage` remains in Phase 3.
2. *(Resolved in Phase 1)* **Unauthenticated `/api/create-order` & `/api/verify-payment` Removed (`app.js`, `routes/index.js`, `standardPayment.controller.js`, `RazorpayCheckoutButton.jsx`).**
3. *(Resolved in Phase 1 code + offline HTTP suite; DB index migration pending)* **Guest IDOR, Overwrite, Arbitrary R2 Delete & `/verification/status` Token Leak Sealed.** Next step before deploy: apply documented sparse `email` & partial unique verified-`phone` indexes on Atlas.
4. **Fix `ContactPage` Form & Tablet Header (`ContactPage.jsx`, `Header.jsx`):** *(Note: `VisaFilterBar` `setDocOpen` crash and `AccountPage` reload race were fixed in Phase 0; verify in live browser.)* Wire `ContactPage` form to backend contact/email endpoint; fix `Header.jsx` `768–1023px` nav visibility and `DestinationSection` `<Link to="/visa">`. *Acceptance:* Contact form persists/sends inquiry; tablet header shows nav.
5. **Remove `"Use sample"` Prod Helpers (`VisaApplicationPage.jsx`):** *(Note: `phoneValidator.js` FE/BE parity resolved in Phase 0, `testFlow.js` **105/105 passed**.)* Gate or remove `"Use sample"` / `"Simulate Instant Phone Upload"` behind `import.meta.env.DEV`. *Acceptance:* Production bundle contains zero mock-upload UI buttons.

### Phase 2 — Complete Core Business Functionality
6. **Complete Visa Issuance & End-to-End Visa PDF Download (`AdminApplicationsPage.jsx`, `AccountPage.jsx`, `document.service.js`, `sanitize.js`):** Complexity: High. Deps: Phase 1. Add Visa PDF upload + `docNumber`/`validUntil`/`entryType` inputs to `AdminApplicationsPage.jsx`; fix `document.controller.js:64` missing `storageService` import; enforce `servicePaymentStatus === 'SUCCESS'` across **all** document read/URL/stream paths; replace `AccountPage.jsx:1973` `alert()` with real authenticated download; replace fake Action Required modal with real file upload; fix `ACTION_REQUIRED` vs `NEEDS_REUPLOAD` & `REQUIRED_ACTION` enums. *Acceptance:* Admin uploads visa PDF -> Customer pays Stage 2 Service Fee -> Customer downloads real R2 PDF; unpaid downloads return 403 on every endpoint.
7. **Handle Zero-Fee Stages & Multi-Traveller Document Persistence (`payment.service.js`, `VisaApplicationPage.jsx`, `Application.js`):** Complexity: Medium. Deps: #6. Auto-mark stage `SUCCESS` (no Razorpay order) when `totalGovernmentFee === 0` or `totalServiceFee === 0`; map and persist documents for all travellers (not just `travellers[0]`); add `previousVisaRefusalReason` UI validation and allow editing OCR-populated names. *Acceptance:* 0-fee visas succeed; multi-traveller docs appear in Admin.
8. **Complete Documentation Services Checkout, Admin Request Queue & Customer Tracking (`DocumentationApplyPlaceholderPage.jsx`, `AdminDocumentationPage.jsx`, `AccountPage.jsx`, `documentationRequest.service.js`, `DocumentationDetailPage.jsx`, `DocumentationPage.jsx`):** Complexity: High. Deps: Razorpay pattern. Add Razorpay payment stage to Documentation orders (including IEC `governmentFee + serviceFee = ₹1,999` computed server-side); build request management tab in `AdminDocumentationPage.jsx`; add Documentation Requests tab in `AccountPage.jsx`; fix `DocumentationPage` style map & `DocumentationDetailPage` ITR filter; allow `/documents/:id` access for `DOCUMENTATION` docs. *Acceptance:* Customer pays & tracks all 5 doc services; Admin processes requests & downloads uploaded files.
9. **Complete Dummy Flight Tickets Catalog/Payment & Decide on Dummy Hotel Scope (`DummyTicketsPage.jsx`, `dummyTicketRequest.service.js`):** Complexity: Medium. Deps: Razorpay pattern. Fetch real `DummyTicketService` packages (including Multi-City ₹899) & compute price server-side; add Razorpay checkout; fix `Book Another` reset; build or remove Dummy Hotel references. *Acceptance:* Dummy ticket orders use DB prices and require verified payment.
10. **Customer Notifications & Admin Operational Modules (`email.service.js`, `sms.service.js`, `AdminApplicationsPage.jsx`):** Complexity: High. Deps: Live SMS/Email providers. Trigger real email/SMS notifications on application submission, action required, visa issuance (`Pay Service Fee`), and Stage 2 completion; build Admin Customer Management view and wire `AdminCountriesPage` or remove orphan.

### Phase 3 — Security Hardening
11. **Move Admin Tokens to In-Memory & Hash Refresh Tokens (`apiClient.js`, `AdminLayout.jsx`, `RefreshToken.js`, `auth.service.js`):** Complexity: Medium. Deps: #1. Eliminate `localStorage` admin tokens; store SHA-256 hash of refresh tokens in MongoDB; add `X-Requested-With` header check on `/auth/refresh`.
12. **Lock Down Diagnostics, Upload DoS, RBAC & Dependency CVEs (`health.controller.js`, `upload.middleware.js`, `rateLimiter.middleware.js`, `application.service.js`, `package.json`):** Complexity: Medium. Deps: None. Gate `/health/ocr-diagnostics` to Admin; add `uploadLimiter` (10/15m) & lower Multer limit to `10 MB`; fix `isCustomer` RBAC negation; escape regex in `documentationRequest.service.js`; redact OTP/reset logs; upgrade vulnerable npm packages (`mongoose`, `react-router-dom`, replace `xlsx`).

### Phase 4 — Performance and Scalability
13. **Database Index Synchronization & Cleanup (`initIndexes.js`, models):** Complexity: Low. Sync all 14 models in `initIndexes.js`; add missing compound indexes; make `VerificationCode` `{target, type}` unique; add R2 orphaned-file cleanup job & `deleteApplication` OCR-key cleanup.
14. **Frontend Bundle & Asset Optimization (`App.jsx`, `src/assets`, `public/`):** Complexity: Medium. Add `React.lazy()` code-splitting (target `<300 KB` initial chunk); compress `hero-bg.png` (2 MB -> WebP `<200 KB`) & mascot; remove 33 unused shims and 7 unused components.
15. **Distributed Rate Limiting & Caching (Redis, optional for >1 instance):** Complexity: Medium. Move rate limiters / OCR queue out of single-node memory before horizontal scaling.

### Phase 5 — Production Readiness
16. **Configure Live Providers, Real SMTP/Resend, Env Validation & CI/CD (`environment.js`, `email.service.js`, Render/Vercel):** Complexity: Medium. Provision `RESEND_API_KEY` (or implement real `nodemailer`), `TWILIO_*`/`FAST2SMS_API_KEY`, `VITE_RAZORPAY_KEY_ID` in `.env.production`, verify R2 public access disabled, configure Razorpay webhook URL (`https://mrvisa.onrender.com/api/v1/payments/webhook`), enable Sentry/observability & Atlas automated backups, add GitHub Actions CI (`oxlint`, `vite build`, unit tests), and run live `rzp_test_*` E2E verification before switching to `rzp_live_*` post-business registration.

### Phase 6 — Future Improvements
17. **Granular RBAC UI (`SUPER_ADMIN`, `VISA_OPERATOR`, `FINANCE`, `SUPPORT`), Admin Reports/CSV Exports, Automated Refund Workflows (`PAYMENT_STATUS.REFUNDED`), Dummy Hotel Booking Module, and Playwright E2E Test Suite.**

---

## 15. Final Handover Summary

1. **What Has Been Completed So Far:**
   - Core React 19 + Vite frontend and Express 4 + MongoDB + Cloudflare R2 backend architecture with 14 Mongoose models and Excel-seeded visa catalog.
   - Customer auth (email/password + bcryptjs 12, Google OAuth via `google-auth-library`, in-memory JWT + HttpOnly refresh cookie rotation with replay detection, password reset & email verify flows).
   - Passport-first OCR (`@arcships/light-ocr`, ICAO 9303 MRZ, 2-page PDF OCR, 512 MB RAM concurrency lock) and heuristic passport photo validation (`sharp`).
   - Dynamic admin-configurable Visa & Documentation requirements (`RequirementsBuilder` with 8 field types, conditional rules, required/optional toggles) and Dummy Flight Ticket catalog/requests.
   - Local uncommitted two-stage Razorpay integration (`GOVERNMENT_FEE` upfront, `SERVICE_FEE` post-issuance), strict CORS allowlist fix, and guest `/auth/refresh` 401 suppression.

2. **What Is Currently Working (Verified in Current Code / Safe Checks):**
   - **Live MongoDB Atlas Online Index Migration Completed (`DATABASE MIGRATION COMPLETE — READY FOR PHASE 2 DEVELOPMENT`):** Non-destructive migration (`node backend/src/scripts/migratePhase1Indexes.js --execute --accept-online-index-risk --expected-db=test`) created & verified all 6 Phase 1/1.1 indexes zero-gap (`email_unique_sparse_v2` verified before dropping `email_1`, `canonicalPhone_1`, `customer_1_checkoutSessionId_1`, `target_1_type_1_lastSentAt_-1`, `target_1_type_1_purpose_1_checkoutSessionId_1`, and `stagingSessionHash_1_checkoutSessionId_1_application_1_isDeleted_1`) with `0` modified/deleted documents (`users: 10`, `applications: 0`, `documents: 9`, `verificationcodes: 0`, `payments: 87`), and post-migration dry-run confirmed `6 / 6 NO_OP`.
   - `oxlint` passes with `0 errors` (`255` warnings across `246` files); `vite build` succeeds cleanly (`1.34s`, `1,965` modules).
   - Strict CORS allowlist (`verifyCorsSecurity.js` **25/25 passed**).
   - Validation suite (`testFlow.js` **105/105 passed**, fixed in Phase 0).
   - Phase 0 regression suite (`verifyPhase0Regressions.js` **39/39 passed** under mocked `fetch`/`localStorage`/`window`).
   - Phase 1 & 1.1 security & migration verification suite (`verifyPhase1Security.js` **62/62 passed** against Express `createApp()` with mocked Mongoose/R2/SMS/Razorpay and `readyState === 0`).
   - Public country/visa catalog browsing, Country Detail dynamic fee calculation, Visa Application multi-step form/review/OTP trigger (in dev simulation), Admin Visa & Fee CRUD, and R2 presigned preview/download.
   - *(Note: Live browser E2E verification, Razorpay Test Mode checkout E2E, live SMS/Email provider keys, and Render/Vercel deployment of the updated codebase remain pending before production traffic.)*

3. **What Is Implemented But Not Verified:**
   - Uncommitted Stage 1 (`VisaApplicationPage.jsx`) & Stage 2 (`AccountPage.jsx`) Razorpay Checkout flows against live Razorpay Test Mode (`rzp_test_*`) and webhook delivery in a real browser.
   - Uncommitted Admin dual-fee (`Gov`/`Srv`) tracking UI in `AdminApplicationsPage.jsx`.
   - `AdminDummyTicketsPage.jsx` request management workflow.
   - Passport photo validation & PDF OCR end-to-end against live R2 (`nimufly-documents`) and Atlas (test scripts skipped to avoid mutating Atlas/R2).
   - Google Sign-In in local dev (`.env` has placeholder `VITE_GOOGLE_CLIENT_ID`), Forgot/Reset Password, and Email Verification delivery.

4. **What Is Currently Broken *(Post-Phase 0 Update)*:**
   - **Customer Visa PDF download (`AccountPage.jsx`):** Hardcoded `alert()` placeholder; **Admin Visa Issuance** has no PDF upload or `visaDetails` UI.
   - **Action Required document re-upload modal (`AccountPage.jsx`):** No file input; fakes upload locally.
   - **Contact form (`ContactPage.jsx`):** `"Ask a Question"` drops submissions (no API/email).
   - **Admin Documentation Request Management (`AdminDocumentationPage.jsx`):** Zero UI for customer requests.
   - **Zero-fee visa stages (`payment.service.js`):** HTTP 400 error if `governmentFee` or `serviceFee` is `0`.
   - *(Resolved in Phase 0, mocked/static verified, browser confirmation pending:)* Admin token-routing regression (`apiClient.js` + `AdminLayout.jsx`), `AccountPage` reload race, `VisaFilterBar` `setDocOpen` crash, and `phoneValidator.js` FE/BE parity (`testFlow.js` now **105/105**).

5. **What Remains Incomplete:**
   - Payment integration & request tracking for all 5 Documentation Services and Dummy Flight Tickets.
   - Dummy Hotel Booking service (`NOT IMPLEMENTED`), Travel Support page (`ContactPage` alias), Admin Customer Management, Admin Notifications, Admin Reports/Analytics, and automated Refunds.
   - Security hardening: Guest IDOR (`GET /applications/:idOrRef`), `POST /applications` overwrite/OTP bypass, arbitrary `previousStorageKey` R2 delete, unauthenticated `/api/create-order`, visa download payment-gate bypasses, `Admin` `localStorage` tokens, plaintext `RefreshToken` DB storage, public `/health/ocr-diagnostics`, live SMS/Email provider setup, and npm CVEs.

6. **Where Development Was Last Left Off:**
   - Uncommitted debugging/implementation of the **Two-Stage Razorpay Checkout & Local Checkout Fixes** (`VisaApplicationPage.jsx`, `AccountPage.jsx`, `payment.service.js`, `AdminApplicationsPage.jsx`, `security.middleware.js`, `apiClient.js`, plus `standardPayment.controller.js` / `RazorpayCheckoutButton.jsx` and 6 `verify*.js` scripts), leaving **32 modified and 10 untracked files** uncommitted on `main` (`c9106e4`).

7. **Exact Next Task That Should Be Completed:**
   - **Step 1 (Immediate):** Review, clean up, and commit/stabilize the uncommitted working tree — specifically: (a) remove the unauthenticated `/api/create-order`, `/api/verify-payment`, `standardPayment.controller.js`, and unused `RazorpayCheckoutButton.jsx`; (b) fix the `apiClient.js:144-146` + `AdminLayout.jsx` token-routing regression; (c) resolve the `backend/src/utils/phoneValidator.js` vs `src/utils/phoneValidator.js` mismatch so `testFlow.js` passes 101/101; and (d) close the 3 P0 access-control holes (`POST /applications` overwrite, `GET /applications/:idOrRef` guest PII IDOR, and `previousStorageKey` arbitrary R2 deletion) before committing or testing against staging.

8. **Environment Readiness Assessment:**
   - **Local Testing:** **READY WITH CAUTION** — Frontend builds (`vite build`), linting passes (`oxlint`), CORS suite passes (`25/25`), and SMS works in simulation mode; **however**, fix `AdminLayout`/`apiClient` token routing, `VisaFilterBar` `setDocOpen`, and `phoneValidator.js` first, and point `backend/.env` to a dedicated local/dev MongoDB & R2 bucket instead of shared Atlas/prod R2.
   - **Staging:** **NOT READY** — Must first commit the local two-stage payment & CORS fixes, close P0 IDOR/R2-delete/unauthenticated-payment vulnerabilities, fix Visa PDF upload/download, and add `VITE_RAZORPAY_KEY_ID` to `.env.production`.
   - **Production:** **STRICTLY NOT READY (NO-GO)** — Blocked by P0 security vulnerabilities, broken visa issuance/download, unconfigured SMS (`TWILIO_*`/`FAST2SMS_*`) and Email (`RESEND_API_KEY`), unhashed DB refresh tokens, `localStorage` admin tokens, missing DB index sync on 6 collections, and pending business registration / Razorpay Live Mode activation.

9. **Prioritized Continuing-Development Checklist *(Updated Dec 11, 2026 Post-Phase 5.1)*:**
   - [x] **(Phase 0–1.1)** Remove `/api/create-order`, `/api/verify-payment`, `standardPayment.controller.js`, and `RazorpayCheckoutButton.jsx`. *(Offline-verified 62/62)*
   - [x] **(Phase 0)** Fix `apiClient.js` + `AdminLayout.jsx` admin token routing, `VisaFilterBar` `setDocOpen`, `AccountPage` reload race, and `phoneValidator.js` FE/BE parity. *(Offline-verified 39/39 & 105/105)*
   - [x] **(Phase 1–1.1 & Migration)** Close P0 security holes: guest IDOR (`MV-XXXXXX`), `POST /applications` overwrite/OTP bypass, `previousStorageKey` R2 delete, `actions`/`feedback` ownership, `/verification/status` token leak, visa download payment-gate bypasses, and execute live online MongoDB Atlas index migration (`6/6`). *(Atlas indexes migrated; 62/62 offline)*
   - [x] **(Phase 2)** Build Admin Visa PDF upload (`ISSUED_VISA` + `visaDetails` + `issuances[]`) + real gated Customer E-Visa PDF download + real Action Required multi-request file re-upload + ₹0 `NO_PAYMENT_REQUIRED` fee stages + multi-traveller (`1..8` / shared / conditional) doc persistence & server validation + editable OCR names. *(Offline-verified 26/26 in `verifyPhase2VisaWorkflow.js`)*
   - [x] **(Phase 3)** Wire authoritative `pricingService` + mid-checkout `PRICE_CHANGED` guard, fix IEC `₹500 + ₹1,499` & ITR/slug bugs, wire OTP + Razorpay checkout + corrections + deliverable PDFs for Documentation & Multi-City Flight Reservations, add gated Hotel config (`/admin/hotel`), wire `ContactPage` support backend (`/admin/support`), and unify `AccountPage.jsx` orders. *(Offline-verified 40/40 in `verifyPhase3BusinessServices.js`)*
   - [x] **(Phase 4 Security Hardening)** Enforce centralized `paymentPolicy.js` zero-fee & payment gates, gateway timeout reconciliation & `/payments/reconcile`, webhook dedupe & `rawBody` checks, SHA-256 `RefreshToken.tokenHash` + replay `tokensInvalidatedAt`, memory-only Admin JWT + `adminRefreshToken` cookie, strict JWT/CSRF/CSP/NoSQL/prototype/logger guards, `ADMIN`-locked `/health/ocr-diagnostics`, pre-Sharp XSS payload screening + R2 rollback, `/privacy` + `/terms` pages, `npm audit fix` (FE `0` vulns; BE `7->3`), and hardened `vercel.json` + Dockerfiles. *(Offline-verified 26/26 in `verifyPhase4SecurityHardening.js`)*
   - [x] **(Phase 5 Performance, Scalability & Security Closure)** Implement `lazyWithRetry` code splitting (`1,204.74 -> 413.08 kB` / `121.60 kB` gzip entry across `61` chunks), WebP Hero (`-93%`/`-97.5%`) & static assets, tablet `lg:hidden` nav + `<Link>`, bounded `publicCache`, `.lean()` + compact search, gzip responses, `X-Request-Id` + `GET /admin/metrics`, `8s` external timeouts, `25s` timeout recovery, DB-backed payment evidence verification (`7` invariants), fail-closed uncertain Razorpay reconciliation, per-record salted OTP HMAC + fencing, concurrent refresh coalescing, `xlsx` & `razorpay` removal, and Stages A/B/C cutover migration script. *(Offline-verified 15/15 in `verifyPhase5Performance.js`)*
   - [x] **(Phase 5.1 Stability, Security Closure & Performance Corrections)** Isolate ONNX OCR into spawned `ocrWorker.js`, fix BREACH/blocking sync compression to async L3 public-only, upgrade to `mongoose@9.13.4` (`0` FE & BE CVEs), harden `/payments/reconcile`, OTP/FE/cache race guards, Stage C pre-drop checks, and `Header.jsx` `1024px` overflow fix. *(Offline & CDP verified 353/353)*
   - [x] **(Phase 6A Pre-Deployment Readiness & Integration Prep)** Create backup + [NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md) + [NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md); pass `360/360` across 11 suites.
   - [x] **(Phase 6B Approved Atlas Migration Stage A & B + Linux 512 MB OCR Verification + Phase 6C.1 Frontend Audit & Polish)** Completed Atlas Stages A & B (`16` indexes + `3` collections + `token_unique_sparse_v2` online swap; `Stage C` deferred post-deploy); verified Linux Ubuntu 24.04 / Node 22 512 MB container OCR stability (`367.89 MB` peak, `0` OOMs across Scenarios A–M; `ENABLE_PASSPORT_OCR=false` default retained); completed Phase 6C.1 frontend audit & UI/UX polish across customer and admin portals (**`368/368`** across 12 canonical suites + **`36/36`** multi-route Chrome CDP checks, `148/148` backend syntax checks, `oxlint` `0` err / `249` warn, `vite build` `3.74s`).
   - [ ] **(Staging, Cutover & Launch — OWNER UI REVIEW + PHASE 6C GATE 3–6 PENDING USER APPROVAL)** Owner visual review of Phase 6C.1 local UI -> finalize commit manifest -> verify Render/Vercel dashboard envs -> Gate 3 Commit/Deploy (`ENABLE_PASSPORT_OCR=false` initially + `VITE_RAZORPAY_KEY_ID` on Vercel + `nimufly.vercel.app` CORS) -> Gate 4 live test-mode OTP/Resend/Razorpay/R2/OAuth/flight `pricingUnit` verification -> Gate 5 Atlas `Stage C` -> Gate 6 legal/live payment sign-off.
