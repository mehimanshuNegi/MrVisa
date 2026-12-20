/**
 * Centralized API Client & HTTP Transport for NimuFly
 * 
 * Security Principles:
 * - Customer access tokens are held strictly IN-MEMORY (never persisted in localStorage).
 * - Customer refresh tokens are managed via secure HttpOnly SameSite cookies.
 * - Admin tokens are isolated in separate admin storage to prevent customer/admin privilege collisions.
 * - Automatic 401 token refresh interceptor using HttpOnly cookie rotation.
 */

import { API_CONFIG, resolveApiBaseUrl } from './apiConfig.js';

export class ApiError extends Error {
  constructor(message, status = 500, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.code = data && typeof data === 'object' ? (data.code || null) : null;
    this.retryAfterSeconds =
      data && typeof data === 'object' && data.retryAfterSeconds !== undefined
        ? Number(data.retryAfterSeconds) || null
        : null;
  }
}

// In-memory customer authentication state (Strictly ephemeral, zero localStorage persistence)
let customerAccessToken = null;
let customerUser = null;
let customerAuthEpoch = 0;
let activeCustomerRefreshAbort = null;

function abortPendingCustomerRefresh() {
  if (activeCustomerRefreshAbort) {
    try {
      activeCustomerRefreshAbort.abort();
    } catch {
      // ignore
    }
    activeCustomerRefreshAbort = null;
  }
}

export const customerTokenStore = {
  getToken: () => customerAccessToken,
  getUser: () => customerUser,
  getEpoch: () => customerAuthEpoch,
  setAuth: ({ accessToken, user }) => {
    abortPendingCustomerRefresh();
    customerAuthEpoch++;
    if (accessToken) customerAccessToken = accessToken;
    if (user) customerUser = user;
  },
  setUser: (user) => {
    customerUser = user;
  },
  clearAuth: () => {
    abortPendingCustomerRefresh();
    customerAuthEpoch++;
    customerAccessToken = null;
    customerUser = null;
  }
};

// Purges any legacy localStorage admin JWT keys once on load/clear
function purgeLegacyAdminLocalStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('mrvisa_admin_token');
      localStorage.removeItem('mrvisa_auth_token');
      localStorage.removeItem('mrvisa_admin_user');
      localStorage.removeItem('mrvisa_user');
    }
  } catch {
    // ignore
  }
}

purgeLegacyAdminLocalStorage();

// In-memory Admin Token Store (Strictly ephemeral, zero localStorage JWT persistence)
let adminAccessToken = null;
let adminUser = null;
let adminAuthEpoch = 0;
let activeAdminRefreshAbort = null;

function abortPendingAdminRefresh() {
  if (activeAdminRefreshAbort) {
    try {
      activeAdminRefreshAbort.abort();
    } catch {
      // ignore
    }
    activeAdminRefreshAbort = null;
  }
}

export function hasAdminSessionFlag() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('nimufly_has_admin_session') === 'true';
  } catch {
    return false;
  }
}

export function setAdminSessionFlag(isActive) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (isActive) {
      localStorage.setItem('nimufly_has_admin_session', 'true');
    } else {
      localStorage.removeItem('nimufly_has_admin_session');
    }
  } catch {
    // ignore
  }
}

export const adminTokenStore = {
  getToken: () => adminAccessToken,
  getUser: () => adminUser,
  getEpoch: () => adminAuthEpoch,
  setAuth: ({ accessToken, user }) => {
    purgeLegacyAdminLocalStorage();
    abortPendingAdminRefresh();
    adminAuthEpoch++;
    if (accessToken) adminAccessToken = accessToken;
    if (user) adminUser = user;
  },
  clearAuth: () => {
    abortPendingAdminRefresh();
    adminAuthEpoch++;
    adminAccessToken = null;
    adminUser = null;
    purgeLegacyAdminLocalStorage();
  }
};

export const AUTH_CONTEXTS = Object.freeze({
  AUTO: 'auto',
  CUSTOMER: 'customer',
  ADMIN: 'admin',
  NONE: 'none'
});

function isAdminOnlyEndpoint(endpoint = '') {
  return endpoint === '/admin' || endpoint.startsWith('/admin/');
}

/**
 * Resolves which authentication store should supply credentials for a request.
 * Never globally attaches admin tokens to shared endpoints.
 */
