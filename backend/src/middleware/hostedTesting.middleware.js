import { ApiError } from '../utils/apiError.js';
import { ROLES } from '../constants/roles.js';
import { hostedTestingService } from '../services/hostedTesting.service.js';

/**
 * When HOSTED_TEST_MODE is enabled on a hosted verification environment,
 * allows public catalog browsing while restricting customer registrations,
 * application drafts/submissions, document staging, and payment initiation
 * solely to authenticated Admins or authorized private-testing sessions.
 */
export function requireHostedTestAccessIfEnabled(req, res, next) {
  if (!hostedTestingService.isFlagEnabled()) {
    return next();
  }

  // Fails closed if HOSTED_TEST_MODE=true is set without full credentials/allowlist
  if (!hostedTestingService.isProperlyConfigured()) {
    return next(
      ApiError.serviceUnavailable(
        'Platform is currently in restricted verification mode with incomplete configuration.'
      )
    );
  }

  // Preserve authorized ADMIN / SUPER_ADMIN operations
  if (req.user && (req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN)) {
    return next();
  }

  if (hostedTestingService.isRequestAuthorized(req)) {
    req.isHostedTestAuthorized = true;
    return next();
  }

  return next(
    ApiError.forbidden(
      'NimuFly is currently in restricted owner testing mode. Public submissions and checkout are temporarily disabled.'
    )
  );
}

/**
 * Attaches req.isHostedTestAuthorized without blocking when hosted testing mode is inactive.
 */
export function attachHostedTestStatus(req, res, next) {
  req.isHostedTestAuthorized = hostedTestingService.isRequestAuthorized(req);
  next();
}
