import { contactService } from '../services/contact.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const submitContactRequest = asyncHandler(async (req, res) => {
  const created = await contactService.createRequest(req.body, req.user || null, req);
  return ApiResponse.created(res, created, 'Support request received and recorded');
});

export const getAllContactRequests = asyncHandler(async (req, res) => {
  const result = await contactService.getAllRequests(req.query);
  return ApiResponse.paginated(res, result.items, result.pagination, 'Support requests retrieved');
});

export const updateContactRequest = asyncHandler(async (req, res) => {
  const updated = await contactService.updateRequest(req.params.id, req.body, req.user, req);
  return ApiResponse.success(res, updated, 'Support request updated');
});
