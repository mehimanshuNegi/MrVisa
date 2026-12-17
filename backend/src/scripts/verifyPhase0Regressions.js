/**
 * NimuFly Phase 0 Automated Regression Suite
 * Zero live DB / Zero R2 mutations — mocks browser globals and globalThis.fetch.
 */

import fs from 'fs';
import path from 'path';
import { register } from 'node:module';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

// Allow Node ESM to resolve Vite-style extensionless relative imports inside src/
const esmFallbackLoader = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err.code === 'ERR_MODULE_NOT_FOUND' && (specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.endsWith('.js')) {
      return nextResolve(specifier + '.js', context);
    }
    throw err;
  }
}
`;
register('data:text/javascript;base64,' + Buffer.from(esmFallbackLoader).toString('base64'));

// ---------------------------------------------------------------------------
// 1. Browser Environment & Fetch Mock Setup (before importing frontend modules)
// ---------------------------------------------------------------------------
const storageMap = new Map();
const dispatchedEvents = [];
const eventListeners = new Map();

globalThis.localStorage = {
  getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
  setItem: (key, val) => storageMap.set(key, String(val)),
  removeItem: (key) => storageMap.delete(key),
  clear: () => storageMap.clear()
};

globalThis.window = {
  addEventListener: (type, fn) => {
    const list = eventListeners.get(type) || [];
    list.push(fn);
    eventListeners.set(type, list);
  },
  removeEventListener: (type, fn) => {
    const list = eventListeners.get(type) || [];
    eventListeners.set(type, list.filter((item) => item !== fn));
  },
  dispatchEvent: (evt) => {
    dispatchedEvents.push(evt);
    const list = eventListeners.get(evt.type) || [];
    list.forEach((fn) => fn(evt));
    return true;
  }
};

globalThis.CustomEvent = class CustomEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.detail = options.detail;
  }
};

const fetchCalls = [];
let nextFetchHandler = null;

globalThis.fetch = async (url, options = {}) => {
  const callRecord = {
    url: String(url),
    method: (options.method || 'GET').toUpperCase(),
    headers: { ...(options.headers || {}) },
    credentials: options.credentials,
    body: options.body
  };
  fetchCalls.push(callRecord);

  if (typeof nextFetchHandler === 'function') {
    return nextFetchHandler(callRecord);
  }

  return makeJsonResponse(200, { success: true, data: [] });
};

function makeJsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null)
    },
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

// Import frontend services & validators AFTER mocks are installed
const {
  apiClient,
  AUTH_CONTEXTS,
  resolveAuthContext,
  tokenStore,
  customerTokenStore,
  adminTokenStore
} = await import('../../../src/services/apiClient.js');
const { authService } = await import('../../../src/services/authService.js');
const { adminService } = await import('../../../src/services/adminService.js');
const { applicationService } = await import('../../../src/services/applicationService.js');
const { visaService } = await import('../../../src/services/visaService.js');
const { countryService } = await import('../../../src/services/countryService.js');
const { documentationService } = await import('../../../src/services/documentationService.js');
const { dummyTicketService } = await import('../../../src/services/dummyTicketService.js');
const { validatePhone: frontendValidatePhone } = await import('../../../src/utils/phoneValidator.js');
const { validatePhone: backendValidatePhone } = await import('../utils/phoneValidator.js');

// ---------------------------------------------------------------------------
// 2. Test Runner Helpers
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;

function assert(condition, label, details = '') {
  if (condition) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${label}${details ? ` (${details})` : ''}`);
  }
}

function resetState() {
  fetchCalls.length = 0;
  dispatchedEvents.length = 0;
  nextFetchHandler = null;
  customerTokenStore.clearAuth();
  adminTokenStore.clearAuth();
  localStorage.clear();
}

// ---------------------------------------------------------------------------
// Suite A: Task 0.2 — Explicit Auth Context & Customer/Admin Isolation
// ---------------------------------------------------------------------------
console.log('\nSuite A: Task 0.2 — Admin Auth & Token Routing');

