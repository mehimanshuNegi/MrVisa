# NimuFly — Phase 3 Report: Additional Business Services, Dynamic Pricing, Payments & Unified Order Management

**Date:** December 9, 2026  
**Repository:** `c:\Users\Acer\Desktop\MRVisa`  
**Git HEAD:** `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`main`, uncommitted local working tree across Phases 0–3; zero commits, pushes, or deployments performed)  
**Pre-Phase 3 Source Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase3_backup_20261209_204753` (`285` files excluding `node_modules`, `.env*`, `dist`, `.git`; `git_status.txt`, `git_diff_head.patch`, `git_head.txt` preserved and verified)

---

## A. Executive Summary

Phase 3 completed full implementation and offline verification of NimuFly's non-visa commercial workflows and shared pricing/payment infrastructure while strictly preserving existing infrastructure constraints (no separate MongoDB Atlas database/cluster, no additional R2 buckets, no live Atlas migrations, no Redis/paid infra, and no modifications to the `87` historical `payments`, `20` legacy `documentationrequests`, or `2` legacy `dummyticketrequests`).

### Key Deliverables Completed Locally
1. **Task 3.1 Read-Only Atlas & Codebase Pricing Audit:** Inspected live Atlas counts and catalogue documents against frontend/backend pricing calculations and identified IEC ₹500 government-fee omission, hardcoded ₹999/₹499 fallbacks, missing `pricingUnit` on `DummyTicketService`, ITR filter mismatch (`req.condition`), slug styling mismatches (`itr`, `import-export`, `msme`), and unconfigured hotel offerings.
2. **Task 3.2 & 3.3 Dynamic Admin Pricing & Authoritative Backend Quote Engine:** Added `backend/src/services/pricing.service.js` (`validateAdminPricingConfig`, `calculateServiceQuote`, `assertQuoteMatchesClientReview`), updated `Visa`, `DocumentationService`, `DummyTicketService`, and `HotelService` pricing schemas/APIs with `AUDIT_ACTIONS.PRICE_UPDATE` logging, immutable `pricingSnapshot` retention on created orders, and `409 PRICE_CHANGED` conflict checks if an admin modifies pricing mid-checkout.
3. **Tasks 3.4–3.7 Complete Documentation Services Pipeline:** Fixed slug icons/mapping (`DocumentationPage.jsx`), fixed ITR/conditional matching (`DocumentationDetailPage.jsx`), added `multi-select`/`checkbox` support, IEC official vs assistance fee breakdown, MSME official-free vs assistance fee disclosure, OTP auto-auth (`CHECKOUT_OTP` + `serviceType: 'DOCUMENTATION'`), R2 staging isolation, Razorpay upfront checkout, Admin orders queue (`AdminDocumentationPage.jsx`), structured correction requests (`ACTION_REQUIRED` -> customer upload -> `IN_REVIEW`), and Admin deliverable `%PDF` upload + gated download.
4. **Tasks 3.8–3.9 Complete Flight Reservation Pipeline:** Removed hardcoded ₹499 fallback from `DummyTicketsPage.jsx` and `dummyTicketRequest.service.js`, enforced explicit `pricingUnit` (`PER_BOOKING` | `PER_PASSENGER`), supported `One Way`, `Return`, and `Multi-City` itineraries with strict 3-letter IATA airport validation, removed unverified `"Live PNR Verifiable"` defaults on new configs, fixed `"Book Another Ticket"` state reset (`fromIata: ''`, `toIata: ''`), added OTP auto-auth (`serviceType: 'DUMMY_TICKET'`) + Razorpay upfront checkout + Admin deliverable `%PDF` upload + corrections, and removed the historical `req.query.email` IDOR on `/requests/my`.
5. **Task 3.10 Configurable Hotel Services (`HotelService` / `HotelRequest` / `/admin/hotel`):** Added backend models, controller, routes, and Admin UI with strict safety gating (`isConfigured: false`, `isActive: false` by default; checkout and activation blocked until an admin explicitly configures pricing & limits). No invented hotel prices or public hotel checkout pages were published.
6. **Task 3.11–3.15 Unified Customer Account, Shared OTP/R2 Isolation, Travel Support & Admin Alignment:** Unified Visas, Documentation Orders, and Flight Reservations inside `AccountPage.jsx` (with Retry Payment, Action Required uploads, and gated deliverable PDF downloads); scoped `CHECKOUT_OTP` by `serviceType` (`$nin` Visa compatibility preserving Phase 1/2 behavior); enforced cross-service/cross-checkout R2 staging claims; built real backend-persisted Travel Support (`POST /api/v1/support/requests`, `ContactPage.jsx`, `AdminSupportPage.jsx`, honest `emailNotificationStatus`); extended `GET /api/v1/admin/dashboard-stats`; and fixed `DeleteConfirmationModal` props + `countryService.toggleCountryStatus` `{ authContext }`.

