import express from 'express';
import http from 'http';
import assert from 'assert';
import {
  DEFAULT_PRODUCTION_ORIGINS,
  DEFAULT_DEVELOPMENT_ORIGINS,
  normalizeOrigin,
  getAllowedOrigins,
  isOriginAllowed,
  createCorsOptions,
  configureSecurity
} from '../middleware/security.middleware.js';
import { env } from '../config/environment.js';
import { errorHandler } from '../middleware/error.middleware.js';

let passedCount = 0;
let failedCount = 0;
const testResults = [];

function record(id, description, passed, detail = '') {
  if (passed) {
    passedCount++;
    testResults.push({ id, description, status: 'PASS', detail });
    console.log(`  [PASS] Test ${id}: ${description}`);
  } else {
    failedCount++;
    testResults.push({ id, description, status: 'FAIL', detail });
    console.error(`  [FAIL] Test ${id}: ${description} -> ${detail}`);
  }
}

async function runTests() {
  console.log('\n================================================================');
  console.log('   NIMUFLY CORS SECURITY VERIFICATION SUITE (STRICT ORIGIN CHECK)');
  console.log('================================================================\n');

  console.log('--- SECTION 1: ORIGIN NORMALIZATION & ALLOWLIST PARSING ---\n');

  // Test 1: normalizeOrigin handles valid origins and strips paths/queries
  const norm1 = normalizeOrigin('https://nimufly.com/some/path?param=1#hash');
  record(
    '1.1',
    'normalizeOrigin extracts canonical origin from URL with path/query',
    norm1 === 'https://nimufly.com',
    `Expected 'https://nimufly.com', got '${norm1}'`
  );

  // Test 2: normalizeOrigin rejects malformed strings and non-http schemes
  const norm2 = normalizeOrigin('not-a-valid-url');
  const norm3 = normalizeOrigin('javascript:alert(1)');
  const norm4 = normalizeOrigin('null');
  record(
    '1.2',
    'normalizeOrigin safely rejects malformed/unsafe scheme/null strings',
    norm2 === null && norm3 === null && norm4 === null,
    `Results: malformed=${norm2}, javascript=${norm3}, null=${norm4}`
  );

  // Test 3: getAllowedOrigins in production mode
  const prodOrigins = getAllowedOrigins({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://custom-preview.vercel.app, http://localhost:5173, https://nimufly.com'
  });
  const hasLocalhostInProd = prodOrigins.some((o) => o.includes('localhost') || o.includes('127.0.0.1'));
  const hasNimuflyVercel = prodOrigins.includes('https://nimufly.vercel.app');
  const hasCustomSecure = prodOrigins.includes('https://custom-preview.vercel.app');
  record(
    '1.3',
    'getAllowedOrigins in production excludes localhost and plain HTTP while retaining verified production origins',
    !hasLocalhostInProd && hasNimuflyVercel && hasCustomSecure,
    `Origins: ${JSON.stringify(prodOrigins)}`
  );

  // Test 4: getAllowedOrigins in development mode includes localhost
  const devOrigins = getAllowedOrigins({
    NODE_ENV: 'development',
    CLIENT_URL: ''
  });
  const hasLocalhostInDev = devOrigins.includes('http://localhost:5173');
  record(
    '1.4',
    'getAllowedOrigins in development includes localhost development ports',
    hasLocalhostInDev,
    `Origins: ${JSON.stringify(devOrigins)}`
  );

  console.log('\n--- SECTION 2: UNIT DECISION VALIDATION (isOriginAllowed) ---\n');

  const prodAllowlist = getAllowedOrigins({ NODE_ENV: 'production', CLIENT_URL: '' });

  // 1. https://nimufly.vercel.app - allowed
  record(
    '2.1',
    'https://nimufly.vercel.app is allowed in production allowlist',
    isOriginAllowed('https://nimufly.vercel.app', prodAllowlist) === true
  );

  // 2. Verified custom production domains - allowed
  const verifiedDomains = [
    'https://mr-visa.vercel.app',
    'https://mrvisa.vercel.app',
    'https://nimufly.com',
    'https://www.nimufly.com'
  ];
  const allVerifiedAllowed = verifiedDomains.every((d) => isOriginAllowed(d, prodAllowlist) === true);
  record(
    '2.2',
    'All verified custom production domains (nimufly.com, www.nimufly.com, mr-visa, mrvisa) allowed',
    allVerifiedAllowed
  );

  // 3. Localhost origin rejected in production, allowed in development
  const devAllowlist = getAllowedOrigins({ NODE_ENV: 'development', CLIENT_URL: '' });
  const localhostProdRejected = isOriginAllowed('http://localhost:5173', prodAllowlist) === false;
  const localhostDevAllowed = isOriginAllowed('http://localhost:5173', devAllowlist) === true;
  record(
    '2.3',
    'Localhost development origin rejected in production allowlist, allowed in development',
    localhostProdRejected && localhostDevAllowed
  );

  // 4. https://evil-app.vercel.app - rejected
  record(
    '2.4',
    'Arbitrary Vercel project https://evil-app.vercel.app is strictly rejected',
    isOriginAllowed('https://evil-app.vercel.app', prodAllowlist) === false
  );

  // 5. https://attacker-nimufly.com - rejected
  record(
    '2.5',
    'Lookalike domain https://attacker-nimufly.com is strictly rejected',
    isOriginAllowed('https://attacker-nimufly.com', prodAllowlist) === false
  );

  // 6. https://nimufly.com.attacker.example - rejected
  record(
    '2.6',
    'Subdomain spoof https://nimufly.com.attacker.example is strictly rejected',
    isOriginAllowed('https://nimufly.com.attacker.example', prodAllowlist) === false
  );

  // 7. http://nimufly.vercel.app - rejected when only HTTPS is trusted
  record(
    '2.7',
    'Insecure HTTP origin http://nimufly.vercel.app is strictly rejected',
    isOriginAllowed('http://nimufly.vercel.app', prodAllowlist) === false
  );

  // 8. Unexpected port - rejected
  const unexpectedPort1 = isOriginAllowed('https://nimufly.vercel.app:8443', prodAllowlist) === false;
  const unexpectedPort2 = isOriginAllowed('https://nimufly.com:8080', prodAllowlist) === false;
  const unexpectedPort3 = isOriginAllowed('http://localhost:9999', devAllowlist) === false;
  record(
    '2.8',
    'Unexpected ports (8443, 8080, 9999) rejected unless explicitly configured',
    unexpectedPort1 && unexpectedPort2 && unexpectedPort3
  );

  // 9. Malformed Origins - rejected safely
  const malformedNull = isOriginAllowed('null', prodAllowlist) === false;
  const malformedInvalid = isOriginAllowed('invalid://scheme', prodAllowlist) === false;
  const malformedPath = isOriginAllowed('https://nimufly.com/path', prodAllowlist) === false;
  const malformedEmpty = isOriginAllowed('', prodAllowlist) === false;
  const malformedNonString = isOriginAllowed(12345, prodAllowlist) === false;
  record(
    '2.9',
    'Malformed origins (null, invalid scheme, path appended, empty, non-string) rejected safely',
    malformedNull && malformedInvalid && malformedPath && malformedEmpty && malformedNonString
  );

  console.log('\n--- SECTION 3: HTTP INTEGRATION TESTS (REAL EXPRESS SERVER) ---\n');

  // Build a test Express server running the exact configureSecurity middleware
  const app = express();
  configureSecurity(app);

  // Dummy endpoints mimicking legitimate frontend APIs
  app.get('/api/v1/health', (req, res) => {
    res.json({ success: true, status: 'ONLINE' });
  });

  app.post('/api/v1/auth/login', (req, res) => {
    res.json({ success: true, message: 'Login endpoint reached' });
  });

  app.post('/api/v1/auth/refresh', (req, res) => {
    res.json({ success: true, message: 'Refresh endpoint reached' });
  });

  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 3.1 Allowed origin GET request receives exact reflected ACAO and credentials
    const res31 = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'https://nimufly.vercel.app' }
    });
    const acao31 = res31.headers.get('access-control-allow-origin');
    const acac31 = res31.headers.get('access-control-allow-credentials');
    record(
      '3.1',
      'GET from https://nimufly.vercel.app receives 200, exact ACAO, and credentials: true',
      res31.status === 200 && acao31 === 'https://nimufly.vercel.app' && acac31 === 'true',
      `Status: ${res31.status}, ACAO: ${acao31}, ACAC: ${acac31}`
    );

    // 3.2 Preflight OPTIONS for allowed origin receives 204 with complete CORS headers
    const res32 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nimufly.vercel.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization, x-verification-key'
      }
    });
    const acao32 = res32.headers.get('access-control-allow-origin');
    const acam32 = res32.headers.get('access-control-allow-methods');
    const acah32 = res32.headers.get('access-control-allow-headers');
    record(
      '3.2',
      'Preflight OPTIONS from https://nimufly.vercel.app receives 204 with proper allow headers',
      res32.status === 204 &&
        acao32 === 'https://nimufly.vercel.app' &&
        acam32?.includes('POST') &&
        acah32?.includes('Content-Type'),
      `Status: ${res32.status}, ACAO: ${acao32}, ACAM: ${acam32}`
    );

    // 3.3 Verified custom domain https://nimufly.com receives proper CORS preflight
    const res33 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nimufly.com',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao33 = res33.headers.get('access-control-allow-origin');
    record(
      '3.3',
      'Preflight OPTIONS from verified custom domain https://nimufly.com receives 204 with exact ACAO',
      res33.status === 204 && acao33 === 'https://nimufly.com',
      `Status: ${res33.status}, ACAO: ${acao33}`
    );

    // 3.4 Rejected origin GET request receives 403 Forbidden with NO ACAO header
    const res34 = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'https://evil-app.vercel.app' }
    });
    const acao34 = res34.headers.get('access-control-allow-origin');
    record(
      '3.4',
      'GET from unauthorized https://evil-app.vercel.app receives 403 Forbidden with NO ACAO header',
      res34.status === 403 && acao34 === null,
      `Status: ${res34.status}, ACAO: ${acao34}`
    );

    // 3.5 Rejected origin Preflight OPTIONS receives 403 Forbidden with NO ACAO header
    const res35 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil-app.vercel.app',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao35 = res35.headers.get('access-control-allow-origin');
    record(
      '3.5',
      'Preflight OPTIONS from https://evil-app.vercel.app receives 403 Forbidden with NO ACAO header',
      res35.status === 403 && acao35 === null,
      `Status: ${res35.status}, ACAO: ${acao35}`
    );

    // 3.6 Lookalike domain https://attacker-nimufly.com receives 403 Forbidden with NO ACAO header
    const res36 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://attacker-nimufly.com',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao36 = res36.headers.get('access-control-allow-origin');
    record(
      '3.6',
      'Preflight OPTIONS from lookalike https://attacker-nimufly.com receives 403 Forbidden with NO ACAO header',
      res36.status === 403 && acao36 === null,
      `Status: ${res36.status}, ACAO: ${acao36}`
    );

    // 3.7 Subdomain spoof https://nimufly.com.attacker.example receives 403 Forbidden with NO ACAO header
    const res37 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nimufly.com.attacker.example',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao37 = res37.headers.get('access-control-allow-origin');
    record(
      '3.7',
      'Preflight OPTIONS from https://nimufly.com.attacker.example receives 403 Forbidden with NO ACAO header',
      res37.status === 403 && acao37 === null,
      `Status: ${res37.status}, ACAO: ${acao37}`
    );

    // 3.8 Plain HTTP http://nimufly.vercel.app receives 403 Forbidden with NO ACAO header
    const res38 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://nimufly.vercel.app',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao38 = res38.headers.get('access-control-allow-origin');
    record(
      '3.8',
      'Preflight OPTIONS from insecure HTTP http://nimufly.vercel.app receives 403 Forbidden with NO ACAO header',
      res38.status === 403 && acao38 === null,
      `Status: ${res38.status}, ACAO: ${acao38}`
    );

    // 3.9 Unexpected port https://nimufly.vercel.app:8443 receives 403 Forbidden with NO ACAO header
    const res39 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nimufly.vercel.app:8443',
        'Access-Control-Request-Method': 'POST'
      }
    });
    const acao39 = res39.headers.get('access-control-allow-origin');
    record(
      '3.9',
      'Preflight OPTIONS from unexpected port https://nimufly.vercel.app:8443 receives 403 Forbidden with NO ACAO header',
      res39.status === 403 && acao39 === null,
      `Status: ${res39.status}, ACAO: ${acao39}`
    );

    // 3.10 Malformed Origin header string ('null') receives 403 Forbidden with NO ACAO header
    const res310 = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'null' }
    });
    const acao310 = res310.headers.get('access-control-allow-origin');
    record(
      '3.10',
      'GET with malformed Origin: null receives 403 Forbidden with NO ACAO header',
      res310.status === 403 && acao310 === null,
      `Status: ${res310.status}, ACAO: ${acao310}`
    );

    // 3.11 Request with NO Origin header (curl / server-to-server) succeeds without ACAO header
    const res311 = await fetch(`${baseUrl}/api/v1/health`);
    const acao311 = res311.headers.get('access-control-allow-origin');
    record(
      '3.11',
      'Request with NO Origin header (server-to-server/curl) succeeds with 200 and NO ACAO header',
      res311.status === 200 && acao311 === null,
      `Status: ${res311.status}, ACAO: ${acao311}`
    );

    // 3.12 Credentialed request from unauthorized origin never receives reflected ACAO or ACAC
    const res312 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        Origin: 'https://attacker-nimufly.com',
        Cookie: 'refreshToken=test-token-value'
      }
    });
    const acao312 = res312.headers.get('access-control-allow-origin');
    const acac312 = res312.headers.get('access-control-allow-credentials');
    record(
      '3.12',
      'Credentialed request from attacker never receives reflected ACAO or ACAC',
      res312.status === 403 && acao312 === null && acac312 === null,
      `Status: ${res312.status}, ACAO: ${acao312}, ACAC: ${acac312}`
    );

    // 3.13 Preflight OPTIONS requesting X-Hosted-Test-Token is explicitly allowed without wildcard ACAH/ACAO
    const res313 = await fetch(`${baseUrl}/api/v1/applications/passport-ocr`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nimufly.vercel.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization, X-Hosted-Test-Token, x-upload-session-token'
      }
    });
    const acao313 = res313.headers.get('access-control-allow-origin');
    const acah313 = String(res313.headers.get('access-control-allow-headers') || '');
    const acah313Lower = acah313.toLowerCase();
    record(
      '3.13',
      'Preflight OPTIONS from https://nimufly.vercel.app permits X-Hosted-Test-Token without wildcards',
      res313.status === 204 &&
        acao313 === 'https://nimufly.vercel.app' &&
        acao313 !== '*' &&
        !acah313.includes('*') &&
        acah313Lower.includes('x-hosted-test-token') &&
        acah313Lower.includes('x-upload-session-token'),
      `Status: ${res313.status}, ACAO: ${acao313}, ACAH: ${acah313}`
    );

    // 3.14 Complete customer workflow custom-header preflight matrix (OCR, photo, supporting docs, draft, OTP, payment)
    const workflowRoutes = [
      ['/api/v1/applications/passport-ocr', 'POST'],
      ['/api/v1/applications/passport-photo', 'POST'],
      ['/api/v1/documents/upload', 'POST'],
      ['/api/v1/applications/draft', 'PUT'],
      ['/api/v1/auth/verification/send-otp', 'POST'],
      ['/api/v1/payments/create-order', 'POST']
    ];
    const requestedCustomerHeaders = [
      'content-type',
      'accept',
      'authorization',
      'x-requested-with',
      'x-csrf-token',
      'x-verification-key',
      'x-upload-session-token',
      'x-checkout-session-id',
      'x-hosted-test-token'
    ];
    let workflowPreflightAllOk = true;
    const workflowFailures = [];
    for (const [routePath, methodName] of workflowRoutes) {
      const r = await fetch(`${baseUrl}${routePath}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://nimufly.vercel.app',
          'Access-Control-Request-Method': methodName,
          'Access-Control-Request-Headers': requestedCustomerHeaders.join(', ')
        }
      });
      const acao = r.headers.get('access-control-allow-origin');
      const acah = String(r.headers.get('access-control-allow-headers') || '').toLowerCase();
      const acac = r.headers.get('access-control-allow-credentials');
      const missing = requestedCustomerHeaders.filter((h) => !acah.includes(h));
      if (r.status !== 204 || acao !== 'https://nimufly.vercel.app' || acac !== 'true' || acah.includes('*') || missing.length > 0) {
        workflowPreflightAllOk = false;
        workflowFailures.push({ routePath, status: r.status, acao, acac, missing });
      }
    }
    record(
      '3.14',
      'Complete customer application workflow preflights permit all required custom headers for https://nimufly.vercel.app',
      workflowPreflightAllOk,
      JSON.stringify(workflowFailures)
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n================================================================');
  console.log(`TOTAL TESTS: ${passedCount + failedCount} | PASSED: ${passedCount} | FAILED: ${failedCount}`);
  console.log('================================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test execution failed with error:', err);
  process.exit(1);
});
