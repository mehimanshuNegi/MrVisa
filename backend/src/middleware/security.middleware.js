import zlib from 'zlib';
import helmet from 'helmet';
import cors from 'cors';
import { env } from '../config/environment.js';
import { ApiError } from '../utils/apiError.js';

/**
 * Verified production frontend deployments and canonical domains.
 * Suffix matching and wildcard matching are strictly prohibited to prevent
 * arbitrary *.vercel.app preview takeovers or lookalike domain attacks (CORS-001).
 */
export const DEFAULT_PRODUCTION_ORIGINS = Object.freeze([
  'https://nimufly.vercel.app',
  'https://mr-visa.vercel.app',
  'https://mrvisa.vercel.app',
  'https://nimufly.com',
  'https://www.nimufly.com'
]);

/**
 * Standard local development frontend origins.
 * Only loaded when NODE_ENV !== 'production'.
 */
export const DEFAULT_DEVELOPMENT_ORIGINS = Object.freeze([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5000',
  'http://127.0.0.1:5000'
]);

/**
 * Helper to test if a hostname is loopback or localhost
 */
function isLoopbackOrLocalhost(hostname) {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.endsWith('.localhost')
  );
}

/**
 * Normalizes an origin candidate string into a canonical origin (scheme://host[:port]).
 * Returns null if the string cannot be parsed as a valid HTTP/HTTPS URL or is malformed.
 *
 * @param {string} input - The raw origin string
 * @returns {string|null} - Canonical origin or null if invalid
 */
export function normalizeOrigin(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed === 'null') return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Return parsed.origin (canonical scheme + host + non-default port)
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the complete list of authorized origins based on the environment
 * and optional comma-separated CLIENT_URL configuration.
 *
 * @param {object} config - Environment configuration object (defaults to env)
 * @returns {string[]} - Explicit allowlist of authorized origins
 */
export function getAllowedOrigins(config = env) {
  const isProd = config.NODE_ENV === 'production';
  const origins = new Set();

  // 1. Add verified production origins
  for (const origin of DEFAULT_PRODUCTION_ORIGINS) {
    const normalized = normalizeOrigin(origin);
    if (normalized) origins.add(normalized);
  }

  // 2. Add local development origins ONLY outside of production
  if (!isProd) {
    for (const origin of DEFAULT_DEVELOPMENT_ORIGINS) {
      const normalized = normalizeOrigin(origin);
      if (normalized) origins.add(normalized);
    }
  }

  // 3. Add explicit origins from comma-separated CLIENT_URL if provided
  if (config.CLIENT_URL) {
    const rawUrls = config.CLIENT_URL.split(',').map((u) => u.trim()).filter(Boolean);
    for (const raw of rawUrls) {
      const normalized = normalizeOrigin(raw);
      if (normalized) {
        try {
          const parsed = new URL(normalized);
          // In production, enforce HTTPS and reject loopback/localhost addresses
          if (isProd) {
            if (parsed.protocol === 'https:' && !isLoopbackOrLocalhost(parsed.hostname)) {
              origins.add(normalized);
            }
          } else {
            origins.add(normalized);
          }
        } catch {
          // ignore malformed entries
        }
      }
    }
  }

  return Array.from(origins);
}

/**
 * Validates an incoming HTTP Origin header value against the allowed origins allowlist.
 * Performs strict, exact matching. Rejects malformed strings, null origin, paths, lookalikes,
 * mismatched schemes, and unexpected ports safely without throwing unhandled exceptions.
 *
 * @param {string} origin - The incoming Origin header string
 * @param {string[]} allowedOrigins - The list of allowed origins
 * @returns {boolean} - True if strictly authorized, false otherwise
 */
export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin || typeof origin !== 'string') {
    return false;
  }

  // Reject serialized "null" origin sent by privacy modes, sandboxed iframes, or file: URLs
  if (origin === 'null') {
    return false;
  }

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    // Origin header must match parsed.origin strictly.
    // This rejects paths, query strings, hashes, credentials, or trailing slashes.
    if (origin !== parsed.origin) {
      return false;
    }

    // Strict exact comparison against allowlist
    return allowedOrigins.includes(origin);
  } catch {
    return false;
  }
}

/**
 * Builds the CORS options configuration object
 *
 * @param {object} config - Environment configuration object (defaults to env)
 * @returns {object} - cors middleware options
 */