export function resolveAuthContext(endpoint = '', explicitContext = AUTH_CONTEXTS.AUTO) {
  if (
    explicitContext === AUTH_CONTEXTS.CUSTOMER ||
    explicitContext === AUTH_CONTEXTS.ADMIN ||
    explicitContext === AUTH_CONTEXTS.NONE
  ) {
    return explicitContext;
  }
  return isAdminOnlyEndpoint(endpoint) ? AUTH_CONTEXTS.ADMIN : AUTH_CONTEXTS.CUSTOMER;
}

function clearCustomerSessionFlag() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('nimufly_has_session');
    }
  } catch {
    // ignore
  }
}

// Unified token accessor with explicit context isolation (no cross-store token leakage)
export const tokenStore = {
  getToken: (endpoint = '', options = {}) => {
    const context = resolveAuthContext(endpoint, options?.authContext);
    if (context === AUTH_CONTEXTS.ADMIN) {
      return adminTokenStore.getToken();
    }
    if (context === AUTH_CONTEXTS.CUSTOMER) {
      return customerTokenStore.getToken();
    }
    return null;
  },
  getUser: (authContext = AUTH_CONTEXTS.CUSTOMER) => {
    if (authContext === AUTH_CONTEXTS.ADMIN) {
      return adminTokenStore.getUser();
    }
    return customerTokenStore.getUser();
  },
  setAuth: ({ accessToken, user, role, authContext }) => {
    const effectiveRole = role || user?.role;
    if (
      authContext === AUTH_CONTEXTS.ADMIN ||
      effectiveRole === 'ADMIN' ||
      effectiveRole === 'SUPER_ADMIN'
    ) {
      adminTokenStore.setAuth({ accessToken, user });
    } else {
      customerTokenStore.setAuth({ accessToken, user });
    }
  },
  clearToken: (authContext = 'all') => {
    if (authContext === AUTH_CONTEXTS.ADMIN) {
      adminTokenStore.clearAuth();
    } else if (authContext === AUTH_CONTEXTS.CUSTOMER) {
      customerTokenStore.clearAuth();
    } else {
      customerTokenStore.clearAuth();
      adminTokenStore.clearAuth();
    }
  }
};

// Strictly in-memory scoped hosted testing token (zero localStorage/sessionStorage/URL persistence)
let hostedTestSessionToken = null;
let hostedTestingHydrationPromise = null;
let hostedTestingHydrator = null;
let hostedTestingHydrationAttempted = false;

export function setHostedTestingHydrationPromise(promise) {
  hostedTestingHydrationPromise = promise || null;
}

export function markHostedTestingHydrated(attempted = true) {
  hostedTestingHydrationAttempted = Boolean(attempted);
}

export function registerHostedTestingHydrator(fn) {
  hostedTestingHydrator = typeof fn === 'function' ? fn : null;
}

export const hostedTestTokenStore = {
  getToken: () => hostedTestSessionToken,
  setToken: (token) => {
    hostedTestSessionToken = token ? String(token).trim() : null;
  },
  clearToken: () => {
    hostedTestSessionToken = null;
  }
};

let isRefreshing = false;
let refreshQueue = [];

let isAdminRefreshing = false;
let adminRefreshQueue = [];

async function runWithCrossTabRefreshLock(lockName, fn) {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request(lockName, fn);
  }

  // Fallback cross-tab advisory mutex using localStorage when navigator.locks is unavailable
  const lockKey = `nimufly_lock_${lockName}`;
  const ownerId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const TTL_MS = 4000;
  let acquired = false;

  try {
    if (typeof localStorage !== 'undefined') {
      const deadline = Date.now() + TTL_MS;
      while (Date.now() < deadline) {
        const now = Date.now();
        const existingRaw = localStorage.getItem(lockKey);
        let expired = true;
        if (existingRaw) {
          const [, expStr] = existingRaw.split(':');
          expired = !expStr || Number(expStr) <= now;
        }
        if (expired) {
          localStorage.setItem(lockKey, `${ownerId}:${now + TTL_MS}`);
          // Re-read immediately to reduce concurrent acquisition races
          if ((localStorage.getItem(lockKey) || '').startsWith(`${ownerId}:`)) {
            acquired = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 40));
      }
    }
  } catch {
    // Storage disabled -> degrade gracefully to per-tab execution
  }

  try {
    return await fn();
  } finally {
    if (acquired) {
      try {
        if (typeof localStorage !== 'undefined' && (localStorage.getItem(lockKey) || '').startsWith(`${ownerId}:`)) {
          localStorage.removeItem(lockKey);
        }
      } catch {
        // ignore
      }
    }
  }
}

