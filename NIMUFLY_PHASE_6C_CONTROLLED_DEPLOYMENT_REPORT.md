# NIMUFLY — PHASE 6C CONTROLLED DEPLOYMENT REPORT

**Verdict:** `PHASE 6C BLOCKED — PRECONDITIONS NOT SATISFIED`  
**Audit Date:** December 11, 2026  
**Local Git Revision:** `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`main` — nothing staged, committed, pushed, or deployed)  
**Remote Revision (`origin/main`):** `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`https://github.com/mehimanshuNegi/MrVisa.git`)  

---

## A. Executive Verdictac

Controlled Git commit, push, and live deployment (`Gate 3`) **stopped before committing or pushing** because mandatory Phase 6C Sections 5, 6, and 10 preconditions cannot be verified or satisfied locally without Render (`mrvisa`) and Vercel (`nimufly`) dashboard access:

1. **Render & Vercel Live Environment Configuration (`NOT VERIFIED`):** Neither `render` nor `vercel` CLI is installed locally (`DOT_VERCEL=False`, `HOME_VERCEL=False`, `HOME_RENDER=False`). Live Render and Vercel environment variables, Test-Mode key parity, and Google Client ID parity cannot be inspected locally. Local code & config now default `ENABLE_PASSPORT_OCR` to `false` in production (`backend/src/config/environment.js`) and explicitly declare `ENABLE_PASSPORT_OCR="false"` in `render.yaml`, while local `.env.production` lacks `VITE_RAZORPAY_KEY_ID` and local `backend/.env` lacks `OTP_HMAC_SECRET`, SMS provider credentials (`TWILIO_*`/`FAST2SMS_API_KEY`), `RESEND_API_KEY`, and `EMAIL_FROM` (manual Render & Vercel dashboard configuration handled by operator).
2. **Simultaneous Auto-Deployment Coordination Risk:** GitHub deployment metadata (`gh api repos/mehimanshuNegi/MrVisa/deployments`) confirms **`vercel[bot]` automatically deploys every push to `main`** (latest deployment ID `6999362296` at `c9106e4d80bc47898ab70a4401d212e53ebe204c`). Render auto-deploy status, build commands, and current Render deployment/rollback IDs are `NOT VERIFIED` without Render dashboard access. Pushing to `main` risks shipping the Vercel frontend ahead of the Render Docker backend without backend-first coordination or maintenance gating.
3. **Host vs Container Runtime Gap:** Workstation runs Node `v24.14.0` on Windows and `dockerDesktopLinuxEngine` is offline locally, whereas `Dockerfile` and `backend/package.json` target Ubuntu 24.04 (`GLIBC 2.39`) + Node `22.x`.

**Code, Manifest & Database Status:** All local code, lockfiles, static assets, offline + CDP suites (`368/368`), and Atlas Stage A/B migrations (`NO_OP` idempotency) passed verification cleanly; zero code/config blockers remain once dashboard environments and deploy ordering are confirmed.

---

## B. Final Git Manifest & Excluded Files

- **Exact Working Tree State (`HEAD = c9106e4d80bc47898ab70a4401d212e53ebe204c`, branch `main`):**
  - `115` modified tracked files (`M`), `0` deleted (`D`), `0` renamed (`R`), `63` untracked files, `0` staged files, `0` sensitive files in `git ls-files`.
