# NIMUFLY — PHASE 6C.1 FRONTEND AUDIT, GENERAL CORRECTIONS & UI/UX POLISH REPORT

**Date:** December 13, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa`  
**Git Branch / HEAD:** `main` @ `c9106e4d80bc47898ab70a4401d212e53ebe204c` *(all edits local and uncommitted; nothing staged, committed, pushed, or deployed)*  
**Pre-Phase Sanitized Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6c1_backup_20261213_152030` (`332` files, `LEAKS=0`, excludes `.git`, `node_modules`, `dist`, `uploads`, `.env*`, logs)  
**Outcome:** **PHASE 6C.1 COMPLETE — READY FOR OWNER DESIGN REVIEW**

---

## 1. Executive Summary

Phase 6C.1 audited every customer-facing and administrator-facing route across NimuFly (`17` customer/auth/legal routes and `8` admin routes) using both source inspection and live rendered headless Chrome (`Chrome/159.0.8154.58`) via Chrome DevTools Protocol (`CDP`) across viewports from **`320px` to `1440px`**.

Before remediation, live browser rendering and flow inspection surfaced concrete correctness, UX, accessibility, and copy issues—including contradictory two-stage payment copy on mobile/desktop visa detail pages, missing post-issuance service-fee action alerts in the Customer Account summary KPI, an asynchronous manual-skip race condition in passport OCR, missing header/pricing context on Dummy Tickets, truncated destination cards at `1024px` (`lg:grid-cols-6`), `13` native `window.alert()` calls across Admin consoles, clipped Admin top navigation tabs at `768px` (`admin_apps_768.png`) and horizontal overflow (`+35px`) at `1024px`, and dead mock modal code inside [CountryDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/CountryDetailPage.jsx).

All **P0**, **P1**, and straightforward **P2** fixes were implemented while strictly preserving NimuFly's existing visual identity (`#082B61` / `#0B2A63` / `#1479F5` / `#2563EB`), mascot, two-stage payment contract, Cloudflare R2 storage isolation, and `ENABLE_PASSPORT_OCR=false` production default.

---

## 2. Severity-Classified Findings & Applied Fixes

### P0 — Critical Functional & Financial Clarity Fixes
1. **Two-Stage Payment Contradiction & Dead Express Modal ([CountryDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/CountryDetailPage.jsx)):**
   - **Before:** Inline banner stated *"Settle fees only after visa is approved"* while the mobile sticky bar showed *"Total Payable ₹5,500"* upfront, plus dead legacy modal code contained a hardcoded `'MRV-...-2026-9812'` submission placeholder.
   - **After:** Clarified inline banner copy (*"Apply with government fee upfront • Pay NimuFly service fee only after your visa is issued"*), updated mobile sticky bar to show **`Due Now (Gov Fee) ₹4,500 (+ ₹1,000 on issuance)`**, and removed the dead legacy modal code completely.
2. **Customer Account `Action Needed` KPI Under-Counting ([AccountPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/AccountPage.jsx)):**
   - **Before:** Excluded `VISA_ISSUED` applications awaiting Stage-2 `SERVICE_FEE` payment (`servicePaymentStatus === 'PENDING'`), `REQUIRED_ACTION.UPLOAD_DOCUMENT`, and `REQUIRED_ACTION.PAY_SERVICE_FEE`.
   - **After:** KPI accurately counts action-required document/photo requests plus `VISA_ISSUED` / `COMPLETED` orders with pending post-issuance NimuFly service fees (verified via CDP DOM assertion: `actionNeededVal = "2"`).
3. **Passport OCR Manual-Skip Async Race & Degraded Notice ([VisaApplicationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx)):**
   - **Before:** Clicking *"Enter details manually"* while an OCR request was in flight did not invalidate stale responses, allowing late OCR completion to overwrite user input or jump steps; furthermore, `ocrUnavailable` notices (`type: 'ocr_unavailable'`) were saved in state but never rendered inside `passport_review`.
   - **After:** Added monotonic `ocrRunIdRef` sequence fencing across front/back uploads and skip handlers (preserving staged R2 uploads silently if completed late while blocking stale field overwrites and step jumps), added clear 10–20s scanning guidance, and rendered an amber informational banner inside `passport_review` whenever automatic scanning is paused/degraded.

