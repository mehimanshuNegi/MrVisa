# NIMUFLY — PROPOSED GIT COMMIT FILE MANIFEST (RECONCILED IN PHASE 6C)

> [!IMPORTANT]
> **DO NOT COMMIT OR PUSH YET:** Git `HEAD` remains `c9106e4d80bc47898ab70a4401d212e53ebe204c` on branch `main`.
> - **Exact Working Tree Counts:** `115` modified tracked files (`M`), `0` deleted tracked files (`D`), `0` renamed tracked files (`R`), `63` untracked files, `0` staged files, and `0` tracked sensitive/secret/credential/xlsx/upload/log files in `git ls-files`.
> - **Static Asset Verification:** `8/8` static image/icon references across `src/` and `index.html` exist on disk (`public/mrvisa-mascot.webp` including favicon, `src/assets/hero-bg.webp`, `src/assets/hero-bg-mobile.webp`, `public/travel-support-hero.webp`, `public/documentation-hero.webp`; `0` missing assets).
> - **Ignore Verification (`.gitignore` & `.dockerignore`):** Confirmed `backend/uploads` (`uploads/`, `backend/uploads/`), `.env*` (`**/.env*`), `*.key`/`*.pem`, `logs/`/`backend/logs/`/`*.log`, `*.sqlite*`/`*.db`, `*.xlsx`, `dist/`, `node_modules/` are excluded from Git tracking and Docker build context; `NIMUFLY_*.md` reports are also excluded from Render's Docker image via `.dockerignore` and kept outside the production commit unless separately approved and sanitized.

---

## 1. Proposed Production Commit Set (`git add` Candidates After Gate 3 Approval — Gate 2 Complete)

### A. Modified Tracked Shell & Frontend Production Source (`115` `M` total includes frontend + backend + config)
- **Root HTML Shell (Modified `M`, included in Phase 6B reconciliation):**
  - `index.html` *(Phase 5 removed global Razorpay `<script>`; Phase 6B corrected meta description wording)*
- **Frontend Core, Security & Pages (`src/` — Modified `M` + New Untracked `src/` files):**
  - `src/App.jsx` (`M`), `src/constants/status.js` (`M`), `src/utils/phoneValidator.js` (`M`)
  - `src/context/AuthContext.jsx` (`M`), `src/context/FilterContext.jsx` (`M`)
  - `src/services/adminService.js` (`M`), `src/services/apiClient.js` (`M`), `src/services/apiConfig.js` (`M`), `src/services/applicationService.js` (`M`), `src/services/authService.js` (`M`), `src/services/countryService.js` (`M`), `src/services/documentService.js` (`M`), `src/services/documentationService.js` (`M`), `src/services/dummyTicketService.js` (`M`), `src/services/hotelService.js` (**New**), `src/services/index.js` (`M`), `src/services/paymentService.js` (**New**), `src/services/supportService.js` (**New**), `src/services/visaService.js` (`M`)
  - `src/components/admin/AdminStatusBadge.jsx` (`M`)
  - `src/components/common/AirportAutocomplete.jsx` (`M`), `src/components/common/Footer.jsx` (`M`), `src/components/common/Header.jsx` (`M`), `src/components/common/Hero.jsx` (`M`)
  - `src/components/visa/DestinationSection.jsx` (`M`), `src/components/visa/PassportPhotoUploadCard.jsx` (`M`), `src/components/visa/VisaFilterBar.jsx` (`M`)
  - `src/pages/admin/AdminApplicationsPage.jsx` (`M`), `src/pages/admin/AdminCountriesPage.jsx` (`M`), `src/pages/admin/AdminDocumentationPage.jsx` (`M`), `src/pages/admin/AdminDummyTicketsPage.jsx` (`M`), `src/pages/admin/AdminHotelPage.jsx` (**New**), `src/pages/admin/AdminLayout.jsx` (`M`), `src/pages/admin/AdminSupportPage.jsx` (**New**), `src/pages/admin/AdminVisasPage.jsx` (`M`)
  - `src/pages/auth/LoginPage.jsx` (`M`), `src/pages/auth/RegisterPage.jsx` (`M`), `src/pages/auth/VerifyEmailPage.jsx` (`M`)
  - `src/pages/customer/AccountPage.jsx` (`M`), `src/pages/customer/ContactPage.jsx` (`M`), `src/pages/customer/CountryDetailPage.jsx` (`M`), `src/pages/customer/DocumentationApplyPlaceholderPage.jsx` (`M`), `src/pages/customer/DocumentationDetailPage.jsx` (`M`), `src/pages/customer/DocumentationPage.jsx` (`M`), `src/pages/customer/DummyTicketsPage.jsx` (`M`), `src/pages/customer/PrivacyPolicyPage.jsx` (**New**), `src/pages/customer/TermsPage.jsx` (**New**), `src/pages/customer/VisaApplicationPage.jsx` (`M`)