---

## B. Pricing Audit Matrix (Read-Only Atlas vs Codebase — Task 3.1)

| Service / Model | Atlas Catalogue State (Read-Only) | Pre-Phase 3 Frontend Display | Pre-Phase 3 Backend Calculation | Discrepancy Identified | Resolution Implemented (Phase 3) | Remaining Business Confirmation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Cover Letter** (`cover-letter`) | Active; `gov: 0`, `svc: 999`, `INR` | ₹999 (`serviceFee`) | ₹999 fallback; unpaid `PENDING` | Missing payment & order snapshot | Connected `/requests/quote` + `pricingSnapshot` + Razorpay `FULL_ORDER` | Confirm whether fee stays ₹999 |
| **Travel Itinerary** (`travel-itinerary`) | Active; `gov: 0`, `svc: 1199`, `INR` | ₹1,199 | Unpaid `PENDING` | Missing payment & deliverable flow | Connected `/requests/quote` + Razorpay + Deliverable PDF gate | Confirm final fee |
| **ITR + Computation** (`itr`) | Active; `gov: 0`, `svc: 1499`, `INR`, 11 reqs | Missing card style; ITR condition filter broken (`req.condition`) | ₹1,499 fallback; unpaid | Condition filter mismatch (`conditionField`/`conditionValue`); slug icon mismatch | Fixed `SERVICE_STYLE_MAP['itr']`, `DocumentationDetailPage` conditional matching, payment & upload | Confirm multi-year pricing if tiered later |
| **Import Export Code (IEC)** (`import-export`) | Active; **`gov: 500`, `svc: 1499` (= ₹1,999)**, `INR`, 11 reqs | Showed only `serviceFee` (₹1,499) + fallback hardcoded `1499` | Computed `service?.serviceFee || 999` -> **omitted ₹500 gov fee** | **Critical ₹500 undercharge & omission** | Fixed `calculateServiceQuote` + `DocumentationDetailPage` & `DocumentationApplyPlaceholderPage` itemized ₹500 Gov + ₹1,499 Service = ₹1,999 | Confirm DGFT official ₹500 fee accuracy prior to launch |
| **Udyam Registration (MSME)** (`msme`) | Active; `gov: 0`, `svc: 999`, `INR`, 10 reqs | Missing slug icon; lacked clear free portal disclosure | Unpaid `PENDING` | Missing official-free vs assistance-fee disclosure & payment | Added `SERVICE_STYLE_MAP['msme']`, explicit free-portal notice when `gov === 0`, Razorpay checkout | Confirm assistance fee ₹999 |
| **Flight Reservation** (`verified-flight-reservation`) | Active; `price: 499`, `INR`, **`pricingUnit` undefined** | Hardcoded `499 * travellers.length` in `DummyTicketsPage.jsx` | Hardcoded `Number(data.price) > 0 ? Number(data.price) : 499` | Hardcoded ₹499 ignored catalogue, ambiguous `pricingUnit` (flat vs per-pax), `multi-city` unsupported, `"Live PNR Verifiable"` default text | Backend `DummyTicketService` requires explicit `pricingUnit` (`PER_BOOKING` \| `PER_PASSENGER`); UI queries live catalogue + `/requests/quote` + blocks unconfigured unit (`400`) + `"Multi-City"` + removes unverified new defaults | **Admin Action Post-Deploy:** Set `pricingUnit` (`PER_BOOKING` or `PER_PASSENGER`) on existing Atlas flight packages before live checkout |
| **Multi-City Flight Itinerary** (`multi-city-flight-itinerary`) | Soft-deleted / inactive (`price: 899`, `isDeleted: true`) | Not selectable | Not connected | Package soft-deleted in Atlas | Multi-City itinerary support enabled in backend & frontend when active package permits it | Admin decision to re-create or activate Multi-City package with `pricingUnit` |
| **Hotel Reservation** (`HotelService`) | Collection did not exist in Atlas (`0` packages) | `NOT IMPLEMENTED` | `NOT IMPLEMENTED` | Missing admin config & schema | Added `HotelService` / `HotelRequest` / `/admin/hotel` defaulting strictly to `isConfigured: false`, `isActive: false` | Admin must supply approved packages, pricing, and units if enabled later |
| **Visa Services** (27 active in Atlas) | `gov: ₹0–₹14,000`, `svc: ₹500–₹1,200` (5 zero-gov Arrival Cards/ETAs) | Dynamic Two-Stage (`Gov` Stage 1, `Srv` Stage 2) | Server `pricingSnapshot` | `AdminVisasPage` card showed stay instead of Total Cost; `visa.validator` stripped extra `RequirementsBuilder` keys | Aligned `visa.validator.js` `documentItemSchema`, validated visa fees via `pricingService`, added Total Cost metric in `AdminVisasPage` | Confirm catalogue fees for all 27 destinations before go-live |

