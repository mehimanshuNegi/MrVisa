import { siteSettingsService } from '../services/siteSettings.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getPublicSiteSettings = asyncHandler(async (req, res) => {
  const settings = await siteSettingsService.getPublicSettings();
  return ApiResponse.success(res, settings, 'Site settings retrieved');
});

export const getAdminSiteSettings = asyncHandler(async (req, res) => {
  const settings = await siteSettingsService.getAdminSettings();
  return ApiResponse.success(res, settings, 'Admin site settings retrieved');
});

export const updateAdminBusinessInfo = asyncHandler(async (req, res) => {
  const updated = await siteSettingsService.updateBusinessInfo(req.body, req);
  return ApiResponse.success(res, updated, 'Business information updated successfully');
});

export const updateAdminLegalPolicy = asyncHandler(async (req, res) => {
  const updated = await siteSettingsService.updateLegalPolicy(req.params.policyKey, req.body, req);
  return ApiResponse.success(res, updated, 'Legal policy updated successfully');
});