assert(
  resolveAuthContext('/admin/stats') === AUTH_CONTEXTS.ADMIN &&
  resolveAuthContext('/applications') === AUTH_CONTEXTS.CUSTOMER &&
  resolveAuthContext('/applications', AUTH_CONTEXTS.ADMIN) === AUTH_CONTEXTS.ADMIN &&
  resolveAuthContext('/visas', AUTH_CONTEXTS.NONE) === AUTH_CONTEXTS.NONE,
  'resolveAuthContext honors explicit context and avoids attaching admin to shared endpoints by default'
);

resetState();
adminTokenStore.setAuth({
  accessToken: 'admin-token-001',
  user: { id: 'adm-1', email: 'admin@nimufly.com', role: 'SUPER_ADMIN' }
});
customerTokenStore.setAuth({
  accessToken: 'cust-token-002',
  user: { id: 'cust-1', email: 'cust@example.com', role: 'USER' }
});

nextFetchHandler = async (call) => {
  if (call.url.includes('upload')) {
    return makeJsonResponse(200, { success: true, data: { url: 'https://cdn.example/img.png' } });
  }
  if (call.method === 'GET' && !call.url.includes('/admin/stats')) {
    return makeJsonResponse(200, { success: true, data: [] });
  }
  return makeJsonResponse(200, { success: true, data: {} });
};