function processRefreshQueue(error, newAccessToken = null) {
  refreshQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(newAccessToken);
    }
  });
  refreshQueue = [];
}

function processAdminRefreshQueue(error, newAccessToken = null) {
  adminRefreshQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(newAccessToken);
    }
  });
  adminRefreshQueue = [];
}

export async function restoreAdminSessionToken() {
  const existing = adminTokenStore.getToken();
  if (existing) return existing;

  if (!hasAdminSessionFlag()) {
    throw new Error('No active admin session');
  }

  if (isAdminRefreshing) {
    return new Promise((resolve, reject) => {
      adminRefreshQueue.push({ resolve, reject });
    });
  }

  isAdminRefreshing = true;
  const adminStartEpoch = adminTokenStore.getEpoch();
  try {
    const freshAdminToken = await runWithCrossTabRefreshLock('nimufly_refresh_admin', async () => {
      const alreadyPresent = adminTokenStore.getToken();
      if (alreadyPresent) return alreadyPresent;

      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      activeAdminRefreshAbort = ctrl;
      let adminRefreshRes;
      try {
        adminRefreshRes = await fetch(`${resolveApiBaseUrl('/auth/admin/refresh')}/auth/admin/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify({}),
          credentials: 'include',
          ...(ctrl ? { signal: ctrl.signal } : {})
        });
      } finally {
        if (activeAdminRefreshAbort === ctrl) activeAdminRefreshAbort = null;
      }
      if (!adminRefreshRes.ok) {
        throw new Error('Admin refresh token rejected');
      }
      const adminRefreshData = await adminRefreshRes.json();
      const tok =
        adminRefreshData?.data?.tokens?.accessToken ||
        adminRefreshData?.tokens?.accessToken;
      const freshAdminUser = adminRefreshData?.data?.user || adminRefreshData?.user;
      if (!tok) {
        throw new Error('No admin access token returned');
      }
      if (adminTokenStore.getEpoch() !== adminStartEpoch) {
        throw new Error('Admin session changed during token refresh (logout or newer login)');
      }
      adminTokenStore.setAuth({
        accessToken: tok,
        user: freshAdminUser || adminTokenStore.getUser()
      });
      return tok;
    });
    isAdminRefreshing = false;
    processAdminRefreshQueue(null, freshAdminToken);
    return freshAdminToken;
  } catch (adminRefreshErr) {
    isAdminRefreshing = false;
    processAdminRefreshQueue(adminRefreshErr, null);
    if (adminTokenStore.getEpoch() === adminStartEpoch) {
      adminTokenStore.clearAuth();
      setAdminSessionFlag(false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('admin:auth:expired'));
      }
    }
    throw adminRefreshErr;
  }
}

export async function restoreCustomerSessionToken() {
  const existing = customerTokenStore.getToken();
  if (existing) return existing;

  if (isRefreshing) {
    return new Promise((resolve, reject) => {
      refreshQueue.push({ resolve, reject });
    });
  }

  isRefreshing = true;
  const custStartEpoch = customerTokenStore.getEpoch();
  try {
    const newAccessToken = await runWithCrossTabRefreshLock('nimufly_refresh_customer', async () => {
      const alreadyPresent = customerTokenStore.getToken();
      if (alreadyPresent) return alreadyPresent;

      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      activeCustomerRefreshAbort = ctrl;
      let refreshRes;
      try {
        refreshRes = await fetch(`${resolveApiBaseUrl('/auth/refresh')}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify({}),
          credentials: 'include', // Sends HttpOnly cookie automatically
          ...(ctrl ? { signal: ctrl.signal } : {})
        });
      } finally {
        if (activeCustomerRefreshAbort === ctrl) activeCustomerRefreshAbort = null;
      }

      if (!refreshRes.ok) {
        throw new Error('Refresh token was rejected');
      }

      const refreshData = await refreshRes.json();
      const tok =
        refreshData?.data?.tokens?.accessToken ||
        refreshData?.tokens?.accessToken ||
        refreshData?.data?.accessToken;
      const freshUser = refreshData?.data?.user || refreshData?.user;

      if (!tok) {
        throw new Error('No access token returned from refresh endpoint');
      }
      if (customerTokenStore.getEpoch() !== custStartEpoch) {
        throw new Error('Customer session changed during token refresh (logout or newer login)');
      }

      // Save fresh token strictly in-memory
      customerTokenStore.setAuth({
        accessToken: tok,
        user: freshUser || customerTokenStore.getUser()
      });
      return tok;
    });

    isRefreshing = false;
    processRefreshQueue(null, newAccessToken);
    return newAccessToken;
  } catch (refreshErr) {
    isRefreshing = false;
    processRefreshQueue(refreshErr, null);
    if (customerTokenStore.getEpoch() === custStartEpoch) {
      customerTokenStore.clearAuth();
      clearCustomerSessionFlag();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:expired'));
      }
    }
    throw refreshErr;
  }
}

