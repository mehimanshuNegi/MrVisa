import { documentationRequestService } from '../services/documentationRequest.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ROLES } from '../constants/roles.js';

export const quoteDocumentationRequest = asyncHandler(async (req, res) => {
  const quote = await documentationRequestService.quoteRequest(req.body);
  return ApiResponse.success(res, quote, 'Documentation quote calculated successfully');
});

export const createDocumentationRequest = asyncHandler(async (req, res) => {
  const request = await documentationRequestService.createRequest(req.body, req.user, req);
  return ApiResponse.created(res, request, 'Documentation order submitted successfully');
});

export const getMyDocumentationRequests = asyncHandler(async (req, res) => {
  const userId = req.user?._id || req.user?.id;
  const { status, page, limit } = req.query;
  const result = await documentationRequestService.getMyRequests(userId, { status, page, limit });
  return ApiResponse.paginated(res, result.items, result.pagination, 'Documentation requests retrieved successfully');
});

export const getAllDocumentationRequests = asyncHandler(async (req, res) => {
  const { status, query, page, limit } = req.query;
  const result = await documentationRequestService.getAllRequests({
    status,
    query,
    page: Number(page) || 1,
    limit: Number(limit) || 50
  });
  const items = (result.items || []).map((doc) =>
    typeof doc?.toJSON === 'function' ? doc.toJSON({ isAdmin: true }) : doc
  );
  return ApiResponse.paginated(res, items, result.pagination, 'Documentation requests retrieved');
});

export const getDocumentationRequestById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const isAdmin = req.user && (req.user.role === ROLES.ADMIN || req.user.role === ROLES.SUPER_ADMIN);
  const request = await documentationRequestService.getRequestById(id, { includeSensitiveForAdmin: isAdmin });
  if (!request) {
    throw ApiError.notFound(`Documentation request '${id}' not found`);
  }

  if (req.user && !isAdmin) {
    const ownerRef = request.customer || request.user;
    const ownerId = ownerRef?._id ? ownerRef._id.toString() : ownerRef?.toString();
    if (!ownerId || ownerId !== req.user._id.toString()) {
      throw ApiError.forbidden('Access denied to this documentation request');
    }
  }

  return ApiResponse.success(res, request, 'Documentation request details retrieved');
});

export const getDocumentationRequestDocuments = asyncHandler(async (req, res) => {
  const docs = await documentationRequestService.getDocuments(req.params.id, req.user);
  return ApiResponse.success(res, docs, 'Documentation order documents retrieved');
});

export const updateDocumentationRequestStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status, adminNotes, adminMessage } = req.body;
  const request = await documentationRequestService.updateRequestStatus(
    id,
    { status, adminNotes, adminMessage },
    req.user,
    req
  );
  const serialized = typeof request?.toJSON === 'function' ? request.toJSON({ isAdmin: true }) : request;
  return ApiResponse.success(res, serialized, 'Documentation request status updated');
});

export const requestDocumentationCorrections = asyncHandler(async (req, res) => {
  const request = await documentationRequestService.requestCorrections(
    req.params.id,
    req.body,
    req.user,
    req
  );
  const serialized = typeof request?.toJSON === 'function' ? request.toJSON({ isAdmin: true }) : request;
  return ApiResponse.success(res, serialized, 'Correction request issued to customer');
});

export const submitDocumentationCorrection = asyncHandler(async (req, res) => {
  const request = await documentationRequestService.submitCustomerCorrection(
    req.params.id,
    req.body,
    req.user,
    req
  );
  return ApiResponse.success(res, request, 'Correction submitted successfully');
});

export const uploadDocumentationDeliverable = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('Deliverable PDF file is required');
  }
  const result = await documentationRequestService.uploadDeliverablePdf(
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
  return ApiResponse.created(res, serialized, 'Deliverable PDF uploaded successfully');
});