- **Clean External Source Backup:** `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6c_backup_20261211_2305` (`327` files, `LEAKS=0` — excludes `.git`, `.env*`, `node_modules`, `dist`, `uploads`, `logs`, `*.xlsx`).
- **Package / Lockfile & Whitespace / Secret Audit:**
  - `package.json` vs `package-lock.json`: dependencies match cleanly (`FE_MISMATCHES []`).
  - `backend/package.json` vs `backend/package-lock.json`: dependencies match cleanly (`BE_MISMATCHES []`, `engines: { node: '22.x' }`).
  - Secret scan across `162` modified/untracked non-doc files: `SECRET_HITS=0`.
  - `git diff --check` exited `0` (fixed the 3 prior whitespace issues in `security.middleware.js:379` and `AccountPage.jsx:2556,2735`).
  - Phase 6B backup uploaded PDF identified without exposing contents (not deleted): `C:\Users\Acer\Desktop\MRVisa_Backups\nimufly_phase6b_backup_20261211_223313\backend\uploads\applications\6ab801b6a0482a68ba8e1656\1790443958718-01db11f72fe16616176327a4d5ab9a9f.pdf` (same path also present in `nimufly_phase6a_backup_20261211_214718`; excluded cleanly from `nimufly_phase6c_backup_20261211_2305`).
