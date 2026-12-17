# NimuFly — Comprehensive Security, Authentication & Production Readiness Audit

**Target System:** NimuFly Visa Application & Travel Documentation Platform  
**Audit Type:** Static Code Inspection, Route Tracing & Security Readiness Assessment  
**Codebase Repositories Examined:** Frontend (React 19 + Vite), Backend (Node.js 22 + Express 4 + MongoDB Atlas + Cloudflare R2)  
**Date of Audit:** October 11, 2026  
**Auditor Mode:** Read-Only Independent Static Security Assessment  

---

## 1. Executive Summary

This consolidated security audit represents an exhaustive, read-only inspection of the NimuFly web application and API platform. The audit evaluated all layers of the system: frontend client routing, authentication state management, backend controllers, middleware, business logic services, data models, object storage integration, payment infrastructure, and administrative capabilities.

### Overall Security Posture
The platform displays solid security foundations in core architectural areas:
- **Customer Authentication & Password Storage:** Passwords are encrypted with `bcryptjs` (work factor 12). Generic errors prevent username enumeration on login and password reset.
- **Google Identity Integration:** Server-side verification strictly leverages Google's `google-auth-library`, verifies audience and issuer claims, validates `email_verified === true`, rejects silent account merging, and blocks administrative account access.
- **Access & Refresh Token Flow:** Customer access tokens are held strictly in memory (preventing localStorage XSS extraction), and refresh token rotation implements atomic single-use invalidation with automatic replay detection that terminates compromised session families.
- **Phone OTP Verification:** The phone verification button was completely excised from form fields; OTP generation uses cryptographically secure 6-digit random integers, 60-second cooldowns, 5-attempt limits, HMAC-SHA256 hashed storage, and single-use verification tokens enforced by backend validators before application creation.
- **Private Document Lifecycle:** Uploaded identity and travel documents are stored in Cloudflare R2 with randomized unique keys (`Date.now() + 16-byte hex`), rather than user-supplied filenames. Access requires authenticated backend authorization returning short-lived (15-minute) presigned URLs.

### Critical Production Blockers Identified
Despite strong security design in several core modules, **four critical and high-severity issues make the system currently unsafe for accepting real customer payments and live passport documents in production**:

1. **Payment Gateway Disconnected in Visa Application Flow (PAY-001 — High):** When customers proceed to payment on Step 5 of the Visa Application, the frontend bypasses the payment gateway entirely and invokes `applicationService.createApplication()` directly. Applications enter the `APPLICATION_RECEIVED` state without charging the applicant or verifying payment signatures.
2. **Overly Permissive CORS Origin Regex Bypass (CORS-001 — High):** In `backend/src/middleware/security.middleware.js`, the CORS origin validator permits any hostname ending in `.vercel.app` or `nimufly.com` with `credentials: true`. Any attacker hosting a website on Vercel or a lookalike domain can execute authenticated cross-origin requests with the user's cookies.
3. **Admin Tokens Persisted in Insecure LocalStorage (AUTH-001 — Medium):** While customer tokens are kept in memory, administrative access tokens are written to browser `localStorage` (`mrvisa_admin_token`), leaving admin credentials exposed to XSS token theft.
4. **Denial of Service Exposure via Multer MemoryStorage (DOS-001 — Medium):** Document uploads allow files up to 25 MB directly into Node.js heap memory (`multer.memoryStorage()`) without an upload-specific rate limiter. In a standard 512 MB container (Render Starter), fewer than 15 concurrent document uploads will crash the Node.js process with an Out-of-Memory (OOM) error.

---

## 2. Scope, Methodology, and Limitations

### Audit Scope
The audit examined 100% of the active repository code:
- **Backend (`backend/`):** Express application configuration (`app.js`, `server.js`), 10 route modules, 6 middleware modules, 14 Mongoose models, 19 services, 13 controllers, and 8 Joi validation schemas.
- **Frontend (`src/`):** React 19 application components, customer routing (`App.jsx`), authentication context (`AuthContext.jsx`), API clients (`apiClient.js`, `authService.js`), visa application multi-step wizard (`VisaApplicationPage.jsx`), and admin portal console (`AdminLayout.jsx`).
- **Configuration & Infrastructure:** `render.yaml`, `vercel.json`, root `Dockerfile`, `backend/Dockerfile`, and environment schemas.

### Methodology
1. **Static Source Code Analysis:** Line-by-line inspection of code paths, cryptographic calls, validation logic, and error handlers.
2. **End-to-End Operation Tracing:** Step-by-step tracing from user UI interaction to API requests, controllers, services, database mutations, and responses.
3. **Security Test Verification:** Running existing test scripts (`verifyGoogleAuthSecurity.js`, `testFlow.js`, `testOtpAndApplicationFlow.js`) against local MongoDB to verify actual runtime behavior without modifying data.
4. **Dependency Vulnerability Assessment:** Evaluating `package.json` manifests and `npm audit` outputs.

### Limitations
- **Read-Only Constraint:** In accordance with audit rules, no live database records were modified, no external SMS credits were consumed, no real payment transactions were initiated, and no live deployments were updated.
- **Production Environment State:** The audit was conducted in the local workspace. Environment variables and deployment states on Render and Vercel hosting dashboards must be verified manually by operators.

---

## 3. Architecture and Data-Flow Overview

