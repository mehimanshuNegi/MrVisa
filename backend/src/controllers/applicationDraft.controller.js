import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  applicationDraftService,
  DRAFT_COOKIE_NAME,
  getDraftCookieOptions,
  getClearDraftCookieOptions
} from '../services/applicationDraft.service.js';

export const getApplicationDraft = asyncHandler(async (req, res) => {
  const { visaSlug, countrySlug, serviceType, serviceSlug } = req.query;
  const result = await applicationDraftService.getActiveDraft({ req, visaSlug, countrySlug, serviceType, serviceSlug });
  if (result.expiredNotice) {
    res.clearCookie(DRAFT_COOKIE_NAME, getClearDraftCookieOptions());
  }
  return ApiResponse.success(res, result, 'Draft retrieval complete');
});

export const saveApplicationDraft = asyncHandler(async (req, res) => {
  const result = await applicationDraftService.saveDraft({ req, payload: req.body });
  if (result.issuedGuestCookieToken) {
    res.cookie(DRAFT_COOKIE_NAME, result.issuedGuestCookieToken, getDraftCookieOptions());
  }
  return ApiResponse.success(res, { draft: result.draft }, 'Draft saved cleanly');
});

export const claimApplicationDraft = asyncHandler(async (req, res) => {
  const { checkoutSessionId, visaSlug, serviceType, serviceSlug } = req.body || {};
  const result = await applicationDraftService.claimGuestDraft({ req, checkoutSessionId, visaSlug, serviceType, serviceSlug });
  return ApiResponse.success(res, result, result.claimed ? 'Draft ownership transferred' : 'No guest draft to transfer');
});

export const deleteApplicationDraft = asyncHandler(async (req, res) => {
  const { visaSlug, countrySlug, serviceType, serviceSlug } = req.query;
  const result = await applicationDraftService.invalidateActiveDraft({ req, visaSlug, countrySlug, serviceType, serviceSlug });
  res.clearCookie(DRAFT_COOKIE_NAME, getClearDraftCookieOptions());
  return ApiResponse.success(res, result, 'Application draft cleared');
});

export const getDraftDocumentPreview = asyncHandler(async (req, res) => {
  const result = await applicationDraftService.getAuthorizedDraftDocumentPreview({
    req,
    documentId: req.params.docId,
    visaSlug: req.query.visaSlug || ''
  });
  return ApiResponse.success(res, result, 'Authorized draft preview ready');
});