- **Strictly Excluded from Future Production Commit ([NIMUFLY_PROPOSED_COMMIT_MANIFEST.md](file:///c:/Users/Acer/Desktop/MRVisa/NIMUFLY_PROPOSED_COMMIT_MANIFEST.md)):**
  - `.env`, `.env.production`, `backend/.env`, `uploads/`, `backend/uploads/`, `*.xlsx`, `dist/`, `node_modules/`, `MRVisa_Backups/`.
  - Pre-Phase-0 legacy ad-hoc scripts (`verifyGuestAndAuthApplicationFlow.js`, `verifyLocalCheckoutFailuresFix.js`, `verifyPaymentCheckoutIntegration.js`, `verifyStandardRazorpayCheckout.js`, `verifyTwoStageVisaPaymentModel.js`).
  - Internal `NIMUFLY_*.md` security/audit/cutover/runbook reports *(kept outside production commit unless separately approved and sanitized; `.dockerignore` does not hide GitHub pushes)*.

---

## C. Environment Configuration Status *(Secrets Redacted)*

### Startup Mandatory vs Optional Analysis (`backend/src/config/environment.js`)
- **Mandatory Startup Variables (`isProd === true` fails closed if missing/dev-fallback):** `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.
- **Degraded / Feature-Critical Variables (server starts, feature disabled or insecure default if missing):** `OTP_HMAC_SECRET`, `CLIENT_URL` (defaults to `http://localhost:5173`), `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET`, `GOOGLE_CLIENT_ID`, `STORAGE_*` (R2), SMS (`TWILIO_*` or `FAST2SMS_API_KEY`), Email (`RESEND_API_KEY` + `EMAIL_FROM`), **`ENABLE_PASSPORT_OCR`** (**defaults to `true` when unset**).

### Render (`mrvisa`) Audit Table
| Variable | Live Render Dashboard | Repo `render.yaml` | Local `backend/.env` *(Shared DB/R2 ref)* | Notes / Provider Source |
|---|---|---|---|---|
| `NODE_ENV` | `NOT VERIFIED` | `PRESENT` (`production`) | `PRESENT` (`development`) | Required `production` on Render |
| `PORT` | `NOT VERIFIED` | `PRESENT` (`5000`) | `MISSING` | `5000` in `Dockerfile` & `render.yaml` |
| `CLIENT_URL` | `NOT VERIFIED` | `PRESENT` (starts `https://nimufly.vercel.app`) | `PRESENT` | Must list `https://nimufly.vercel.app` first |
| `MONGODB_URI` | `NOT VERIFIED` | Dashboard secret | `PRESENT` | Existing Atlas `test` cluster |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | `NOT VERIFIED` | Dashboard secret | `PRESENT` | Strong random `>= 32` chars |
| `OTP_HMAC_SECRET` | `NOT VERIFIED` | Dashboard secret | `MISSING` | Generate/confirm 32+ char secret on Render |
| `TRUST_PROXY` | `NOT VERIFIED` | Dashboard setting | `PRESENT` | Set `1` behind Render reverse proxy |
| `GOOGLE_CLIENT_ID` | `NOT VERIFIED` | Dashboard setting | `PRESENT` | Must match Vercel `VITE_GOOGLE_CLIENT_ID` |
| `RAZORPAY_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET` | `NOT VERIFIED` | Dashboard secret | `PRESENT` (`TEST_MODE` `rzp_test_*`) | Must stay Razorpay Test Mode |
| `STORAGE_PROVIDER` / `_ENDPOINT` / `_BUCKET` / `_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` | `NOT VERIFIED` | Dashboard secret | `PRESENT` | Existing private Cloudflare R2 bucket |
| SMS (`TWILIO_*` or `FAST2SMS_API_KEY`) | `NOT VERIFIED` | Dashboard secret | `MISSING` | Required for live OTP SMS delivery |
| `RESEND_API_KEY` / `EMAIL_FROM` | `NOT VERIFIED` | Dashboard secret | `MISSING` | Required for live email verification/support |
| `ENABLE_PASSPORT_OCR` | `NOT VERIFIED` | `PRESENT` (`"false"`) | `MISSING` *(prod default now `false`)* | **Defaults `false` in production (`environment.js`) & `"false"` in `render.yaml`** |

### Vercel (`nimufly`) Audit Table
| Variable | Live Vercel Dashboard | Local `.env.production` | Notes |
|---|---|---|---|
| `VITE_DATA_SOURCE` | `NOT VERIFIED` | `PRESENT` (`api`) | Must be `api` |
| `VITE_API_BASE_URL` | `NOT VERIFIED` | `PRESENT` (`https://mrvisa.onrender.com/api/v1`) | Must point to Render backend |
| `VITE_GOOGLE_CLIENT_ID` | `NOT VERIFIED` | `PRESENT` | Must match Render `GOOGLE_CLIENT_ID` |
| `VITE_RAZORPAY_KEY_ID` | `NOT VERIFIED` | **`MISSING`** | Must match Render Test Mode `RAZORPAY_KEY_ID` (`rzp_test_*`); never put secrets in `VITE_*` |

### Manual Operator Configuration Checklist Required to Unblock Phase 6C
1. **Render Dashboard (`https://dashboard.render.com` -> `mrvisa`):** Confirm/set `ENABLE_PASSPORT_OCR=false`, `OTP_HMAC_SECRET` (32+ chars), `TRUST_PROXY=1`, `CLIENT_URL` (`https://nimufly.vercel.app,...`), `MONGODB_URI`, `JWT_*`, `STORAGE_*` (R2), `RAZORPAY_*` (`rzp_test_*` Test Mode), `GOOGLE_CLIENT_ID`, SMS (`TWILIO_*` or `FAST2SMS_API_KEY`), and Resend (`RESEND_API_KEY`, `EMAIL_FROM`), AND confirm Render **Auto-Deploy** branch (`main`) & current rollback deployment ID.
2. **Vercel Dashboard (`https://vercel.com` -> `nimufly`):** Confirm/set `VITE_DATA_SOURCE=api`, `VITE_API_BASE_URL=https://mrvisa.onrender.com/api/v1`, `VITE_GOOGLE_CLIENT_ID` (exact match to Render `GOOGLE_CLIENT_ID`), and `VITE_RAZORPAY_KEY_ID` (exact match to Render `rzp_test_*` Key ID).
3. **Deployment Sequence Decision (Section 10):** Confirm whether to temporarily disable Vercel Git auto-deploy so Render deploys backend-first cleanly (recommended), OR explicitly approve simultaneous push-triggered deployment with maintenance window acceptance.

---

## D–J. Revision, Hosting, Build, Smoke & Resource Status Ledger

| Area | Classification | Observed Evidence |
|---|---|---|
| **Local Git Commit SHA / Remote** | **Pre-Commit Blocked** | Local `HEAD` = `c9106e4d80bc47898ab70a4401d212e53ebe204c`; remote `origin/main` = `c9106e4d80bc47898ab70a4401d212e53ebe204c` (`0` unexpected commits) |
| **Render (`mrvisa`) Revision & Settings** | **NOT VERIFIED** | Pre-push `GET https://mrvisa.onrender.com/api/v1/health` returned `200` (`version: 1.0.0`, `UP`, Atlas connected — prior `c9106e4` baseline). Render dashboard deployment ID, env vars & build settings inaccessible locally |
| **Vercel (`nimufly`) Revision & Settings** | **NOT VERIFIED** | GitHub deployments shows `vercel[bot]` active Production deploy `6999362296` at `c9106e4` (`https://nimufly.vercel.app/` returned `200`). Vercel dashboard env vars inaccessible locally |
| **Local Code, Lint, Build & Tests** | **Locally Verified** | **368/368** offline + Chrome CDP assertions across **12 suites** (verified cleanly against identical JS/HTML/config source); `oxlint` `0` err / `262` warn; `vite build` `10.13s` (`413.45 kB` / `121.73 kB` gzip); `145/145` `node --check`; `8/8` assets (`MISSING=0`); `0/0/0` npm audit CVEs |
| **Linux Container / Production Stability** | **Not Verified** | `dockerDesktopLinuxEngine` offline locally; workstation runs Node `v24.14.0` vs Render `22.x`; post-deploy Render 10-min RSS observation blocked pending deploy |
| **Live Public Smoke & CORS Checks** | **Not Run on New Release** | Blocked pending authorized Gate 3 commit/deploy |
| **End-to-End Provider Integrations** | **Not Verified** | Live SMS (DLT), Resend, Google OAuth, Razorpay `rzp_test_*` checkout/webhook, R2 round-trip deferred to Gate 4 |

---

## K. Existing Database & Pricing Preservation Checks

- Verified read-only against Atlas DB `test` during Phase 6C preflight: `dbName: "test"`, `dupVerifiedPhones: 0`, `rtPlainCount: 0`, `vcActiveCount: 0`, `payments` (`87`), `visas` (`30`), `countries` (`54`), active documentation & flight prices untouched.
- `node backend/src/scripts/migratePhase3And4Indexes.js --stage=all` exited `0`: Stage A **`17/17 NO_OP`**, Stage B **`NO_OP` (`Already swapped to token_unique_sparse_v2`)**, Stage C **`2/2 PLANNED_DROP_POST_CUTOVER`** (unexecuted per policy; requires Gate 4 + separate approval).

---

## L–N. Blockers, Deviations & Phase 6D Checklist

- **Why Stopped Here:** Missing live Render/Vercel dashboard verification (especially mandatory `ENABLE_PASSPORT_OCR=false`, `VITE_RAZORPAY_KEY_ID`, `OTP_HMAC_SECRET`, SMS/Resend keys) plus uncoordinated simultaneous `vercel[bot]` auto-deploy on `main` pushes (`Section 5` & `Section 10`).
- **Deviations / Notes:** Fixed backup exclusion filter after discovering a local PDF inside `backend/uploads/` in the earlier Phase 6B backup folder (`nimufly_phase6b_backup_20261211_223313`); created clean `LEAKS=0` Phase 6C backup (`nimufly_phase6c_backup_20261211_2305`). Left repository uncommitted at `c9106e4`.
- **Phase 6D Readiness Prerequisites (After Phase 6C Eventually Completes):**
  1. Confirm operator env & deploy-sequence approvals above -> execute Phase 6C commit/push/backend-first deploy + 10-min Render observation + public smoke checks.
  2. Configure `pricingUnit` on active flight package (`verified-flight-reservation`) via `/admin/dummy-tickets`.
  3. Execute controlled Gate 4 end-to-end provider tests (`rzp_test_*`, SMS, Resend, Google OAuth, R2).
  4. Obtain separate approval for Gate 5 Stage C index cleanup.