```
[ Customer Browser ]
   │
   ├─► Public Browsing / Catalog (Visas, Countries, Documentation Services)
   │     └─► [GET /api/v1/visas, GET /api/v1/countries]
   │
   ├─► Customer Authentication
   │     ├─► In-Memory Access Token (15m expiry)
   │     └─► HttpOnly, Secure, SameSite=None Cookie (7d refresh token)
   │
   ├─► Document Staging
   │     └─► [POST /api/v1/documents] ──► Multer Memory (25MB max) ──► Cloudflare R2 / S3
   │
   ├─► Step 3 Review -> Step 4 OTP Trigger
   │     └─► [POST /api/v1/auth/verification/send-otp] ──► SMS Provider / Twilio
   │     └─► [POST /api/v1/auth/verification/verify-otp] ──► Returns verificationToken
   │
   ├─► Step 5 Payment
   │     ├─► [INTENDED]: POST /api/v1/payments/create-order ──► Razorpay Order
   │     │               POST /api/v1/payments/verify ──► HMAC-SHA256 Signature Check
   │     └─► [CURRENT ACTUAL]: Directly calls POST /api/v1/applications with PENDING payment!
   │
   └─► Admin Console (/admin)
         └─► Guarded by AdminLayout + authenticate + authorize(ADMIN)
         └─► Access token read from localStorage (mrvisa_admin_token)
```

---

## 4. Authentication and Session Audit

### Email & Password Authentication
- **Registration (`backend/src/services/auth.service.js:42-103`):**
  - Email addresses are normalized to lowercase and trimmed.
  - Duplicate email registrations fail closed with HTTP 409 Conflict (`'An account with this email address already exists'`).
  - Passwords are encrypted before database insertion via a Mongoose pre-save hook (`backend/src/models/User.js:135-142`) using `bcryptjs` with salt work factor 12.
  - Accounts are assigned `ROLES.CUSTOMER` server-side, preventing role escalation upon registration.
- **Login (`backend/src/services/auth.service.js:108-150`):**
  - Validates active status (`!user || !user.isActive`).
  - Uses `bcrypt.compare()` to check credentials.
  - Generic error response: `'Invalid email or password'` is returned on both missing user and password mismatch, preventing user enumeration.
  - Rate-limited via `authLimiter` (`backend/src/middleware/rateLimiter.middleware.js:17-27`): 30 attempts per 15-minute window per IP.
- **Password Reset (`backend/src/services/auth.service.js:516-580`):**
  - Token generated via `crypto.randomBytes(32).toString('hex')`.
  - Token is hashed with SHA-256 before storage (`passwordResetTokenHash`); the plaintext token is never stored in the database.
  - Valid for 1 hour (`passwordResetExpiresAt`).
  - Single-use: Upon reset, token fields are set to `undefined`.
  - Session invalidation: Password reset executes `RefreshToken.updateMany({ user: user._id }, { $set: { isRevoked: true } })`, invalidating all active sessions across all devices.

### Google OAuth Authentication
- **Token Verification (`backend/src/services/googleAuth.service.js:45-121`):**
  - Verifies Google ID tokens using Google's official `google-auth-library`.
  - Audience check: Strictly validates `payload.aud === env.GOOGLE_CLIENT_ID`.
  - Issuer check: Requires `['accounts.google.com', 'https://accounts.google.com']`.
  - Expiry check: Validates token expiration timestamp against current server epoch.
  - Verified Email Claim: Rejects accounts where `payload.email_verified !== true`.
  - Account Linking Policy: Does NOT silently merge existing unlinked email/password accounts (`auth.service.js:233-240`). Returns HTTP 409 Conflict requiring explicit password login first.
  - Administrative Account Protection: Explicitly blocks administrative accounts from authenticating via Google (`auth.service.js:178-180`), preventing third-party identity hijacking of administrative consoles.

### JWT & Session Architecture
- **Dual-Token Model:**
  - **Access Token:** Signed using HS256 with `env.JWT_ACCESS_SECRET`, expires in 15 minutes (`JWT_ACCESS_EXPIRY`). Includes payload: `{ id, email, role }`, `issuer: 'nimufly-api'`, `audience: 'nimufly-client'`.
  - **Refresh Token:** Cryptographically generated 40-byte random hex string (`crypto.randomBytes(40).toString('hex')`), expires in 7 days.
- **Storage Tracing (Frontend vs Backend):**
  - **Customer Access Token:** Verified to be held **strictly in memory** in `customerTokenStore` (`src/services/apiClient.js:22-40`). It is NOT saved in `localStorage` or `sessionStorage`.
  - **Customer Refresh Token:** Verified to be dispatched as an `HttpOnly` cookie (`auth.controller.js:12-21`):
    ```javascript
    { httpOnly: true, secure: isProd, sameSite: isProd ? 'none' : 'lax', maxAge: 7*24*60*60*1000, path: '/api/v1/auth' }
    ```
  - **Refresh Token Rotation & Replay Detection (`auth.service.js:363-432`):**
    - Uses atomic `RefreshToken.findOneAndUpdate({ token, isRevoked: false, expiresAt: { $gt: new Date() } })`.
    - If a revoked token is presented, replay detection triggers: all active tokens in the user's family are immediately revoked (`auth.service.js:394`), logging a security alert.
  - **Admin Access Token Exception:** Admin access tokens ARE stored in browser `localStorage` (`apiClient.js:43-83`). See Finding `AUTH-001`.

---

## 5. Authorization and Access Control Matrix