function isConfiguredBackendOrigin(targetUrl = '') {
  const urlStr = String(targetUrl || '');
  if (urlStr.startsWith('/api/')) return true;
  try {
    const parsedTarget = new URL(urlStr, typeof window !== 'undefined' ? window.location.origin : 'https://mrvisa.onrender.com');
    const configuredBase = new URL(API_CONFIG.BASE_URL, typeof window !== 'undefined' ? window.location.origin : 'https://mrvisa.onrender.com');
    return parsedTarget.origin === configuredBase.origin;
  } catch {
    return false;
  }
}

/**
 * Attaches X-Hosted-Test-Token only to protected/mutating routes guarded by
 * requireHostedTestAccessIfEnabled and draft persistence endpoints on NimuFly's own API origin.
 * Public read-only catalogue endpoints remain completely independent of hosted testing.
 */
export function shouldAttachHostedTestToken(endpoint = '', method = 'GET', effectiveContext = AUTH_CONTEXTS.AUTO, targetUrl = '') {
  if (targetUrl && !isConfiguredBackendOrigin(targetUrl)) {
    return false;
  }
  if (effectiveContext === AUTH_CONTEXTS.ADMIN) {
    return false;
  }

  const rawPath = String(endpoint || '').split('?')[0].trim();
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const upperMethod = String(method || 'GET').toUpperCase();

  if (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/auth/admin/') ||
    path === '/auth/testing' ||
    path.startsWith('/auth/testing/')
  ) {
    return false;
  }

  if (path === '/applications/draft' || path.startsWith('/applications/draft/')) {
    return true;
  }

  if (upperMethod !== 'GET') {
    if ((path === '/applications' || path.startsWith('/applications/')) && !path.endsWith('/feedback')) {
      return true;
    }
    if (path === '/documents' || path.startsWith('/documents/')) {
      return true;
    }
    if (
      /^\/documentation-services\/requests(?!\/quote)(\/|$)/.test(path) ||
      /^\/dummy-tickets\/requests(?!\/quote)(\/|$)/.test(path) ||
      /^\/(hotels|hotel-services)\/requests(?!\/quote)(\/|$)/.test(path)
    ) {
      return true;
    }
  }

  if (upperMethod === 'POST') {
    if (
      path === '/auth/register' ||
      path === '/auth/google' ||
      path === '/auth/verification/send-otp' ||
      path === '/auth/verification/verify-otp' ||
      /^\/payments\/(initialize|create-order|verify)$/.test(path)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Performs a normalized HTTP request to the backend API with explicit auth-context isolation
 * and automatic 401 token refresh for customer sessions.
 */
export async function apiClient(
  endpoint,
  { method = 'GET', body, headers = {}, params, authContext = AUTH_CONTEXTS.AUTO, keepalive = false, _isRetry = false } = {}
) {
  const baseUrl = resolveApiBaseUrl(endpoint);
  let url = `${baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  if (params && Object.keys(params).length > 0) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        searchParams.append(key, val);
      }
    });
    const queryString = searchParams.toString();
    if (queryString) {
      url += (url.includes('?') ? '&' : '?') + queryString;
    }
  }

  // Explicit auth context resolution: admin vs customer vs unauthenticated
  const effectiveContext = resolveAuthContext(endpoint, authContext);
  const token =
    effectiveContext === AUTH_CONTEXTS.ADMIN
      ? adminTokenStore.getToken()
      : effectiveContext === AUTH_CONTEXTS.CUSTOMER
        ? customerTokenStore.getToken()
        : null;

  // Hydrate & attach hosted testing token ONLY for endpoints requiring hosted testing authorization
  const needsHostedTestHeader = shouldAttachHostedTestToken(endpoint, method, effectiveContext, url);
  if (needsHostedTestHeader && !hostedTestTokenStore.getToken()) {
    let waitPromise = hostedTestingHydrationPromise;
    if (!waitPromise && !hostedTestingHydrationAttempted && hostedTestingHydrator && typeof window !== 'undefined') {
      hostedTestingHydrationAttempted = true;
      try {
        waitPromise = hostedTestingHydrator();
      } catch {
        waitPromise = null;
      }
    }
    if (waitPromise) {
      try {
        await waitPromise;
      } catch {
        // Ignore hydration failure so normal request handling continues
      }
    }
  }

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const hostedTestToken = needsHostedTestHeader ? hostedTestTokenStore.getToken() : null;
  const requestHeaders = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(hostedTestToken ? { 'X-Hosted-Test-Token': hostedTestToken } : {}),
    ...headers
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_CONFIG.TIMEOUT_MS || 25000);

  try {
    const serializedBody = isFormData
      ? body
      : (body !== undefined && body !== null
        ? (typeof body === 'string' ? body : JSON.stringify(body))
        : undefined);
    // Respect browser keepalive payload limit (64 KiB spec cap; stay safely under 60,000 bytes)
    let useKeepalive = false;
    if (keepalive && !isFormData && typeof serializedBody === 'string') {
      const byteLength = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(serializedBody).length
        : serializedBody.length * 2;
      useKeepalive = byteLength > 0 && byteLength < 60000;
    }

    const response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: serializedBody,
      ...(useKeepalive ? { keepalive: true } : {}),
      signal: controller.signal,
      credentials: 'include' // Always include cookies for cross-origin and HttpOnly refresh token
    });

    clearTimeout(timeoutId);

    // Parse response
    let responseData = null;
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      responseData = await response.json();
    } else {
      responseData = await response.text();
    }

    if (!response.ok) {
      // 401 Token Refresh Interceptor (Customer context only; Admin context clears stale admin store)
      const isAuthEndpoint =
        endpoint.includes('/auth/refresh') ||
        endpoint.includes('/auth/login') ||
        endpoint.includes('/auth/register') ||
        endpoint === '/auth/google' ||
        endpoint.includes('/auth/forgot-password') ||
        endpoint.includes('/auth/reset-password');

      if (response.status === 401 && !_isRetry && !isAuthEndpoint) {
        const errorMessage =
          (typeof responseData === 'object' && responseData !== null
            ? responseData.message || responseData.error
            : responseData) || `Request failed with status ${response.status}`;

        if (effectiveContext === AUTH_CONTEXTS.NONE) {
          throw new ApiError(errorMessage, 401, responseData);
        }

        if (effectiveContext === AUTH_CONTEXTS.ADMIN) {
          if (!hasAdminSessionFlag()) {
            adminTokenStore.clearAuth();
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('admin:auth:expired'));
            }
            throw new ApiError('Your admin session has expired. Please sign in again.', 401, responseData);
          }

          try {
            const freshAdminToken = await restoreAdminSessionToken();
            return apiClient(endpoint, {
              method,
              body,
              headers: { ...headers, Authorization: `Bearer ${freshAdminToken}` },
              params,
              authContext: effectiveContext,
              _isRetry: true
            });
          } catch {
            throw new ApiError('Your admin session has expired. Please sign in again.', 401, responseData);
          }
        }

        // Customer context: only attempt refresh if the client had an active customer session
        const hasSession = (() => {
          try {
            return (
              (typeof localStorage !== 'undefined' && localStorage.getItem('nimufly_has_session') === 'true') ||
              Boolean(customerTokenStore.getToken())
            );
          } catch {
            return Boolean(customerTokenStore.getToken());
          }
        })();

        if (!hasSession) {
          throw new ApiError(errorMessage, 401, responseData);
        }

        try {
          const newAccessToken = await restoreCustomerSessionToken();

          // Retry the original request with the fresh in-memory access token
          return apiClient(endpoint, {
            method,
            body,
            headers: { ...headers, Authorization: `Bearer ${newAccessToken}` },
            params,
            authContext: effectiveContext,
            _isRetry: true
          });
        } catch {
          throw new ApiError('Your session has expired. Please sign in again.', 401);
        }
      }

      const errorMessage =
        (responseData && (responseData.message || responseData.error)) ||
        `API request failed with status ${response.status}`;
      throw new ApiError(errorMessage, response.status, responseData);
    }

    return responseData;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your network connection.', 408);
    }
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(error.message || 'Network error occurred.', 0, error);
  }
}

export default apiClient;
