/**
 * API and Data Source Configuration
 * Single source of truth: Live MongoDB Atlas Backend API
 */

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

const HOSTED_PROXY_HOSTS = new Set([
  'nimufly.vercel.app',
  'mr-visa.vercel.app',
  'mrvisa.vercel.app',
  'nimufly.com',
  'www.nimufly.com'
]);

export const API_CONFIG = Object.freeze({
  DATA_SOURCE: env.VITE_DATA_SOURCE || 'api',
  BASE_URL: env.VITE_API_BASE_URL || (env.PROD ? 'https://mrvisa.onrender.com/api/v1' : 'http://localhost:5000/api/v1'),
  TIMEOUT_MS: 60000
});

/**
 * Uses a Vercel same-origin rewrite for /auth/* and /applications/draft* endpoints on hosted
 * Vercel domains so HttpOnly cookies remain first-party even under strict third-party cookie
 * blocking, while keeping large passport/PDF uploads direct to the backend origin.
 */
export function resolveApiBaseUrl(endpoint = '') {
  const path = String(endpoint || '');
  const isAuthPath = path === '/auth' || path.startsWith('/auth/');
  const isDraftPath = path === '/applications/draft' || path.startsWith('/applications/draft/');
  if (
    (isAuthPath || isDraftPath) &&
    env.VITE_USE_SAME_ORIGIN_AUTH !== 'false' &&
    typeof window !== 'undefined' &&
    HOSTED_PROXY_HOSTS.has(String(window.location?.hostname || '').toLowerCase()) &&
    /^https:\/\/mrvisa\.onrender\.com/i.test(API_CONFIG.BASE_URL)
  ) {
    return '/api/v1';
  }
  return API_CONFIG.BASE_URL;
}

export const isMockMode = () => API_CONFIG.DATA_SOURCE === 'mock';