| Endpoint | Method | Authentication Requirement | Permitted Roles | Resource Ownership Check | Evidence File & Line | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/v1/auth/register` | `POST` | Public | Anyone | N/A | `auth.routes.js:37` | Verified |
| `/api/v1/auth/login` | `POST` | Public | Anyone | N/A | `auth.routes.js:38` | Verified |
| `/api/v1/auth/google` | `POST` | Public | Anyone | N/A (Blocks Admin) | `auth.service.js:178` | Verified |
| `/api/v1/auth/me` | `GET` | Authenticated | Customer, Admin | Current User ID (`req.user._id`) | `auth.routes.js:45` | Verified |
| `/api/v1/auth/me` | `PATCH` | Authenticated | Customer, Admin | Current User ID (`req.user._id`) | `auth.routes.js:46` | Verified |
| `/api/v1/applications` | `POST` | Optional Auth | Anyone (Guest/User) | Self / Unlinked guest | `application.routes.js:45` | Verified |
| `/api/v1/applications` | `GET` | Authenticated | Customer, Admin | Filtered by `req.user._id` (Customer) | `application.controller.js:23` | Verified |
| `/api/v1/applications/:id` | `GET` | Authenticated | Customer, Admin | Checks `application.customer === req.user._id` | `application.service.js:544-550` | Verified |
| `/api/v1/applications/:id` | `PUT/PATCH` | Authenticated | Customer, Admin | Checks ownership; blocks admin fields if Customer | `application.service.js:566-645` | Verified |
| `/api/v1/applications/:id` | `DELETE` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `application.routes.js:64` | Verified |
| `/api/v1/applications/:id/submit` | `POST` | Authenticated | Customer, Admin | Checks ownership & required docs | `application.service.js:740-750` | Verified |
| `/api/v1/applications/claim` | `POST` | Authenticated | Customer | Requires matching passport or phone | `application.service.js:909-929` | Verified |
| `/api/v1/applications/:id/documents` | `GET` | Authenticated | Customer, Admin | Checks ownership | `document.service.js:274-282` | Verified |
| `/api/v1/applications/:id/documents` | `POST` | Optional Auth | Anyone (Pre-submit) | Validates verificationKey if saved guest app | `document.service.js:154-194` | Verified |
| `/api/v1/documents/:id/signed-url` | `GET` | Authenticated | Customer, Admin | Checks `application.customer === req.user._id` | `document.service.js:586-594` | Verified |
| `/api/v1/documents/:id` | `DELETE` | Authenticated | Customer, Admin | Checks ownership; blocks if processing | `document.service.js:633-652` | Verified |
| `/api/v1/documents/:id/status` | `PATCH` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `document.routes.js:41` | Verified |
| `/api/v1/payments/create-order` | `POST` | Optional Auth | Customer, Guest | Checks ownership if logged in | `payment.service.js:31-38` | Verified |
| `/api/v1/payments/verify` | `POST` | Optional Auth | Customer, Guest | Validates application & signature | `payment.service.js:167-195` | Verified |
| `/api/v1/payments/webhook` | `POST` | Public (Signed) | Gateway | HMAC-SHA256 Webhook signature check | `payment.service.js:254-263` | Verified |
| `/api/v1/visas` | `POST` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `visa.routes.js:28` | Verified |
| `/api/v1/visas/:id` | `PUT/PATCH/DELETE` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `visa.routes.js:29-31` | Verified |
| `/api/v1/countries` | `POST/PUT/DELETE` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `country.routes.js:28-31` | Verified |
| `/api/v1/admin/*` | `ALL` | Authenticated | **Admin Only** | Server-authorized (`authorize(ROLES.ADMIN)`) | `admin.routes.js:10` | Verified |
| `/api/v1/health/ocr-diagnostics` | `GET` | **Public** | Anyone | **None (Leaks container internal details)** | `health.controller.js:28-67` | **Vulnerable** |

---

## 6. Phone OTP and Verification Flow

### Verification Timing & Flow Validation
The intended customer flow is:
$$\text{Fill Form} \longrightarrow \text{Upload Documents} \longrightarrow \text{Review Application} \longrightarrow \text{Click Continue to Payment} \longrightarrow \text{Mobile OTP} \longrightarrow \text{Payment}$$

1. **Absence of Stale UI Controls:**
   - Inspection of [`VisaApplicationPage.jsx:3483-3523`](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx#L3483-L3523) and the production build bundle (`dist/assets/index-C00eUQvx.js`) confirms that `<VerifiedFieldBadge>` and all Verify buttons were **completely removed** from beside the Phone Number label.
   - The label is rendered cleanly as `<label className="text-xs font-bold text-[#082B61] block leading-none mb-1.5">Phone Number *</label>`.
   - The input enforces `type="tel"`, `inputMode="numeric"`, `maxLength={10}`, and strips non-digits: `e.target.value.replace(/\D/g, '').slice(0, 10)`.
2. **OTP Dispatch Trigger:**
   - No OTP is dispatched when focusing, typing, pasting, blurring, or leaving the phone field.
   - Simply opening the Review screen (`currentStep === 'review'`) does NOT send an OTP.
   - Clicking `"Continue to Payment"` on the Review screen calls `handleContinueToPaymentFromReview()` (`VisaApplicationPage.jsx:1519-1571`), which invokes `authService.sendVerificationOtp({ target: primaryPhone, type: 'PHONE' })` and launches the OTP modal.
3. **Backend Cryptographic Security (`verification.service.js:31-123`):**
   - **Generation:** Cryptographically secure 6-digit integer via `crypto.randomInt(100000, 999999)`.
   - **Storage:** Stored in MongoDB as an HMAC-SHA256 hash using the secret key (`_hashOtp(code, target)`). The plaintext code is never stored in the database.
   - **Cooldown:** Enforces a strict 60-second cooldown per target phone number.
   - **Expiry:** Enforces a 10-minute expiration timestamp.
   - **Brute-Force Protection:** Maximum 5 attempts allowed (`attempts >= 5`); status changes to `MAX_ATTEMPTS`, blocking further guesses.
   - **Timing-Safe Comparison:** Compares hashes using `crypto.timingSafeEqual` (`verification.service.js:160`), preventing timing-attack side-channels.
   - **Proof of Verification Token:** Successful verification generates a 32-byte hex token (`crypto.randomBytes(32).toString('hex')`) bound to the phone number.
   - **Replay Consumption:** When the application is submitted, `consumeVerificationToken()` updates the record to `status: 'CONSUMED'` (`verification.service.js:242-258`), preventing token reuse.

---

## 7. Input Validation and Data Integrity

### Phone Number Validation
- **Frontend (`src/utils/phoneValidator.js`):**
  - Requires exactly 10 digits for Indian numbers, rejecting hyphens, spaces, letters, and special characters.
  - Validates starting digits: must start with 6, 7, 8, or 9.
  - International numbers: Validates 7 to 15 digits when country or dial code is non-Indian.
- **Backend (`backend/src/utils/phoneValidator.js` & `backend/src/validators/application.validator.js:43-50`):**
  - Joi schema validator calls `validatePhone()` on `applicantPhone` and `traveller.phone`.
  - Rejects malformed numbers with clear error: `'Enter a valid 10-digit mobile number'`.

### Email Validation
- **Frontend & Backend Consistency (`src/utils/emailValidator.js` & `backend/src/utils/emailValidator.js`):**
  - Both layers share identical regex and typo-detection logic:
    - Rejects common domain typos: `.con`, `.cmo`, `.gmai.com`, `.yaho.com`.
    - Rejects invalid pseudo-TLDs: `.vov`, `.test`, `.invalid`.
    - Rejects double `@` symbols, spaces in local-part or domain.
    - Verified by 12 automated unit tests passing across both frontend and backend.

### Name Validation
- **Frontend & Backend Consistency (`src/utils/nameValidator.js` & `backend/src/utils/nameValidator.js`):**
  - Supports Unicode letters across international scripts (including Devanagari, accents, hyphens, and apostrophes like *O'Connor* and *René*).
  - Supports legitimate single-word mononyms.
  - Rejects names containing digits (`Rahul123`), repeated punctuation (`Rahul..Sharma`), or leading hyphens.

### NoSQL & Query Injection Defenses
- MongoDB query values are explicitly typed or sanitized via Joi schemas.
- Regex search queries in `application.service.js:482` use `escapeRegex(query.trim())` to escape special regex characters, preventing ReDoS attacks.

---

## 8. Document Uploads and Private Storage

### Pipeline Lifecycle
1. **Frontend Upload (`VisaApplicationPage.jsx:1293-1360`):**
   - Transmits multipart/form-data with fields: `file`, `documentType`, `travellerId`, `visaId`.
2. **Backend Multipart Handling (`upload.middleware.js:77-94`):**
   - Multer memory storage parses file.
   - File size ceiling: 25 MB.
3. **Magic-Byte Signature Verification (`upload.middleware.js:16-72`):**
   - Inspects the raw binary buffer header:
     - PDF: `%PDF` (`0x25 0x50 0x44 0x46`)
     - JPEG: `\xFF\xD8\xFF`
     - PNG: `\x89PNG\r\n\x1a\n`
     - WEBP: `RIFF....WEBP`
     - DOCX: `PK\x03\x04`
     - DOC: `\xD0\xCF\x11\xE0`
   - Files with mismatched extensions or disguised executables are rejected with HTTP 400.
4. **Cloud Storage Isolation (`storage.service.js:25-48`):**
   - Generates non-guessable storage keys: `${folder}/${Date.now()}-${randomBytes(16).hex}${ext}`.
   - Stored in Cloudflare R2 bucket.
5. **Private Document Access (`document.service.js:563-605`):**
   - Direct public access to the bucket is disabled.
   - Downloads/previews generate AWS S3 presigned URLs expiring in 900 seconds (15 minutes).
   - Backend enforces ownership: customers can only request presigned URLs for documents attached to applications where `application.customer === req.user._id`.

---

## 9. Visa Applications and Business Logic

### Pricing Integrity
- **Server-Side Pricing Snapshot (`application.service.js:210-244`):**
  - Pricing is NEVER accepted from frontend inputs (`amount`, `amountPaid`, or `totalFee` from client payloads are discarded).
  - Backend queries the authoritative `Visa` record by ID, extracts `governmentFee` and `serviceFee`, calculates:
    $$\text{totalAmountPerPerson} = \text{governmentFee} + \text{serviceFee}$$
    $$\text{totalAmount} = \text{totalAmountPerPerson} \times \text{travellerCount}$$
  - The snapshot is permanently stored on `Application.pricingSnapshot`. If catalogue prices change later, existing submitted applications preserve their frozen historical pricing.

### Idempotency & Duplicate Prevention
- Application reference numbers follow the pattern `MV-XXXXXX` (`Math.floor(100000 + Math.random() * 900000)`).
- When submitting retries with the same `applicationId` or `referenceNumber`, `application.service.js:304-322` updates the existing application record in place rather than creating duplicate application entries.

---

## 10. Payments and Financial Integrity

### Current Implementation State
- **Backend Payment Service (`backend/src/services/payment.service.js`):**
  - A complete, production-grade Razorpay payment integration is implemented on the server:
    - `createPaymentOrder()` initializes a Razorpay order matching `Application.pricingSnapshot.totalAmount`.
    - `_verifyRazorpaySignature()` verifies HMAC-SHA256 signatures (`orderId|paymentId`) using `RAZORPAY_KEY_SECRET`.
    - `handleRazorpayWebhook()` verifies asynchronous webhook events (`x-razorpay-signature`) using raw body capture (`req.rawBody`).
    - In production (`env.NODE_ENV === 'production'`), mock payments and missing gateway secrets fail closed.
- **Frontend Disconnect (Finding PAY-001):**
  - In `src/pages/customer/VisaApplicationPage.jsx:1670-1760`:
    When the user selects a payment method (e.g. UPI, Card) and clicks `"Proceed to Payment"`, the frontend does NOT call `/api/v1/payments/create-order` or mount the Razorpay checkout modal.
    Instead, it directly executes `applicationService.createApplication()` with `status: APPLICATION_RECEIVED`!
  - **Impact:** In production, customers can submit visa applications without paying. The application enters the processing queue with `paymentStatus: 'PENDING'`.

---

## 11. Admin Portal Security

### Administrative RBAC Enforcement
- **Backend Admin API Protection (`backend/src/routes/admin.routes.js:10`):**
  - All admin routes enforce `authenticate` and `authorize(ROLES.ADMIN)`.
  - Non-admin JWT tokens receive HTTP 403 Forbidden.
- **Admin Document Operations:**
  - Deleting an application permanently (`DELETE /api/v1/applications/:idOrRef`) is restricted exclusively to Admin role (`application.routes.js:64`).
  - Batch document verification (`Document.findByIdAndUpdate`) is restricted to administrative updates (`application.service.js:683-698`).
- **Frontend Admin Layout (`src/pages/admin/AdminLayout.jsx:243-272`):**
  - If a logged-in customer attempts to access `/admin/*`, `AdminLayout` blocks the view and renders `"Access Denied: Customer Account Detected"`, preventing customer access to console controls.

---

## 12. API, Database, Infrastructure, and Configuration Security

### CORS Configuration
- In `backend/src/middleware/security.middleware.js:42-65`:
  ```javascript
  const parsed = new URL(origin);
  if (parsed.hostname.endsWith('.vercel.app') || parsed.hostname.endsWith('nimufly.com')) {
    return callback(null, true);
  }
  ```
  Because `credentials: true` is configured, this regex is dangerously permissive. Any site hosted on Vercel (`*.vercel.app`) can make credentialed requests to the Nimufly backend. See Finding `CORS-001`.

### Production Fail-Closed Secrets Check
- In `backend/src/config/environment.js:18-33`:
  When `NODE_ENV === 'production'`, the server checks for `MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. If any are missing or set to default fallback strings, the process throws a security error and terminates immediately.

### Information Disclosure via Public Diagnostics
- The endpoint `GET /api/v1/health/ocr-diagnostics` (`backend/src/controllers/health.controller.js:28-67`) is unauthenticated and returns detailed server telemetry (Node version, OS platform, architecture, glibc version, Sharp version, storage bucket name, and error stack traces). See Finding `INFO-001`.

---

## 13. Privacy and Biometric Handling

### Privacy Compliance
- **Collected Data:** Full name, date of birth, nationality, gender, passport number, issue/expiry dates, email, mobile number, passport bio-page scan, and applicant photograph.
- **Data Minimization:** Financial account numbers and card security codes are never stored on NimuFly servers.
- **Sensitive Metadata Storage:** Uploaded passport files and portraits are stored in private Cloudflare R2 object storage. URLs are generated dynamically as temporary signed links and never indexed by search engines.

### Facial & Biometric Review Scope
- **Automated Facial Matching Postponed:**
  - In `backend/src/services/faceConsistency.service.js`, the service evaluates structural parameters (minimum 250×250 resolution, portrait aspect ratio, uncorrupted image headers).
  - The service strictly returns `outcome: 'REVIEW_NEEDED'` with `confidence: null`.
  - It does NOT execute automated biometric matching or facial feature vector comparison, safely routing all documents to human immigration specialist queues.

---

## 14. Frontend and User-Flow Audit

- **Phone Verify Button Status:** Verified absent from the Visa application form.
- **State Preservation Across Reload:** Authentication state recovers automatically on page refresh by executing a silent refresh request using the HttpOnly cookie (`AuthContext.jsx:12-30`).
- **User Dashboard & History:** Authenticated customers can view their visa applications, documentation service requests, and dummy tickets in `/account`.
- **Responsive Mobile Layout:** Form grids scale from single-column on mobile (`col-span-1`) to multi-column on desktop (`sm:col-span-2`), with full touch-friendly button targets.

---

## 15. Existing Tests and Verification Evidence

| Test Suite / Script | Command / Path | Total Scenarios | Results | Notes / Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **Validation & Integrity Suite** | `node backend/src/scripts/testFlow.js` | 101 | **101 Passed, 0 Failed** | Verifies email typos, 10-digit mobile, Unicode names, and Joi schemas. |
| **OTP & Application Flow** | `node backend/src/scripts/testOtpAndApplicationFlow.js` | 15 | **15 Passed, 0 Failed** | Verifies OTP cooldown, incorrect attempts, expired tokens, bypass defense, and idempotency. |
| **Google Authentication Suite** | `node backend/src/scripts/verifyGoogleAuthSecurity.js` | 11 | **11 Passed, 0 Failed** | Verifies Google ID tokens, wrong audience rejection, no silent merge, role isolation, and session replay detection. |
| **Comprehensive Security Suite** | `node backend/src/scripts/verifyComprehensiveSecurity.js` | 28 | **Blocked by Script Setup** | Failed on step 1 due to missing email in test payload; script drifted from updated mandatory email rule. |
| **Customer Auth HTTP Suite** | `node backend/src/scripts/verifyCustomerAuth.js` | 12 | **Requires Live Server** | Requires `localhost:5000` HTTP server to be running before executing. |
| **Frontend Production Build** | `npm run build` (`vite build`) | 1964 modules | **Build Succeeded (2.61s)** | Production bundle generated in `dist/` with 0 syntax or compilation errors. |

---

## 16. Consolidated Findings Register

### Finding Index

| ID | Title | Category | Severity | Confidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PAY-001** | Payment gateway not invoked during customer visa submission | Payments & Flow | **High** | High | Confirmed issue |
| **CORS-001** | Permissive wildcard in CORS origin validation with credentials | Network / CORS | **High** | High | Confirmed vulnerability |
| **AUTH-001** | Admin access token stored in browser `localStorage` | Authentication | **Medium** | High | Confirmed issue |
| **AUTH-002** | Refresh tokens stored unhashed in MongoDB | Database / Auth | **Medium** | High | Confirmed issue |
| **DOS-001** | Multer memoryStorage creates heap exhaustion DoS exposure | Availability / DoS | **Medium** | High | Confirmed risk |
| **CONFIG-001** | SMS and Email providers unconfigured in production environment | Configuration | **Medium** | High | Confirmed issue |
| **INFO-001** | Public OCR diagnostics endpoint discloses server internals | Information Disclosure | **Low** | High | Confirmed issue |
| **AUTH-003** | Lack of CSRF token on cross-origin cookie refresh endpoint | Authentication | **Low** | Medium | Potential risk |
| **LOG-001** | Cleartext OTPs and reset tokens logged in fallback mode | Logging & Privacy | **Low** | High | Confirmed issue |
| **DEP-001** | Known vulnerable dependency (`xlsx`) in production dependencies | Dependencies | **Low** | High | Confirmed issue |

---

### Detailed Findings

#### Finding PAY-001: Payment Gateway Not Invoked During Customer Visa Submission
- **Category:** Payments & Business Flow
- **Severity:** High
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`src/pages/customer/VisaApplicationPage.jsx:1654-1750`](file:///c:/Users/Acer/Desktop/MRVisa/src/pages/customer/VisaApplicationPage.jsx#L1654-L1750)
- **Current Behavior:** In `handleProceedToPayment()`, clicking "Proceed to Payment" bypasses Razorpay order creation and payment capture, directly executing `applicationService.createApplication()` with `status: APPLICATION_RECEIVED`.
- **Impact:** Customers submit visa applications without making real payments.
- **Abuse Scenario:** Any user can select "Card" or "UPI", click Proceed, and register an unpaid application into the consulate processing queue.
- **Recommended Fix:** Integrate the Razorpay Checkout modal in Step 5 (`handleProceedToPayment`). Initialize an order via `POST /api/v1/payments/create-order`, invoke Razorpay modal with `orderId`, verify signature via `POST /api/v1/payments/verify`, and advance application only upon verified payment confirmation.

---

#### Finding CORS-001: Permissive Wildcard in CORS Origin Validation with Credentials
- **Category:** API Security / CORS
- **Severity:** High
- **Confidence:** High
- **Status:** Confirmed vulnerability
- **Affected File:** [`backend/src/middleware/security.middleware.js:49-55`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/security.middleware.js#L49-L55)
- **Current Behavior:** Origin check allows any domain where `hostname.endsWith('.vercel.app')` or `hostname.endsWith('nimufly.com')` with `credentials: true`.
- **Impact:** An attacker registering any free Vercel project (`evil-app.vercel.app`) or domain like `attacker-nimufly.com` can send credentialed requests to the API.
- **Abuse Scenario:** A user visits a malicious website on Vercel while logged into NimuFly. The site triggers `POST /api/v1/auth/refresh` with cookies, extracts fresh user tokens, and reads customer applications.
- **Recommended Fix:** Replace suffix matching with an explicit allowlist or exact domain regex:
  ```javascript
  const isAllowedVercel = /^https:\/\/(mr-visa|mrvisa)(-[a-z0-9]+)?\.vercel\.app$/.test(origin);
  const isAllowedNimufly = /^https:\/\/(www\.)?nimufly\.com$/.test(origin);
  ```

---

#### Finding AUTH-001: Admin Access Token Stored in Browser LocalStorage
- **Category:** Session Management
- **Severity:** Medium
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`src/services/apiClient.js:43-83`](file:///c:/Users/Acer/Desktop/MRVisa/src/services/apiClient.js#L43-L83)
- **Current Behavior:** `adminTokenStore.setAuth()` saves access tokens to `localStorage.setItem('mrvisa_admin_token', accessToken)`.
- **Impact:** If an XSS vulnerability exists on the frontend, an attacker's script can read `localStorage.getItem('mrvisa_admin_token')` and hijack administrative privileges.
- **Recommended Fix:** Move admin access token storage in-memory, mirroring `customerTokenStore`, and use cookie-based refresh for admin sessions.

---

#### Finding AUTH-002: Refresh Tokens Stored Unhashed in MongoDB
- **Category:** Database Security
- **Severity:** Medium
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`backend/src/models/RefreshToken.js:5-10`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/models/RefreshToken.js#L5-L10) and [`backend/src/services/auth.service.js:31-35`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/auth.service.js#L31-L35)
- **Current Behavior:** The plaintext 40-byte refresh token is stored directly in the `RefreshToken` collection (`token: { type: String, unique: true }`).
- **Impact:** If an unauthorized read or database snapshot is exposed, an attacker can use active refresh tokens to issue new access tokens.
- **Recommended Fix:** Hash refresh tokens with SHA-256 before storage in MongoDB (`tokenHash: crypto.createHash('sha256').update(token).digest('hex')`), and query by hash on rotation.

---

#### Finding DOS-001: Multer memoryStorage Creates Heap Exhaustion DoS Exposure
- **Category:** Availability / Denial of Service
- **Severity:** Medium
- **Confidence:** High
- **Status:** Confirmed risk
- **Affected File:** [`backend/src/middleware/upload.middleware.js:77-82`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/middleware/upload.middleware.js#L77-L82)
- **Current Behavior:** Multer uses `memoryStorage()` with a 25 MB file limit. Uploads load directly into the Node.js V8 heap.
- **Impact:** 10-15 concurrent 25 MB uploads will exceed the 512 MB memory limit of the Render container, crashing the service.
- **Recommended Fix:** Add an upload rate limiter (`uploadLimiter`: 10 uploads per 15 min per IP), reduce max file size to 10 MB (sufficient for passports and PDFs), and consider streaming uploads directly to S3 via `@aws-sdk/lib-storage` (`Upload`).

---

#### Finding CONFIG-001: SMS and Email Providers Unconfigured in Production Environment
- **Category:** Environment & Configuration
- **Severity:** Medium
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`backend/src/config/environment.js:18-33`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/config/environment.js#L18-L33)
- **Current Behavior:** `environment.js` fails closed for JWT and MongoDB, but does NOT validate `TWILIO_*` / `FAST2SMS_*` or `RESEND_API_KEY` / `SMTP_*`.
- **Impact:** In production, phone OTP dispatch fails at runtime with `'SMS provider is currently not configured'`, blocking customers at the Review step.
- **Recommended Fix:** Add required SMS and Email variables to `environment.js` production validation.

---

#### Finding INFO-001: Public OCR Diagnostics Endpoint Discloses Server Internals
- **Category:** Information Disclosure
- **Severity:** Low
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`backend/src/controllers/health.controller.js:28-67`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/controllers/health.controller.js#L28-L67)
- **Current Behavior:** `GET /api/v1/health/ocr-diagnostics` is publicly accessible without authentication. It exposes OS platform, architecture, Node version, glibc version, Sharp version, and storage bucket name.
- **Impact:** Provides reconnaissance data to potential attackers.
- **Recommended Fix:** Restrict `/api/v1/health/ocr-diagnostics` to authenticated Admins (`authenticate, authorize(ROLES.ADMIN)`).

---

#### Finding AUTH-003: Lack of CSRF Token on Cross-Origin Cookie Refresh Endpoint
- **Category:** Authentication / CSRF
- **Severity:** Low
- **Confidence:** Medium
- **Status:** Potential risk
- **Affected File:** [`backend/src/routes/auth.routes.js:41`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/routes/auth.routes.js#L41)
- **Current Behavior:** Refresh endpoint accepts cross-site cookie (`sameSite: 'none'`) without requiring a custom header or CSRF token.
- **Impact:** Cross-origin sites on allowed origins can trigger session rotations.
- **Recommended Fix:** Require a custom client header (e.g., `X-Requested-With: XMLHttpRequest` or an anti-CSRF token) on `/api/v1/auth/refresh`.

---

#### Finding LOG-001: Cleartext OTPs and Reset Tokens Logged in Fallback Mode
- **Category:** Logging & Privacy
- **Severity:** Low
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`backend/src/services/sms.service.js:46`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/sms.service.js#L46) and [`backend/src/services/email.service.js:56, 131`](file:///c:/Users/Acer/Desktop/MRVisa/backend/src/services/email.service.js#L56)
- **Current Behavior:** Simulated mode logs OTP values and password reset links to console output.
- **Impact:** Log aggregation systems in staging or dev could capture active security tokens.
- **Recommended Fix:** Mask tokens in logs (`code.slice(0, 2) + '****'`).

---

#### Finding DEP-001: Known Vulnerable Dependency (`xlsx`) in Production Dependencies
- **Category:** Dependencies
- **Severity:** Low
- **Confidence:** High
- **Status:** Confirmed issue
- **Affected File:** [`backend/package.json:47`](file:///c:/Users/Acer/Desktop/MRVisa/backend/package.json#L47)
- **Current Behavior:** `xlsx ^0.18.5` is listed in production `dependencies`. It has known Prototype Pollution (GHSA-4r6h-8v6p-xvw6) and ReDoS (GHSA-5pgg-2g8v-p4x9) vulnerabilities.
- **Impact:** While only used in `seedExcelDatabase.js`, the vulnerable library is packaged in production containers.
- **Recommended Fix:** Move `xlsx` to `devDependencies` or replace with `exceljs`.

---

## 17. Prioritized Remediation Roadmap

### Phase P0: Urgent Security & Payment Integrity Blockers (Before Any Public Launch)
1. **[PAY-001] Wire Payment Gateway in Step 5:** Connect `handleProceedToPayment()` in `VisaApplicationPage.jsx` to `/api/v1/payments/create-order` and mount the Razorpay checkout modal before creating the application record.
2. **[CORS-001] Fix Permissive CORS Regex:** Restrict origin matching in `security.middleware.js` to exact production domains (`https://nimufly.com`, `https://www.nimufly.com`, `https://mrvisa.vercel.app`).
3. **[CONFIG-001] Provision Live SMS & Email Credentials:** Configure Twilio / Fast2SMS credentials and Resend / SMTP API keys on the Render dashboard.

### Phase P1: Important Fixes Before Production
4. **[AUTH-001] Isolate Admin Tokens in Memory:** Refactor `adminTokenStore` to store tokens in memory, eliminating `localStorage` XSS exposure.
5. **[AUTH-002] Hash Refresh Tokens in MongoDB:** Update `RefreshToken` model and `auth.service.js` to store SHA-256 hashes instead of plaintext tokens.
6. **[DOS-001] Add Upload Rate Limiting & Reduce Ceiling:** Add `uploadLimiter` (10 uploads per 15 min per IP) and lower maximum upload limit from 25 MB to 10 MB.
7. **[INFO-001] Restrict OCR Diagnostics Endpoint:** Add `authenticate, authorize(ROLES.ADMIN)` to `/api/v1/health/ocr-diagnostics`.

### Phase P2: Reliability and Hardening Improvements
8. **[AUTH-003] Add CSRF Protection for Refresh Token:** Require `X-Requested-With` header on POST `/auth/refresh`.
9. **[DEP-001] Remove `xlsx` from Production Dependencies:** Move `xlsx` to `devDependencies`.
10. **[LOG-001] Redact Tokens in Simulated Logs:** Mask verification codes and reset URLs in logger messages.

### Phase P3: Future Enhancements
11. **Cloudflare WAF Rate Limiting:** Enforce edge-level IP throttling on `/api/v1/auth/*` and `/api/v1/documents/*`.
12. **Automated ClamAV Document Scanning:** Add virus/malware scanning in the document upload pipeline.

---

## 18. Production-Readiness Checklist

- [x] Passwords hashed with bcryptjs (cost 12)
- [x] Customer access tokens held in memory (zero localStorage persistence)
- [x] Refresh tokens rotated with replay attack detection
- [x] Phone Verify button completely removed from traveller form UI
- [x] Phone OTP triggered strictly from Review screen "Continue to Payment"
- [x] Phone OTP hashed with HMAC-SHA256, 60s cooldown, max 5 attempts
- [x] Document storage keys randomized (UUIDs, no raw filenames)
- [x] Document files stored privately in Cloudflare R2 (presigned URLs only)
- [x] Document access checked for application ownership
- [x] Visa pricing calculated on server and frozen in pricing snapshot
- [x] Admin routes protected by server-side RBAC
- [x] Magic-byte inspection for uploaded documents
- [ ] **Payment gateway connected to customer checkout flow (BLOCKED: PAY-001)**
- [ ] **Strict CORS origin allowlist configured (BLOCKED: CORS-001)**
- [ ] **Live SMS provider credentials configured on server (BLOCKED: CONFIG-001)**
- [ ] **Admin tokens moved to in-memory storage (BLOCKED: AUTH-001)**
- [ ] **Upload rate limiter implemented to protect 512MB RAM (BLOCKED: DOS-001)**

---

## 19. Items Requiring Manual / Live Verification

The following items cannot be fully verified from local static code and require live inspection on production hosting dashboards:

1. **Live Environment Variables on Render:** Confirm that production environment secrets (`MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`) are configured and active.
2. **Cloudflare R2 Bucket Permissions:** Confirm that the R2 bucket `nimufly-documents` has public bucket access **disabled** so objects cannot be accessed via direct S3 URLs without a signed token.
3. **Razorpay Production Mode:** Confirm that Razorpay Webhooks are configured pointing to `https://mrvisa.onrender.com/api/v1/payments/webhook` with the matching `RAZORPAY_WEBHOOK_SECRET`.
4. **Vercel Production Domain:** Confirm that the live frontend is deployed with `VITE_API_BASE_URL=https://mrvisa.onrender.com/api/v1`.

---

## 20. Final Assessment and Go/No-Go Recommendation

### Verdict Summary

| Milestone | Assessment | Recommendation |
| :--- | :--- | :--- |
| **Safe to proceed with further development?** | **YES** | Safe to continue local feature work, testing, and UI polish. |
| **Safe to deploy to production?** | **NO** | Blocked until CORS-001 and CONFIG-001 are resolved. |
| **Safe to accept real customer passport documents?** | **NO** | Blocked until CORS-001 and DOS-001 memory protection are resolved. |
| **Safe to accept real payments?** | **NO** | Blocked until PAY-001 connects Razorpay to the visa checkout flow. |

---

### Top Five Immediate Actions

1. **Connect Razorpay to Visa Application Flow (PAY-001):** Wire `handleProceedToPayment` in `VisaApplicationPage.jsx` to call `/api/v1/payments/create-order` and mount the Razorpay checkout handler so applications require paid transactions before submission.
2. **Lock Down CORS Origin Allowlist (CORS-001):** Remove `.endsWith('.vercel.app')` and `.endsWith('nimufly.com')` from `security.middleware.js`, replacing with exact allowed domain names.
3. **Configure Live Twilio / SMS Credentials on Render (CONFIG-001):** Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` on the hosting dashboard so live mobile OTPs can be delivered.
4. **Isolate Admin Tokens in Memory (AUTH-001):** Remove `localStorage.setItem('mrvisa_admin_token')` from `apiClient.js` and store admin tokens in memory.
5. **Add Upload Rate Limiter & Reduce Max File Size (DOS-001):** Add `uploadLimiter` (10 uploads per 15 min) and set `fileSize: 10 * 1024 * 1024` in `upload.middleware.js` to protect against container OOM crashes.
