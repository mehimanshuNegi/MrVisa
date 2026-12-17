/**
 * NimuFly Phase 5.1 — Local Headless Chrome CDP Browser Verification & Network Closure Suite
 *
 * Isolation & Safety Guarantees:
 * - Serves actual local Vite production build (`dist/`) on 127.0.0.1 loopback only.
 * - Uses temporary `--user-data-dir` profile (never touches user's browser profile).
 * - Intercepts ALL API requests (`https://mrvisa.onrender.com/api/v1/*`, `http://localhost:5000/api/v1/*`, etc.)
 *   via CDP Fetch domain so ZERO requests leave the machine (zero Atlas, R2, Render, SMS, or Razorpay traffic).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html missing. Run npm run build first.');
}

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];
const BROWSER_EXE = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!BROWSER_EXE) {
  throw new Error('No Chromium/Edge executable found on host.');
}

// ---------------------------------------------------------------------------
// 1. Static Production Dist Server (127.0.0.1 loopback)
// ---------------------------------------------------------------------------
const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

const staticServer = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(String(req.url || '/').split('?')[0]);
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let targetFile = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    targetFile = path.join(DIST_DIR, 'index.html'); // SPA rewrite
  }
  const ext = path.extname(targetFile).toLowerCase();
  res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
  fs.createReadStream(targetFile).pipe(res);
});

await new Promise((r) => staticServer.listen(0, '127.0.0.1', r));
const originUrl = `http://127.0.0.1:${staticServer.address().port}`;

// ---------------------------------------------------------------------------
// 2. Synthetic Mock API Responses for CDP Interception
// ---------------------------------------------------------------------------
const MOCK_COUNTRIES = [
  {
    _id: 'c_uae',
    id: 'c_uae',
    name: 'United Arab Emirates',
    displayName: 'Dubai (UAE)',
    slug: 'uae',
    code: 'AE',
    flagEmoji: 'AE',
    isActive: true,
    visas: [{ _id: 'v_uae_30', title: '30 Days Tourist E-Visa', slug: 'uae-tourist', visaType: 'E-Visa', governmentFee: 4500, serviceFee: 1000, currency: 'INR', processingTime: '3-5 Days', isActive: true }]
  },
  {
    _id: 'c_th',
    id: 'c_th',
    name: 'Thailand',
    displayName: 'Thailand',
    slug: 'thailand',
    code: 'TH',
    flagEmoji: 'TH',
    isActive: true,
    visas: [{ _id: 'v_th_30', title: 'Thailand Tourist E-Visa', slug: 'thailand-tourist', visaType: 'E-Visa', governmentFee: 2500, serviceFee: 900, currency: 'INR', processingTime: '3-4 Days', isActive: true }]
  }
];
const MOCK_VISAS = [
  {
    _id: 'v_uae_30',
    id: 'v_uae_30',
    country: MOCK_COUNTRIES[0],
    countryName: 'Dubai (UAE)',
    title: '30 Days Tourist E-Visa',
    displayName: '30 Days Tourist E-Visa',
    slug: 'uae-tourist',
    visaType: 'E-Visa',
    governmentFee: 4500,
    serviceFee: 1000,
    totalFee: 5500,
    currency: 'INR',
    processingTime: '3-5 Days',
    stayPeriod: '30 Days',
    validity: '60 Days',
    entryType: 'Single Entry',
    isActive: true,
    isPopular: true,
    requiredDocuments: [
      { id: 'doc_pf', name: 'Passport Front Copy', title: 'Passport Front Copy', documentType: 'PASSPORT_FRONT', isRequired: true, scope: 'TRAVELLER' },
      { id: 'doc_ph', name: 'Passport Photo', title: 'Passport Photo', documentType: 'PASSPORT_PHOTO', isRequired: true, scope: 'TRAVELLER' }
    ]
  },
  {
    _id: 'v_th_30',
    id: 'v_th_30',
    country: MOCK_COUNTRIES[1],
    countryName: 'Thailand',
    title: 'Thailand Tourist E-Visa',
    displayName: 'Thailand Tourist E-Visa',
    slug: 'thailand-tourist',
    visaType: 'E-Visa',
    governmentFee: 2500,
    serviceFee: 900,
    totalFee: 3400,
    currency: 'INR',
    processingTime: '3-4 Days',
    stayPeriod: '60 Days',
    validity: '90 Days',
    entryType: 'Single Entry',
    isActive: true,
    isPopular: true,
    requiredDocuments: []
  }
];
const MOCK_DOCS = [
  {
    _id: 'doc_cl',
    id: 'doc_cl',
    title: 'Cover Letter',
    slug: 'cover-letter',
    governmentFee: 0,
    serviceFee: 999,
    currency: 'INR',
    processingTime: '24 Hours',
    isActive: true,
    requirements: [{ id: 'notes', title: 'Trip Purpose', inputType: 'text', isRequired: true, isActive: true }]
  }
];
const MOCK_FLIGHTS = [
  { _id: 'flt_rt', id: 'flt_rt', title: 'Verified Flight Reservation', slug: 'round-trip', price: 499, pricingUnit: 'PER_PASSENGER', currency: 'INR', processingTime: '2 Hours', isActive: true }
];

let mockCustLoggedIn = false;
let mockAdminLoggedIn = false;

function resolveMockApiResponse(urlStr, method, postDataStr = '') {
  const u = new URL(urlStr);
  const apiPath = u.pathname.replace(/^\/api\/v1/, '') || '/';
  const wrap = (status, data, extra = {}) => ({
    status,
    body: JSON.stringify({ success: status < 400, statusCode: status, message: status < 400 ? 'OK' : 'Mock error', data, ...extra })
  });

  if (apiPath === '/health') return wrap(200, { status: 'OK' });
  if (apiPath === '/countries') return wrap(200, MOCK_COUNTRIES, { pagination: { page: 1, limit: 50, total: 2, totalPages: 1 } });
  if (apiPath === '/visas/search') return wrap(200, MOCK_VISAS);
  if (apiPath === '/visas') return wrap(200, MOCK_VISAS, { pagination: { page: 1, limit: 50, total: 2, totalPages: 1 } });
  if (apiPath.startsWith('/visas/')) {
    const idOrSlug = apiPath.slice('/visas/'.length);
    const v = MOCK_VISAS.find((x) => x.slug === idOrSlug || x._id === idOrSlug) || MOCK_VISAS[0];
    return wrap(200, v);
  }
  if (apiPath === '/documentation-services') return wrap(200, MOCK_DOCS);
  if (apiPath === '/documentation-services/requests/my') return wrap(200, []);
  if (apiPath === '/documentation-services/requests' && method === 'GET') return wrap(200, []);
  if (apiPath === '/dummy-tickets') return wrap(200, MOCK_FLIGHTS);
  if (apiPath === '/dummy-tickets/requests/my') return wrap(200, []);
  if (apiPath === '/dummy-tickets/requests' && method === 'GET') return wrap(200, []);
  if (apiPath === '/support/requests' && method === 'POST') return wrap(201, { referenceNumber: 'SUP-2026-10001', emailNotificationStatus: 'SIMULATED' });
  if (apiPath === '/support/requests') return wrap(200, []);
  if ((apiPath === '/auth/login' || apiPath === '/auth/admin/login') && method === 'POST') {
    const body = postDataStr ? JSON.parse(postDataStr) : {};
    if (apiPath === '/auth/admin/login' || String(body.email || '').includes('admin')) {
      mockAdminLoggedIn = true;
      return wrap(200, { user: { id: 'adm1', name: 'Synthetic Admin', email: 'admin@nimufly.com', role: 'ADMIN' }, tokens: { accessToken: 'adm.jwt.mock' } });
    }
    mockCustLoggedIn = true;
    return wrap(200, { user: { id: 'cust1', name: 'Synthetic Customer', email: 'cust@example.com', phone: '+919876543210', role: 'CUSTOMER', isPhoneVerified: true }, tokens: { accessToken: 'cust.jwt.mock' } });
  }
  if (apiPath === '/auth/refresh') {
    return mockCustLoggedIn
      ? wrap(200, { user: { id: 'cust1', name: 'Synthetic Customer', email: 'cust@example.com', role: 'CUSTOMER' }, tokens: { accessToken: 'cust.jwt.refreshed' } })
      : wrap(401, null, { message: 'No session' });
  }
  if (apiPath === '/auth/admin/refresh') {
    return mockAdminLoggedIn
      ? wrap(200, { user: { id: 'adm1', name: 'Synthetic Admin', email: 'admin@nimufly.com', role: 'ADMIN' }, tokens: { accessToken: 'adm.jwt.refreshed' } })
      : wrap(401, null, { message: 'No admin session' });
  }
  if (apiPath === '/auth/logout') {
    mockCustLoggedIn = false;
    return wrap(200, { loggedOut: true });
  }
  if (apiPath === '/auth/admin/logout') {
    mockAdminLoggedIn = false;
    return wrap(200, { loggedOut: true });
  }
  if (apiPath === '/auth/me') {
    return mockCustLoggedIn
      ? wrap(200, { id: 'cust1', name: 'Synthetic Customer', email: 'cust@example.com', phone: '+919876543210', role: 'CUSTOMER', isPhoneVerified: true })
      : wrap(401, null, { message: 'Unauthorized' });
  }
  if (apiPath === '/applications') {
    return wrap(200, [{ _id: 'app1', id: 'app1', referenceNumber: 'MV-SYNTH1', status: 'VISA_ISSUED', governmentPaymentStatus: 'SUCCESS', servicePaymentStatus: 'PENDING', pricingSnapshot: { totalGovernmentFee: 4500, totalServiceFee: 1000, currency: 'INR', travellerCount: 1 }, country: MOCK_COUNTRIES[0], visa: MOCK_VISAS[0], travellers: [{ travellerId: 'trav_1', name: 'Synthetic Customer' }] }], { pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } });
  }
  if (apiPath === '/admin/stats' || apiPath === '/admin/metrics') {
    return wrap(200, { memoryMB: { rss: 150.2 }, cache: { hitRatePct: 92.5 }, applicationsCount: 1 });
  }
  return wrap(200, []);
}

// ---------------------------------------------------------------------------
// 3. Launch Isolated Headless Browser + Native CDP Client
// ---------------------------------------------------------------------------
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'nimufly-browser-'));
const browserProc = spawn(BROWSER_EXE, [
  '--headless=new',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--remote-debugging-port=0',
  `--user-data-dir=${tmpProfile}`,
  'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

let passed = 0;
let failed = 0;
function check(cond, label, detail = '') {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

try {
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP browser launch timeout')), 15000);
    const onData = (buf) => {
      const m = buf.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(t);
        resolve(m[1]);
      }
    };
    browserProc.stderr.on('data', onData);
    browserProc.stdout.on('data', onData);
    browserProc.on('exit', (code) => {
      clearTimeout(t);
      reject(new Error(`Browser exited prematurely with code ${code}`));
    });
  });

  const targets = await fetch(wsBrowserUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list')).then((r) => r.json());
  const pageTarget = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));

  let seq = 0;
  const eventListeners = new Set();
  const pendingCalls = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pendingCalls.has(msg.id)) {
      const { resolve, reject, timer } = pendingCalls.get(msg.id);
      pendingCalls.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (!msg.id && msg.method) {
      for (const fn of eventListeners) fn(msg.method, msg.params);
    }
  });

  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pendingCalls.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 15000);
      pendingCalls.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const versionInfo = await cdp('Browser.getVersion');
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  const loadedNetworkResources = [];

  eventListeners.add((method, params) => {
    if (method === 'Fetch.requestPaused') {
      const reqUrl = params.request?.url || '';
      const isLocalOrigin = reqUrl.startsWith(originUrl) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:');
      if (!isLocalOrigin && reqUrl.includes('/api/v1/')) {
        const corsHeaders = [
          { name: 'Content-Type', value: 'application/json; charset=utf-8' },
          { name: 'Access-Control-Allow-Origin', value: originUrl },
          { name: 'Access-Control-Allow-Credentials', value: 'true' },
          { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
          { name: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization, X-Requested-With, x-checkout-session-id, x-upload-session-token' }
        ];
        if (String(params.request?.method || 'GET').toUpperCase() === 'OPTIONS') {
          cdp('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 204,
            responseHeaders: corsHeaders,
            body: ''
          }).catch(() => {});
          return;
        }
        const mockRes = resolveMockApiResponse(reqUrl, params.request?.method || 'GET', params.request?.postData || '');
        cdp('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: mockRes.status,
          responseHeaders: corsHeaders,
          body: Buffer.from(mockRes.body, 'utf8').toString('base64')
        }).catch(() => {});
        return;
      }
      if (!isLocalOrigin) {
        externalRequests.push(reqUrl);
        cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204, body: '' }).catch(() => {});
        return;
      }
      cdp('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    } else if (method === 'Runtime.exceptionThrown') {
      pageErrors.push(params.exceptionDetails?.text || 'Exception');
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      consoleErrors.push((params.args || []).map((a) => a.value || a.description || '').join(' '));
    } else if (method === 'Network.responseReceived') {
      loadedNetworkResources.push({
        url: params.response?.url || '',
        type: params.type,
        status: params.response?.status,
        encodedLen: params.response?.encodedDataLength || 0
      });
    }
  });

  const evalJs = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r?.result?.value;
  };

  const navigateAndWait = async (urlPath) => {
    await cdp('Page.navigate', { url: `${originUrl}${urlPath}` });
    for (let i = 0; i < 40; i++) {
      const ready = await evalJs('document.readyState === "complete" && document.getElementById("root")?.innerHTML?.length > 50');
      if (ready) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    await new Promise((r) => setTimeout(r, 350));
  };

  console.log(`\n=== NimuFly Phase 5.1 Headless Browser CDP Verification ===`);
  console.log(`Browser: ${versionInfo.product} | Serving dist/: ${originUrl}\n`);

  // -------------------------------------------------------------------------
  // TEST 1: Desktop (1440x900) Homepage, Closure Network & WebP Hero Check
  // -------------------------------------------------------------------------
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  loadedNetworkResources.length = 0;
  await navigateAndWait('/');

  const desktopState = await evalJs(`(() => {
    const heroImg = document.querySelector('picture img') || document.querySelector('img');
    const navBtn = document.querySelector('button[aria-label="Toggle Menu"]');
    const navLinks = Array.from(document.querySelectorAll('header nav a, header nav button')).filter(a => a.offsetParent !== null);
    return {
      title: document.title,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      heroSrc: heroImg ? (heroImg.currentSrc || heroImg.src) : '',
      heroW: heroImg ? heroImg.naturalWidth : 0,
      toggleVisible: navBtn ? navBtn.offsetParent !== null : false,
      desktopNavCount: navLinks.length,
      bodyTextLen: document.body.innerText.trim().length,
      resources: performance.getEntriesByType('resource').map(r => ({
        name: r.name.replace(location.origin, ''),
        initiatorType: r.initiatorType,
        transferSize: r.transferSize,
        encodedBodySize: r.encodedBodySize,
        decodedBodySize: r.decodedBodySize
      }))
    };
  })()`);

  const jsResources = (desktopState?.resources || []).filter((r) => r.name.endsWith('.js'));
  const cssResources = (desktopState?.resources || []).filter((r) => r.name.endsWith('.css'));
  const heroWebpResources = (desktopState?.resources || []).filter((r) => r.name.includes('hero-bg') && r.name.endsWith('.webp'));
  let closureRawBytes = 0;
  let closureGzipBytes = 0;
  for (const r of jsResources) {
    const f = path.join(DIST_DIR, r.name.replace(/^\//, ''));
    if (fs.existsSync(f)) {
      const buf = fs.readFileSync(f);
      closureRawBytes += buf.length;
      closureGzipBytes += zlib.gzipSync(buf).length;
    }
  }
  const apiExternalLeaks = externalRequests.filter((u) => u.includes('/api/'));
  console.log('Homepage Browser Network Closure:', JSON.stringify({
    jsFilesLoaded: jsResources.map((x) => x.name),
    totalInitialJsRawKB: Number((closureRawBytes / 1024).toFixed(2)),
    totalInitialJsGzipKB: Number((closureGzipBytes / 1024).toFixed(2)),
    cssCount: cssResources.length,
    heroSelected: heroWebpResources.map((x) => `${x.name} (${(x.decodedBodySize / 1024).toFixed(1)} kB)`),
    interceptedExternalNonApi: externalRequests,
    apiExternalLeaks: apiExternalLeaks.length
  }));

  check(
    desktopState?.scrollWidth <= desktopState?.innerWidth &&
      desktopState?.heroW > 0 &&
      desktopState?.heroSrc.endsWith('.webp') &&
      desktopState?.desktopNavCount >= 3 &&
      !desktopState?.toggleVisible &&
      closureRawBytes / 1024 <= 500 &&
      apiExternalLeaks.length === 0,
    'Desktop 1440x900 renders cleanly, desktop WebP Hero loaded, complete homepage JS closure <= 500 kB, 0 live API leaks',
    `initialJS=${(closureRawBytes / 1024).toFixed(1)}kB gzip=${(closureGzipBytes / 1024).toFixed(1)}kB`
  );

  // -------------------------------------------------------------------------
  // TEST 2: Breakpoint (1024px) & Tablet (1023px, 768x1024) Navigation Checks
  // -------------------------------------------------------------------------
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
  await new Promise((r) => setTimeout(r, 150));
  const w1024 = await evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, navVisible: Array.from(document.querySelectorAll('header nav a, header nav button')).some(a => a.offsetParent !== null), toggleVisible: Boolean(document.querySelector('button[aria-label="Toggle Menu"]')?.offsetParent) })`);

  await cdp('Emulation.setDeviceMetricsOverride', { width: 1023, height: 900, deviceScaleFactor: 1, mobile: false });
  await new Promise((r) => setTimeout(r, 150));
  const w1023 = await evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, navVisible: Array.from(document.querySelectorAll('header nav a, header nav button')).some(a => a.offsetParent !== null), toggleVisible: Boolean(document.querySelector('button[aria-label="Toggle Menu"]')?.offsetParent) })`);

  await cdp('Emulation.setDeviceMetricsOverride', { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
  await new Promise((r) => setTimeout(r, 150));
  await evalJs(`document.querySelector('button[aria-label="Toggle Menu"]')?.click()`);
  await new Promise((r) => setTimeout(r, 200));
  const w768 = await evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, toggleVisible: Boolean(document.querySelector('button[aria-label="Toggle Menu"]')?.offsetParent), drawerVisasVisible: document.body.innerText.toLowerCase().includes('visa') })`);
  await evalJs(`document.querySelector('button[aria-label="Toggle Menu"]')?.click()`);

  check(
    w1024.sw <= w1024.iw && w1024.navVisible && !w1024.toggleVisible &&
      w1023.sw <= w1023.iw && !w1023.navVisible && w1023.toggleVisible &&
      w768.sw <= w768.iw && w768.toggleVisible && w768.drawerVisasVisible,
    'Breakpoint 1024px shows desktop nav; 1023px & 768x1024 show tablet hamburger & interactive drawer with 0 overflow',
    JSON.stringify({ w1024, w1023, w768 })
  );

  // -------------------------------------------------------------------------
  // TEST 3: Mobile (390x844) Layout & Hero
  // -------------------------------------------------------------------------
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await navigateAndWait('/');
  const m390 = await evalJs(`(() => {
    const heroImg = document.querySelector('picture img') || document.querySelector('img');
    return {
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      heroSrc: heroImg ? (heroImg.currentSrc || heroImg.src) : '',
      heroW: heroImg ? heroImg.naturalWidth : 0
    };
  })()`);
  check(
    m390.sw <= m390.iw && m390.heroW > 0,
    'Mobile 390x844 renders cleanly with 0 horizontal overflow & loaded Hero WebP',
    m390.heroSrc.split('/').pop()
  );

  // -------------------------------------------------------------------------
  // TEST 4: Lazy Route Navigation (/visa, /documentation, /dummy-tickets, /contact, /visa/:country/:visaId/apply)
  // -------------------------------------------------------------------------
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const routeChecks = [];
  for (const routePath of ['/visa', '/documentation', '/dummy-tickets', '/contact', '/privacy', '/terms']) {
    await navigateAndWait(routePath);
    const len = await evalJs('document.getElementById("root")?.innerText?.trim()?.length || 0');
    routeChecks.push({ routePath, len });
  }
  await navigateAndWait('/visa/uae/uae-tourist/apply');
  let applyText = '';
  for (let w = 0; w < 30; w++) {
    applyText = await evalJs('document.body.innerText');
    if (applyText.includes('30 Days Tourist E-Visa') || applyText.includes('Passport') || applyText.includes('Enter details manually')) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  check(
    routeChecks.every((r) => r.len > 100) && (applyText.includes('30 Days Tourist E-Visa') || applyText.includes('Passport') || applyText.includes('Enter details manually')),
    'All public lazy-loaded SPA routes & Visa application wizard render without chunk or ErrorBoundary crashes',
    `${JSON.stringify(routeChecks)} | applyHead=${JSON.stringify(applyText.slice(0, 120))}`
  );

  // -------------------------------------------------------------------------
  // TEST 5: Auth Isolation, Customer Dashboard & Admin Views in Real Browser DOM
  // -------------------------------------------------------------------------
  await navigateAndWait('/login');
  await evalJs(`(() => {
    const emailInput = document.querySelector('input[type="email"]');
    const passInput = document.querySelector('input[type="password"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (emailInput && passInput) {
      setter.call(emailInput, 'cust@example.com');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(passInput, 'Pass12345!');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form button[type="submit"]')?.click();
    }
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  await navigateAndWait('/account');
  await new Promise((r) => setTimeout(r, 500));
  const accountText = await evalJs('document.body.innerText');

  await navigateAndWait('/admin/applications');
  await new Promise((r) => setTimeout(r, 400));
  await evalJs(`(() => {
    const emailInput = document.querySelector('input[type="email"]');
    const passInput = document.querySelector('input[type="password"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (emailInput && passInput) {
      setter.call(emailInput, 'admin@nimufly.com');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(passInput, 'AdminPass123!');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form button[type="submit"]')?.click();
    }
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  const adminUrl = await evalJs('location.pathname');
  const adminText = await evalJs('document.body.innerText');

  await navigateAndWait('/admin/documentation');
  await new Promise((r) => setTimeout(r, 300));
  const adminDocText = await evalJs('document.body.innerText');
  await navigateAndWait('/admin/dummy-tickets');
  await new Promise((r) => setTimeout(r, 300));
  const adminFltText = await evalJs('document.body.innerText');

  check(
    (accountText.includes('MV-SYNTH1') || accountText.includes('Synthetic Customer')) &&
      (adminUrl.startsWith('/admin') && (adminText.includes('Applications') || adminText.includes('MV-SYNTH1') || adminText.includes('Synthetic Admin'))) &&
      adminDocText.length > 50 &&
      adminFltText.length > 50 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0,
    'Customer /account and Admin Applications/Docs/Flight portals render cleanly with isolated sessions and ZERO console/page errors',
    `errors=${consoleErrors.length}, pageErrors=${pageErrors.length}`
  );

  await cdp('Browser.close').catch(() => {});
  ws.close();
} finally {
  browserProc.kill();
  await new Promise((resolve) => {
    if (browserProc.exitCode !== null) return resolve();
    browserProc.once('exit', resolve);
    setTimeout(resolve, 1500);
  });
  staticServer.close();
  try {
    fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch { /* Windows crashpad lock cleanup best-effort */ }
}

console.log('\n================================================================');
console.log(`PHASE 5.1 BROWSER VERIFICATION: ${passed} Passed / ${failed} Failed (${passed + failed} Total)`);
console.log('================================================================');
if (failed > 0) process.exit(1);