> **Historical Records Preserved Unmodified (Zero Atlas Writes):** `20` legacy `documentationrequests` (`status: "PENDING"`, no `pricingSnapshot`), `2` legacy `dummyticketrequests` (`status: "New"`, `price: 499`), and `87` historical `payments`. Updated schemas and queries remain backward-compatible with all legacy documents.

---

## C. Architecture & Security Controls Added in Phase 3

1. **Single Authoritative Quote & Price Change Protection (`backend/src/services/pricing.service.js`):**
   - Validates admin fee updates across `'VISA'`, `'DOCUMENTATION_SERVICE'`, `'DUMMY_TICKET_SERVICE'`, and `'HOTEL_SERVICE'` (rejects negative, NaN, invalid decimal precision, missing pricing units, and Razorpay out-of-bounds amounts `> ₹50,00,000` or non-zero `< ₹1`).
   - Freezes `pricingSnapshot` on order creation (`DocumentationRequest`, `DummyTicketRequest`, `HotelRequest`).
   - Compares reviewed client quote (`expectedTotalAmount`, `expectedPricingUpdatedAt`) at checkout and rejects stale prices with `409 Conflict` + `code: 'PRICE_CHANGED'` + revised authoritative quote before mutating OTP consumption state.
2. **Unified Payment Extension (`backend/src/services/payment.service.js` & `payment.validator.js`):**
   - Extended `Payment` schema (`resourceType`: `APPLICATION | DOCUMENTATION_REQUEST | DUMMY_TICKET_REQUEST | HOTEL_REQUEST`, `FULL_ORDER` stage).
   - Preserves Phase 2 two-stage Visa payments unchanged while settling Documentation and Flight orders upfront (`PENDING_PAYMENT -> IN_REVIEW` / `'In Progress'`), handling `₹0` orders via `NO_PAYMENT_REQUIRED`, checking Razorpay HMAC signatures + direct `GET /v1/payments/{id}` `captured` verification + paise/currency equality, and reconciling interrupted transitions in both `/payments/verify` and `/payments/webhook`.
3. **Cross-Service OTP & Private R2 Storage Isolation (`verification.service.js`, `document.service.js`):**
   - `CHECKOUT_OTP` tokens carry `serviceType` (`DOCUMENTATION | DUMMY_TICKET | HOTEL | VISA`) and `checkoutSessionId`. `acquireVerificationTokenLock` enforces exact match for additional services and `$nin: ['DOCUMENTATION', 'DUMMY_TICKET', 'HOTEL']` for Visa compatibility, preventing cross-service token replay while preserving all Phase 1/2 Visa flows.
   - Added `claimStagedDocumentsForResource` to lock staged R2 uploads strictly to matching `(serviceType, checkoutSessionId, stagingSessionHash)` and verified ownership.
   - Extended `assertDocumentAccessAllowed` & added `evaluateServiceDeliverableAccess`: customers cannot download `DOCUMENT_CATEGORY.DELIVERABLE` PDFs until order payment is settled (`SUCCESS` / `NO_PAYMENT_REQUIRED` / `totalAmount === 0`) AND status reaches completion (`COMPLETED` / `Ready`), nor can non-admins upload `DELIVERABLE` files (`403`).
   - Removed query-email IDOR (`req.query.email` fallback) from `getMyDocumentationRequests` and `getMyDummyTicketRequests`.

---

## D. Recommended MongoDB Production Index Definitions (Not Executed Live)

Because `backend/src/config/database.js` enforces `autoIndex: false` and live index migrations were restricted during Phase 3, the following compound indexes are declared locally in Mongoose schemas and documented for controlled post-deployment index creation:

