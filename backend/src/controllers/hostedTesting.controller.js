import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { hostedTestingService, HOSTED_TEST_COOKIE_NAME } from '../services/hostedTesting.service.js';

export const getHostedTestingStatus = asyncHandler(async (req, res) => {
  const flagEnabled = hostedTestingService.isFlagEnabled();
  const properlyConfigured = hostedTestingService.isProperlyConfigured();

  if (!flagEnabled) {
    return ApiResponse.success(res, {
      hostedTestingEnabled: false,
      configured: false,
      unlocked: false,
      scopedTestToken: ''
    });
  }

  if (!properlyConfigured) {
    return ApiResponse.success(res, {
      hostedTestingEnabled: true,
      configured: false,
      unlocked: false,
      scopedTestToken: ''
    });
  }

  const unlocked = hostedTestingService.isRequestAuthorized(req);
  let scopedTestToken = '';
  if (unlocked) {
    scopedTestToken = hostedTestingService.extractTokenFromRequest(req) || hostedTestingService.issueSessionToken();
  }

  return ApiResponse.success(res, {
    hostedTestingEnabled: true,
    configured: true,
    unlocked,
    scopedTestToken
  });
});

export const unlockHostedTestingSession = asyncHandler(async (req, res) => {
  if (!hostedTestingService.isFlagEnabled()) {
    throw ApiError.notFound('Hosted testing mode is not active in this environment.');
  }
  if (!hostedTestingService.isProperlyConfigured()) {
    throw ApiError.serviceUnavailable(
      'Hosted testing configuration is incomplete. Fail closed until environment settings are verified.'
    );
  }

  const accessKey = req.body?.accessKey;
  if (!hostedTestingService.verifyAccessKey(accessKey)) {
    throw ApiError.forbidden('Invalid hosted testing access key.');
  }

  const scopedTestToken = hostedTestingService.issueSessionToken();
  res.cookie(HOSTED_TEST_COOKIE_NAME, scopedTestToken, hostedTestingService.getCookieOptions());

  return ApiResponse.success(
    res,
    {
      hostedTestingEnabled: true,
      configured: true,
      unlocked: true,
      scopedTestToken
    },
    'Private hosted testing session activated.'
  );
});

export const lockHostedTestingSession = asyncHandler(async (req, res) => {
  res.clearCookie(HOSTED_TEST_COOKIE_NAME, hostedTestingService.getClearCookieOptions());
  return ApiResponse.success(
    res,
    {
      hostedTestingEnabled: hostedTestingService.isFlagEnabled(),
      unlocked: false,
      scopedTestToken: ''
    },
    'Private hosted testing session cleared.'
  );
});