export function createCorsOptions(config = env) {
  const allowedOrigins = getAllowedOrigins(config);

  return {
    origin: (origin, callback) => {
      // 1. Allow non-browser, server-to-server, or native requests without an Origin header
      if (!origin) {
        return callback(null, true);
      }

      // 2. Strict origin check against explicit allowlist
      if (isOriginAllowed(origin, allowedOrigins)) {
        return callback(null, true);
      }

      // 3. Reject unauthorized or malformed origins with 403 Forbidden
      return callback(new ApiError(403, `CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-CSRF-Token',
      'Accept',
      'x-client-version',
      'x-verification-key',
      'x-upload-session-token',
      'x-checkout-session-id',
      'X-Hosted-Test-Token'
    ]
  };
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function containsDangerousKey(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 12) return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => containsDangerousKey(item, depth + 1));
  }
  const keys = Object.getOwnPropertyNames(obj);
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key) || key.startsWith('$')) {
      return true;
    }
    if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === 'object' && obj[key] !== null) {
      if (containsDangerousKey(obj[key], depth + 1)) return true;
    }
  }
  return false;
}

/**
 * Rejects prototype-pollution keys (__proto__, constructor, prototype) and MongoDB $-operators in user input.
 */
export function sanitizeDangerousKeysMiddleware(req, res, next) {
  if (req.path === '/api/v1/payments/webhook') {
    return next();
  }
  if (
    containsDangerousKey(req.body) ||
    containsDangerousKey(req.query) ||
    containsDangerousKey(req.params)
  ) {
    return next(ApiError.badRequest('Malformed request payload: disallowed key or operator detected.'));
  }
  return next();
}

/**
 * CSRF guard for browser cookie-authenticated state-changing endpoints (e.g. /auth/refresh, /auth/logout).
 * Exempts Razorpay signed webhooks.
 */
export function requireCsrfProtection(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();
  if (req.path === '/api/v1/payments/webhook') return next();

  const origin = req.headers.origin;
  const allowedOrigins = getAllowedOrigins(env);
  if (origin && !isOriginAllowed(origin, allowedOrigins)) {
    return next(ApiError.forbidden(`Cross-origin state mutation blocked for origin: ${origin}`));
  }

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const hasCsrfHeader = Boolean(req.headers['x-requested-with'] || req.headers['x-csrf-token']);
  const hasRefreshCookie = Boolean(req.cookies?.refreshToken || req.cookies?.adminRefreshToken);

  if (secFetchSite === 'cross-site' && !hasCsrfHeader && hasRefreshCookie && !req.headers.authorization) {
    return next(ApiError.forbidden('Cross-site cookie mutation blocked: missing CSRF protection header.'));
  }

  if ((origin || secFetchSite) && hasRefreshCookie && !req.headers.authorization && !hasCsrfHeader) {
    return next(ApiError.forbidden('Cookie-authenticated request requires X-Requested-With or X-CSRF-Token header.'));
  }

  return next();
}

/**
 * Prevents browser/proxy caching of sensitive auth, payment, document, and application API responses.
 */
export function noStoreSensitiveResponses(req, res, next) {
  const pathStr = req.originalUrl || req.path || '';
  if (
    pathStr.startsWith('/api/v1/auth') ||
    pathStr.startsWith('/api/v1/payments') ||
    pathStr.startsWith('/api/v1/applications') ||
    pathStr.startsWith('/api/v1/documents') ||
    pathStr.startsWith('/api/v1/admin') ||
    pathStr.startsWith('/api/v1/health/ocr-diagnostics')
  ) {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
  }
  return next();
}

function isSensitiveCompressionPath(req, res) {
  const pathStr = String(req.originalUrl || req.path || '');
  const cacheCtl = String(res.getHeader('Cache-Control') || '').toLowerCase();
  if (cacheCtl.includes('no-store')) return true;
  return (
    pathStr.startsWith('/api/v1/auth') ||
    pathStr.startsWith('/api/v1/payments') ||
    pathStr.startsWith('/api/v1/applications') ||
    pathStr.startsWith('/api/v1/documents') ||
    pathStr.startsWith('/api/v1/admin') ||
    pathStr.startsWith('/api/v1/support') ||
    pathStr.startsWith('/api/v1/health/ocr-diagnostics')
  );
}

/**
 * Asynchronous non-blocking gzip compression strictly for non-sensitive public JSON payloads >= 2 KB.
 * Skips authenticated/PII/session routes to prevent BREACH compression side-channel risks and
 * eliminates synchronous main-thread zlib stalls on mixed/admin workloads.
 */
export function gzipResponseMiddleware(req, res, next) {
  const acceptEncoding = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (!acceptEncoding.includes('gzip') || req.headers['x-no-compression']) {
    return next();
  }

  const origJson = res.json.bind(res);
  res.json = (body) => {
    try {
      if (res.headersSent || res.getHeader('Content-Encoding') || isSensitiveCompressionPath(req, res)) {
        return origJson(body);
      }
      const jsonString = JSON.stringify(body);
      const byteLength = Buffer.byteLength(jsonString, 'utf8');
      // Skip small payloads (< 2 KB) and absurd oversized buffers (> 2 MB)
      if (byteLength < 2048 || byteLength > 2 * 1024 * 1024) {
        return origJson(body);
      }
      zlib.gzip(Buffer.from(jsonString, 'utf8'), { level: 3 }, (err, compressed) => {
        if (res.headersSent) return;
        if (err || !compressed) {
          return origJson(body);
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', String(compressed.length));
        return res.send(compressed);
      });
      return res;
    } catch {
      return origJson(body);
    }
  };
  return next();
}

export function configureSecurity(app) {
  // Helmet HTTP security headers with explicit CSP, frameguard, referrer-policy
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      frameguard: { action: 'deny' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://accounts.google.com'],
          connectSrc: [
            "'self'",
            'https://api.razorpay.com',
            'https://checkout.razorpay.com',
            'https://lumberjack.razorpay.com',
            'https://accounts.google.com',
            'https://*.r2.cloudflarestorage.com'
          ],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://*.r2.cloudflarestorage.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com', 'https://accounts.google.com']
        }
      }
    })
  );

  // Strict CORS configuration
  app.use(cors(createCorsOptions(env)));
}

export default configureSecurity;