await apiClient('/admin/stats');
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', '/admin/* auto context uses admin token');

await adminService.uploadImage(new Blob(['img'], { type: 'image/png' }));
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'adminService.uploadImage uses admin token');

await applicationService.getApplications({ authContext: AUTH_CONTEXTS.ADMIN });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'Admin application listing uses admin token on /applications');

await applicationService.getApplications();
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer cust-token-002', 'Customer application listing uses customer token on /applications');

await visaService.getAllVisas({ authContext: AUTH_CONTEXTS.ADMIN });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'Admin visa listing uses admin token on /visas');

await visaService.getAllVisas();
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer cust-token-002', 'Customer visa listing uses customer token on /visas');

await countryService.getAllCountries({ authContext: AUTH_CONTEXTS.ADMIN });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'Admin country listing uses admin token on /countries');

await documentationService.getAllServices({}, { authContext: AUTH_CONTEXTS.ADMIN });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'Admin documentation listing uses admin token');

await documentationService.getMyRequests();
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer cust-token-002', 'Customer documentation listing uses customer token');

await dummyTicketService.getAllRequests();
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'Admin dummy ticket listing uses admin token');

await dummyTicketService.getMyRequests();
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer cust-token-002', 'Customer dummy ticket listing uses customer token');

// Admin mutations default to admin context even when customer token exists
await applicationService.updateApplication('NMF-123', { status: 'UNDER_REVIEW' }, { authContext: AUTH_CONTEXTS.ADMIN });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'applicationService.updateApplication uses admin token with explicit admin authContext');

await applicationService.deleteApplication('NMF-123');
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'applicationService.deleteApplication defaults to admin token');

await visaService.updateVisa('v-1', { title: 'Test' });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'visaService.updateVisa defaults to admin token');

await countryService.updateCountry('c-1', { name: 'UAE' });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'countryService.updateCountry defaults to admin token');

await dummyTicketService.updateRequestStatus('dt-1', { status: 'COMPLETED' });
assert(fetchCalls.at(-1).headers.Authorization === 'Bearer admin-token-001', 'dummyTicketService.updateRequestStatus defaults to admin token');

// Verify public reads NEVER inherit admin token when customer is logged out
customerTokenStore.clearAuth();
await visaService.getAllVisas();
assert(!fetchCalls.at(-1).headers.Authorization, 'Unauthenticated public /visas read never inherits active admin token');

await countryService.getAllCountries();
assert(!fetchCalls.at(-1).headers.Authorization, 'Unauthenticated public /countries read never inherits active admin token');

// Verify SUPER_ADMIN routing on legacy tokenStore.setAuth wrapper
tokenStore.setAuth({
  accessToken: 'super-admin-token',
  user: { id: 'sa-1', role: 'SUPER_ADMIN' }
});
assert(adminTokenStore.getToken() === 'super-admin-token' && !customerTokenStore.getToken(), 'tokenStore.setAuth routes SUPER_ADMIN strictly to adminTokenStore');

// Customer logout does not clear admin session
customerTokenStore.setAuth({ accessToken: 'cust-token-003', user: { id: 'cust-2', role: 'USER' } });
adminTokenStore.setAuth({ accessToken: 'admin-token-keep', user: { id: 'adm-1', role: 'ADMIN' } });
await authService.logout();
assert(
  fetchCalls.at(-1).url.endsWith('/auth/logout') &&
  fetchCalls.at(-1).headers.Authorization === 'Bearer cust-token-003' &&
  !customerTokenStore.getToken() &&
  adminTokenStore.getToken() === 'admin-token-keep',
  'Customer logout sends customer token, clears only customerTokenStore, and preserves adminTokenStore'
);

// Admin 401 clears only adminTokenStore, dispatches admin:auth:expired, does not call /auth/refresh
resetState();
adminTokenStore.setAuth({ accessToken: 'expired-admin', user: { id: 'adm-1', role: 'ADMIN' } });
customerTokenStore.setAuth({ accessToken: 'cust-token-keep', user: { id: 'cust-1', role: 'USER' } });
nextFetchHandler = async () => makeJsonResponse(401, { message: 'Admin token expired' });

let caughtAdmin401 = false;
try {
  await applicationService.getApplications({ authContext: AUTH_CONTEXTS.ADMIN });
} catch (err) {
  caughtAdmin401 = err.status === 401;
}
assert(
  caughtAdmin401 &&
  fetchCalls.length === 1 &&
  !fetchCalls.some((c) => c.url.includes('/auth/refresh')) &&
  !adminTokenStore.getToken() &&
  customerTokenStore.getToken() === 'cust-token-keep' &&
  dispatchedEvents.some((e) => e.type === 'admin:auth:expired'),
  'Expired admin 401 clears adminTokenStore, emits admin:auth:expired, skips /auth/refresh, and preserves customer session'
);

// Verify /auth/google 401 does not trigger /auth/refresh loop
resetState();
nextFetchHandler = async () => makeJsonResponse(401, { message: 'Invalid Google credential' });
let caughtGoogle401 = false;
try {
  await apiClient('/auth/google', { method: 'POST', body: { credential: 'bad' }, authContext: AUTH_CONTEXTS.NONE });
} catch (err) {
  caughtGoogle401 = err.status === 401;
}
assert(
  caughtGoogle401 && fetchCalls.length === 1,
  '401 from /auth/google does not trigger unnecessary /auth/refresh calls'
);

// ---------------------------------------------------------------------------
// Suite B: Task 0.3 — StrictMode Refresh Coalescing & Dashboard Restoration
// ---------------------------------------------------------------------------
console.log('\nSuite B: Task 0.3 — Refresh Coalescing & Dashboard Session Restoration');

resetState();
authService.setSessionActive(true);
nextFetchHandler = async (call) => {
  await new Promise((r) => setTimeout(r, 25));
  return makeJsonResponse(200, {
    success: true,
    data: {
      tokens: { accessToken: 'coalesced-access-999' },
      user: { id: 'u-99', email: 'traveler@example.com', role: 'USER' }
    }
  });
};

const [r1, r2] = await Promise.all([authService.refreshSession(), authService.refreshSession()]);
assert(
  r1 === true &&
  r2 === true &&
  fetchCalls.length === 1 &&
  fetchCalls[0].url.endsWith('/auth/refresh') &&
  customerTokenStore.getToken() === 'coalesced-access-999',
  'Concurrent StrictMode refreshSession() calls coalesce into a single POST /auth/refresh'
);

// Failed refresh clears session indicator cleanly
resetState();
authService.setSessionActive(true);
nextFetchHandler = async () => makeJsonResponse(401, { message: 'Refresh expired' });
const failedRefresh = await authService.refreshSession();
assert(
  failedRefresh === false &&
  !authService.hasSession() &&
  !customerTokenStore.getToken() &&
  fetchCalls.length === 1,
  'Failed refreshSession() clears nimufly_has_session without loops'
);

// Source checks for React components
const accountPageSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/pages/customer/AccountPage.jsx'), 'utf8');
assert(
  accountPageSrc.includes('isLoading: isAuthLoading') &&
  accountPageSrc.includes('activeRequestIdRef') &&
  accountPageSrc.includes('[isAuthLoading, isAuthenticated, authUserId, loadAccountData]') &&
  !accountPageSrc.includes(', tokenStore,'),
  'AccountPage waits for isAuthLoading, guards stale responses, and drops unused tokenStore'
);

const adminLayoutSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/pages/admin/AdminLayout.jsx'), 'utf8');
assert(
  adminLayoutSrc.includes('AUTH_CONTEXTS.ADMIN') &&
  adminLayoutSrc.includes("'admin:auth:expired'") &&
  !adminLayoutSrc.includes('window.location.reload()'),
  'AdminLayout uses explicit AUTH_CONTEXTS.ADMIN, listens to admin:auth:expired, and avoids page reload'
);

// ---------------------------------------------------------------------------
// Suite C: Task 0.4 — VisaFilterBar ReferenceError Removal
// ---------------------------------------------------------------------------
console.log('\nSuite C: Task 0.4 — VisaFilterBar State Hygiene');
const filterBarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/visa/VisaFilterBar.jsx'), 'utf8');
assert(
  !filterBarSrc.includes('setDocOpen') && !filterBarSrc.includes('docOpen'),
  'VisaFilterBar contains zero obsolete docOpen/setDocOpen references'
);

// ---------------------------------------------------------------------------
// Suite D: Task 0.5 — Frontend / Backend Phone Validation Parity
// ---------------------------------------------------------------------------
console.log('\nSuite D: Task 0.5 — Phone Validation Parity');
const parityCases = [
  { input: '9876543210', opts: { country: 'IN', nationality: 'Indian' }, valid: true, clean: '9876543210' },
  { input: '+919876543210', opts: { country: 'IN', nationality: 'Indian' }, valid: true, clean: '9876543210' },
  { input: '+91 9646399718', opts: { country: 'IN', nationality: 'Indian' }, valid: true, clean: '9646399718' },
  { input: ' 9876543210 ', opts: { country: 'IN', nationality: 'Indian' }, valid: true, clean: '9876543210' },
  { input: '919876543210', opts: { country: 'IN', nationality: 'Indian' }, valid: true, clean: '9876543210' },
  { input: '98765 43210', opts: { country: 'IN', nationality: 'Indian' }, valid: false },
  { input: '+91 98765 43210', opts: { country: 'IN', nationality: 'Indian' }, valid: false },
  { input: '98765-43210', opts: { country: 'IN', nationality: 'Indian' }, valid: false },
  { input: '(987)6543210', opts: { country: 'IN', nationality: 'Indian' }, valid: false },
  { input: '1234567890', opts: { country: 'IN', nationality: 'Indian' }, valid: false },
  { input: '4155552671', opts: { country: 'US', nationality: 'American', dialCode: '+1' }, valid: true }
];

for (const tc of parityCases) {
  const fe = frontendValidatePhone(tc.input, tc.opts);
  const be = backendValidatePhone(tc.input, tc.opts);
  const match = fe.isValid === tc.valid && be.isValid === tc.valid && fe.cleanNumber === be.cleanNumber && fe.error === be.error && (!tc.clean || fe.cleanNumber === tc.clean);
  assert(match, `FE/BE parity for "${tc.input}" (${tc.opts.country})`, `fe=${JSON.stringify(fe)} be=${JSON.stringify(be)}`);
}

console.log(`\n====================================================`);
console.log(`PHASE 0 REGRESSION SUITE: ${passed} PASSED, ${failed} FAILED`);
console.log(`====================================================\n`);

process.exit(failed > 0 ? 1 : 0);