### P1 — High Usability, Responsive & Service Fixes
4. **Homepage Popular Cards Grid & `1024px` Truncation ([DestinationSection.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/visa/DestinationSection.jsx), [DestinationCard.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/visa/DestinationCard.jsx)):**
   - **Before:** Sliced to `.slice(0, 5)` inside `lg:grid-cols-6`, leaving an empty 6th column on desktop and truncating country titles (`DUBAI...`, `THAIL...`) at `1024px`; displayed unverified *"High Approval Rate"* badges on clickable `<div>` elements.
   - **After:** Switched to `.slice(0, 6)` inside `grid-cols-2 sm:grid-cols-3 xl:grid-cols-6` (2×3 mobile, 3×2 tablet/`1024px`, balanced 6-across on `1280px+` desktop), converted cards to semantic `<Link>` components with image fallbacks, and replaced *"High Approval Rate"* with *"Online Guided Process"*.
5. **Multi-Visa Tier Switcher & Claim Hygiene ([CountryDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/CountryDetailPage.jsx), [visaService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/visaService.js)):**
   - **Before:** Secondary visa options (e.g., UAE 60-day multi-entry) were invisible when landing on `/visa/:country`; contained unsupported claims (*"guarantee zero rejection"*, *"expedited priority queue"*, *"24/7 WhatsApp & SMS"*, *"Visa Approved!"*, *"AI selfie formatting"*, *"Guaranteed delivery window"* default).
   - **After:** Loaded all active `countryVisas` for the destination and added interactive visa option pills in the hero, replaced `'Guaranteed delivery window'` fallback with honest authority-timeline phrasing, updated *"Visa Approved!"* -> *"Visa Issued!"*, and removed unverified AI/rejection/WhatsApp claims.
6. **Visa Catalog Numeric Sorting, Filter Clarity & Card Accessibility ([VisaCard.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/visa/VisaCard.jsx), [VisaPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaPage.jsx), [VisaFilterBar.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/visa/VisaFilterBar.jsx)):**
   - Replaced clickable `<div>` cards with semantic `<Link>`, fixed numeric sorting (`governmentFee + serviceFee`), added broken-image fallback and `'See details'` fallback instead of hardcoded `'From ₹999'`, removed static mock `item.count` labels next to visa types, and bounded dropdown widths to `max-w-[calc(100vw-2rem)]`.
7. **Dummy Tickets Missing `<h1>` & Package Intro ([DummyTicketsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DummyTicketsPage.jsx)):**
   - Added a centered `<h1>Flight Reservation & Dummy Tickets</h1>` header with service description, interactive active package pills, estimated delivery window, and live quote callout above the `Personal Details` form.
8. **Admin Header Clipping at `768px` & `1024px`, 5-Card KPI Grid, and Removal of `13` Browser `alert()` Calls ([AdminLayout.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminLayout.jsx), [AdminApplicationsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminApplicationsPage.jsx), [AdminVisasPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminVisasPage.jsx), [AdminCountriesPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminCountriesPage.jsx), [AdminDummyTicketsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminDummyTicketsPage.jsx)):**
   - Raised Admin horizontal nav breakpoint to `xl:flex` (`xl:hidden` drawer below `1280px`), eliminating the clipped nav bar at `768px` and `+35px` overflow at `1024px` (`overflowPx` now `0` across `360px`, `768px`, `1024px`, `1440px`), and added a *"Return to Customer Storefront"* link in the admin sign-in modal.
   - Updated Applications KPI summary grid to `grid-cols-2 sm:grid-cols-3 lg:grid-cols-5` so all 5 cards form one clean desktop row without an orphan second row.
   - Replaced all **`13`** native `window.alert()` calls across Admin Visas (`4`), Admin Countries (`4`), and Admin Dummy Tickets (`5`) with accessible dismissible `role="alert"` banners (confirmed `0` `alert(` calls remaining across `src/`).

