import { dummyTicketRequestService } from '../services/dummyTicketRequest.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ROLES } from '../constants/roles.js';

export const quoteDummyTicketRequest = asyncHandler(async (req, res) => {
  const quote = await dummyTicketRequestService.quoteRequest(req.body);
  return ApiResponse.success(res, quote, 'Flight reservation quote calculated successfully');
});

export const createDummyTicketRequest = asyncHandler(async (req, res) => {
  const request = await dummyTicketRequestService.createRequest(req.body, req.user, req);
  return ApiResponse.created(res, request, 'Flight reservation order submitted successfully');
});

export const getAllDummyTicketRequests = asyncHandler(async (req, res) => {
  const { status, query, page, limit } = req.query;
  const result = await dummyTicketRequestService.getAllRequests({
    status,
    query,
    page: Number(page) || 1,
    limit: Number(limit) || 50
  });
  const items = (result.items || []).map((doc) =>
    typeof doc?.toJSON === 'function' ? doc.toJSON({ isAdmin: true }) : doc
  );
  return ApiResponse.paginated(res, items, result.pagination, 'Flight reservation requests retrieved');
});

export const getMyDummyTicketRequests = asyncHandler(async (req, res) => {
  const userId = req.user?._id || req.user?.id;
  const { status, page, limit } = req.query;
  const result = await dummyTicketRequestService.getMyRequests(userId, { status, page, limit });
  return ApiResponse.paginated(res, result.items, result.pagination, 'My flight reservation requests retrieved');
});

export const getDummyTicketRequestById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const request = await dummyTicketRequestService.getRequestById(id);
  if (!request) {
    throw ApiError.notFound(`Dummy ticket request '${id}' not found`);
  }

  const isAdmin = req.user && (req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN);
  if (req.user && !isAdmin) {
    const ownerRef = request.customer || request.user;
    const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
    if (!ownerId || ownerId !== req.user._id.toString()) {
      throw ApiError.forbidden('Access denied to this request');
    }
  }

  const serialized = typeof request?.toJSON === 'function' ? request.toJSON({ isAdmin: Boolean(isAdmin) }) : request;
  return ApiResponse.success(res, serialized);
});

export const getDummyTicketRequestDocuments = asyncHandler(async (req, res) => {
  const docs = await dummyTicketRequestService.getDocuments(req.params.id, req.user);
  return ApiResponse.success(res, docs, 'Flight reservation documents retrieved');
});

export const updateDummyTicketRequestStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status, adminNotes, adminMessage } = req.body;
  const updated = await dummyTicketRequestService.updateRequestStatus(
    id,
    { status, adminNotes, adminMessage },
    req.user,
    req
  );
  const serialized = typeof updated?.toJSON === 'function' ? updated.toJSON({ isAdmin: true }) : updated;
  return ApiResponse.success(res, serialized, 'Flight reservation status updated successfully');
});

export const requestDummyTicketCorrections = asyncHandler(async (req, res) => {
  const updated = await dummyTicketRequestService.requestCorrections(
    req.params.id,
    req.body,
    req.user,
    req
  );
  const serialized = typeof updated?.toJSON === 'function' ? updated.toJSON({ isAdmin: true }) : updated;
  return ApiResponse.success(res, serialized, 'Correction request sent to customer');
});

export const submitDummyTicketCorrection = asyncHandler(async (req, res) => {
  const updated = await dummyTicketRequestService.submitCustomerCorrection(
    req.params.id,
    req.body,
    req.user,
    req
  );
  return ApiResponse.success(res, updated, 'Correction submitted successfully');
});

export const uploadDummyTicketDeliverable = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('Deliverable PDF file is required');
  }
  const result = await dummyTicketRequestService.uploadDeliverablePdf(
    req.params.id,
    req.file,
    {
      documentName: req.body.documentName || '',
      markCompleted: req.body.markCompleted !== 'false' && req.body.markCompleted !== false
    },
    req.user,
    req
  );
  const serialized = result && typeof result.request?.toJSON === 'function'
    ? { ...result, request: result.request.toJSON({ isAdmin: true }) }
    : result;
  return ApiResponse.created(res, serialized, 'Flight reservation itinerary PDF uploaded successfully');
});

export const deleteDummyTicketRequest = asyncHandler(async (req, res) => {
  await dummyTicketRequestService.deleteRequest(req.params.id, req);
  return ApiResponse.success(res, null, 'Dummy ticket request deleted successfully');
});