- `documentationrequests`: `{ customer: 1, checkoutSessionId: 1 }` (`unique: true`, `partialFilterExpression: { customer: { $type: 'objectId' }, checkoutSessionId: { $gt: '' }, isDeleted: false }`)
- `dummyticketrequests`: `{ customer: 1, checkoutSessionId: 1 }` (`unique: true`, `partialFilterExpression: { customer: { $type: 'objectId' }, checkoutSessionId: { $gt: '' }, isDeleted: false }`)
- `hotelrequests`: `{ customer: 1, checkoutSessionId: 1 }` (`unique: true`, `partialFilterExpression: { customer: { $type: 'objectId' }, checkoutSessionId: { $gt: '' }, isDeleted: false }`)
- `payments`: `{ resourceType: 1, documentationRequest: 1, status: 1 }`, `{ resourceType: 1, dummyTicketRequest: 1, status: 1 }`, `{ resourceType: 1, hotelRequest: 1, status: 1 }`
- `verificationcodes`: Update `target_1_type_1_purpose_1_checkoutSessionId_1` only if concurrent same-phone multi-service checkouts share a `checkoutSessionId` (currently prevented by distinct `chk_doc_*` / `chk_flt_*` / `chk_*` prefixes).

---

## E. Files Created and Modified in Phase 3

### Backend Created Files
- [pricing.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/pricing.service.js) — Centralized admin pricing validation, quote computation, and mid-checkout `PRICE_CHANGED` assertion.
- [HotelService.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/HotelService.js), [HotelRequest.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/HotelRequest.js), [hotel.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/hotel.service.js), [hotel.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/hotel.controller.js), [hotel.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/hotel.routes.js) — Unconfigured-by-default hotel reservation configuration & gated checkout module.
- [ContactRequest.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/ContactRequest.js), [contact.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/contact.service.js), [contact.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/contact.controller.js), [contact.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/contact.routes.js) — Rate-limited customer travel support intake & admin resolution API (`/api/v1/support`).
- [verifyPhase3BusinessServices.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/scripts/verifyPhase3BusinessServices.js) — 40-assertion offline HTTP & service integration verification suite.

### Backend Modified Files
- Constants & Models: [statuses.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/constants/statuses.js), [DocumentationService.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/DocumentationService.js), [DocumentationRequest.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/DocumentationRequest.js), [DummyTicketService.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/DummyTicketService.js), [DummyTicketRequest.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/DummyTicketRequest.js), [Payment.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Payment.js), [Document.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/Document.js), [VerificationCode.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/VerificationCode.js).
- Validators, Controllers, Services & Routes: [visa.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/visa.validator.js), [visa.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/visa.service.js), [auth.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/auth.validator.js), [auth.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/auth.controller.js), [verification.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/verification.service.js), [document.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/document.service.js), [document.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/document.controller.js), [payment.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/payment.validator.js), [payment.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/payment.controller.js), [payment.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/payment.service.js), [documentation.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/documentation.validator.js), [documentation.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/documentation.service.js), [documentationRequest.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/documentationRequest.service.js), [documentationRequest.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/documentationRequest.controller.js), [documentation.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/documentation.routes.js), [dummyTicket.validator.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/validators/dummyTicket.validator.js), [dummyTicket.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/dummyTicket.service.js), [dummyTicketRequest.service.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/dummyTicketRequest.service.js), [dummyTicketRequest.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/dummyTicketRequest.controller.js), [dummyTicket.routes.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/dummyTicket.routes.js), [admin.controller.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/admin.controller.js), [index.js](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/index.js).