### P2 — Polish, Accessibility, Semantics & Clean-Up
9. **Global CSS, Head Metadata, Hero Contrast & Navigation Accessibility ([index.html](file:///c:/Users/Acer/Desktop/MRVisa/index.html), [index.css](file:///c:/Users/Acer/Desktop/MRVisa/src/index.css), [Header.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Header.jsx), [Hero.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Hero.jsx), [TravelDatePicker.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/TravelDatePicker.jsx), [Footer.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Footer.jsx), [FloatingBottomNav.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/FloatingBottomNav.jsx)):**
   - Added `@media (prefers-reduced-motion: reduce)`, uniform `:focus-visible` ring styles, and `.no-scrollbar` utilities in [index.css](file:///c:/Users/Acer/Desktop/MRVisa/src/index.css); added OpenGraph/theme-color metadata in [index.html](file:///c:/Users/Acer/Desktop/MRVisa/index.html).
   - Converted `TravelDatePicker` trigger from clickable `<div>` to accessible `<button type="button" aria-expanded>` labeled *"Intended Travel Date:"* and bounded calendar width on mobile.
   - Strengthened Hero mobile white gradient scrim so text over artwork stays high-contrast at `320px–360px`; widened desktop search input cleanly (`w-28 xl:w-40`, `"Search visas..."`), added `Escape` close + scrollable height guard (`max-h-[calc(100vh-88px)]`) + `aria-expanded` on Header mobile drawer.
   - Added `Documentation` and `Dummy Tickets` links, improved contrast (`#5D7190` / `text-slate-600`), and added bottom clearance (`pb-24`) to [Footer.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/Footer.jsx) so `FloatingBottomNav` never covers footer text; added `/dummy-ticket` active matching and `inert` + `aria-hidden` when hidden on [FloatingBottomNav.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/components/common/FloatingBottomNav.jsx).
10. **Vendor Wording Removal ([DocumentationApplyPlaceholderPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationApplyPlaceholderPage.jsx)):**
    - Replaced customer-facing `"Cloudflare R2"` infrastructure wording with `"Private Encrypted Storage"` / `"Uploading securely..."`.

---

## 3. Untouched Legacy & Postponed Items (Explicitly Documented)

- **Legacy Root Component/Page Shims Preserved Untouched:** `src/pages/*.jsx` (`14` files) and `src/components/*.jsx` (`19` files, e.g., `VisaSearch.jsx`, old top-level shims) are unimported by `App.jsx` (`src/pages/customer/*`, `src/pages/admin/*`, `src/pages/auth/*`). Left untouched for explicit cleanup approval after owner review.
- **Admin Sub-Modules Deferred by Prior Roadmap:** Dedicated Admin Customer directory, Admin Notification center, and Admin Analytics/Reports views remain out of scope for Phase 6C.1 and unimplemented.
- **Custom Owner Design Preferences:** No subjective branding, layout theme, color palette (`#082B61` / `#0B2A63` / `#1479F5`), or personalized visual redesign was performed ahead of owner review.
- **Postponed Product Filters:** Arrival Card and Travel-date catalog availability filters remain postponed; `TravelDatePicker` is clearly labeled as `"Intended Travel Date:"`.

---

## 4. Verification Evidence (Run After Final Source Edit)

| Check / Suite | Scope | Result | Exact Evidence |
|---|---|---|---|
| **Frontend Lint (`npm run lint`)** | `280` files (`oxlint`) | **PASS** | `0` errors, `249` warnings (`1.6s`) |
| **Frontend Production Build (`npm run build`)** | `1971` modules (`vite build`) | **PASS** | Built in `3.74s`; entry `413.89 kB` (`121.86 kB` gzip) |
| **Working-Tree Whitespace (`git diff --check`)** | Complete working tree | **PASS** | Exit `0` (clean) |
| **Backend Syntax Checks (`node --check`)** | `148` files under `backend/src/` | **PASS** | `SYNTAX_FILES=148`, `SYNTAX_ERRORS=0` |
| **Static Alert Scan** | All `src/**/*.js*` | **PASS** | `0` browser `alert(` calls remaining |
| **Chrome CDP Phase 5.1 Suite (`verifyBrowserPhase51.js`)** | `Chrome/159.0.8154.58` on `dist/` | **PASS** | **`5 Passed / 0 Failed`** (`1440`/`1024`/`1023`/`768`/`390` `0` overflow, `0` console/page errors) |
| **Chrome CDP Phase 6C.1 Multi-Route Audit (`auditPhase6c1Browser.mjs`)** | `36` route/viewport snapshots across customer, auth, legal, & admin (`320px–1440px`) | **PASS** | `errs: []`, `brokenImgs: []`, `overflowPx <= 0` on all 36 checks; `homePopularCount=6`, `uaeVisaOptions=2`, `actionNeededVal="2"` |
| **Phase 0 Regressions (`verifyPhase0Regressions.js`)** | Offline mocked suite | **PASS** | `39 PASSED, 0 FAILED` |
| **Phase 1–1.1 Security (`verifyPhase1Security.js`)** | Offline mocked suite | **PASS** | `62 PASSED, 0 FAILED` |
| **Phase 2 Visa Workflow (`verifyPhase2VisaWorkflow.js`)** | Offline mocked suite | **PASS** | `26 PASSED, 0 FAILED` (`readyState === 0`) |
| **Phase 3 Business Services (`verifyPhase3BusinessServices.js`)** | Offline mocked suite | **PASS** | `40/40 assertions passed` |
| **Phase 4 Security Hardening (`verifyPhase4SecurityHardening.js`)** | Offline mocked suite | **PASS** | `26 Passed / 0 Failed` |
| **Phase 5 Performance (`verifyPhase5Performance.js`)** | Offline mocked suite | **PASS** | `15 Passed / 0 Failed` |
| **Phase 5.1 Stability (`verifyPhase51Stability.js`)** | Offline mocked suite | **PASS** | `10 Passed / 0 Failed` |
| **Phase 6A Readiness (`verifyPhase6AReadiness.js`)** | Offline + Chrome CDP | **PASS** | `7 Passed / 0 Failed` |
| **Phase 6B Migration Readiness (`verifyPhase6BMigrationReadiness.js`)** | Offline mocked suite | **PASS** | `8 passed, 0 failed` (`readyState === 0`) |
| **CORS Security (`verifyCorsSecurity.js`)** | Offline suite | **PASS** | `25 PASSED, 0 FAILED` |
| **FE/BE Validators (`testFlow.js`)** | Offline schema & parity | **PASS** | `105 PASSED, 0 FAILED` |
| **Combined 12-Suite Total** | All 12 active suites | **PASS** | **`368 / 368` passing, `0` failed** |

*(Note: Legacy `verifyStandardRazorpayCheckout.js` is intentionally obsolete (`7/7` HTTP 404 expected because unauthenticated `/api/create-order` & `/api/verify-payment` were removed in Phase 0–1). Live-DB script `verifyTwoStageVisaPaymentModel.js` was intentionally not executed to protect existing Atlas `test` data. Before/after screenshots are preserved outside the repo in the conversation artifact folder `screenshots/before/` and `screenshots/after/`.)*

---

## 5. Local Preview & Owner Review Checklist

A local frontend Vite preview server (`http://127.0.0.1:4173`) built from the updated production `dist/` bundle is started for visual inspection (static UI review; interactive live API calls require starting the separate local/staging backend when ready).

Please review and share any personalized design preferences before Git commit, push, or deployment:
1. Homepage hero layout, search pill, 6 popular destination cards, and Documentation cards (`320px`, `768px`, `1024px`, `1440px`).
2. Destination detail page (`/visa/uae`) multi-visa switcher and upfront Gov Fee vs post-issuance Service Fee messaging.
3. Visa Application wizard (`/visa/.../apply`) and Passport upload / manual fallback UI.
4. Dummy Tickets header/package picker (`/dummy-tickets`) and Documentation application wizard (`/documentation/cover-letter/apply`).
5. Customer Account dashboard (`/account`) KPI accuracy and order history, plus Admin Portal responsive header & inline alerts (`/admin/*`).