- **Optimized Static Media (New Untracked `.webp` Additions):**
  - `public/documentation-hero.webp`, `public/mrvisa-mascot.webp`, `public/travel-support-hero.webp`
  - `src/assets/hero-bg.webp`, `src/assets/hero-bg-mobile.webp`
  - *(Legacy Tracked Media Preserved Unmodified: `public/documentation-hero.jpg`, `public/hero-bg.jpg`, `public/hero-panorama.jpg`, `public/logo.png`, `public/mrvisa-logo-transparent.png`, `public/mrvisa-mascot-raw.png`, `public/mrvisa-mascot.png`, `public/travel-support-hero.jpg`, `src/assets/hero-bg.png`, `src/assets/hero.png` — cleanup deferred until post-cutover verification.)*
- **Backend Core, Workers, Models, Services & Routes (`backend/src/`):**
  - `backend/src/app.js` (`M`), `backend/src/config/database.js` (`M`), `backend/src/config/environment.js` (`M`)
  - `backend/src/constants/paymentPolicy.js` (**New**), `backend/src/constants/statuses.js` (`M`)
  - `backend/src/controllers/admin.controller.js` (`M`), `backend/src/controllers/application.controller.js` (`M`), `backend/src/controllers/auth.controller.js` (`M`), `backend/src/controllers/contact.controller.js` (**New**), `backend/src/controllers/document.controller.js` (`M`), `backend/src/controllers/documentationRequest.controller.js` (`M`), `backend/src/controllers/dummyTicketRequest.controller.js` (`M`), `backend/src/controllers/health.controller.js` (`M`), `backend/src/controllers/hotel.controller.js` (**New**), `backend/src/controllers/payment.controller.js` (`M`), `backend/src/controllers/visa.controller.js` (`M`)
  - `backend/src/middleware/auth.middleware.js` (`M`), `backend/src/middleware/error.middleware.js` (`M`), `backend/src/middleware/rateLimiter.middleware.js` (`M`), `backend/src/middleware/security.middleware.js` (`M`), `backend/src/middleware/upload.middleware.js` (`M`)
  - `backend/src/models/Application.js` (`M`), `backend/src/models/ContactRequest.js` (**New**), `backend/src/models/Document.js` (`M`), `backend/src/models/DocumentationRequest.js` (`M`), `backend/src/models/DocumentationService.js` (`M`), `backend/src/models/DummyTicketRequest.js` (`M`), `backend/src/models/DummyTicketService.js` (`M`), `backend/src/models/HotelRequest.js` (**New**), `backend/src/models/HotelService.js` (**New**), `backend/src/models/Payment.js` (`M`), `backend/src/models/RefreshToken.js` (`M`), `backend/src/models/User.js` (`M`), `backend/src/models/VerificationCode.js` (`M`)
  - `backend/src/routes/admin.routes.js` (`M`), `backend/src/routes/application.routes.js` (`M`), `backend/src/routes/auth.routes.js` (`M`), `backend/src/routes/contact.routes.js` (**New**), `backend/src/routes/document.routes.js` (`M`), `backend/src/routes/documentation.routes.js` (`M`), `backend/src/routes/dummyTicket.routes.js` (`M`), `backend/src/routes/hotel.routes.js` (**New**), `backend/src/routes/index.js` (`M`), `backend/src/routes/payment.routes.js` (`M`), `backend/src/routes/visa.routes.js` (`M`)
  - `backend/src/services/application.service.js` (`M`), `backend/src/services/auth.service.js` (`M`), `backend/src/services/contact.service.js` (**New**), `backend/src/services/country.service.js` (`M`), `backend/src/services/document.service.js` (`M`), `backend/src/services/documentation.service.js` (`M`), `backend/src/services/documentationRequest.service.js` (`M`), `backend/src/services/dummyTicket.service.js` (`M`), `backend/src/services/dummyTicketRequest.service.js` (`M`), `backend/src/services/email.service.js` (`M`), `backend/src/services/hotel.service.js` (**New**), `backend/src/services/passportOcr.service.js` (`M`), `backend/src/services/payment.service.js` (`M`), `backend/src/services/photoValidation.service.js` (`M`), `backend/src/services/pricing.service.js` (**New**), `backend/src/services/sms.service.js` (`M`), `backend/src/services/verification.service.js` (`M`), `backend/src/services/visa.service.js` (`M`)
  - `backend/src/utils/apiError.js` (`M`), `backend/src/utils/logger.js` (`M`), `backend/src/utils/metrics.js` (**New**), `backend/src/utils/pdfConverter.js` (`M`), `backend/src/utils/phoneValidator.js` (`M`), `backend/src/utils/publicCache.js` (**New**), `backend/src/utils/sanitize.js` (`M`)
  - `backend/src/validators/application.validator.js` (`M`), `backend/src/validators/auth.validator.js` (`M`), `backend/src/validators/document.validator.js` (`M`), `backend/src/validators/documentation.validator.js` (`M`), `backend/src/validators/dummyTicket.validator.js` (`M`), `backend/src/validators/payment.validator.js` (`M`), `backend/src/validators/visa.validator.js` (`M`)
  - `backend/src/workers/ocrWorker.js` (**New**)