### Frontend Created & Modified Files
- Created Services & Pages: [hotelService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/hotelService.js), [supportService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/supportService.js), [AdminHotelPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminHotelPage.jsx), [AdminSupportPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminSupportPage.jsx).
- Updated Services: [authService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/authService.js), [paymentService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/paymentService.js), [documentationService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/documentationService.js), [dummyTicketService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/dummyTicketService.js), [countryService.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/countryService.js), [index.js](file:///c:/Users/Acer/Desktop/MRVisa/src/services/index.js).
- Updated Customer & Admin UI: [App.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/App.jsx), [DocumentationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationPage.jsx), [DocumentationDetailPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationDetailPage.jsx), [DocumentationApplyPlaceholderPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DocumentationApplyPlaceholderPage.jsx), [DummyTicketsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/DummyTicketsPage.jsx), [ContactPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/ContactPage.jsx), [AccountPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/AccountPage.jsx), [AdminLayout.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminLayout.jsx), [AdminVisasPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminVisasPage.jsx), [AdminDocumentationPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminDocumentationPage.jsx), [AdminDummyTicketsPage.jsx](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/admin/AdminDummyTicketsPage.jsx).

---

## F. Automated Test, Lint & Build Results

| Verification Check | Mode / Scope | Exact Command | Result | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 3 Business Services Suite** | Offline in-memory repos + mocked SMS/R2/Razorpay (`readyState === 0`) | `node backend/src/scripts/verifyPhase3BusinessServices.js` | **40 / 40 PASSED (0 FAILED)** | Exercises real Express routes, pricing, IEC/ITR/MSME, Multi-City flights, hotel safety, OTP scoping, R2 deliverable gate, webhook, support |
| **Phase 2 Core Visa Workflow Suite** | Offline in-memory repos + mocked SMS/R2/Razorpay | `node backend/src/scripts/verifyPhase2VisaWorkflow.js` | **26 / 26 PASSED (0 FAILED)** | Zero regression on multi-traveller, OCR, corrections, or 2-stage Visa payments |
| **Phase 1 Security Suite** | Offline in-memory repos + mocked SMS/R2/Razorpay | `node backend/src/scripts/verifyPhase1Security.js` | **62 / 62 PASSED (0 FAILED)** | Verified after OTP `serviceType` `$nin` fix |
| **Phase 0 Regression Suite** | Offline mock/static tests | `node backend/src/scripts/verifyPhase0Regressions.js` | **39 / 39 PASSED (0 FAILED)** | Admin token routing, `AccountPage` race, `VisaFilterBar`, phone parity |
| **Validation Flow Suite** | Schema & validator unit suite | `node backend/src/scripts/testFlow.js` | **105 / 105 PASSED (0 FAILED)** | Names, dates, emails, phones |
| **CORS Security Suite** | Express CORS allowlist HTTP suite | `node backend/src/scripts/verifyCorsSecurity.js` | **25 / 25 PASSED (0 FAILED)** | Origin rejection & credential boundary |
| **Backend File Syntax Check** | All 40 Phase 3 backend JS files | `node --check` | **40 / 40 PASSED** | Executed prior to suite run |
| **Frontend Lint** | 262 workspace files | `npm run lint` (`oxlint`) | **0 errors, 269 warnings** | No lint errors introduced |
| **Frontend Production Build** | Vite 8 bundle | `npm run build` | **PASSED (`dist/` built in 1.09s)** | Bundle size warning unchanged (`hero-bg.png` 2 MB, main chunk `1,197.59 kB`) |
| **Live Browser Automation** | Chrome DevTools / Playwright | `require.resolve('playwright')` / Chrome debugging check | **BLOCKED (Not Executed)** | Host lacks `DevToolsActivePort` and Playwright binary; no new software/browsers installed per rules |

**Combined Offline Verification Total:** **297 / 297 assertions passed** across all 6 backend test suites.

---

## G. Remaining Blockers & Production Readiness Verdict

**Verdict: READY FOR COMMIT & STAGING DEPLOYMENT — NOT YET VERIFIED AGAINST LIVE STAGING/PRODUCTION INFRASTRUCTURE.**

> [!WARNING]
> **Mocked Verification Boundary:** All 297 automated assertions used offline in-memory Mongoose repositories and mocked SMS/R2/Razorpay providers. Genuine live Razorpay Test Mode Checkout, live R2 uploads/downloads, live browser click-through, and live SMS/Email dispatch remain pending staging deployment.

### Mandatory Remaining Action Items Before Live Production Cutover
1. **Commit, Push & Deploy:** Local Phase 0–3 changes remain uncommitted ahead of `c9106e4`; live Render and Vercel still serve pre-Phase 0 code.
2. **Atlas Flight Package PricingUnit:** Existing Atlas `DummyTicketService` (`verified-flight-reservation`) lacks `pricingUnit`. After deployment, an admin must open `/admin/dummy-tickets` and save `PER_BOOKING` or `PER_PASSENGER` before flight checkout will allow quotes.
3. **Production Index Sync (Phase 3 Collections):** Create the Phase 3 compound checkout idempotency partial unique indexes on `documentationrequests`, `dummyticketrequests`, and `hotelrequests` safely in Atlas.
4. **Live Provider Secrets & Config:** Configure Twilio/Fast2SMS (`SMS_PROVIDER`), Resend (`RESEND_API_KEY`), Google OAuth (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`), and `VITE_RAZORPAY_KEY_ID` across Render & Vercel environments.
5. **Phase 4 / Post-Phase 3 Hardening:** Live Playwright/DevTools E2E browser verification against staging, `/terms` and `/privacy` legal pages, Admin `localStorage` -> HttpOnly cookie migration, `RefreshToken` hashing, `/health/ocr-diagnostics` admin protection, `package-lock.json` CVE upgrades, Admin customer/analytics views, and frontend code-splitting.
