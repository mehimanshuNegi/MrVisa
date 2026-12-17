import jwt from 'jsonwebtoken';
import { env } from '../config/environment.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/apiError.js';
import { hasRole, ROLES } from '../constants/roles.js';

const JWT_VERIFY_OPTIONS = Object.freeze({
  issuer: 'nimufly-api',
  audience: 'nimufly-client',
  algorithms: ['HS256']
});

function isTokenIssuedBeforeInvalidation(decoded, user) {
  if (!user?.tokensInvalidatedAt) return false;
  const invalidatedMs = new Date(user.tokensInvalidatedAt).getTime();
  if (!Number.isFinite(invalidatedMs)) return false;

  if (typeof decoded?.issuedAtMs === 'number' && Number.isFinite(decoded.issuedAtMs)) {
    return decoded.issuedAtMs < invalidatedMs;
  }
  if (typeof decoded?.iat === 'number' && Number.isFinite(decoded.iat)) {
    return decoded.iat * 1000 < invalidatedMs;
  }
  return false;
}

/**
 * Verifies JWT Access Token with strict issuer, audience, algorithm, and invalidation checks.
 */
export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw ApiError.unauthorized('Authentication token missing or invalid');
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, JWT_VERIFY_OPTIONS);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        throw ApiError.unauthorized('Token expired. Please refresh your session.');
      }
      throw ApiError.unauthorized('Invalid authentication token');
    }

    const user = await User.findById(decoded.id);
    if (!user || !user.isActive) {
      throw ApiError.unauthorized('User account not found or deactivated');
    }

    if (isTokenIssuedBeforeInvalidation(decoded, user)) {
      throw ApiError.unauthorized('Your session has been invalidated. Please sign in again.');
    }

    if (decoded.purpose) {
      const isUserAdmin = user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN;
      if (decoded.purpose === 'ADMIN' && !isUserAdmin) {
        throw ApiError.forbidden('Session purpose mismatch.');
      }
      if (decoded.purpose === 'CUSTOMER' && isUserAdmin) {
        throw ApiError.forbidden('Administrative account cannot use customer session token.');
      }
    }

    req.user = user;
    req.authContextPurpose = decoded.purpose || '';
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Optional authentication: attaches user only when token passes strict verification
 */
export async function optionalAuthenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, JWT_VERIFY_OPTIONS);
        const user = await User.findById(decoded.id);
        if (user && user.isActive && !isTokenIssuedBeforeInvalidation(decoded, user)) {
          req.user = user;
          req.authContextPurpose = decoded.purpose || '';
        }
      } catch {
        // Token invalid, mismatched, or expired -> proceed unauthenticated
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Authorizes based on one or more allowed roles or hierarchical role inheritance
 */
export function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required'));
    }

    const userRole = req.user.role;
    const isAuthorized = allowedRoles.some((role) => hasRole(userRole, role));

    if (!isAuthorized) {
      return next(
        ApiError.forbidden(`Access forbidden: Role '${userRole}' lacks required permissions`)
      );
    }

    next();
  };
}

export default { authenticate, optionalAuthenticate, authorize };