### B. Required Configuration
- `.gitignore` (`M`), `.dockerignore` (**New**)
- `Dockerfile` (`M`), `backend/Dockerfile` (`M`)
- `render.yaml` (`M`), `vercel.json` (`M`)
- `package.json` (`M`), `backend/package.json` (`M`)

### C. Required Dependency Lockfiles
- `package-lock.json` (`M`), `backend/package-lock.json` (`M`)

### D. Verification, Migration & Operations Tooling *(Recommended to include cleanly; ignored from Docker builds by `.dockerignore`)*
- Operational scripts: `backend/src/scripts/migratePhase1Indexes.js` (**New**), `backend/src/scripts/migratePhase3And4Indexes.js` (**New**), `backend/src/scripts/cleanupStagedUploads.js` (**New**), `backend/src/scripts/seedExcelDatabase.js` (`M`)
- Active verification suites (**12** offline/CDP suites + benchmark):
  - `backend/src/scripts/testFlow.js` (**New**)
  - `backend/src/scripts/verifyCorsSecurity.js` (**New**)
  - `backend/src/scripts/verifyPhase0Regressions.js` (**New**), `verifyPhase1Security.js` (**New**), `verifyPhase2VisaWorkflow.js` (**New**), `verifyPhase3BusinessServices.js` (**New**), `verifyPhase4SecurityHardening.js` (**New**), `verifyPhase5Performance.js` (**New**), `verifyPhase51Stability.js` (**New**), `verifyBrowserPhase51.js` (**New**), `verifyPhase6AReadiness.js` (**New**), `verifyPhase6BMigrationReadiness.js` (**New**)
  - `backend/src/scripts/benchmarkPhase5Performance.js` (**New**)

### E. Internal Project Documentation *(KEEP OUTSIDE PRODUCTION COMMIT unless separately approved & sanitized — `.dockerignore` does NOT hide files pushed to GitHub)*
- `NIMUFLY_MASTER_PROJECT_STATUS_REPORT.md`
- `NIMUFLY_COMPREHENSIVE_SECURITY_AUDIT.md`
- `NIMUFLY_PHASE_0_STABILIZATION_REPORT.md` through `NIMUFLY_PHASE_6C_CONTROLLED_DEPLOYMENT_REPORT.md`
- `NIMUFLY_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md`, `NIMUFLY_PROPOSED_COMMIT_MANIFEST.md`

---

## 2. Tracked Deletions / Renames & Strictly Excluded Files

- **Tracked Deletions (`D`) & Renames (`R`):** `0` deletions and `0` renames in `git diff --name-status HEAD`. Legacy Razorpay removal was handled inside `index.html` and legacy component rewrites in `M` files.
- **Strictly Excluded Secrets, Local Uploads, Datasets & Artifacts (`Git-ignored` — NEVER commit):**
  - `.env`, `.env.production`, `backend/.env` (**contains live secrets — NEVER stage**)
  - `uploads/`, `backend/uploads/` (**contains local uploaded files/PDFs — NEVER stage**)
  - `NimuFly_Visa_Database.xlsx`, `NimuFly_Visa_Database_Government_Fees_Matched.xlsx`
  - `dist/`, `node_modules/`, `backend/node_modules/`, `C:\Users\Acer\Desktop\MRVisa_Backups\...`
- **Obsolete Pre-Phase-0 Untracked Test Scripts *(Excluded from production commit; keep untracked)*:**
  - `backend/src/scripts/verifyGuestAndAuthApplicationFlow.js`, `verifyLocalCheckoutFailuresFix.js`, `verifyPaymentCheckoutIntegration.js`, `verifyStandardRazorpayCheckout.js`, `verifyTwoStageVisaPaymentModel.js`
